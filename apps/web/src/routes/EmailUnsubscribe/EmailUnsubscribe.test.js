import React from 'react'
import { useLocation } from 'react-router-dom'
import orm from 'store/models'
import { AllTheProviders, fireEvent, render, screen } from 'util/testing/reactTestingLibraryExtended'
import EmailUnsubscribe from './EmailUnsubscribe'

const DESCRIBE_PATH = '/noo/email/unsubscribe/describe'
const UNSUBSCRIBE_PATH = '/noo/email/unsubscribe'

const mockApiCalls = []
// By API path: the response, or an Error to reject with, like fetchJSON does for non-200 responses
let mockResponses

jest.mock('store/middleware/apiMiddleware', () => () => () => next => action => {
  if (!action.payload?.api) return next(action)
  const { path } = action.payload.api
  mockApiCalls.push(action.payload.api)
  const response = mockResponses[path]
  return response instanceof Error ? Promise.reject(response) : Promise.resolve({ ...action, payload: response })
})

function apiError (status) {
  const error = new Error('failed')
  error.response = { status }
  return error
}

function renderPage (hash = '#token=abc.def') {
  useLocation.mockReturnValue({ pathname: '/email/unsubscribe', search: '', hash })
  const reduxState = { orm: orm.mutableSession(orm.getEmptyState()).state }
  return render(<EmailUnsubscribe />, { wrapper: AllTheProviders(reduxState) })
}

const unsubscribeCalls = () => mockApiCalls.filter(call => call.path === UNSUBSCRIBE_PATH)

describe('EmailUnsubscribe', () => {
  beforeEach(() => {
    mockApiCalls.length = 0
    mockResponses = {
      [DESCRIBE_PATH]: { kind: 'group_digest', groupName: 'Gardeners', frequency: null },
      [UNSUBSCRIBE_PATH]: { success: true }
    }
  })

  it('asks first, and unsubscribes only when the button is pressed', async () => {
    renderPage()
    expect(await screen.findByText('You will stop getting email digests and chat emails from Gardeners.')).toBeInTheDocument()
    expect(mockApiCalls).toEqual([{ path: DESCRIBE_PATH, method: 'POST', params: { token: 'abc.def' } }])

    fireEvent.click(screen.getByRole('button', { name: 'Unsubscribe' }))
    expect(await screen.findByText('You are unsubscribed')).toBeInTheDocument()
    expect(unsubscribeCalls()).toEqual([{ path: UNSUBSCRIBE_PATH, method: 'POST', params: { token: 'abc.def' } }])
    expect(screen.queryByRole('button', { name: 'Unsubscribe' })).not.toBeInTheDocument()
  })

  it('says that every group on the frequency is set to Never', async () => {
    mockResponses[DESCRIBE_PATH] = { kind: 'combined_digest', groupName: null, frequency: 'weekly' }
    renderPage()
    expect(await screen.findByText('You will stop getting the weekly digest. This sets every group you get it for to Never.')).toBeInTheDocument()
  })

  it('links to the settings when the email has no single switch', async () => {
    mockResponses[DESCRIBE_PATH] = { kind: 'other', groupName: null, frequency: null }
    renderPage()
    expect(await screen.findByText('Choose which emails you get')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Unsubscribe' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Log in to change your notification settings' }))
      .toHaveAttribute('href', '/login?returnToUrl=%2Fmy%2Fnotifications')
  })

  it('says when the link is expired or invalid, before or after pressing the button', async () => {
    mockResponses[UNSUBSCRIBE_PATH] = apiError(400)
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Unsubscribe' }))
    expect(await screen.findByText('This link has expired or is no longer valid.')).toBeInTheDocument()
  })

  it('treats a link without a token as invalid', () => {
    renderPage('')
    expect(screen.getByText('This link has expired or is no longer valid.')).toBeInTheDocument()
    expect(mockApiCalls).toEqual([])
  })

  it('does not call the link invalid when the server fails', async () => {
    mockResponses[DESCRIBE_PATH] = apiError(500)
    renderPage()
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument()
  })
})
