import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch } from 'react-redux'
import Button from 'components/ui/button'
import Loading from 'components/Loading'
import { useViewHeader } from 'contexts/ViewHeaderContext'
import { fetchAuthorizedApps, revokeAuthorizedApp } from 'routes/DeveloperPortal/developer.store'

/**
 * Formats the date an app was granted access.
 */
function formatWhen (value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString()
}

/**
 * Lists OAuth apps the current user has approved, and lets them revoke access.
 */
export default function AuthorizedAppsTab () {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const { setHeaderDetails } = useViewHeader()
  const [apps, setApps] = useState(null)
  const [confirmId, setConfirmId] = useState(null)

  const load = async () => {
    const result = await dispatch(fetchAuthorizedApps())
    setApps(result?.payload?.data?.myAuthorizedApps || [])
  }

  useEffect(() => { load() }, [])

  useEffect(() => {
    setHeaderDetails({ title: t('Authorized apps'), icon: '', info: '', search: false })
  }, [])

  const handleRevoke = async (id) => {
    await dispatch(revokeAuthorizedApp(id))
    setConfirmId(null)
    await load()
  }

  if (!apps) return <Loading />

  return (
    <div className='p-4 space-y-4' data-testid='authorized-apps-tab'>
      <p className='text-foreground/70 text-sm'>
        {t('Apps you have allowed to use Hylo as you. Revoking an app signs it out.')}
      </p>
      {apps.length === 0 && (
        <p className='text-foreground/70 text-sm text-center py-8'>{t('No apps have access to your account.')}</p>
      )}
      <ul className='space-y-3'>
        {apps.map(app => (
          <li key={app.id} className='rounded-lg border border-foreground/20 bg-card p-4' data-testid='authorized-app-row'>
            <div className='flex items-start justify-between gap-3'>
              <div>
                <div className='font-medium'>{app.name}</div>
                <div className='text-xs text-foreground/60 mt-1'>
                  {(app.scopes || []).join(' ')}
                  {app.grantedAt ? ` · ${t('Granted')} ${formatWhen(app.grantedAt)}` : ''}
                </div>
              </div>
              {confirmId === app.id
                ? (
                  <div className='flex gap-2'>
                    <Button type='button' variant='destructive' size='sm' onClick={() => handleRevoke(app.id)}>{t('Confirm revoke')}</Button>
                    <Button type='button' variant='outline' size='sm' onClick={() => setConfirmId(null)}>{t('Cancel')}</Button>
                  </div>
                  )
                : <Button type='button' variant='outline' size='sm' onClick={() => setConfirmId(app.id)}>{t('Revoke access')}</Button>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
