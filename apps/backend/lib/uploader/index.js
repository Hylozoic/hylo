/* eslint-disable indent, object-curly-spacing */
import getFileType from 'file-type'
import { GraphQLError } from 'graphql'
import mime from 'mime-types'
import request from 'request'
import sharp from 'sharp'
import { PassThrough } from 'stream'
import { FREE_UPLOAD_LIMIT_BYTES, uploadLimitLabel } from '@hylo/shared'
import { safeFetch } from '../safeFetch'

import { createConverterStream } from './converter'
import { createPostImporter } from './postImporter'
import { createS3StorageStream } from './storage'
import { validate } from './validation'
import * as types from './types'

const REMOTE_FETCH_HEADERS = {
  'User-Agent': 'Hylo/1.0 (https://www.hylo.com; hello@hylo.com) image-rehost'
}

/** Filestack file handle from a CDN URL (ignores transforms and appended filenames). */
export function filestackHandle (url) {
  if (!url || typeof url !== 'string' || !url.includes('cdn.filestackcontent.com/')) return null
  try {
    const parsed = new URL(url)
    const parts = parsed.pathname.split('/').filter(Boolean)
    const handles = parts.filter(part => /^[A-Za-z0-9]{6,}$/.test(part))
    return handles.length ? handles[handles.length - 1] : null
  } catch {
    return null
  }
}

/** Drop Filestack processing segments and appended filenames so we fetch the stored file. */
export function originalFilestackUrl (url) {
  const handle = filestackHandle(url)
  if (!handle) return url
  return `https://cdn.filestackcontent.com/${handle}`
}

/** Filestack CDN will not serve raw SVG (400). Ask it for a PNG raster instead. */
export function filestackPngUrl (url) {
  const handle = filestackHandle(url)
  if (!handle) return null
  return `https://cdn.filestackcontent.com/output=format:png/${handle}`
}

// The remote site refused the download (hotlink or bot blocking, missing file, etc.).
// This is the user's URL failing, not a bug, so it goes back to the client instead of to Sentry.
export const REMOTE_DOWNLOAD_FAILED = 'REMOTE_DOWNLOAD_FAILED'

function remoteDownloadError (status) {
  const error = new Error(`Download failed (${status})`)
  error.code = REMOTE_DOWNLOAD_FAILED
  error.remoteStatus = status
  return error
}

function isSvgFilename (filename) {
  return typeof filename === 'string' && /\.svg(\?|$)/i.test(filename)
}

// The error an upload over its limit rejects with (a 'Validation error' so the controller answers 422)
export function fileTooLargeError (maxBytes) {
  return new GraphQLError(`Validation error: File is larger than the ${uploadLimitLabel(maxBytes)} upload limit`)
}

/**
 * Stores a file on S3 from a URL or a stream. `maxBytes` is the per-file limit for this upload
 * (lib/uploader/limits.js picks it from the group's Hylo Pro features); a source that sends more
 * than that is cut off and the upload rejects with fileTooLargeError.
 */
