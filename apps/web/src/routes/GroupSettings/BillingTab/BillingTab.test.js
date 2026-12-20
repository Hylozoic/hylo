import React from 'react'
import { useSearchParams } from 'react-router-dom'
import { graphql, HttpResponse } from 'msw'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { act, AllTheProviders, fireEvent, render, screen, waitFor, within } from 'util/testing/reactTestingLibraryExtended'
import BillingTab from './BillingTab'

const group = { id: '1', slug: 'hylo', name: 'Hylo' }

const PLANS = [
  { interval: 'month', unitAmount: 6000, currency: 'usd' },
  { interval: 'year', unitAmount: 60000, currency: 'usd' }
]

const OPEN_STATUSES = ['active', 'trialing', 'past_due', 'unpaid', 'incomplete', 'paused']

const GRACE_ENDS_AT = '2027-03-08T12:00:00.000Z'

// What the server's proBilling resolver returns for a Stripe subscription and/or grant
function billingFor ({ subscription = null, grant = null } = {}) {
  const hasPro = !!(subscription?.active || grant?.active)
  const open = !!subscription && OPEN_STATUSES.includes(subscription.status) && !subscription.endedAt
  const inGrace = !grant?.active && !!subscription?.active && subscription.status === 'past_due'
  const state = inGrace ? 'grace' : hasPro ? 'active' : (subscription || grant) ? 'lapsed' : 'none'
  return {
    hasPro,
    state,
    graceEndsAt: inGrace ? GRACE_ENDS_AT : null,
    canUpgrade: !hasPro && !open,
    canManage: !!subscription,
    needsPaymentUpdate: open && ['past_due', 'unpaid', 'incomplete'].includes(subscription.status),
    subscription,
    grant,
    plans: PLANS
  }
}

const stripeSub = attrs => ({ id: '5', source: 'stripe', status: 'active', active: true, interval: 'month', currentPeriodEnd: '2027-03-01T12:00:00.000Z', cancelAtPeriodEnd: false, endsAt: null, endedAt: null, ...attrs })
const manualGrant = attrs => ({ id: '6', source: 'manual', status: 'active', active: true, interval: null, currentPeriodEnd: null, cancelAtPeriodEnd: false, endsAt: null, endedAt: null, ...attrs })

// Responds to the Billing tab's GraphQL operations; records variables by operation name.
// `billing` may be a function, called on every query, for state that changes.
function mockBillingApi ({ billing = billingFor(), checkout, portal, activate } = {}) {
  const requests = {}
  mockGraphqlServer.use(
    graphql.operation(({ operationName, variables }) => {
      requests[operationName] = (requests[operationName] || []).concat([variables])
      if (operationName === 'HyloProBillingQuery') {
        const proBilling = typeof billing === 'function' ? billing() : billing
        return HttpResponse.json({ data: { group: { id: group.id, proBilling } } })
      }
      if (operationName === 'CreateHyloProCheckoutSession') {
        return checkout ? checkout(variables) : HttpResponse.json({ data: { createHyloProCheckoutSession: { url: 'https://checkout.stripe.com/c/pay/cs_test' } } })
      }
      if (operationName === 'CreateHyloProPortalSession') {
        return portal ? portal(variables) : HttpResponse.json({ data: { createHyloProPortalSession: { url: 'https://billing.stripe.com/p/session/test' } } })
      }
      if (operationName === 'ActivateHyloProCheckoutSession') {
        return activate ? activate(variables) : HttpResponse.json({ data: { activateHyloProCheckoutSession: { success: true, active: true } } })
      }
      return HttpResponse.json({ data: {} })
    })
  )
  return requests
}

// Shows the current query string, to check the checkout params are cleared (useLocation is mocked in Jest)
function LocationProbe () {
  const [searchParams] = useSearchParams()
  return <div data-testid='location'>{searchParams.toString()}</div>
}

function renderTab (initialEntry = '/groups/hylo/settings/billing') {
  return render(<><BillingTab group={group} /><LocationProbe /></>, { wrapper: AllTheProviders({}, [initialEntry]) })
}

