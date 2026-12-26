import React, { useEffect, useState } from 'react'
import { useDispatch } from 'react-redux'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Check, Lock } from 'lucide-react'
import { groupUrl } from '@hylo/navigation'
import Loading from 'components/Loading'
import { Switch } from 'components/ui/switch'
import fetchForGroup from 'store/actions/fetchForGroup'
import useProFeature from 'hooks/useProFeature'
import { fetchGroupAssistant, updateGroupAssistantSettings, updateGroupAssistantVoice } from 'store/actions/groupAssistant'
import { cn } from 'util/index'
import AxlAvatar from './AxlAvatar'

/**
 * The steward's own "How I write" note: Axl follows it when it drafts posts
 * and replies for them. It is saved with its own button, and only they see it.
 */
function VoiceNote ({ groupId, saved, maxLength, onSaved }) {
  const dispatch = useDispatch()
  const { t } = useTranslation()
  const [text, setText] = useState(saved)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const changed = text.trim() !== saved

  const save = async () => {
    setSaving(true)
    setError(null)
    const response = await dispatch(updateGroupAssistantVoice(groupId, text))
    const result = response?.payload?.data?.updateGroupAssistantVoice
    setSaving(false)
    if (response?.error || !result) return setError(response?.payload?.message || t('Something went wrong. Please try again.'))
    setText(result.myVoice)
    onSaved(result.myVoice)
  }

  return (
    <div data-testid='assistant-voice'>
      <h3 className='m-0 mb-1 text-sm font-bold text-foreground'>{t('How you write')}</h3>
      <p className='m-0 mb-2 text-xs text-foreground/60'>{t('A note for Axl about your own voice. It follows this when it drafts posts and replies for you. Only you can see it.')}</p>
      <textarea
        value={text}
        onChange={event => setText(event.target.value)}
        maxLength={maxLength}
        rows={4}
        aria-label={t('How you write')}
        placeholder={t('For example: short and warm, first names, no exclamation marks, British spelling.')}
        className='block w-full rounded-lg border-2 border-foreground/20 bg-card text-sm text-foreground p-3 outline-none focus:border-focus resize-y'
      />
      <div className='flex items-center gap-3 mt-2'>
        <button
          type='button'
          onClick={save}
          disabled={saving || !changed}
          data-testid='assistant-voice-save'
          className='h-8 px-3 rounded-md bg-selected text-white text-xs font-bold disabled:opacity-50'
        >
          {saving ? t('Saving...') : t('Save')}
        </button>
        {!changed && saved && !error && (
          <span className='inline-flex items-center gap-1 text-xs font-bold text-selected' data-testid='assistant-voice-saved'><Check className='w-3.5 h-3.5' strokeWidth={2.5} />{t('Saved')}</span>
        )}
        {error && <span className='text-xs text-accent' role='alert'>{error}</span>}
      </div>
    </div>
  )
}

/**
 * Group Settings, Group Assistant: where stewards turn Axl on, choose what it
 * may do and choose the spaces it may read. Each change is saved at once, so
 * taking a space off the list stops Axl reading it from the next request.
 */
