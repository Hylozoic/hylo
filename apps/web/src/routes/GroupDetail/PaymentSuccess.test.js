import React from 'react'
import { graphql, HttpResponse } from 'msw'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { AllTheProviders, render, screen } from 'util/testing/reactTestingLibraryExtended'
import PaymentSuccess from './PaymentSuccess'

describe('PaymentSuccess', () => {
  it('does not claim access was granted to a blocked buyer', async () => {
    mockGraphqlServer.use(graphql.operation(() => HttpResponse.json({
      data: { fulfillStripeCheckoutSession: null },
      errors: [{ message: 'x', extensions: { code: 'BLOCKED_FROM_GROUP', refundNeeded: true } }]
    })))
    render(<PaymentSuccess />, null, AllTheProviders({}, ['/groups/garden/payment/success?session_id=cs_1&offering_id=2']))

    expect(await screen.findByText("You can't join this group.")).toBeInTheDocument()
    expect(screen.getByText(/administrators have been asked to refund you/)).toBeInTheDocument()
    expect(screen.queryByText(/has been granted/)).not.toBeInTheDocument()
  })
})
