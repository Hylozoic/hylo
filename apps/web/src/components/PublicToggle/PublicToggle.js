import PropTypes from 'prop-types'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from 'util/index'
import SwitchStyled from 'components/SwitchStyled'
import classes from './PublicToggle.module.scss'

/**
 * Any post can be made public, so anyone with its link can open it (for sharing it elsewhere).
 * Only a public post in a group in The Commons (or one of its spaces) is also listed there.
 */
const PublicToggle = ({ isPublic = false, togglePublic, inTheCommons = false }) => {
  const { t } = useTranslation()
  return (
    <div className='flex flex-col gap-2'>
      <div className={cn('w-full text-foreground-muted hover:text-foreground/100 text-xs cursor-pointer rounded', { [classes.postIsPublic]: isPublic })} onClick={togglePublic} role='button'>
        <div className='w-full flex gap-2'>
          <SwitchStyled checked={isPublic} onChange={togglePublic} backgroundColor={isPublic ? 'hsl(var(--selected))' : 'hsl(var(--foreground))'} />
          <div>
            <span data-testid='public-toggle-text'>
              {isPublic
                ? inTheCommons
                  ? t('Public Post - This post will be publicly visible and shareable. This post will be visible in The Commons.')
                  : t('Public Post - Anyone with the link can see this post, but it won\'t be listed in The Commons.')
                : t('Make Public - Currently this post will only be visible within groups you select.')}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}

PublicToggle.propTypes = {
  inTheCommons: PropTypes.bool,
  isPublic: PropTypes.bool,
  togglePublic: PropTypes.func
}

export default PublicToggle
