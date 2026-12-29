import errorReporter from 'client/errorReporter'
import errorReporterMiddleware, {
  describeActionError,
  safeStringify
} from './errorReporterMiddleware'

jest.mock('client/errorReporter', () => ({
  __esModule: true,
  default: { error: jest.fn() },
  addBreadcrumb: jest.fn(),
  SENTRY_DEBUG: false
}))

describe('describeActionError', () => {
  it('includes GraphQL message and path from Error-shaped payloads', () => {
    const payload = Object.assign(new Error('Unexpected error.'), {
      path: ['me', 'messageThreads'],
      locations: [{ line: 2, column: 3 }]
    })

    expect(describeActionError('FETCH_THREADS', payload)).toEqual(
      'action error for FETCH_THREADS: Unexpected error. | path: me.messageThreads'
    )
  })

  it('includes HTTP response body without duplicating matching Error.message', () => {
    const body = '{"errors":[{"message":"Unexpected error.","extensions":{}}]}'
    const payload = new Error(body)
    payload.response = { status: 500, body }

    expect(describeActionError('FETCH_THREADS', payload)).toEqual(
      `action error for FETCH_THREADS: ${body}`
    )
  })

  it('falls back to type-only when payload has no useful detail', () => {
    expect(describeActionError('FETCH_GROUP_DETAILS', {})).toEqual(
      'action error for FETCH_GROUP_DETAILS'
    )
  })
})

describe('safeStringify', () => {
  it('keeps Error message/name and enumerable GraphQL fields', () => {
    const err = Object.assign(new Error('Unexpected error.'), {
      path: ['group'],
      locations: [{ line: 1, column: 1 }]
    })
    const parsed = JSON.parse(safeStringify({ error: true, payload: err, type: 'FETCH_GROUP_DETAILS' }))

    expect(parsed.payload.message).toEqual('Unexpected error.')
    expect(parsed.payload.name).toEqual('Error')
    expect(parsed.payload.path).toEqual(['group'])
    expect(parsed.payload.locations).toEqual([{ line: 1, column: 1 }])
  })
})

describe('errorReporterMiddleware', () => {
  beforeEach(() => {
    errorReporter.error.mockClear()
  })

  it('reports a diagnosable message for GraphQL action errors', () => {
    const next = jest.fn(action => action)
    const payload = Object.assign(new Error('Unexpected error.'), {
      path: ['group']
    })
    const action = { error: true, type: 'FETCH_GROUP_DETAILS', payload }

    errorReporterMiddleware({})(next)(action)

    expect(errorReporter.error).toHaveBeenCalledWith(
      'action error for FETCH_GROUP_DETAILS: Unexpected error. | path: group',
      expect.objectContaining({
        action: expect.objectContaining({
          type: 'FETCH_GROUP_DETAILS',
          payload: expect.objectContaining({
            message: 'Unexpected error.',
            path: ['group']
          })
        })
      })
    )
    expect(next).toHaveBeenCalledWith(action)
  })

  it('does not report browser fetch failures that never got an HTTP response', () => {
    const next = jest.fn(action => action)
    const action = {
      error: true,
      type: 'FETCH_VIEW_PINNED_POSTS',
      payload: new TypeError('Failed to fetch')
    }

    errorReporterMiddleware({})(next)(action)

    expect(errorReporter.error).not.toHaveBeenCalled()
    expect(next).toHaveBeenCalledWith(action)
  })

  it('does not report an upload the remote site refused to let us download', () => {
    const next = jest.fn(action => action)
    const body = JSON.stringify({ error: 'Download failed (403)', code: 'REMOTE_DOWNLOAD_FAILED' })
    const payload = new Error(body)
    payload.response = { status: 422, body }
    const action = { error: true, type: 'UPLOAD_ATTACHMENT', payload }

    errorReporterMiddleware({})(next)(action)

    expect(errorReporter.error).not.toHaveBeenCalled()
    expect(next).toHaveBeenCalledWith(action)
  })

  it('does not report a role-gated space join rejection', () => {
    const next = jest.fn(action => action)
    const payload = Object.assign(new Error('You do not have the required role to join this space'), {
      path: ['joinGroup']
    })
    const action = { error: true, type: 'GroupDetail/JOIN_GROUP', payload }

    errorReporterMiddleware({})(next)(action)

    expect(errorReporter.error).not.toHaveBeenCalled()
    expect(next).toHaveBeenCalledWith(action)
  })

  it('still reports fetch errors that include an HTTP response', () => {
    const next = jest.fn(action => action)
    const payload = new TypeError('Failed to fetch')
    payload.response = { status: 502, body: 'bad gateway' }
    const action = { error: true, type: 'FETCH_VIEW_PINNED_POSTS', payload }

    errorReporterMiddleware({})(next)(action)

    expect(errorReporter.error).toHaveBeenCalled()
  })
})
