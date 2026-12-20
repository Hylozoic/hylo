import React, { useEffect, useState } from 'react'
import { useDispatch } from 'react-redux'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { groupUrl } from '@hylo/navigation'
import { usageMeterPhrase } from '@hylo/presenters/NotificationPresenter'
import Loading from 'components/Loading'
import { fetchGroupUsage } from 'store/actions/groupUsage'
import { cn } from 'util/index'

/**
 * Group Settings, Usage: what the group has used this month of the things
 * Hylo Pro meters (AI tokens, room time, recording, captions, storage), each
 * against its allowance. Usage past an allowance is blocked, never billed.
 */

// How an amount of each unit is shown to a person
export function formatUsage (amount, unit) {
  const value = Number(amount) || 0
  if (unit === 'seconds') return Math.round(value / 60).toLocaleString()
  if (unit === 'bytes') {
    if (value >= 1e9) return `${(value / 1e9).toFixed(1)} GB`
    return `${Math.round(value / 1e6).toLocaleString()} MB`
  }
  if (value >= 1e6) return `${(value / 1e6).toFixed(1)}M`
  if (value >= 10000) return `${Math.round(value / 1000).toLocaleString()}K`
  return value.toLocaleString()
}

export default function UsageTab ({ group }) {
  const dispatch = useDispatch()
  const { t } = useTranslation()
  const [usage, setUsage] = useState(null)
  const [error, setError] = useState(null)
  const groupId = group?.id

  useEffect(() => {
    if (!groupId) return
    let cancelled = false
    dispatch(fetchGroupUsage(groupId)).then(response => {
      if (cancelled) return
      const result = response?.payload?.data?.groupUsage
      if (response?.error || !result) setError(response?.payload?.message || t('Something went wrong. Please try again.'))
      else setUsage(result)
    })
    return () => { cancelled = true }
  }, [dispatch, groupId, t])

  if (!usage) return error ? <p className='text-accent' role='alert'>{error}</p> : <Loading />

  // Named here so each can be translated; the server's own label is the fallback for a meter this page does not know
  const names = {
    ai_tokens: [t('AI tokens'), t('Used by the Group Assistant, designed views and theme import.')],
    room_video_seconds: [t('Video room minutes'), t('One minute for each person in a video room.')],
    room_audio_seconds: [t('Audio room minutes'), t('One minute for each person in an audio room.')],
    recording_seconds: [t('Recording minutes'), t('Time spent recording rooms.')],
    caption_seconds: [t('Caption minutes'), t('Speech turned into live captions.')],
    storage_bytes: [t('Storage'), t('Room recordings. This does not start again each month.')]
  }
  const firstWarning = usage.thresholds?.[0] || 90
  const addMoreUrl = groupUrl(group.slug, 'settings/billing')

  return (
    <div className='flex flex-col gap-4' data-testid='usage-settings'>
      <div>
        <h2 className='m-0 text-foreground font-bold'>{t('Usage')}</h2>
        <p className='m-0 mt-1 text-sm text-foreground/70'>
          {t('What your group has used this month. When something runs out it stops until next month or until you add more; you are never charged extra.')}
        </p>
      </div>

      {usage.meters.map(meter => {
        const [name, help] = names[meter.meter] || [meter.label, '']
        const limited = meter.allowance !== null && meter.allowance !== undefined
        const percent = limited ? Math.min(100, meter.percent || 0) : 0
        const almostOut = limited && meter.percent >= firstWarning
        const out = limited && meter.used >= meter.allowance
        return (
          <div key={meter.meter} className='rounded-lg border-2 border-foreground/15 bg-card p-3' data-testid={`usage-meter-${meter.meter}`}>
            <div className='flex items-baseline justify-between gap-3'>
              <span className='text-sm font-bold text-foreground'>{name}</span>
              <span className='text-sm text-foreground/80 whitespace-nowrap'>
                {limited
                  ? t('{{used}} of {{allowance}}', { used: formatUsage(meter.used, meter.unit), allowance: formatUsage(meter.allowance, meter.unit) })
                  : formatUsage(meter.used, meter.unit)}
              </span>
            </div>
            {help && <p className='m-0 mt-0.5 text-xs text-foreground/60'>{help}</p>}
            {limited
              ? (
                <div className='mt-2 h-2 rounded-full bg-foreground/10 overflow-hidden' role='progressbar' aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={name}>
                  <div className={cn('h-full rounded-full', almostOut ? 'bg-accent' : 'bg-selected')} style={{ width: `${percent}%` }} />
                </div>
                )
              : <p className='m-0 mt-2 text-xs text-foreground/50'>{t('No limit set')}</p>}
            {almostOut && (
              <div className='mt-2 flex items-center justify-between gap-3' data-testid='usage-almost-out'>
                <span className='text-xs font-semibold text-accent'>
                  {out ? t('Out of {{what}}', { what: usageMeterPhrase(meter.meter, t) }) : t('Almost out of {{what}}', { what: usageMeterPhrase(meter.meter, t) })}
                </span>
                <Link to={addMoreUrl} className='h-8 px-3 inline-flex items-center rounded-md bg-selected text-white text-xs font-bold hover:text-white' data-testid='usage-add-more'>
                  {t('Add more')}
                </Link>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
