import PropTypes from 'prop-types'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from 'util/index'
import SwitchStyled from 'components/SwitchStyled'
import classes from './PublicToggle.module.scss'

/**
 * A post can be public only when one of its groups is in The Commons (a space is in the Commons
 * when its parent group is) and none of them is hidden: the backend drops the choice otherwise.
 * `blocker` is publicPostBlocker's reason ('hidden' or 'notInCommons'); while set, the switch is
 * shown off and disabled, with the reason.
 */
const PublicToggle = ({ isPublic = false, togglePublic, blocker = null }) => {
  const { t } = useTranslation()
  const disabled = !!blocker
  const checked = isPublic && !disabled
  return (
    <div className='flex flex-col gap-2'>
      <div
        className={cn('w-full text-foreground-muted text-xs rounded', {
          [classes.postIsPublic]: checked,
          'cursor-pointer hover:text-foreground/100': !disabled,
          'cursor-not-allowed opacity-70': disabled
        })}
        onClick={disabled ? undefined : togglePublic}
        role='button'
        aria-disabled={disabled}
        data-testid='public-toggle'
      >
        <div className='w-full flex gap-2'>
          <SwitchStyled checked={checked} disabled={disabled} onChange={togglePublic} backgroundColor={checked ? 'hsl(var(--selected))' : 'hsl(var(--foreground))'} />
          <div>
            <span data-testid='public-toggle-text'>
              {blocker === 'hidden'
                ? t('Make Public - Posts in hidden groups or spaces can\'t be public.')
                : blocker
                  ? t('Make Public - Only posts in a group in The Commons, or in one of its spaces, can be public.')
                  : checked
                    ? t('Public Post - This post will be publicly visible and shareable. This post will be visible in The Commons.')
                    : t('Make Public - Currently this post will only be visible within groups you select.')}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}

PublicToggle.propTypes = {
  blocker: PropTypes.oneOf(['hidden', 'notInCommons', null]),
  isPublic: PropTypes.bool,
  togglePublic: PropTypes.func
}

export default PublicToggle