export function upload (args) {
  let { type, id, userId, url, stream, onProgress, filename, maxBytes = FREE_UPLOAD_LIMIT_BYTES } = args
  if (url) {
    url = originalFilestackUrl(url)
    if (isSvgFilename(filename)) {
      const pngUrl = filestackPngUrl(url)
      if (pngUrl) {
        url = pngUrl
        filename = filename.replace(/\.svg$/i, '.png')
      }
    }
  }
  if (typeof filename === 'string') filename = filename.replace(/\s+/g, '-')
  return validate(args)
    // Wikimedia and similar CDNs 403 the default User-Agent.
    .then(() => url
      ? safeFetch(encodeURI(url), { headers: REMOTE_FETCH_HEADERS }).then(response => {
          if (!response.ok) throw remoteDownloadError(response.status)
          // Don't start copying a file that is already known to be over the limit
          const contentLength = Number(response.headers.get('content-length'))
          if (contentLength > maxBytes) {
            response.body.destroy()
            throw fileTooLargeError(maxBytes)
          }
          return response.body
        })
      : stream)
    .then(source => {
      let passthrough, converter, storage, didSetup, sourceHasError
      let receivedBytes = 0
      if (!filename) filename = url
      function setupStreams (data, resolve, reject) {
        didSetup = true

        if (type === 'importPosts') {
          passthrough = createPostImporter(userId, id)
          passthrough.on('end', (e) => {
            // This returns to the front-end after the CSV has been read but before posts have been created
            const uploaderResult = {
              type,
              id,
              mimetype: 'text/csv'
            }
            return resolve(uploaderResult)
          })
        } else {
          // this is used so we can get the file type from the first chunk of
          // data and still use `.pipe` -- you can't pipe a stream after getting
          // data from it
          passthrough = new PassThrough()

          const fileType = guessFileType(data, filename)
          const mimetype = fileType && fileType.mime

          converter = createConverterStream(type, id, { fileType })
          converter.on('error', err => reject(err))

          storage = createS3StorageStream(type, id, { userId, fileType, filename })
          storage.on('finish', () => {
            const uploaderResult = {
              type,
              id,
              url: storage.url,
              mimetype
            }

            // For group avatars, also generate a 42x42 rounded variant with a thin black border
            if (type === types.GROUP_AVATAR && mimetype && mimetype.startsWith('image')) {
              try {
                const originalFilename = filename || url
                generateGroupMapVariant({
                  sourceUrl: storage.url,
                  userId,
                  type,
                  id,
                  originalFilename
                })
              } catch (err) {
                // TODO from assistant: non-fatal error creating map avatar variant
                if (process.env.NODE_ENV === 'development') console.error('map avatar variant error', err)
              }
            }
            return resolve(uploaderResult)
          })
          storage.on('error', err => reject(err))
          if (onProgress) storage.on('progress', onProgress)

          passthrough.pipe(converter).pipe(storage)
        }
      }

      return new Promise((resolve, reject) => {
        source.on('data', data => {
          if (sourceHasError) return

          receivedBytes += data.length
          if (receivedBytes > maxBytes) {
            // Ignore the rest of the source and drop what S3 has so far. A download is ours to
            // cut off; a request body is left to drain, so the 422 reaches the client cleanly
            sourceHasError = true
            reject(fileTooLargeError(maxBytes))
            if (storage && storage.upload) storage.upload.abort()
            if (url && typeof source.destroy === 'function') source.destroy()
            return
          }

          if (!didSetup) {
            try {
              setupStreams(data, resolve, reject)
            } catch (err) {
              reject(err)
            }
          }
          // Honour backpressure: a source faster than S3 (a CDN download of a large file) must
          // not pile the difference up in memory
          if (passthrough && !passthrough.write(data) && typeof source.pause === 'function') {
            source.pause()
            passthrough.once('drain', () => source.resume())
          }
        })

        source.on('error', err => {
          sourceHasError = true
          reject(err)
        })

        source.on('end', () => {
          if (sourceHasError) return
          if (!didSetup) {
            reject(new Error('Download produced no data'))
            return
          }
          if (passthrough) passthrough.end()
        })
      })
    })
}

export function guessFileType (data, filename) {
  let fileType
  try {
    fileType = getFileType(data)
    // Open Office documents exported from Google Docs are mis-identified by
    // getFileType so in the case of fileType returning a zip file type
    // (OO docs are zip files at the top level) we fallback to a mime-type
    // and extension identification based upon filename.
    if (fileType.ext === 'zip') {
      const mimetype = mime.lookup(filename)
      const extension = mime.extension(mimetype)
      fileType = { mime: mimetype, ext: extension }
    }
    return fileType
  } catch (err) {}
}

// Create and upload a 42x42 PNG variant of a group avatar, clipped to a circle with a thin black border
function generateGroupMapVariant ({ sourceUrl, userId, type, id, originalFilename }) {
  const filenameForMap = (originalFilename || 'avatar')
    .replace(/\?.*$/, '')
    .replace(/(\.[a-zA-Z0-9]{2,4})?$/, '-forMap.png')

  const circleMaskSvg = Buffer.from('<svg width=\'42\' height=\'42\'><circle cx=\'21\' cy=\'21\' r=\'21\' fill=\'#fff\'/></svg>')

  const circleStrokeSvg = Buffer.from('<svg width=\'42\' height=\'42\'><circle cx=\'21\' cy=\'21\' r=\'20.5\' fill=\'none\' stroke=\'#000\' stroke-width=\'1\'/></svg>')

  const pngFileType = { mime: 'image/png', ext: 'png' }

  const pipeline = request.get({ url: sourceUrl, encoding: null })
    .on('error', err => {
      if (process.env.NODE_ENV === 'development') console.error('map avatar fetch error', err)
    })
    .pipe(
      sharp()
        .rotate()
        .resize(42, 42, { fit: 'cover', withoutEnlargement: true })
        .composite([
          { input: circleMaskSvg, blend: 'dest-in' },
          { input: circleStrokeSvg, blend: 'over' }
        ])
        .png()
    )

  const storage = createS3StorageStream(type, id, { userId, fileType: pngFileType, filename: filenameForMap })

  pipeline.pipe(storage)

  storage.on('finish', () => {
    if (process.env.NODE_ENV === 'development') console.log('uploaded group map avatar', storage.url)
  })

  storage.on('error', err => {
    if (process.env.NODE_ENV === 'development') console.error('map avatar upload error', err)
  })
}
