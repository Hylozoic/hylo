import path from 'path'
import { chunk } from 'lodash'
import aws from 'aws-sdk'
import { parse } from 'url'
import { PassThrough } from 'stream'
import mime from 'mime'
import sanitize from 'sanitize-filename'

// Avatar/banner uploads intentionally overwrite the previous file at the same path.
const OVERWRITE_UPLOAD_TYPES = new Set([
  'userAvatar',
  'userBanner',
  'groupAvatar',
  'groupBanner',
  'communityAvatar'
])

export function safeBasename (url = '') {
  url = url.replace(/\?.*$/, '')
  const name = sanitize(path.basename(url))
  if (!name) {
    const rand = Math.random().toString().substring(2, 6)
    return `${Date.now()}_${rand}`
  }
  return name
}

/** Append a timestamp and random suffix so repeated uploads never share the same S3 key. */
export function uniqueBasename (basename) {
  const ext = path.extname(basename)
  const stem = ext ? basename.slice(0, -ext.length) : basename
  const suffix = `${Date.now()}_${Math.random().toString(36).substring(2, 8)}`
  return ext ? `${stem}_${suffix}${ext}` : `${stem}_${suffix}`
}

export function createS3StorageStream (uploadType, id, { userId, fileType, filename }) {
  ;[
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
    'AWS_S3_BUCKET',
    'UPLOADER_PATH_PREFIX'
  ].forEach(key => {
    if (!process.env[key]) {
      throw new Error(`missing process.env.${key}`)
    }
  })

  const s3 = new aws.S3()
  const wrapper = createWrapperStream()

  const upload = s3.upload({
    // even though we're already using a PassThrough stream, the upload doesn't
    // work unless we use another PassThrough. ¯\_(ツ)_/¯
    Body: wrapper.pipe(new PassThrough()),

    ACL: 'public-read',
    Bucket: process.env.AWS_S3_BUCKET,
    ContentType: getMimetypeFromFileType(fileType, filename),
    Key: makePath(uploadType, id, { userId, fileType, filename })
  }, (err, data) => {
    if (err) return wrapper.emit('error', err)
    wrapper.url = getFinalUrl(data.Location)
    wrapper.triggerFinish()
  })

  wrapper.upload = upload
  return wrapper
}

// S3 deletes at most this many files per request
const MAX_DELETE_OBJECTS = 1000

/**
 * Deletes the files behind these urls, ignoring empty ones and files that aren't in our bucket.
 * Rejects if any could not be deleted. Files that no longer exist count as deleted.
 */
export async function deleteS3Objects (urls) {
  const objects = urls
    .filter((url) => url && url.includes('/evo-uploads/')) // remove nulls and urls for external media
    .map((url) => {
      return { Key: parse(url).path.slice(1) } // slice off the '/' at the start of the path, for a valid key
    })
  if (objects.length === 0) return

  ;[
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
    'AWS_S3_BUCKET',
    'UPLOADER_PATH_PREFIX'
  ].forEach(key => {
    if (!process.env[key]) {
      throw Object.assign(new Error(`missing process.env.${key}`), { code: `missing ${key}` })
    }
  })

  const s3 = new aws.S3()
  for (const Objects of chunk(objects, MAX_DELETE_OBJECTS)) {
    const { Errors: errors = [] } = await s3.deleteObjects({
      Bucket: process.env.AWS_S3_BUCKET,
      Delete: { Objects, Quiet: true }
    }).promise()
    if (errors.length > 0) {
      throw Object.assign(new Error(`S3 could not delete ${errors.length} files`), { code: errors[0].Code })
    }
  }
}

// this is a modified PassThrough:
// - the 'finish' event does not fire until `triggerFinish` is called
// - it passes the 'progress' event listener to the S3 upload manager
function createWrapperStream () {
  const stream = new PassThrough()
  let onFinishCallbacks = []

  stream._realOn = stream.on
  stream.on = function (eventName, callback) {
    if (eventName === 'finish') {
      return onFinishCallbacks.push(callback)
    }

    if (eventName === 'progress') {
      return stream.upload.on('httpUploadProgress', callback)
    }

    return stream._realOn(eventName, callback)
  }

  stream.triggerFinish = () => onFinishCallbacks.forEach(fn => fn())

  return stream
}