describe('BillingTab', () => {
  let originalLocation

  beforeEach(() => {
    // Redirecting to Stripe sets window.location.href, which jsdom can't navigate
    originalLocation = window.location
    delete window.location
    window.location = { ...originalLocation, href: originalLocation.href }
  })

  afterEach(() => {
    window.location = originalLocation
  })

  it('offers monthly and yearly upgrades to a group without Pro, and sends the steward to Checkout', async () => {
    const requests = mockBillingApi()
    renderTab()

    expect(await screen.findByTestId('billing-plan-name')).toHaveTextContent('Free')
    expect(screen.getByTestId('billing-tier-pro-price')).toHaveTextContent('$60/month')
    expect(screen.getByTestId('billing-upgrade-month')).toHaveTextContent('Upgrade monthly')
    expect(screen.queryByTestId('billing-upgrade-year')).not.toBeInTheDocument()
    expect(screen.queryByTestId('billing-manage')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTestId('billing-interval-year'))
    expect(screen.getByTestId('billing-tier-pro-price')).toHaveTextContent('$600/year')
    expect(screen.queryByTestId('billing-upgrade-month')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTestId('billing-upgrade-year'))

    await waitFor(() => expect(window.location.href).toBe('https://checkout.stripe.com/c/pay/cs_test'))
    expect(requests.CreateHyloProCheckoutSession).toEqual([{ groupId: '1', interval: 'year' }])
  })

  it('shows a renewing yearly subscription with a Manage button that opens the portal', async () => {
    const requests = mockBillingApi({ billing: billingFor({ subscription: stripeSub({ interval: 'year' }) }) })
    renderTab()

    expect(await screen.findByTestId('billing-plan-name')).toHaveTextContent('Hylo Pro (yearly)')
    expect(screen.getByTestId('billing-plan-detail')).toHaveTextContent(/^Renews on .*2027/)
    expect(screen.queryByTestId('billing-upgrade-month')).not.toBeInTheDocument()
    // The Pro card shows the price of the interval the group is on
    expect(screen.getByTestId('billing-tier-pro-price')).toHaveTextContent('$600/year')

    fireEvent.click(screen.getByTestId('billing-manage'))

    await waitFor(() => expect(window.location.href).toBe('https://billing.stripe.com/p/session/test'))
    expect(requests.CreateHyloProPortalSession).toEqual([{ groupId: '1' }])
  })

  it('shows when a cancelled subscription ends', async () => {
    mockBillingApi({ billing: billingFor({ subscription: stripeSub({ cancelAtPeriodEnd: true, endsAt: '2027-03-01T12:00:00.000Z' }) }) })
    renderTab()

    expect(await screen.findByTestId('billing-plan-name')).toHaveTextContent('Hylo Pro (monthly)')
    expect(screen.getByTestId('billing-plan-detail')).toHaveTextContent(/^Cancels on .*2027\. Pro features stay on until then\.$/)
    expect(screen.getByTestId('billing-manage')).toBeInTheDocument()
  })

  it('keeps Pro during the grace period after a failed payment, asking for a new card', async () => {
    mockBillingApi({ billing: billingFor({ subscription: stripeSub({ status: 'past_due', active: true }) }) })
    renderTab()

    expect(await screen.findByTestId('billing-plan-name')).toHaveTextContent('Hylo Pro (monthly)')
    expect(screen.getByTestId('billing-payment-failed')).toHaveTextContent('Your last payment failed. Hylo Pro features keep working until March 8, 2027. Update your payment method to keep Hylo Pro.')
    expect(screen.queryByTestId('billing-plan-detail')).not.toBeInTheDocument()
    expect(screen.getByTestId('billing-manage')).toBeInTheDocument()
    expect(screen.queryByTestId('billing-upgrade-month')).not.toBeInTheDocument()
  })

  it('asks for a new card when a payment failed, instead of offering a second subscription', async () => {
    mockBillingApi({ billing: billingFor({ subscription: stripeSub({ status: 'past_due', active: false }) }) })
    renderTab()

    // Past the grace period ('lapsed'): no end date to give
    expect(await screen.findByTestId('billing-payment-failed')).toHaveTextContent('Your last payment failed. Update your payment method to keep Hylo Pro.')
    expect(screen.getByTestId('billing-manage')).toBeInTheDocument()
    expect(screen.queryByTestId('billing-upgrade-month')).not.toBeInTheDocument()
  })

  it('shows a grant from Hylo without Stripe controls', async () => {
    mockBillingApi({ billing: billingFor({ grant: manualGrant() }) })
    renderTab()

    expect(await screen.findByTestId('billing-plan-name')).toHaveTextContent('Hylo Pro (granted by Hylo)')
    expect(screen.getByTestId('billing-plan-detail')).toHaveTextContent('No end date')
    expect(screen.queryByTestId('billing-manage')).not.toBeInTheDocument()
    expect(screen.queryByTestId('billing-upgrade-month')).not.toBeInTheDocument()
  })

  it('names the tier of a Pro Plus grant and marks the Pro Plus card as the current plan', async () => {
    mockBillingApi({ billing: { ...billingFor({ grant: manualGrant() }), tier: 'pro_plus' } })
    renderTab()

    expect(await screen.findByTestId('billing-plan-name')).toHaveTextContent('Hylo Pro Plus (granted by Hylo)')
    const proPlus = screen.getByTestId('billing-tier-pro-plus')
    expect(within(proPlus).getByTestId('billing-current-plan')).toBeInTheDocument()
    expect(within(proPlus).queryByTestId('billing-coming-soon')).not.toBeInTheDocument()
    const pro = screen.getByTestId('billing-tier-pro')
    expect(within(pro).queryByTestId('billing-current-plan')).not.toBeInTheDocument()
    expect(within(pro).queryByTestId('billing-upgrade-month')).not.toBeInTheDocument()
  })

  it('lets a lapsed subscriber upgrade again and still reach their invoices', async () => {
    mockBillingApi({
      billing: billingFor({ subscription: stripeSub({ status: 'canceled', active: false, currentPeriodEnd: '2026-03-01T12:00:00.000Z', cancelAtPeriodEnd: true, endsAt: '2026-03-01T12:00:00.000Z', endedAt: '2026-03-01T12:00:00.000Z' }) })
    })
    renderTab()

    expect(await screen.findByTestId('billing-plan-name')).toHaveTextContent('Free')
    expect(screen.getByTestId('billing-plan-detail')).toHaveTextContent(/^Your Hylo Pro subscription ended on .*2026\.$/)
    expect(screen.getByTestId('billing-upgrade-month')).toBeInTheDocument()
    expect(screen.getByTestId('billing-manage')).toBeInTheDocument()
  })

  it('explains a refunded subscription and lets the group subscribe again', async () => {
    const refunded = stripeSub({ status: 'canceled', active: false, endsAt: null, endedAt: '2026-11-30T12:00:00.000Z' })
    mockBillingApi({ billing: { ...billingFor({ subscription: refunded }), state: 'refunded' } })
    renderTab()

    expect(await screen.findByTestId('billing-refunded')).toHaveTextContent("This group's Hylo Pro subscription was refunded")
    expect(screen.getByTestId('billing-plan-name')).toHaveTextContent('Free')
    expect(screen.queryByTestId('billing-plan-detail')).not.toBeInTheDocument()
    expect(screen.getByTestId('billing-upgrade-month')).toBeInTheDocument()
  })

  it('shows a connection error and stays on the page when Checkout cannot be reached', async () => {
    mockBillingApi({ checkout: () => HttpResponse.error() })
    const startHref = window.location.href
    renderTab()

    fireEvent.click(await screen.findByTestId('billing-upgrade-month'))

    expect(await screen.findByText('Oh no, something went wrong! Check your internet connection and try again')).toBeInTheDocument()
    expect(window.location.href).toBe(startHref)
    expect(screen.getByTestId('billing-upgrade-month')).not.toBeDisabled()
  })

  it("shows the server's message when it refuses to start Checkout", async () => {
    mockBillingApi({
      checkout: () => HttpResponse.json({ errors: [{ message: "You don't have permission to manage this group's billing", path: ['createHyloProCheckoutSession'] }] })
    })
    renderTab()

    fireEvent.click(await screen.findByTestId('billing-upgrade-month'))

    expect(await screen.findByTestId('billing-error')).toHaveTextContent("You don't have permission to manage this group's billing")
  })

  it('explains that the group already subscribed and shows that subscription to manage', async () => {
    let subscribedElsewhere = false
    mockBillingApi({
      billing: () => subscribedElsewhere ? billingFor({ subscription: stripeSub() }) : billingFor(),
      checkout: () => {
        // Another steward's subscription that reached the server after this page loaded
        subscribedElsewhere = true
        return HttpResponse.json({ errors: [{ message: 'This group already has a Hylo Pro subscription.', path: ['createHyloProCheckoutSession'], extensions: { code: 'HYLO_PRO_ALREADY_SUBSCRIBED' } }] })
      }
    })
    renderTab()

    fireEvent.click(await screen.findByTestId('billing-interval-year'))
    fireEvent.click(screen.getByTestId('billing-upgrade-year'))

    expect(await screen.findByTestId('billing-error')).toHaveTextContent('This group already has a Hylo Pro subscription. Use Manage subscription to change it.')
    expect(screen.getByTestId('billing-manage')).toBeInTheDocument()
    expect(screen.queryByTestId('billing-upgrade-year')).not.toBeInTheDocument()
  })

  it('re-enables the buttons when the browser restores the page after Back from Stripe', async () => {
    mockBillingApi()
    renderTab()

    fireEvent.click(await screen.findByTestId('billing-upgrade-month'))
    await waitFor(() => expect(window.location.href).toBe('https://checkout.stripe.com/c/pay/cs_test'))
    expect(screen.getByTestId('billing-upgrade-month')).toBeDisabled()

    const pageshow = new Event('pageshow')
    pageshow.persisted = true
    act(() => { window.dispatchEvent(pageshow) })

    await waitFor(() => expect(screen.getByTestId('billing-upgrade-month')).not.toBeDisabled())
  })

  it('still shows a failing subscription and Manage while a grant from Hylo gives Pro', async () => {
    mockBillingApi({ billing: billingFor({ grant: manualGrant(), subscription: stripeSub({ status: 'past_due', active: false }) }) })
    renderTab()

    expect(await screen.findByTestId('billing-plan-name')).toHaveTextContent('Hylo Pro (granted by Hylo)')
    expect(screen.getByTestId('billing-payment-failed')).toBeInTheDocument()
    expect(screen.getByTestId('billing-manage')).toBeInTheDocument()
    expect(screen.queryByTestId('billing-upgrade-month')).not.toBeInTheDocument()
  })

  it('shows plan prices from the server', async () => {
    mockBillingApi({ billing: { ...billingFor(), plans: [{ interval: 'month', unitAmount: 1250, currency: 'usd' }] } })
    renderTab()

    expect(await screen.findByTestId('billing-tier-pro-price')).toHaveTextContent('$12.50/month')
    expect(screen.getByTestId('billing-upgrade-month')).toBeInTheDocument()
    // Only one plan, so there is no monthly/yearly choice
    expect(screen.queryByTestId('billing-interval-year')).not.toBeInTheDocument()
    expect(screen.queryByTestId('billing-upgrade-year')).not.toBeInTheDocument()
  })

  it('shows the Supporter, Pro, Pro Plus and Custom plans', async () => {
    mockBillingApi()
    renderTab()

    const tiers = await screen.findByTestId('billing-tiers')
    expect(tiers.children.length).toBe(4)
    expect(screen.getByTestId('billing-tier-supporter')).toHaveTextContent('Supporter')
    expect(screen.getByTestId('billing-tier-supporter-price')).toHaveTextContent('Any amount')
    expect(screen.getByTestId('billing-tier-supporter')).toHaveTextContent('Supporter badge')
    expect(screen.getByTestId('billing-tier-pro')).toHaveTextContent('For nonprofits and networks')
    expect(screen.getByTestId('billing-tier-pro')).toHaveTextContent('Set post author as group (group-bot)')
    expect(screen.getByTestId('billing-tier-pro-plus')).toHaveTextContent('Pro Plus')
    expect(screen.getByTestId('billing-tier-pro-plus-price')).toHaveTextContent('Coming soon')
    expect(screen.getByTestId('billing-tier-pro-plus')).toHaveTextContent('Collaborative documents')
    expect(screen.getByTestId('billing-tier-custom-price')).toHaveTextContent('Contact us')
    expect(screen.getByTestId('billing-tier-custom')).toHaveTextContent('Single sign-on')
  })

  it('opens the Support Hylo modal from the Supporter plan', async () => {
    mockBillingApi()
    renderTab()

    expect(screen.queryByTestId('support-hylo-modal')).not.toBeInTheDocument()
    fireEvent.click(await screen.findByTestId('billing-support-hylo'))

    expect(await screen.findByTestId('support-hylo-modal')).toBeInTheDocument()
  })

  it('disables the Pro Plus button and emails us from Custom', async () => {
    mockBillingApi()
    renderTab()

    expect(await screen.findByTestId('billing-coming-soon')).toBeDisabled()
    expect(screen.getByTestId('billing-contact-us')).toHaveAttribute('href', 'mailto:hello@hylo.com')
  })

  it('marks Pro as the current plan instead of offering an upgrade', async () => {
    mockBillingApi({ billing: billingFor({ subscription: stripeSub() }) })
    renderTab()

    const pro = await screen.findByTestId('billing-tier-pro')
    expect(pro).toHaveTextContent('Current plan')
    expect(screen.getByTestId('billing-current-plan')).toBeInTheDocument()
    expect(screen.queryByTestId('billing-upgrade-month')).not.toBeInTheDocument()
    expect(screen.queryByTestId('billing-interval-year')).not.toBeInTheDocument()
    expect(screen.getByTestId('billing-manage')).toBeInTheDocument()
  })

  it('tells the steward when they cancel Checkout', async () => {
    mockBillingApi()
    renderTab('/groups/hylo/settings/billing?checkout=canceled')

    expect(await screen.findByTestId('billing-checkout-canceled')).toHaveTextContent('Checkout was canceled. You have not been charged.')
    // The params are cleared once handled, but the message stays
    await waitFor(() => expect(screen.getByTestId('location')).toBeEmptyDOMElement())
    expect(screen.getByTestId('billing-checkout-canceled')).toBeInTheDocument()
  })

  it('activates the subscription from the Checkout session on return, without waiting for the webhook', async () => {
    let activated = false
    const requests = mockBillingApi({
      billing: () => activated ? billingFor({ subscription: stripeSub() }) : billingFor(),
      activate: () => {
        activated = true
        return HttpResponse.json({ data: { activateHyloProCheckoutSession: { success: true, active: true } } })
      }
    })
    renderTab('/groups/hylo/settings/billing?checkout=success&session_id=cs_test_123')

    expect(await screen.findByText('Thanks for upgrading to Hylo Pro!')).toBeInTheDocument()
    expect(requests.ActivateHyloProCheckoutSession).toEqual([{ groupId: '1', sessionId: 'cs_test_123' }])
    expect(screen.getByTestId('billing-plan-name')).toHaveTextContent('Hylo Pro (monthly)')
    // checkout and session_id are removed from the URL so a refresh doesn't replay this
    await waitFor(() => expect(screen.getByTestId('location')).toBeEmptyDOMElement())
    expect(screen.getByText('Thanks for upgrading to Hylo Pro!')).toBeInTheDocument()
    expect(requests.ActivateHyloProCheckoutSession.length).toEqual(1)
  })

  it('does not offer a second subscription while waiting for the new one after Checkout', async () => {
    jest.useFakeTimers()
    try {
      let active = false
      mockBillingApi({
        billing: () => active ? billingFor({ subscription: stripeSub() }) : billingFor(),
        // The payment is still processing, so activation finds no subscription yet
        activate: () => HttpResponse.json({ data: { activateHyloProCheckoutSession: { success: true, active: false } } })
      })
      renderTab('/groups/hylo/settings/billing?checkout=success&session_id=cs_test_123')

      expect(await screen.findByTestId('billing-checkout-success')).toHaveTextContent('will appear here in a moment')
      expect(screen.getByTestId('billing-plan-name')).toHaveTextContent('Free')
      expect(screen.queryByTestId('billing-upgrade-month')).not.toBeInTheDocument()
      expect(screen.queryByTestId('billing-upgrade-year')).not.toBeInTheDocument()
      // Still polling, so the params stay
      expect(screen.getByTestId('location')).toHaveTextContent('checkout=success&session_id=cs_test_123')

      // The webhook lands; polling picks it up
      active = true
      jest.advanceTimersByTime(2000)

      expect(await screen.findByText('Thanks for upgrading to Hylo Pro!')).toBeInTheDocument()
      expect(screen.getByTestId('billing-plan-name')).toHaveTextContent('Hylo Pro (monthly)')
      expect(screen.queryByTestId('billing-upgrade-month')).not.toBeInTheDocument()
      await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('checkout='))
    } finally {
      jest.useRealTimers()
    }
  })

  describe("formats dates and prices from the user's Hylo locale setting", () => {
    // A lapsed subscription shows both a date and the upgrade prices
    function renderLapsed () {
      mockBillingApi({
        billing: {
          ...billingFor({ subscription: stripeSub({ status: 'canceled', active: false, cancelAtPeriodEnd: true, endsAt: '2027-03-01T12:00:00.000Z', endedAt: '2027-03-01T12:00:00.000Z' }) }),
          plans: [{ interval: 'month', unitAmount: 1250, currency: 'usd' }]
        }
      })
      renderTab()
    }

    // Intl output can contain no-break spaces
    const text = el => el.textContent.replace(/\s/g, ' ')

    afterEach(() => {
      window.localStorage.removeItem('hylo-i18n-lng')
      jest.restoreAllMocks()
    })

    it('puts the month first for en-US', async () => {
      window.localStorage.setItem('hylo-i18n-lng', 'en-US')
      renderLapsed()

      expect(text(await screen.findByTestId('billing-plan-detail'))).toBe('Your Hylo Pro subscription ended on March 1, 2027.')
      expect(text(screen.getByTestId('billing-tier-pro-price'))).toContain('$12.50/month')
    })

    it('puts the day first for en-GB', async () => {
      window.localStorage.setItem('hylo-i18n-lng', 'en-GB')
      renderLapsed()

      expect(text(await screen.findByTestId('billing-plan-detail'))).toBe('Your Hylo Pro subscription ended on 1 March 2027.')
      expect(text(screen.getByTestId('billing-tier-pro-price'))).toContain('US$12.50/month')
    })

    it('uses the German format for de', async () => {
      window.localStorage.setItem('hylo-i18n-lng', 'de-DE')
      renderLapsed()

      expect(text(await screen.findByTestId('billing-plan-detail'))).toContain('1. März 2027')
      expect(text(screen.getByTestId('billing-tier-pro-price'))).toContain('12,50 $')
    })

    it('ignores the browser language', async () => {
      window.localStorage.setItem('hylo-i18n-lng', 'en-US')
      jest.spyOn(window.navigator, 'languages', 'get').mockReturnValue(['en-AU'])
      jest.spyOn(window.navigator, 'language', 'get').mockReturnValue('en-AU')
      renderLapsed()

      expect(text(await screen.findByTestId('billing-plan-detail'))).toBe('Your Hylo Pro subscription ended on March 1, 2027.')
    })
  })
})
