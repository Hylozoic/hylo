import React, { useEffect } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { Route, Link, useLocation, useNavigate, Navigate, Routes } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Helmet } from 'react-helmet'
import Div100vh from 'react-div-100vh'
import Particles from 'react-tsparticles'
import getQuerystringParam from 'store/selectors/getQuerystringParam'
import setReturnToPath from 'store/actions/setReturnToPath'
import { getAuthenticated } from 'store/selectors/getSignupState'
import particlesjsConfig from './particlesjsConfig'
import LocaleDropdown from 'routes/AuthLayoutRouter/components/GlobalNav/LocaleDropdown/LocaleDropdown'
import useAppearance from 'hooks/useAppearance'
import Button from 'components/ui/button'
import JoinGroup from 'routes/JoinGroup'
import Login from 'routes/NonAuthLayoutRouter/Login'
import ManageNotifications from 'routes/NonAuthLayoutRouter/ManageNotifications'
import PasswordReset from 'routes/NonAuthLayoutRouter/PasswordReset'
import SignupRouter from 'routes/NonAuthLayoutRouter/Signup/SignupRouter'
import { getLocaleFromLocalStorage, localeToFlagEmoji } from 'util/locale'

import classes from './NonAuthLayoutRouter.module.scss'

const particlesStyle = {
  position: 'fixed',
  top: 0,
  left: 0,
  width: '100%',
  height: '100%'
}

export default function NonAuthLayoutRouter (props) {
  const { t } = useTranslation()
  const location = useLocation()
  const dispatch = useDispatch()
  const navigate = useNavigate()
  const isAuthenticated = useSelector(getAuthenticated)
  const returnToPathFromQueryString = getQuerystringParam('returnToUrl', location)
  const returnToNavigationState = props.location?.state?.from
  const returnToPath = returnToNavigationState
    ? returnToNavigationState.pathname + returnToNavigationState.search
    : returnToPathFromQueryString
  const locale = getLocaleFromLocalStorage()
  const localeDisplay = localeToFlagEmoji(locale)
  // Follow the scheme AppearanceSync actually applies to the document, not raw
  // prefers-color-scheme — the two disagree when the app theme overrides the OS
  const { effectiveColorScheme } = useAppearance()
  const logoSrc = effectiveColorScheme === 'dark' ? '/hylo-logo-light-horizontal.svg' : '/hylo-logo-dark-horizontal.svg'

  useEffect(() => {
    if (returnToPath && returnToPath !== '/') {
      // Stay on this page without returnToUrl, and clear location state on page reload.
      // Not navigate('.'): inside RootRouter's '*' route that resolves to '/', which
      // falls through to /login, so a /signup?returnToUrl= link opened the login page
      const params = new URLSearchParams(location.search)
      params.delete('returnToUrl')
      const search = params.toString()
      navigate({ pathname: location.pathname, search: search ? `?${search}` : '' }, { replace: true, state: null })
      dispatch(setReturnToPath(returnToPath))
    }

    if (isAuthenticated) {
      navigate('/signup', { replace: true })
    }
  }, [dispatch, setReturnToPath, returnToPath])

  return (
    <Div100vh className='w-full h-full'>
      <Helmet>
        <title>Hylo</title>
        <meta name='description' content='Prosocial Coordination for a Thriving Planet' />
      </Helmet>
      <div className='relative flex h-full w-full flex-col'>
        <div className={classes.particlesBackgroundWrapper}>
          <Particles options={particlesjsConfig} style={particlesStyle} />
        </div>
        <div className='relative z-20 flex w-full shrink-0 items-center justify-between px-4 py-2'>
          <a href='/' className='flex'>
            {/* my-0: a global stylesheet gives imgs vertical margins, which inflated this row over the form */}
            <img className='h-10 my-0' src={logoSrc} alt={t('Hylo logo')} />
          </a>
          <LocaleDropdown renderToggleChildren={<span className='text-foreground'>{t('Locale')}: {locale} {localeDisplay}</span>} />
        </div>
        <div className='flex min-h-0 w-full flex-1 flex-col overflow-y-auto'>
          <div className='flex min-h-full w-full flex-col'>
            <div className='m-auto flex w-full flex-col items-center p-2'>
              <Routes>
                <Route
                  path='login'
                  element={<Login {...props} className={classes.form} />}
                />
                <Route
                  path='signup/*'
                  element={<SignupRouter {...props} className={classes.form} />}
                />
                <Route
                  path='reset-password'
                  element={<PasswordReset {...props} className={classes.form} />}
                />
                <Route
                  path='notifications'
                  element={<ManageNotifications {...props} className={classes.form} />}
                />
                <Route
                  path='groups/:groupSlug/join/:accessCode'
                  element={<JoinGroup />}
                />
                <Route
                  path='invite/:accessCode'
                  element={<JoinGroup />}
                />
                <Route
                  path='view/:accessCode'
                  element={<JoinGroup />}
                />
                <Route
                  path='h/use-invitation'
                  element={<JoinGroup />}
                />
                <Route
                  path='h/invitation'
                  element={<JoinGroup />}
                />
                {/*
              Default route
              NOTE: This passes the unmatched location for anything unmatched except `/`
              into `location.state.from` which persists navigation and will be set as the
              returnToPath in the `useEffect` in this component. This shouldn't interfere
              with the static pages as those routes are first use `path='/(.+)'` to match
              anything BUT root if there is any issue.
            */}
                <Route path='*' element={<Navigate to='/login' state={{ from: location }} replace />} />
              </Routes>

              {/* The below-container content for each route */}
              <Routes>
                <Route
                  path='signup/*'
                  element={
                  // The agreements step is past the sign-in fork — offering it there
                  // would only lead people out of a signup they already committed to
                  location.pathname === '/signup/agreements'
                    ? null
                    : (
                      <div className='bg-midground rounded-md w-full max-w-[320px] mx-auto p-4 mt-4 text-sm'>
                        <Link to='/login' className='text-foreground flex items-center justify-between gap-2'>
                          {t('Already have an account?')} <Button variant='outline'>{t('Sign in')}</Button>
                        </Link>
                      </div>
                      )
                }
                />
                <Route
                  path='reset-password'
                  element={
                    <div className='bg-midground rounded-md w-full max-w-[320px] mx-auto p-4 mt-4 text-center'>
                      <div className='flex items-center justify-center gap-2'>
                        <Link tabIndex={-1} to='/signup' className='text-foreground'>
                          <Button variant='outline'>{t('Sign up')}</Button>
                        </Link>
                        or
                        <Link to='/login' className='text-foreground'>
                          <Button variant='outline'>{t('Sign in')}</Button>
                        </Link>
                      </div>
                    </div>
                  }
                />
                <Route
                  path='/login'
                  element={
                    <div className='bg-midground rounded-md w-full max-w-[320px] mx-auto p-4 mt-4 text-sm'>
                      <Link className='flex items-center justify-between gap-2 text-foreground' tabIndex={-1} to='/signup'>
                        {t('Not a member of Hylo?')} <Button variant='outline'>{t('Sign Up')}</Button>
                      </Link>
                    </div>
                  }
                />
              </Routes>
              <div className='bg-midground rounded-md w-full max-w-[320px] mx-auto p-4 mt-4 text-center'>
                <a href='https://hylo.com/terms/' target='_blank' rel='noreferrer' className='text-foreground/100'>{t('Terms of Service')}</a> +&nbsp;
                <a href='https://hylo.com/privacy' target='_blank' rel='noreferrer' className='text-foreground/100'>{t('Privacy Policy')}</a>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Div100vh>
  )
}
