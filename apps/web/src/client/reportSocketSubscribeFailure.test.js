import errorReporter from 'client/errorReporter'
import reportSocketSubscribeFailure, {
  isSocketDisconnect,
  shouldReportSubscribeFailure
} from './reportSocketSubscribeFailure'

jest.mock('client/errorReporter', () => ({
  __esModule: true,
  default: { error: jest.fn() }
}))

// What sails.io.js passes to in-flight callbacks when the socket drops
const disconnectError = () => new Error('The socket disconnected before the request completed.')

beforeEach(() => errorReporter.error.mockClear())

describe('shouldReportSubscribeFailure', () => {
  it('ignores success and disconnects', () => {
    expect(shouldReportSubscribeFailure({})).toBe(false)
    expect(isSocketDisconnect(disconnectError())).toBe(true)
    expect(shouldReportSubscribeFailure(disconnectError())).toBe(false)
  })

  it('reports other failures', () => {
    expect(shouldReportSubscribeFailure('Unauthorized')).toBe(true)
    expect(shouldReportSubscribeFailure(undefined)).toBe(true)
    expect(shouldReportSubscribeFailure(new Error('Something else'))).toBe(true)
  })
})

describe('reportSocketSubscribeFailure', () => {
  it('does not report a disconnect', () => {
    reportSocketSubscribeFailure('SocketListener', disconnectError(), { body: null, statusCode: 0, headers: {} })
    expect(errorReporter.error).not.toHaveBeenCalled()
  })

  it('reports an unexpected failure with its status code', () => {
    reportSocketSubscribeFailure('SocketSubscriber(group)', 'Forbidden', { statusCode: 403 })
    expect(errorReporter.error).toHaveBeenCalledWith(
      'Failed to connect SocketSubscriber(group): Forbidden (status 403)',
      { statusCode: 403, body: 'Forbidden' }
    )
  })

  it('reports an empty response with its status code', () => {
    reportSocketSubscribeFailure('SocketListener', undefined, { statusCode: 500 })
    expect(errorReporter.error).toHaveBeenCalledWith(
      'Failed to connect SocketListener: undefined (status 500)',
      { statusCode: 500, body: undefined }
    )
  })
})
