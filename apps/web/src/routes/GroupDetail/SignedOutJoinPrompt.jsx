import React, { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch } from 'react-redux'
import { Link, useNavigate } from 'react-router-dom'
import Avatar from 'components/Avatar'
import Button from 'components/ui/button'
import setReturnToPath from 'store/actions/setReturnToPath'
import { inIframe } from 'util/index'
import { authPathWithReturnTo } from 'util/returnToPath'

/**
 * For signed-out visitors to an About page: who invited them, if anyone, then Sign up
 * and Log in. Both bring them back to returnToPath afterwards.
 * @param {string} groupName - the group whose page this is
 * @param {string} returnToPath - path + query to come back to
 * @param {{ groupName: string, email?: string, invitedBy?: { name: string, avatarUrl?: string } }} [invitation]
 *   a valid invitation to this group (or to one of its spaces, which groupName then names)
 */
export default function SignedOutJoinPrompt ({ groupName, invitation, returnToPath }) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const navigate = useNavigate()
  const { email, invitedBy } = invitation || {}
  const target = inIframe() ? '_blank' : undefined

  // The invited address goes to the signup form in router state, never in the URL
  const signUpWithEmail = useCallback(event => {
    if (!email || target || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    dispatch(setReturnToPath(returnToPath))
    navigate('/signup', { state: { email } })
  }, [dispatch, email, navigate, returnToPath, target])

  return (
    <div className='border-2 border-dashed border-foreground/20 rounded-xl p-4 mb-4 flex flex-col items-center gap-3 text-center text-foreground' data-testid='signed-out-join-prompt'>
      {invitation && (
        <div className='flex items-center justify-center gap-2 font-bold' data-testid='invitation-notice'>
          {invitedBy
            ? (
              <>
                <Avatar avatarUrl={invitedBy.avatarUrl} small className='shrink-0' />
                <span className='min-w-0 break-words'>{t('{{name}} invited you', { name: invitedBy.name })}</span>
              </>)
            : <span className='min-w-0 break-words'>{t('You\'re invited to join {{groupName}}', { groupName: invitation.groupName })}</span>}
        </div>
      )}
      <Button asChild variant='highVisibility' className='h-auto min-h-10 w-full max-w-md justify-center whitespace-normal text-base font-bold'>
        <Link to={authPathWithReturnTo('/signup', returnToPath)} target={target} onClick={signUpWithEmail}>
          {t('Sign up to join {{groupName}}', { groupName })}
        </Link>
      </Button>
      <div className='text-sm text-foreground/70'>
        {t('Already have an account?')}{' '}
        <Link to={authPathWithReturnTo('/login', returnToPath)} target={target} className='text-foreground underline hover:no-underline'>
          {t('Log in')}
        </Link>
      </div>
    </div>
  )
}
