import nock from 'nock'
import { upload, guessFileType, originalFilestackUrl, filestackPngUrl, REMOTE_DOWNLOAD_FAILED } from './index'
import { Readable } from 'stream'

describe('Uploader', () => {
  it('rejects a call with no id', () => {
    return upload({type: 'userAvatar', url: 'http://foo.com/foo.png'})
    .then(() => expect.fail('should reject'))
    .catch(err => {
      expect(err.message).to.equal('Validation error: No id')
    })
  })

  it('rejects a call with no url and no stream', () => {
    return upload({type: 'userAvatar', id: 4})
    .then(() => expect.fail('should reject'))
    .catch(err => {
      expect(err.message).to.equal('Validation error: No url and no stream')
    })
  })

  it('rejects a call with an invalid type', () => {
    return upload({type: 'foo', id: 7, url: 'http://foo.com/foo.png'})
    .then(() => expect.fail('should reject'))
    .catch(err => {
      expect(err.message).to.equal('Validation error: Invalid type')
    })
  })

  it('rejects a call changing a setting for another user', () => {
    return upload({
      type: 'userBanner',
      userId: '6',
      id: '7',
      url: 'http://foo.com/foo.png'
    })
      .then(() => expect.fail('should reject'))
      .catch(err => {
        expect(err.message).to.equal('Validation error: Not allowed to change settings for another person')
      })
  })

  it('rejects a call changing a non-moderated or nonexistent group', () => {
    return upload({
      userId: '6',
      type: 'groupBanner',
      id: '7',
      url: 'http://foo.com/foo.png'
    })
      .then(() => expect.fail('should reject'))
      .catch(err => {
        expect(err.message).to.equal('Validation error: Not an administrator of this group')
      })
  })

  it('rejects a call changing a nonexistent post', () => {
    return upload({
      userId: '6',
      type: 'post',
      id: '1234567',
      url: 'http://foo.com/foo.png'
    })
    .then(() => expect.fail('should reject'))
    .catch(err => {
      expect(err.message).to.equal('Validation error: Not allowed to edit this post')
    })
  })

  it('rejects if the source emits an error', () => {
    const stream = new Readable({
      read (size) {
        if (!this.readCount) this.readCount = 1
        this.readCount++
        if (this.readCount > 2) {
          this.emit('error', new Error('wow'))
        }
        setTimeout(() => this.push('i'), 5)
      }
    })

    return upload({
      userId: '10',
      type: 'userBanner',
      id: '10',
      stream
    })
    .then(() => expect.fail('should reject'))
    .catch(err => {
      expect(err.message).to.equal('wow')
    })
  })

  describe('size limit', () => {
    let s3Requests

    beforeEach(() => {
      // never upload to a real S3 bucket from tests
      s3Requests = 0
      nock(/amazonaws\.com/).put(/.*/).reply(200, () => { s3Requests++; return '' }, { ETag: '"test"' })
    })

    afterEach(() => nock.cleanAll())

    it('rejects a stream that sends more than maxBytes, without storing anything', async () => {
      let pushed = 0
      const stream = new Readable({
        read () {
          pushed += 1
          this.push(pushed <= 5 ? Buffer.alloc(100, 'a') : null)
        }
      })

      await upload({ userId: '10', type: 'userBanner', id: '10', stream, maxBytes: 250 })
        .then(() => expect.fail('should reject'))
        .catch(err => {
          expect(err.message).to.equal('Validation error: File is larger than the 0 MB upload limit')
        })
      // the rest of the request body is read and discarded
      await new Promise(resolve => stream.readableEnded ? resolve() : stream.once('end', resolve))
      expect(s3Requests).to.equal(0)
    })

    it('rejects a download whose Content-Length is over maxBytes before reading it', async () => {
      nock('https://example.com').get('/big.mp4').reply(200, 'not really 60 MB', { 'Content-Length': String(60 * 1048576) })

      await upload({ userId: '10', type: 'userBanner', id: '10', url: 'https://example.com/big.mp4', maxBytes: 50 * 1048576 })
        .then(() => expect.fail('should reject'))
        .catch(err => {
          expect(err.message).to.equal('Validation error: File is larger than the 50 MB upload limit')
        })
      expect(s3Requests).to.equal(0)
    })

    it('stores a download within maxBytes', async () => {
      nock('https://example.com').get('/small.txt').reply(200, 'hello world', { 'Content-Length': '11' })

      const result = await upload({ userId: '10', type: 'userBanner', id: '10', url: 'https://example.com/small.txt', maxBytes: 1024 })
      expect(result.type).to.equal('userBanner')
      expect(s3Requests).to.equal(1)
    })
  })

  it('tags a download the remote site refuses as a remote download failure', () => {
    const remote = nock('https://files.example').get('/report.pdf').reply(403, 'Forbidden')

    return upload({
      userId: '10',
      type: 'post',
      id: 'new',
      url: 'https://files.example/report.pdf'
    })
    .then(() => expect.fail('should reject'))
    .catch(err => {
      expect(remote.isDone()).to.equal(true)
      expect(err.message).to.equal('Download failed (403)')
      expect(err.code).to.equal(REMOTE_DOWNLOAD_FAILED)
      expect(err.remoteStatus).to.equal(403)
    })
  })

  it('properly identifies an Open Office document', () => {
    const docxBuffer = Buffer.from(
      '504b03041400080808006f1c934b00000000000000000000000018000000786c2f64726177696e67732f64726177696e6731',
      'hex'
    )
    const result = guessFileType(docxBuffer, 'any.docx')
    expect(result.ext).to.equal('docx')
  })
})

describe('originalFilestackUrl', () => {
  it('strips Filestack processing segments and keeps the handle', () => {
    expect(originalFilestackUrl('https://cdn.filestackcontent.com/rotate=deg:exif/AbCd1234'))
      .to.equal('https://cdn.filestackcontent.com/AbCd1234')
  })

  it('strips an appended filename that contains spaces', () => {
    expect(originalFilestackUrl('https://cdn.filestackcontent.com/AbCd1234/Group 183-2.png'))
      .to.equal('https://cdn.filestackcontent.com/AbCd1234')
  })

  it('leaves a handle-only Filestack URL unchanged', () => {
    expect(originalFilestackUrl('https://cdn.filestackcontent.com/AbCd1234'))
      .to.equal('https://cdn.filestackcontent.com/AbCd1234')
  })

  it('leaves non-Filestack URLs unchanged', () => {
    expect(originalFilestackUrl('https://example.com/photo.jpg'))
      .to.equal('https://example.com/photo.jpg')
  })

  it('builds a PNG conversion URL for SVG downloads', () => {
    expect(filestackPngUrl('https://cdn.filestackcontent.com/AbCd1234/Group 183-2.svg'))
      .to.equal('https://cdn.filestackcontent.com/output=format:png/AbCd1234')
  })
})
