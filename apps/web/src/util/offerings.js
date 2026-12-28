/**
 * Utility functions for working with Stripe offerings
 */

import { isSandboxMode } from 'sandbox/isSandbox'

/**
 * Creates a Stripe checkout session for an offering
 *
 * @param {Object} params - Parameters for checkout
 * @param {string|number} params.groupId - The group ID
 * @param {string|number} params.offeringId - The offering ID
 * @param {number} [params.quantity=1] - Quantity to purchase
 * @param {string} params.successUrl - URL to redirect to after successful payment
 * @param {string} params.cancelUrl - URL to redirect to after cancelled payment
 * @param {Object} [params.metadata={}] - Additional metadata to pass to Stripe
 * @returns {Promise<Object>} Promise that resolves to checkout session data with url
 */
export async function createStripeCheckoutSession ({
  groupId,
  offeringId,
  quantity = 1,
  successUrl,
  cancelUrl,
  metadata = {}
}) {
  if (isSandboxMode()) {
    throw new Error('Not available in the demo')
  }

  const mutation = `
    mutation ($groupId: ID!, $offeringId: ID!, $quantity: Int, $successUrl: String!, $cancelUrl: String!, $metadata: JSON) {
      createStripeCheckoutSession(
        groupId: $groupId
        offeringId: $offeringId
        quantity: $quantity
        successUrl: $successUrl
        cancelUrl: $cancelUrl
        metadata: $metadata
      ) {
        sessionId
        url
        success
      }
    }
  `

  const response = await fetch('/noo/graphql', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    credentials: 'include',
    body: JSON.stringify({
      query: mutation,
      variables: {
        groupId,
        offeringId,
        quantity,
        successUrl,
        cancelUrl,
        metadata: {
          offeringId,
          groupId,
          ...metadata
        }
      }
    })
  })

  const result = await response.json()

  if (result.errors) {
    const { message, extensions } = result.errors[0]
    throw Object.assign(new Error(message), { extensions })
  }

  const checkoutData = result.data?.createStripeCheckoutSession

  if (!checkoutData?.url) {
    throw new Error('No checkout URL returned')
  }

  return checkoutData
}
