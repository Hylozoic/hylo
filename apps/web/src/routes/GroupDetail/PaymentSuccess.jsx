import React, { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useDispatch } from 'react-redux'
import Button from 'components/ui/button'
import { AlertTriangle, CheckCircle, Clock, Loader2 } from 'lucide-react'
import { groupUrl, spaceUrl } from '@hylo/navigation'
import errorReporter from 'client/errorReporter'
import { blockedMessage } from 'util/joinErrors'
import fetchForCurrentUser from 'store/actions/fetchForCurrentUser'
import fulfillStripeCheckoutSession from 'store/actions/fulfillStripeCheckoutSession'

const PAYMENT_SUCCESS_REDIRECT_MS = 5000

const CHECKING = 'checking'
const GRANTED = 'granted'
const BEING_SET_UP = 'being-set-up'
const NOT_PAID = 'not-paid'
const OTHER_ACCOUNT = 'other-account'
const NO_SESSION = 'no-session'
const BLOCKED = 'blocked'

/** Codes the server sends when we can't say the payment was received */
const STATUS_BY_ERROR_CODE = {
  CHECKOUT_NOT_PAID: NOT_PAID,
  CHECKOUT_SESSION_NOT_YOURS: OTHER_ACCOUNT
}

/** What to tell the buyer while they don't have access */
function noAccessText (status, t) {
  switch (status) {
    case NOT_PAID:
      return {
        title: t('Payment not confirmed yet'),
        body: t("Your payment hasn't been confirmed, so you don't have access yet. Some payment methods take a few days. Once your payment is confirmed, come back to this page and try again.")
      }
    case OTHER_ACCOUNT:
      return {
        title: t('This purchase was made with another account'),
        body: t('Log in to the Hylo account you used to pay, then open this page again.')
      }
    case NO_SESSION:
      return {
        title: t("We couldn't find your purchase"),
        body: t("This page's link is missing the purchase details. If you just paid, check My Transactions.")
      }
    default:
      return {
        title: t('Payment received'),
        body: t("We received your payment and your access is being set up. If you're still not in after a minute, try again.")
      }
  }
}

/**
 * Where Stripe Checkout sends the buyer after paying.
 *
 * Asks the server to grant access, which is safe to repeat and never charges.
 * Only an explicit success says access was granted and redirects to the group or space.
 */
