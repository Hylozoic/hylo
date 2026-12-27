import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch } from 'react-redux'
import Button from 'components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from 'components/ui/dialog'
import Loading from 'components/Loading'
import {
  createDeveloperApp,
  deleteDeveloperApp,
  fetchDeveloperApps,
  messageFromResult,
  rotateDeveloperAppSecret,
  updateDeveloperApp
} from './developer.store'

const fieldClass = 'w-full rounded-md border border-foreground/20 bg-background px-3 py-2 text-sm'
const emptyForm = { id: null, name: '', redirectUris: '', homepageUrl: '', logoUrl: '', privacyPolicyUrl: '' }

/**
 * Turns the redirect URL textarea into a list.
 */
function redirectList (value) {
  return value.split('\n').map(line => line.trim()).filter(Boolean)
}

/**
 * Lists, creates, and edits OAuth apps. The client secret is shown once.
 */
export default function OAuthAppsTab () {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const [apps, setApps] = useState(null)
  const [form, setForm] = useState(null)
  const [secret, setSecret] = useState(null)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [copied, setCopied] = useState(false)
  const [confirmId, setConfirmId] = useState(null)

  const load = async () => {
    const result = await dispatch(fetchDeveloperApps())
    setApps(result?.payload?.data?.myDeveloperApps || [])
  }

  useEffect(() => { load() }, [])

  const inputFromForm = () => ({
    name: form.name,
    redirectUris: redirectList(form.redirectUris),
    homepageUrl: form.homepageUrl || null,
    logoUrl: form.logoUrl || null,
    privacyPolicyUrl: form.privacyPolicyUrl || null
  })

  const handleSave = async (event) => {
    event.preventDefault()
    setError(null)
    setSaving(true)
    try {
      const input = inputFromForm()
      const result = form.id
        ? await dispatch(updateDeveloperApp({ id: form.id, ...input }))
        : await dispatch(createDeveloperApp(input))
      const saved = result?.payload?.data?.createDeveloperApp || result?.payload?.data?.updateDeveloperApp
      const message = messageFromResult(result)
      if (!saved) {
        setError(t(message || 'Something went wrong. Please try again.'))
        return
      }
      if (saved.clientSecret) {
        setSecret(saved.clientSecret)
        setCopied(false)
      }
      setForm(null)
      await load()
    } catch (err) {
      setError(t(err.message || 'Something went wrong. Please try again.'))
    } finally {
      setSaving(false)
    }
  }

  const handleRotate = async (id) => {
    setError(null)
    const result = await dispatch(rotateDeveloperAppSecret(id))
    const rotated = result?.payload?.data?.rotateDeveloperAppSecret
    if (rotated?.clientSecret) {
      setSecret(rotated.clientSecret)
      setCopied(false)
    }
    setConfirmId(null)
  }

  /**
   * Copies the one-time client secret to the clipboard.
   */
  const handleCopy = async () => {
    await navigator.clipboard.writeText(secret)
    setCopied(true)
  }

  const handleDelete = async (id) => {
    await dispatch(deleteDeveloperApp(id))
    setConfirmId(null)
    await load()
  }

  const startEdit = (app) => {
    setForm({
      id: app.id,
      name: app.name || '',
      redirectUris: (app.redirectUris || []).join('\n'),
      homepageUrl: app.homepageUrl || '',
      logoUrl: app.logoUrl || '',
      privacyPolicyUrl: app.privacyPolicyUrl || ''
    })
    setError(null)
  }

  if (!apps) return <Loading />

  return (
    <div className='space-y-4' data-testid='oauth-apps-tab'>
      <p className='text-foreground/70 text-sm'>
        {t('Register an OAuth app so other people can approve access to their Hylo account. This lets you add Sign in with Hylo to your app.')}
      </p>

      <Dialog open={Boolean(secret)}>
        <DialogContent
          className='z-[1101] max-w-lg [&>button]:hidden'
          overlayClassName='z-[1100]'
          aria-describedby={undefined}
          onPointerDownOutside={event => event.preventDefault()}
          onEscapeKeyDown={event => event.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>{t('Copy this secret now. You will not be able to see it again.')}</DialogTitle>
          </DialogHeader>
          <code className='block break-all text-sm text-foreground bg-midground rounded-md p-3' data-testid='new-client-secret'>{secret}</code>
          <div className='flex gap-2'>
            <Button type='button' variant='highVisibility' onClick={handleCopy}>{copied ? t('Copied') : t('Copy')}</Button>
            <Button type='button' variant='outline' onClick={() => { setSecret(null); setCopied(false) }}>{t('Done')}</Button>
          </div>
        </DialogContent>
      </Dialog>

      {error && <p className='text-sm text-destructive'>{error}</p>}

      {form
        ? (
          <form onSubmit={handleSave} className='rounded-lg border border-foreground/20 bg-card p-4 space-y-3'>
            <label className='block text-sm'>
              {t('App name')}
              <input className={fieldClass + ' mt-1'} value={form.name} required maxLength={80} onChange={event => setForm({ ...form, name: event.target.value })} />
            </label>
            <label className='block text-sm'>
              {t('Redirect URLs')}
              <textarea
                className={fieldClass + ' mt-1 min-h-[6rem]'}
                value={form.redirectUris}
                required
                onChange={event => setForm({ ...form, redirectUris: event.target.value })}
              />
              <span className='text-xs text-foreground/60'>{t('One URL per line. Use https, or http on localhost.')}</span>
            </label>
            <label className='block text-sm'>
              {t('Homepage')}
              <input className={fieldClass + ' mt-1'} value={form.homepageUrl} onChange={event => setForm({ ...form, homepageUrl: event.target.value })} />
            </label>
            <label className='block text-sm'>
              {t('Logo URL')}
              <input className={fieldClass + ' mt-1'} value={form.logoUrl} onChange={event => setForm({ ...form, logoUrl: event.target.value })} />
            </label>
            <label className='block text-sm'>
              {t('Privacy policy URL')}
              <input className={fieldClass + ' mt-1'} value={form.privacyPolicyUrl} onChange={event => setForm({ ...form, privacyPolicyUrl: event.target.value })} />
            </label>
            <div className='flex gap-2'>
              <Button type='submit' variant='highVisibility' disabled={saving}>{form.id ? t('Save') : t('Create OAuth app')}</Button>
              <Button type='button' variant='outline' onClick={() => setForm(null)}>{t('Cancel')}</Button>
            </div>
          </form>
          )
        : <Button type='button' variant='highVisibility' onClick={() => { setForm(emptyForm); setError(null) }}>{t('Create OAuth app')}</Button>}

      <h3 className='font-medium'>{t('Current OAuth apps')}</h3>

      {apps.length === 0 && <p className='text-foreground/70 text-sm text-center py-8'>{t('No OAuth apps yet')}</p>}

      <ul className='space-y-3'>
        {apps.map(app => (
          <li key={app.id} className='rounded-lg border border-foreground/20 bg-card p-4 space-y-2' data-testid='oauth-app-row'>
            <div className='font-medium'>{app.name}</div>
            <div className='text-sm text-foreground/70 break-all'>{t('Client ID')}: {app.id}</div>
            <ul className='text-xs text-foreground/60'>
              {(app.redirectUris || []).map(uri => <li key={uri}>{uri}</li>)}
            </ul>
            <div className='flex flex-wrap gap-2'>
              <Button type='button' variant='outline' size='sm' onClick={() => startEdit(app)}>{t('Edit')}</Button>
              {confirmId === `${app.id}-rotate`
                ? (
                  <>
                    <Button type='button' size='sm' onClick={() => handleRotate(app.id)}>{t('Confirm rotate')}</Button>
                    <Button type='button' variant='outline' size='sm' onClick={() => setConfirmId(null)}>{t('Cancel')}</Button>
                  </>
                  )
                : <Button type='button' variant='outline' size='sm' onClick={() => setConfirmId(`${app.id}-rotate`)}>{t('Rotate secret')}</Button>}
              {confirmId === `${app.id}-delete`
                ? (
                  <>
                    <Button type='button' variant='destructive' size='sm' onClick={() => handleDelete(app.id)}>{t('Confirm delete')}</Button>
                    <Button type='button' variant='outline' size='sm' onClick={() => setConfirmId(null)}>{t('Cancel')}</Button>
                  </>
                  )
                : <Button type='button' variant='outline' size='sm' onClick={() => setConfirmId(`${app.id}-delete`)}>{t('Delete app')}</Button>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
