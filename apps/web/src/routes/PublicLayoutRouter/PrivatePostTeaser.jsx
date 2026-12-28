import React from 'react'
import Div100vh from 'react-div-100vh'
import { Helmet } from 'react-helmet'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Lock } from 'lucide-react'
import { groupUrl } from '@hylo/navigation'
import RoundImage from 'components/RoundImage'
import { DEFAULT_AVATAR } from 'store/models/Group'
import { authPathWithReturnTo } from 'util/returnToPath'
import PublicPageHeader from './PublicPageHeader'

/**
 * Shown to a signed-out visitor who opens a post they can't see. `group` is only passed for a
 * Public group; otherwise the page doesn't say which group the post is in.
 */
export default function PrivatePostTeaser ({ group, postPath }) {
  const { t } = useTranslation()
  const heading = group
    ? t('This post is in {{groupName}}', { groupName: group.name })
    : t('This post is in a private group')

  return (
    <Div100vh className='bg-background flex flex-col'>
      <PublicPageHeader />
      <Helmet>
        <title>{`${heading} | Hylo`}</title>
        <meta name='robots' content='noindex' />
      </Helmet>
      <div className='flex-1 w-full overflow-y-auto bg-midground flex items-start sm:items-center justify-center px-4 py-10'>
        <div
          className='w-full max-w-[480px] rounded-xl bg-card border-2 border-foreground/10 shadow-xl p-6 sm:p-8 flex flex-col items-center text-center gap-4'
          data-testid='private-post-teaser'
        >
          {group
            ? <RoundImage url={group.avatarUrl || DEFAULT_AVATAR} xlarge />
            : (
              <span className='flex items-center justify-center w-14 h-14 rounded-full bg-foreground/10 text-foreground/70' aria-hidden='true'>
                <Lock className='w-6 h-6' />
              </span>
              )}
          <h1 className='text-xl font-bold text-foreground m-0 max-w-full break-words'>{heading}</h1>
          <p className='text-foreground/70 text-sm m-0'>
            {group
              ? t('Only members of this group can see it. Sign up to request access, or log in if you are already a member.')
              : t('Only members of the group can see it. If you are a member, log in to read it.')}
          </p>
          <div className='flex flex-col sm:flex-row gap-3 w-full sm:w-auto pt-2'>
            <Link
              to={authPathWithReturnTo('/signup', group ? groupUrl(group.slug) : postPath)}
              className='bg-accent border-2 border-transparent text-white px-4 py-2 rounded-md hover:bg-selected/90 transition-colors font-medium'
            >
              {group ? t('Sign up to request access') : t('Sign up')}
            </Link>
            <Link
              to={authPathWithReturnTo('/login', postPath)}
              className='border-2 border-foreground/20 text-foreground px-4 py-2 rounded-md hover:border-foreground/50 transition-colors font-medium'
            >
              {t('Log in')}
            </Link>
          </div>
        </div>
      </div>
    </Div100vh>
  )
}
