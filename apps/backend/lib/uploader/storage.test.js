import { makePath } from './storage'
import mockRequire from 'mock-require'

describe('Uploader.storage.makePath', () => {
  let tmpEnvVar

  beforeEach(() => {
    tmpEnvVar = process.env.UPLOADER_PATH_PREFIX
    process.env.UPLOADER_PATH_PREFIX = 'all-the-things'
  })

  afterEach(() => {
    process.env.UPLOADER_PATH_PREFIX = tmpEnvVar
  })

  it('stores a file based on the user who uploaded it', () => {
    const fileType = {ext: 'png', mime: 'image/png'}
    expect(makePath('communityAvatar', 17, {userId: 41, fileType}))
    .to.match(/all-the-things\/user\/41\/communityAvatar\/17\/\d{13}_\d{4}\.png/)
  })

  it('uses a unique suffix when a filename is present', () => {
    const result = makePath('post', 17, { userId: 41, filename: 'http://wow.com/foo.pdf?bar=1' })
    expect(result).to.match(/all-the-things\/user\/41\/post\/17\/foo_\d+_[a-z0-9]+\.pdf/)
  })

  it('uses default values with a unique suffix', () => {
    const result = makePath('post', null, { filename: 'foo.pdf' })
    expect(result).to.match(/all-the-things\/user\/system\/post\/new\/foo_\d+_[a-z0-9]+\.pdf/)
  })

  it('does not uniquify avatar uploads so they can be replaced', () => {
    expect(makePath('userAvatar', 41, { userId: 41, filename: 'avatar.jpg' }))
      .to.equal('all-the-things/user/41/userAvatar/41/avatar.jpg')
  })

  it('uniquifies comment uploads with the same filename', () => {
    const first = makePath('comment', 'new', { userId: 41, filename: 'report.pdf' })
    const second = makePath('comment', 'new', { userId: 41, filename: 'report.pdf' })
    expect(first).to.match(/report_\d+_[a-z0-9]+\.pdf/)
    expect(second).to.match(/report_\d+_[a-z0-9]+\.pdf/)
    expect(first).not.to.equal(second)
  })
})

describe('Uploader.storage.createS3StorageStream', () => {
  let storage, listener

  before(() => {
    mockRequire('aws-sdk', {S3: mockS3})
    storage = mockRequire.reRequire('./storage')
    mockRequire.reRequire('aws-sdk')
  })

  after(() => mockRequire.stopAll())

  it('allows listening for a "progress" event', () => {
    const stream = storage.createS3StorageStream('comment', 1, {})
    stream.on('progress', listener)
    expect(stream.upload.isMock).to.be.true
    expect(stream.upload.on).to.have.been.called
    .with('httpUploadProgress', listener)
  })
})

class mockS3 {
  upload () {
    return {
      isMock: true,
      on: spy()
    }
  }
}

describe('Uploader.storage.deleteS3Objects', () => {
  const env = { AWS_ACCESS_KEY_ID: 'a', AWS_SECRET_ACCESS_KEY: 'b', AWS_S3_BUCKET: 'bucket', UPLOADER_PATH_PREFIX: 'evo-uploads' }
  let storage, calls, response, originalEnv

  before(() => {
    originalEnv = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]))
    Object.assign(process.env, env)
    mockRequire('aws-sdk', {
      S3: function () {
        this.deleteObjects = params => ({
          promise: async () => {
            calls.push(params)
            return response
          }
        })
      }
    })
    storage = mockRequire.reRequire('./storage')
  })

  after(() => {
    mockRequire.stopAll()
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  beforeEach(() => {
    calls = []
    response = {}
  })

  it('deletes only our own files, at most 1000 per request', async () => {
    const urls = Array.from({ length: 1001 }, (_, i) => `https://s3.com/evo-uploads/user/${i}.png`)
    await storage.deleteS3Objects([null, undefined, 'https://gravatar.com/x', ...urls])
    expect(calls.map(call => call.Delete.Objects.length)).to.deep.equal([1000, 1])
    expect(calls[0].Bucket).to.equal('bucket')
    expect(calls[0].Delete.Objects[0]).to.deep.equal({ Key: 'evo-uploads/user/0.png' })
  })

  it('asks S3 nothing when there are no files', async () => {
    await storage.deleteS3Objects([null, 'https://gravatar.com/x'])
    expect(calls).to.be.empty
  })

  it('rejects when S3 reports a file it could not delete', async () => {
    response = { Errors: [{ Key: 'evo-uploads/secret.png', Code: 'AccessDenied' }] }
    const error = await storage.deleteS3Objects(['https://s3.com/evo-uploads/secret.png']).then(() => null, err => err)
    expect(error.code).to.equal('AccessDenied')
    expect(error.message).not.to.include('secret')
  })
})
