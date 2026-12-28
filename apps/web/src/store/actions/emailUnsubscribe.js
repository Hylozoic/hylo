import { DESCRIBE_EMAIL_UNSUBSCRIBE, EMAIL_UNSUBSCRIBE } from 'store/constants'

// The token is sent in the body because request URLs end up in logs
const post = (type, path, token) => ({
  type,
  payload: {
    api: { path, method: 'POST', params: { token } }
  }
})

/** What the emailed link would switch off. Changes nothing. */
export const describeEmailUnsubscribe = token =>
  post(DESCRIBE_EMAIL_UNSUBSCRIBE, '/noo/email/unsubscribe/describe', token)

export const emailUnsubscribe = token =>
  post(EMAIL_UNSUBSCRIBE, '/noo/email/unsubscribe', token)