export default function GroupAssistantSettingsTab ({ group }) {
  const dispatch = useDispatch()
  const { t } = useTranslation()
  const [assistant, setAssistant] = useState(null)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const groupId = group?.id
  // Q-82: the group's Hylo Pro plan must include the assistant, not just any Pro
  const hasAssistantFeature = useProFeature(group, 'groupAssistant')

  useEffect(() => {
    if (!groupId) return
    let cancelled = false
    dispatch(fetchGroupAssistant(groupId)).then(response => {
      if (cancelled) return
      const result = response?.payload?.data?.groupAssistant
      if (response?.error || !result) setError(response?.payload?.message || t('Something went wrong. Please try again.'))
      else setAssistant(result)
    })
    return () => { cancelled = true }
  }, [dispatch, groupId, t])

  if (!assistant) return error ? <p className='text-accent' role='alert'>{error}</p> : <Loading />

  const { settings, spaces, consent } = assistant
  // The server is the authority (it checks again on every save); either source unlocks the card
  const hasPro = hasAssistantFeature || !!assistant.hasFeature
  const save = async change => {
    const before = assistant
    // Shown at once; put back if the server refuses
    setAssistant({ ...assistant, settings: { ...settings, ...change } })
    setSaving(true)
    setError(null)
    const response = await dispatch(updateGroupAssistantSettings(groupId, change))
    const result = response?.payload?.data?.updateGroupAssistantSettings
    setSaving(false)
    if (response?.error || !result) {
      setAssistant(before)
      setError(response?.payload?.message || t('Something went wrong. Please try again.'))
      return
    }
    setAssistant(result)
    // The group menu shows the assistant row from the group's own record
    if (change.enabled !== undefined) dispatch(fetchForGroup(group.slug))
  }

  const toggleSpace = id => save({
    readableGroupIds: settings.readableGroupIds.includes(id)
      ? settings.readableGroupIds.filter(other => other !== id)
      : [...settings.readableGroupIds, id]
  })
  const turnOn = on => save(on && settings.readableGroupIds.length === 0
    // Start with the group's own posts; spaces are added by choice
    ? { enabled: true, readableGroupIds: spaces.filter(space => space.isGroup).map(space => space.id) }
    : { enabled: on })

  const abilities = [
    ['followUps', t('Suggest things for stewards to follow up on'), t('Unanswered requests and people who haven’t been welcomed. Only stewards see these.')],
    ['shareLoad', t('Share the load'), t('When the same few people answer most requests, suggest others who have offered to help. Only stewards see these.')],
    ['summarize', t('Summarize busy chats'), t('Members get a “Catch me up” button in the chats of the spaces Axl can read.')],
    ['answerMembers', t('Answer members’ questions'), t('Members can ask Axl on the group’s About page. It answers from your group’s posts, agreements, and About page, and says when it doesn’t know.')]
  ]

  return (
    <div className='flex flex-col gap-4' data-testid='assistant-settings'>
      <div className='flex items-start gap-3'>
        <AxlAvatar size={36} />
        <div className='min-w-0'>
          <h2 className='m-0 flex flex-wrap items-center gap-2 text-foreground font-bold'>
            {t('Group Assistant')}
            <span className='text-[10.5px] font-bold uppercase tracking-wide text-foreground/60 bg-foreground/10 px-1.5 py-0.5 rounded'>{t('Beta')}</span>
          </h2>
          <p className='m-0 mt-1 text-sm text-foreground/70'>
            {t('Axl is an assistant for this group’s stewards. It only reads the spaces you choose, and only from members who agreed to share. It drafts and suggests; a steward decides.')}
          </p>
        </div>
      </div>

      {!hasPro && (
        <div className='flex items-start gap-2 rounded-lg border-2 border-foreground/20 bg-card p-3 text-sm text-foreground/80' data-testid='assistant-settings-locked'>
          <Lock className='w-4 h-4 mt-0.5 shrink-0' />
          <span>
            {t('The Group Assistant is part of Hylo Pro.')}{' '}
            <Link to={groupUrl(group.slug, 'settings/billing')} className='font-bold text-accent underline'>{t('See Hylo Pro')}</Link>
          </span>
        </div>
      )}

      <div className={cn('flex flex-col gap-4', !hasPro && 'opacity-60 pointer-events-none')}>
        <label className='flex items-center justify-between gap-4 rounded-lg border-2 border-foreground/20 bg-card p-3'>
          <span className='min-w-0'>
            <span className='block text-sm font-bold text-foreground'>{settings.enabled ? t('Assistant is on') : t('Assistant is off')}</span>
            <span className='block text-xs text-foreground/60'>{settings.enabled ? t('Turning it off hides it from the group menu, stops all reading and takes its agreement out of your group agreements.') : t('Turning it on adds an agreement about sharing with a third-party AI to your group agreements, and tells your members. Axl only reads the posts and details of members who agree.')}</span>
          </span>
          <Switch checked={settings.enabled} onCheckedChange={turnOn} disabled={saving || !hasPro} data-testid='assistant-enabled' aria-label={t('Group Assistant')} />
        </label>

        {settings.enabled && (
          <>
            {consent && (
              <p className='m-0 text-sm text-foreground/80' data-testid='assistant-consent-count'>
                {t('{{agreed}} of {{members}} members have agreed to share with Axl. Nothing anyone else posts is read. Axl never sees anyone’s name: everyone, you included, is shown to it as a label such as “Member 7”, and you see real names in its answers.', consent)}
              </p>
            )}
            <div>
              <h3 className='m-0 mb-1 text-sm font-bold text-foreground'>{t('Spaces it can read')}</h3>
              <p className='m-0 mb-2 text-xs text-foreground/60'>{t('Axl reads nothing outside this list, and never direct messages.')}</p>
              <div className='flex flex-wrap gap-1.5'>
                {spaces.map(space => {
                  const on = settings.readableGroupIds.includes(space.id)
                  return (
                    <button
                      key={space.id}
                      type='button'
                      onClick={() => toggleSpace(space.id)}
                      disabled={saving}
                      aria-pressed={on}
                      data-testid='assistant-space'
                      className={cn(
                        'inline-flex items-center gap-1 h-8 px-3 rounded-full border-2 text-xs font-semibold',
                        on ? 'border-selected bg-selected/15 text-foreground' : 'border-foreground/20 bg-card text-foreground/70'
                      )}
                    >
                      {on && <Check className='w-3.5 h-3.5 text-selected' strokeWidth={2.5} />}
                      {space.isGroup ? t('{{name}} (group posts)', { name: space.name }) : space.name}
                    </button>
                  )
                })}
              </div>
            </div>

            <label className='flex items-center justify-between gap-4 rounded-lg border-2 border-foreground/15 bg-card p-3'>
              <span className='min-w-0'>
                <span className='block text-sm font-semibold text-foreground'>{t('Let Axl see who your members are')}</span>
                <span className='block text-xs text-foreground/60'>{t('When each person joined and when they last posted or replied in this group, under a label such as “Member 7” instead of their name. Nothing else about them. Axl can then answer questions like who is new, who has been here three months, and who has gone quiet.')}</span>
              </span>
              <Switch checked={!!settings.readMembers} onCheckedChange={value => save({ readMembers: value })} disabled={saving} data-testid='assistant-read-members' aria-label={t('Let Axl see who your members are')} />
            </label>

            <div>
              <h3 className='m-0 mb-1 text-sm font-bold text-foreground'>{t('What it can do')}</h3>
              <p className='m-0 mb-2 text-xs text-foreground/60'>{t('Each takes effect at once.')}</p>
              <div className='flex flex-col gap-2'>
                {abilities.map(([key, label, help]) => (
                  <label key={key} className='flex items-center justify-between gap-4 rounded-lg border-2 border-foreground/15 bg-card p-3'>
                    <span className='min-w-0'>
                      <span className='block text-sm font-semibold text-foreground'>{label}</span>
                      <span className='block text-xs text-foreground/60'>{help}</span>
                    </span>
                    <Switch checked={!!settings[key]} onCheckedChange={value => save({ [key]: value })} disabled={saving} aria-label={label} />
                  </label>
                ))}
              </div>
            </div>

            <VoiceNote
              groupId={groupId}
              saved={assistant.myVoice || ''}
              maxLength={assistant.myVoiceMaxLength || 1000}
              onSaved={myVoice => setAssistant(current => ({ ...current, myVoice }))}
            />

            <div>
              <h3 className='m-0 mb-1 text-sm font-bold text-foreground'>{t('Where it runs')}</h3>
              <p className='m-0 text-xs text-foreground/60'>{t('Claude, a model hosted by Anthropic. Anthropic does not train its models on what is sent through its API, and deletes it within 30 days unless a request is flagged for misuse.')}</p>
            </div>

            <Link to={groupUrl(group.slug, 'assistant')} className='self-start text-sm font-bold text-selected' data-testid='assistant-open'>
              {t('Open the Group Assistant')}
            </Link>
          </>
        )}
      </div>

      {error && <p className='m-0 text-sm text-accent' role='alert'>{error}</p>}
    </div>
  )
}