function getFinalUrl (url) {
  if (!process.env.UPLOADER_HOST) return url
  const u = parse(url)
  u.host = process.env.UPLOADER_HOST
  return u.format()
}

export function makePath (type, id, { userId, fileType, filename }) {
  let basename = safeBasename(filename)
  if (fileType) {
    basename = basename.replace(/(\.\w{2,4})?$/, '.' + fileType.ext)
  }

  if (!OVERWRITE_UPLOAD_TYPES.has(type)) {
    basename = uniqueBasename(basename)
  }

  return path.join(
    process.env.UPLOADER_PATH_PREFIX,
    'user',
    userId ? String(userId) : 'system',
    type,
    id ? String(id) : 'new',
    basename
  )
}

function getMimetypeFromFileType (fileType, filename) {
  return fileType
    ? fileType.mime
    : filename
      ? mime.lookup(filename)
      : 'application/octet-stream'
}

// Write a string directly to S3
export function writeStringToS3 (content, key, options = {}) {
  const {
    ACL = 'public-read',
    ContentType = 'text/plain'
  } = options

  ;[
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
    'AWS_S3_BUCKET',
    'AWS_S3_CONTENT_URL'
  ].forEach(envKey => {
    if (!process.env[envKey]) {
      throw new Error(`missing process.env.${envKey}`)
    }
  })

  // console.log('***************************************************')
  // console.log('***************************************************')
  // console.log('\nWriting string to S3:', key, '\nwith content:\n', content)
  // console.log('\n***************************************************')
  // console.log('\n***************************************************')

  const s3 = new aws.S3()

  return new Promise((resolve, reject) => {
    s3.putObject({
      Bucket: process.env.AWS_S3_BUCKET,
      Key: key,
      Body: content,
      ACL,
      ContentType
    }, (err, data) => {
      if (err) return reject(err)
      resolve({
        ...data,
        url: `${process.env.AWS_S3_CONTENT_URL}/${key}`
      })
    })
  })
}

const requireStorageEnv = () => ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_S3_BUCKET'].forEach(envKey => {
  if (!process.env[envKey]) throw new Error(`missing process.env.${envKey}`)
})

/**
 * Stores a stream as a private file: unlike everything else here it cannot be
 * read by its address, only through a link made by signedPrivateUrl. For
 * files that are for a group's members only, such as room recordings.
 * Resolves to { key }.
 */
export function uploadPrivateStream (key, stream, { contentType = 'application/octet-stream' } = {}) {
  requireStorageEnv()
  const s3 = new aws.S3()
  return new Promise((resolve, reject) => {
    s3.upload({ Bucket: process.env.AWS_S3_BUCKET, Key: key, Body: stream, ACL: 'private', ContentType: contentType }, err => {
      if (err) return reject(err)
      resolve({ key })
    })
  })
}

/** A link to a private file that works for `seconds`, for someone the caller has already checked may have it. */
export function signedPrivateUrl (key, { seconds = 3600, filename } = {}) {
  requireStorageEnv()
  const s3 = new aws.S3({ signatureVersion: 'v4' })
  return s3.getSignedUrlPromise('getObject', {
    Bucket: process.env.AWS_S3_BUCKET,
    Key: key,
    Expires: seconds,
    ...(filename ? { ResponseContentDisposition: `inline; filename="${sanitize(filename)}"` } : {})
  })
}

// Delete a single file from S3 by key (path)
export function deleteFromS3 (key) {
  ;[
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
    'AWS_S3_BUCKET'
  ].forEach(envKey => {
    if (!process.env[envKey]) {
      throw new Error(`missing process.env.${envKey}`)
    }
  })

  const s3 = new aws.S3()

  return new Promise((resolve, reject) => {
    s3.deleteObject({
      Bucket: process.env.AWS_S3_BUCKET,
      Key: key
    }, (err, data) => {
      if (err) return reject(err)
      resolve(data)
    })
  })
}