export default function PaymentSuccess () {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const dispatch = useDispatch()
  const { groupSlug } = useParams()
  const [searchParams] = useSearchParams()
  const [redirecting, setRedirecting] = useState(false)
  const [attempt, setAttempt] = useState(1)
  const [result, setResult] = useState(null)

  const sessionId = searchParams.get('session_id')
  const offeringId = searchParams.get('offering_id')
  const spaceSlug = searchParams.get('spaceSlug')
  const isSpacePurchase = Boolean(spaceSlug)

  const checkedStatus = result?.sessionId === sessionId ? result.status : CHECKING
  const status = sessionId ? checkedStatus : NO_SESSION
  const retrying = result?.attempt !== attempt

  const destination = useMemo(() => {
    if (groupSlug && spaceSlug) return spaceUrl(groupSlug, spaceSlug)
    if (groupSlug) return groupUrl(groupSlug)
    return '/'
  }, [groupSlug, spaceSlug])

  useEffect(() => {
    if (!sessionId) return undefined
    let cancelled = false

    async function fulfillAccess () {
      let outcome = GRANTED
      let blocked = null
      try {
        const response = await dispatch(fulfillStripeCheckoutSession(sessionId, offeringId))
        if (response?.payload?.getData?.()?.success !== true) {
          throw new Error('the server did not confirm it')
        }
      } catch (error) {
        const message = blockedMessage(error, t)
        if (message) {
          outcome = BLOCKED
          blocked = { message, refundNeeded: error.extensions.refundNeeded }
        } else {
          outcome = STATUS_BY_ERROR_CODE[error?.extensions?.code] || BEING_SET_UP
          errorReporter.error(
            new Error(`Access not granted after checkout: ${error?.message}`),
            { checkoutSessionId: sessionId },
            { withoutUser: true }
          )
        }
      }
      if (outcome === GRANTED) {
        try {
          await dispatch(fetchForCurrentUser())
        } catch (error) {
          // Access was still granted. The group page loads its own data.
          console.error('Error refreshing the current user after checkout:', error)
        }
      }
      if (!cancelled) setResult({ sessionId, attempt, status: outcome, blocked })
    }

    fulfillAccess()
    return () => { cancelled = true }
  }, [dispatch, sessionId, offeringId, attempt])

  useEffect(() => {
    if (status !== GRANTED || !destination || destination === '/') return undefined
    const timer = setTimeout(() => {
      setRedirecting(true)
      navigate(destination)
    }, PAYMENT_SUCCESS_REDIRECT_MS)
    return () => clearTimeout(timer)
  }, [status, destination, navigate])

  const handleReturn = () => {
    if (!destination || destination === '/') return
    setRedirecting(true)
    navigate(destination)
  }

  if (status === CHECKING) {
    return (
      <div className='max-w-2xl mx-auto p-6'>
        <div className='bg-card p-8 rounded-lg text-center shadow-xl border-2 border-foreground/20'>
          <Loader2 className='w-16 h-16 mx-auto mb-4 animate-spin text-foreground/50' />
          <h2 className='text-2xl font-bold mb-2'>{t('Checking your purchase')}</h2>
          <p className='text-foreground/70'>{t('Granting access...')}</p>
        </div>
      </div>
    )
  }

  if (status === BLOCKED) {
    const { blocked } = result
    return (
      <div className='max-w-2xl mx-auto p-6'>
        <div role='alert' className='bg-card p-8 rounded-lg text-center shadow-xl border-2 border-foreground/20'>
          <AlertTriangle className='w-16 h-16 mx-auto mb-4 text-foreground/50' />
          <h2 className='text-2xl font-bold mb-2'>{blocked.message}</h2>
          {blocked.refundNeeded && (
            <p className='text-foreground/70 mb-4'>
              {t('Your payment went through, but you were not given access. The group\'s administrators have been asked to refund you.')}
            </p>
          )}
          {sessionId && (
            <p className='text-sm text-foreground-muted mb-0'>
              {t('Session ID')}: {sessionId}
            </p>
          )}
        </div>
      </div>
    )
  }

  if (status !== GRANTED) {
    const { title, body } = noAccessText(status, t)
    return (
      <div className='max-w-2xl mx-auto p-6'>
        <div role='status' className='bg-card p-8 rounded-lg text-center shadow-xl border-2 border-foreground/20'>
          <Clock className='w-16 h-16 mx-auto mb-4 text-foreground/50' />
          <h2 className='text-2xl font-bold mb-2'>{title}</h2>
          <p className='text-foreground/70 mb-4'>{body}</p>
          {sessionId && (
            <p className='text-sm text-foreground-muted mb-6 break-all'>
              {t('Session ID')}: {sessionId}
            </p>
          )}
          <div className='flex flex-col sm:flex-row gap-4 justify-center'>
            {sessionId && (
              <Button
                onClick={() => setAttempt(attempt + 1)}
                disabled={retrying}
                variant='highVisibility'
                className='min-w-[200px] justify-center text-base'
              >
                {retrying && <Loader2 className='w-4 h-4 mr-2 animate-spin' />}
                {t('Try again')}
              </Button>
            )}
            <Button asChild variant='outline' className='min-w-[200px] justify-center'>
              <Link to='/my/transactions'>{t('My Transactions')}</Link>
            </Button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className='max-w-2xl mx-auto p-6'>
      <div className='bg-card p-8 rounded-lg text-center shadow-xl border-2 border-foreground/20'>
        <CheckCircle className='w-16 h-16 mx-auto mb-4 text-green-500' />
        <h2 className='text-2xl font-bold mb-2'>{t('Payment Successful!')}</h2>
        <p className='text-foreground/70 mb-4'>
          {isSpacePurchase
            ? t('Thank you for your purchase. Your access to this space has been granted.')
            : t('Thank you for your purchase. Your access to this group has been granted.')}
        </p>
        <p className='text-sm text-foreground-muted mb-6 break-all'>
          {t('Session ID')}: {sessionId}
        </p>
        <div className='flex flex-col sm:flex-row gap-4 justify-center'>
          <Button
            onClick={handleReturn}
            disabled={redirecting}
            className='min-w-[200px]'
          >
            {redirecting
              ? (
                <>
                  <Loader2 className='w-4 h-4 mr-2 animate-spin' />
                  {t('Redirecting...')}
                </>
                )
              : (
                  isSpacePurchase ? t('Go to Space') : t('Return to Group')
                )}
          </Button>
        </div>
        <p className='text-xs text-foreground-muted mt-4'>
          {t('You will be redirected automatically in a few seconds...')}
        </p>
      </div>
    </div>
  )
}
