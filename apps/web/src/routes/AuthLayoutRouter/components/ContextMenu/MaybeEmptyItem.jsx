import React from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from 'components/ui/tooltip'

/**
 * The outer element (`as`) of a menu item that may be faint. When it is, this adds the
 * "Nothing here yet" tooltip and the same text for screen readers: point the link's or
 * button's aria-describedby at `descriptionId`, so its name stays the item's own.
 */
export default function MaybeEmptyItem ({ as: Tag, isEmpty, descriptionId, children, ...props }) {
  const { t } = useTranslation()
  if (!isEmpty) return <Tag {...props}>{children}</Tag>

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Tag {...props}>
          {children}
          <span id={descriptionId} hidden>{t('Nothing here yet')}</span>
        </Tag>
      </TooltipTrigger>
      <TooltipContent>{t('Nothing here yet')}</TooltipContent>
    </Tooltip>
  )
}
