import React from 'react'
import { useTranslation } from 'react-i18next'
import Checkbox from 'components/ui/checkbox'

/** The block option in the dialogs that remove a member from a group. */
export default function BlockFromRejoiningCheckbox ({ checked, onChange }) {
  const { t } = useTranslation()

  return (
    <label className='flex items-start gap-2 text-sm text-foreground cursor-pointer'>
      <Checkbox
        className='mt-0.5'
        checked={checked}
        onCheckedChange={value => onChange(value === true)}
        aria-describedby='block-from-rejoining-hint'
      />
      <span>
        {t('Also block from rejoining')}
        <span id='block-from-rejoining-hint' className='block text-xs text-foreground/70 mt-0.5'>
          {t('Any paid subscription they have to this group is cancelled, without a refund.')}
        </span>
      </span>
    </label>
  )
}
