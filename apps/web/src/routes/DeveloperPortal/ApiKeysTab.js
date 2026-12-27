import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch } from 'react-redux'
import Button from 'components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from 'components/ui/dialog'
import Loading from 'components/Loading'
import { createApiKey, fetchApiKeys, messageFromResult, revokeApiKey } from './developer.store'

const fieldClass = 'w-full rounded-md border border-foreground/20 bg-background px-3 py-2 text-sm'

/**
 * Formats an API key timestamp for the list.
 */
function formatWhen (value) {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return date.toLocaleString()
}

/**
 * Lists, creates, and revokes personal API keys. The full key is shown once.
 */
export default function ApiKeysTab () {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const [keys, setKeys] = useState(null)
  const [creating, setCreating] = useState(false)
  const [newToken, setNewToken] = useState(null)
  const [error, setError] = useState(null)
  const [confirmId, setConfirmId] = useState(null)
  const [saving, setSaving] = useState(false)
  const [copied, setCopied] = useState(false)
  const [form, setForm] = useState({
    name: '',
    scope: 'read_write',
    expiresInDays: 90,
    password: ''
  })

  const load = async () => {
    const result = await dispatch(fetchApiKeys())
    setKeys(result?.payload?.data?.myApiKeys || [])
  }

  useEffect(() => { load() }, [])

  const handleCreate = async (event) => {
    event.preventDefault()
    setError(null)
    setSaving(true)
    try {
      const result = await dispatch(createApiKey({
        name: form.name,
        scope: form.scope,
        expiresInDays: Number(form.expiresInDays),
        password: form.password
      }))
      const created = result?.payload?.data?.createApiKey
      const message = messageFromResult(result)
      if (!created?.token) {
        setError(t(message || 'Something went wrong. Please try again.'))
        return
      }
      setCopied(false)
      setNewToken(created.token)
      setCreating(false)
      setForm({ name: '', scope: 'read_write', expiresInDays: 90, password: '' })
      await load()
    } catch (err) {
      setError(t(err.message || 'Something went wrong. Please try again.'))
    } finally {
      setSaving(false)
    }
  }

  const handleRevoke = async (id) => {
    setError(null)
    await dispatch(revokeApiKey(id))
    setConfirmId(null)
    await load()
  }

  const handleCopy = async () => {
    await navigator.clipboard.writeText(newToken)
    setCopied(true)
  }

  if (!keys) return <Loading />

  return (
    <div className='space-y-4' data-testid='api-keys-tab'>
      <p className='text-foreground/70 text-sm'>
        {t('A personal API key acts as you. It can do everything you can do, except change your account.')}
      </p>

      <Dialog open={Boolean(newToken)}>
        <DialogContent
          className='z-[1101] max-w-lg [&>button]:hidden'
          overlayClassName='z-[1100]'
          aria-describedby={undefined}
          onPointerDownOutside={event => event.preventDefault()}
          onEscapeKeyDown={event => event.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>{t('Copy this key now. You will not be able to see it again.')}</DialogTitle>
          </DialogHeader>
          <code className='block break-all text-sm text-foreground bg-midground rounded-md p-3' data-testid='new-api-key'>{newToken}</code>
          <div className='flex gap-2'>
            <Button type='button' variant='highVisibility' onClick={handleCopy}>{copied ? t('Copied') : t('Copy')}</Button>
            <Button type='button' variant='outline' onClick={() => { setNewToken(null); setCopied(false) }}>{t('Done')}</Button>
          </div>
        </DialogContent>
      </Dialog>

      {error && <p className='text-sm text-destructive'>{error}</p>}

      {creating
        ? (
          <form onSubmit={handleCreate} autoComplete='off' className='rounded-lg border border-foreground/20 bg-card p-4 space-y-3'>
            {/* The browser treats the first text field in a password form as the account email. This field takes that autofill. */}
            <input
              className='sr-only'
              tabIndex={-1}
              aria-hidden='true'
              type='text'
              name='username'
              autoComplete='username'
              defaultValue=''
            />
            <label className='block text-sm' htmlFor='api-key-name'>
              {t('Key name')}
              <input
                id='api-key-name'
                name='api-key-name'
                className={fieldClass + ' mt-1'}
                type='text'
                autoComplete='off'
                value={form.name}
                onChange={event => setForm({ ...form, name: event.target.value })}
                required
                maxLength={80}
              />
            </label>
            <label className='block text-sm'>
              {t('Access')}
              <select
                className={fieldClass + ' mt-1'}
                value={form.scope}
                onChange={event => setForm({ ...form, scope: event.target.value })}
              >
                <option value='read'>{t('Read only')}</option>
                <option value='read_write'>{t('Read and write')}</option>
              </select>
            </label>
            <label className='block text-sm'>
              {t('Expires')}
              <select
                className={fieldClass + ' mt-1'}
                value={form.expiresInDays}
                onChange={event => setForm({ ...form, expiresInDays: Number(event.target.value) })}
              >
                <option value={30}>{t('30 days')}</option>
                <option value={90}>{t('90 days')}</option>
                <option value={365}>{t('1 year')}</option>
              </select>
            </label>
            <label className='block text-sm' htmlFor='api-key-password'>
              {t('Enter your Password to Save')}
              <input
                id='api-key-password'
                name='current-password'
                className={fieldClass + ' mt-1'}
                type='password'
                autoComplete='current-password'
                value={form.password}
                onChange={event => setForm({ ...form, password: event.target.value })}
                required
              />
            </label>
            <div className='flex gap-2'>
              <Button type='submit' variant='highVisibility' disabled={saving}>{t('Create key')}</Button>
              <Button type='button' variant='outline' onClick={() => setCreating(false)}>{t('Cancel')}</Button>
            </div>
          </form>
          )
        : <Button type='button' variant='highVisibility' onClick={() => { setCreating(true); setError(null) }}>{t('Create API key')}</Button>}

      <h3 className='font-medium'>{t('Current API Keys')}</h3>

      {keys.length === 0 && (
        <p className='text-foreground/70 text-sm text-center py-8'>{t('No API keys yet')}</p>
      )}

      <ul className='space-y-3'>
        {keys.map(key => {
          const expired = key.expiresAt && new Date(key.expiresAt) <= new Date()
          return (
            <li key={key.id} className='rounded-lg border border-foreground/20 bg-card p-4' data-testid='api-key-row'>
              <div className='flex items-start justify-between gap-3'>
                <div>
                  <div className='font-medium'>{key.name}</div>
                  <div className='text-sm text-foreground/70 mt-1'>
                    hylo_pat_…{key.lastFour}
                    {' · '}
                    {key.scope === 'read' ? t('Read only') : t('Read and write')}
                    {expired ? ` · ${t('Expired')}` : ''}
                  </div>
                  <div className='text-xs text-foreground/60 mt-1'>
                    {t('Expires')} {formatWhen(key.expiresAt)}
                    {' · '}
                    {t('Last used')} {formatWhen(key.lastUsedAt) || t('Never used')}
                  </div>
                </div>
                {confirmId === key.id
                  ? (
                    <div className='flex gap-2'>
                      <Button type='button' variant='destructive' size='sm' onClick={() => handleRevoke(key.id)}>{t('Confirm revoke')}</Button>
                      <Button type='button' variant='outline' size='sm' onClick={() => setConfirmId(null)}>{t('Cancel')}</Button>
                    </div>
                    )
                  : <Button type='button' variant='outline' size='sm' onClick={() => setConfirmId(key.id)}>{t('Revoke')}</Button>}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
