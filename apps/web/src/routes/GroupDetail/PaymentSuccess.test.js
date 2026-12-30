import React from 'react'
import { graphql, HttpResponse } from 'msw'
import errorReporter from 'client/errorReporter'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { act, AllTheProviders, fireEvent, render, screen, waitFor } from 'util/testing/reactTestingLibraryExtended'
import PaymentSuccess from './PaymentSuccess'

const mockNavigate = jest.fn()

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
  useParams: () => ({ groupSlug: 'garden' })
}))

const PAGE = '/groups/garden/payment/success'
const PAID_PAGE = `${PAGE}?session_id=cs_test_1&offering_id=2`

const granted = (message = 'Access granted') => () =>
  HttpResponse.json({ data: { fulfillStripeCheckoutSession: { success: true, message } } })
const refused = (message, code) => () =>
  HttpResponse.json({ data: { fulfillStripeCheckoutSession: null }, errors: [{ message, extensions: { code } }] })

const realSetTimeout = global.setTimeout
let fulfillCalls, redirectTimers

/** Answers each fulfilment call with the next response, then keeps repeating the last one */
function answerFulfillment (...responses) {
  mockGraphqlServer.use(graphql.operation(async ({ query, variables }) => {
    if (!query.includes('fulfillStripeCheckoutSession')) return HttpResponse.json({ data: { me: null } })
    fulfillCalls.push(variables)
    return responses[Math.min(fulfillCalls.length, responses.length) - 1]()
  }))
}

const renderPage = (url = PAID_PAGE) => render(<PaymentSuccess />, null, AllTheProviders({}, [url]))

function expectNoAccessClaim () {
  expect(screen.queryByText(/has been granted/)).not.toBeInTheDocument()
  expect(screen.queryByText('Payment Successful!')).not.toBeInTheDocument()
  expect(redirectTimers).toHaveLength(0)
  expect(mockNavigate).not.toHaveBeenCalled()
}

describe('PaymentSuccess', () => {
  beforeEach(() => {
    fulfillCalls = []
    mockNavigate.mockClear()
    // Not a jest spy: Testing Library would take it for fake timers
    redirectTimers = []
    global.setTimeout = (callback, delay, ...args) => {
      if (delay === 5000) redirectTimers.push(callback)
      return realSetTimeout(callback, delay, ...args)
    }
    jest.spyOn(errorReporter, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    global.setTimeout = realSetTimeout
    jest.restoreAllMocks()
  })

  it.each(['Access granted', 'Access already granted'])('says access was granted and redirects: %s', async message => {
    answerFulfillment(granted(message))
    renderPage()

    expect(await screen.findByText('Thank you for your purchase. Your access to this group has been granted.')).toBeInTheDocument()
    expect(fulfillCalls).toEqual([{ sessionId: 'cs_test_1', offeringId: '2' }])
    expect(errorReporter.error).not.toHaveBeenCalled()

    expect(redirectTimers).toHaveLength(1)
    act(() => redirectTimers[0]())
    expect(mockNavigate).toHaveBeenCalledWith('/groups/garden')
  })

  it('makes no claim about the payment while it is checking', async () => {
    let answer
    answerFulfillment(() => new Promise(resolve => { answer = () => resolve(granted()()) }))
    renderPage()

    expect(screen.getByText('Checking your purchase')).toBeInTheDocument()
    await waitFor(() => expect(fulfillCalls).toHaveLength(1))
    expectNoAccessClaim()

    answer()
    expect(await screen.findByText('Payment Successful!')).toBeInTheDocument()
  })

  it.each([
    ['a network error', () => HttpResponse.error(), 'Payment received'],
    ['a server error', () => new HttpResponse('Down', { status: 503 }), 'Payment received'],
    ['a GraphQL error', refused('Could not grant access: not_joined'), 'Payment received'],
    ['success: false', () => HttpResponse.json({ data: { fulfillStripeCheckoutSession: { success: false } } }), 'Payment received'],
    ['an empty result', () => HttpResponse.json({ data: { fulfillStripeCheckoutSession: null } }), 'Payment received'],
    ['an unpaid session', refused('Payment is not complete yet', 'CHECKOUT_NOT_PAID'), 'Payment not confirmed yet'],
    ["someone else's session", refused('Not yours', 'CHECKOUT_SESSION_NOT_YOURS'), 'This purchase was made with another account']
  ])('does not claim access or redirect after %s', async (_, response, title) => {
    answerFulfillment(response)
    renderPage()

    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
    expect(screen.getByRole('link', { name: 'My Transactions' })).toHaveAttribute('href', '/my/transactions')
    expectNoAccessClaim()

    expect(errorReporter.error).toHaveBeenCalledTimes(1)
    const [error, context, options] = errorReporter.error.mock.calls[0]
    expect(error.message).toMatch(/^Access not granted after checkout: /)
    expect(context).toEqual({ checkoutSessionId: 'cs_test_1' })
    expect(options).toEqual({ withoutUser: true })
  })

  it('without a session id, asks for nothing and does not say the payment was received', async () => {
    answerFulfillment(granted())
    renderPage(PAGE)

    expect(screen.getByRole('heading', { name: "We couldn't find your purchase" })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'My Transactions' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    expect(screen.queryByText('Payment received')).not.toBeInTheDocument()
    expectNoAccessClaim()
    expect(fulfillCalls).toHaveLength(0)
  })

  it('shows success when trying again works', async () => {
    answerFulfillment(refused('Stripe is down'), granted())
    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))

    expect(await screen.findByText(/has been granted/)).toBeInTheDocument()
    expect(fulfillCalls).toEqual([
      { sessionId: 'cs_test_1', offeringId: '2' },
      { sessionId: 'cs_test_1', offeringId: '2' }
    ])
    expect(redirectTimers).toHaveLength(1)
  })

  it('can be tried again after trying again fails', async () => {
    answerFulfillment(refused('Stripe is down'))
    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(screen.getByRole('button', { name: 'Try again' })).toBeDisabled()

    await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled())
    expect(fulfillCalls).toHaveLength(2)
    expect(errorReporter.error).toHaveBeenCalledTimes(2)
    expectNoAccessClaim()
  })

  it('sends one call when Try again is clicked twice quickly', async () => {
    answerFulfillment(refused('Stripe is down'))
    renderPage()

    const button = await screen.findByRole('button', { name: 'Try again' })
    act(() => {
      button.click()
      button.click()
    })
    fireEvent.click(button)

    await waitFor(() => expect(button).toBeEnabled())
    expect(fulfillCalls).toHaveLength(2)
  })

  it('does not claim access was granted to a blocked buyer', async () => {
    answerFulfillment(() => HttpResponse.json({
      data: { fulfillStripeCheckoutSession: null },
      errors: [{ message: 'x', extensions: { code: 'BLOCKED_FROM_GROUP', refundNeeded: true } }]
    }))
    renderPage()

    expect(await screen.findByText("You can't join this group.")).toBeInTheDocument()
    expect(screen.getByText(/administrators have been asked to refund you/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    expectNoAccessClaim()
  })
})
