import React, { useEffect, useState } from 'react'
import { useDispatch } from 'react-redux'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Lock, MessageSquare, MessageSquareOff, Mic, MicOff, MonitorUp, ShieldCheck, UserCog, Users, Video } from 'lucide-react'
import { groupUrl } from '@hylo/navigation'
import Loading from 'components/Loading'
import { Switch } from 'components/ui/switch'
import useProFeature from 'hooks/useProFeature'
import { fetchGroupLiveRooms, updateLiveRoomSettings } from 'store/actions/liveRooms'
import { cn } from 'util/index'
import { groupHasPro } from 'util/liveRooms'

// A choice of one from a few, each a button with a line of help, saved when picked
function OptionGroup ({ title, help, options, value, onPick, disabled, testId }) {
  return (
    <div>
      <h3 className='m-0 text-sm font-bold text-foreground'>{title}</h3>
      {help && <p className='m-0 mt-0.5 text-xs text-foreground/60'>{help}</p>}
      <div className='mt-2 flex flex-col gap-2'>
        {options.map(([id, Icon, label, optionHelp]) => (
          <button
            key={id}
            type='button'
            onClick={() => value !== id && onPick(id)}
            disabled={disabled}
            aria-pressed={value === id}
            data-testid={`${testId}-${id}`}
            className={cn(
              'flex items-start gap-3 text-left rounded-lg border-2 bg-card p-3',
              value === id ? 'border-selected' : 'border-foreground/15'
            )}
          >
            <Icon className='w-4 h-4 mt-0.5 shrink-0 text-foreground/70' />
            <span className='min-w-0'>
              <span className='block text-sm font-semibold text-foreground'>{label}</span>
              <span className='block text-xs text-foreground/60'>{optionHelp}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}

// Says a setting needs a higher Hylo Pro plan than the group has, with a link to its plans
function NeedsHigherPlan ({ group, testId, children }) {
  const { t } = useTranslation()
  return (
    <span className='flex items-start gap-1.5 mt-1.5 text-xs text-foreground/80' data-testid={testId}>
      <Lock className='w-3.5 h-3.5 mt-px shrink-0' />
      <span>
        {children}{' '}
        <Link to={groupUrl(group.slug, 'settings/billing')} className='font-bold text-accent underline'>{t('See Hylo Pro')}</Link>
      </span>
    </span>
  )
}

/**
 * Group Settings, Live rooms: where stewards turn rooms on or off for the
 * group, choose who may open one, and how people come into every room (their
 * microphone, whether they are asked for their camera, and who may share a
 * screen). Each change is saved at once.
 * Rooms are the liveAudioVideo Hylo Pro feature; recording and saved transcripts
 * are their own features (recording, transcriptions), which need a higher plan.
 */
export default function LiveRoomsSettingsTab ({ group }) {
  const dispatch = useDispatch()
  const { t } = useTranslation()
  const [state, setState] = useState(null)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const groupId = group?.id
  const groupHasRooms = useProFeature(group, 'liveAudioVideo')
  const groupHasRecording = useProFeature(group, 'recording')
  const groupHasTranscripts = useProFeature(group, 'transcriptions')

  useEffect(() => {
    if (!groupId) return
    let cancelled = false
    dispatch(fetchGroupLiveRooms(groupId)).then(response => {
      if (cancelled) return
      const result = response?.payload?.data?.groupLiveRooms
      if (response?.error || !result) setError(response?.payload?.message || t('Something went wrong. Please try again.'))
      else setState(result)
    })
    return () => { cancelled = true }
  }, [dispatch, groupId, t])

  if (!state) return error ? <p className='text-accent' role='alert'>{error}</p> : <Loading />

  const { settings } = state
  // The server is the authority (it checks again on every save); either source unlocks a setting
  const features = state.features || {}
  const hasRooms = groupHasRooms || !!features.liveAudioVideo
  const hasRecording = groupHasRecording || !!features.recording
  const hasTranscripts = groupHasTranscripts || !!features.transcriptions
  const save = async change => {
    const before = state
    // Shown at once; put back if the server refuses
    setState({ ...state, settings: { ...settings, ...change } })
    setSaving(true)
    setError(null)
    const response = await dispatch(updateLiveRoomSettings(groupId, change))
    const result = response?.payload?.data?.updateLiveRoomSettings
    setSaving(false)
    if (response?.error || !result) {
      setState(before)
      setError(response?.payload?.message || t('Something went wrong. Please try again.'))
      return
    }
    setState(result)
  }

  const starters = [
    ['stewards', ShieldCheck, t('Stewards'), t('Members can join rooms, but only stewards can open one.')],
    ['members', Users, t('Any member'), t('Anyone in the group can open a room.')]
  ]
  const micChoices = [
    ['muted', MicOff, t('Muted'), t('Everyone comes in with their microphone off.')],
    ['unmuted', Mic, t('Unmuted'), t('Everyone comes in with their microphone on, ready to talk.')],
    ['choice', UserCog, t('Each person’s choice'), t('People come in the way they left their microphone in their last room.')]
  ]
  const chatChoices = [
    ['on', MessageSquare, t('Everyone can write'), t('Anyone in a room can write in its chat.')],
    ['hosts', ShieldCheck, t('Only hosts can write'), t('For announcements: the room’s host, stewards and moderators write, and everyone reads.')],
    ['off', MessageSquareOff, t('Off'), t('Rooms have no chat. What was written before stays.')]
  ]
  const sharers = [
    ['everyone', MonitorUp, t('Everyone'), t('Anyone in a video room can share their screen.')],
    ['hosts', ShieldCheck, t('Hosts only'), t('The room’s host, stewards and moderators can share. Anyone else asks, and a host can allow them.')]
  ]

  return (
    <div className='flex flex-col gap-4' data-testid='live-rooms-settings'>
      <div className='flex items-start gap-3'>
        <span className='grid place-items-center w-9 h-9 rounded-lg bg-selected/20 text-selected shrink-0'><Video className='w-5 h-5' /></span>
        <div className='min-w-0'>
          <h2 className='m-0 text-foreground font-bold'>{t('Live rooms')}</h2>
          <p className='m-0 mt-1 text-sm text-foreground/70'>{t('Audio and video rooms people can drop into. Each room is a post: make one with Create, choosing Live room, and find them all in your group’s Live rooms view.')}</p>
        </div>
      </div>

      {!hasRooms && (
        <div className='flex items-start gap-2 rounded-lg border-2 border-foreground/20 bg-card p-3 text-sm text-foreground/80' data-testid='live-rooms-settings-locked'>
          <Lock className='w-4 h-4 mt-0.5 shrink-0' />
          <span>
            {/* A group with Pro on a plan without rooms is told rooms need a higher plan, not Pro itself */}
            {groupHasPro(group) ? t('Live rooms come with a higher Hylo Pro plan.') : t('Live rooms are part of Hylo Pro.')}{' '}
            <Link to={groupUrl(group.slug, 'settings/billing')} className='font-bold text-accent underline'>{t('See Hylo Pro')}</Link>
          </span>
        </div>
      )}

      <div className={cn('flex flex-col gap-4', !hasRooms && 'opacity-60 pointer-events-none')}>
        <label className='flex items-center justify-between gap-4 rounded-lg border-2 border-foreground/20 bg-card p-3'>
          <span className='min-w-0'>
            <span className='block text-sm font-bold text-foreground'>{settings.enabled ? t('Live rooms are on') : t('Live rooms are off')}</span>
            <span className='block text-xs text-foreground/60'>{settings.enabled ? t('Turning them off closes every room to new people. Rooms are kept and come back when you turn this on again.') : t('Turning them on shows your rooms to members again.')}</span>
          </span>
          <Switch checked={settings.enabled} onCheckedChange={enabled => save({ enabled })} disabled={saving || !hasRooms} data-testid='live-rooms-enabled' aria-label={t('Live rooms')} />
        </label>

        {settings.enabled && (
          <div>
            <h3 className='m-0 mb-2 text-sm font-bold text-foreground'>{t('Who can open a room')}</h3>
            <div className='flex flex-col gap-2'>
              {starters.map(([id, Icon, label, help]) => (
                <button
                  key={id}
                  type='button'
                  onClick={() => settings.starters !== id && save({ starters: id })}
                  disabled={saving}
                  aria-pressed={settings.starters === id}
                  data-testid={`live-rooms-starters-${id}`}
                  className={cn(
                    'flex items-start gap-3 text-left rounded-lg border-2 bg-card p-3',
                    settings.starters === id ? 'border-selected' : 'border-foreground/15'
                  )}
                >
                  <Icon className='w-4 h-4 mt-0.5 shrink-0 text-foreground/70' />
                  <span className='min-w-0'>
                    <span className='block text-sm font-semibold text-foreground'>{label}</span>
                    <span className='block text-xs text-foreground/60'>{help}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {settings.enabled && (
          <OptionGroup
            title={t('Microphones when people join')}
            options={micChoices}
            value={settings.micOnJoin || 'muted'}
            onPick={micOnJoin => save({ micOnJoin })}
            disabled={saving}
            testId='live-rooms-mic'
          />
        )}

        {settings.enabled && (
          <label className='flex items-center justify-between gap-4 rounded-lg border-2 border-foreground/15 bg-card p-3'>
            <span className='min-w-0'>
              <span className='block text-sm font-semibold text-foreground'>{t('Ask people to turn their camera on')}</span>
              <span className='block text-xs text-foreground/60'>{t('Someone who comes into a video room with their camera off is asked to turn it on. They can say not now.')}</span>
            </span>
            <Switch checked={!!settings.cameraPrompt} onCheckedChange={cameraPrompt => save({ cameraPrompt })} disabled={saving} data-testid='live-rooms-camera-prompt' aria-label={t('Ask people to turn their camera on')} />
          </label>
        )}

        {settings.enabled && (
          <OptionGroup
            title={t('Who can share their screen')}
            help={t('Hosts can stop anyone’s screen share and mute anyone in a room, whichever you choose.')}
            options={sharers}
            value={settings.screenShare || 'everyone'}
            onPick={screenShare => save({ screenShare })}
            disabled={saving}
            testId='live-rooms-screen-share'
          />
        )}

        {settings.enabled && (
          <label className='flex items-center justify-between gap-4 rounded-lg border-2 border-foreground/15 bg-card p-3'>
            <span className='min-w-0'>
              <span className='block text-sm font-semibold text-foreground'>{t('People ask before speaking')}</span>
              <span className='block text-xs text-foreground/60'>{t('In video rooms, people who are not hosts raise a hand, and a host lets them speak. For larger rooms.')}</span>
            </span>
            <Switch checked={!!settings.askToSpeak} onCheckedChange={askToSpeak => save({ askToSpeak })} disabled={saving} data-testid='live-rooms-ask-to-speak' aria-label={t('People ask before speaking')} />
          </label>
        )}

        {settings.enabled && (
          <OptionGroup
            title={t('Chat in rooms')}
            options={chatChoices}
            value={settings.chat || 'on'}
            onPick={chat => save({ chat })}
            disabled={saving}
            testId='live-rooms-chat'
          />
        )}

        {settings.enabled && (
          <label className='flex items-center justify-between gap-4 rounded-lg border-2 border-foreground/15 bg-card p-3'>
            <span className='min-w-0'>
              <span className='block text-sm font-semibold text-foreground'>{t('Guests knock to come in')}</span>
              <span className='block text-xs text-foreground/60'>{t('In a room on a public post, people from outside the group wait until a member of the group in the room lets them in.')}</span>
            </span>
            <Switch checked={!!settings.knock} onCheckedChange={knock => save({ knock })} disabled={saving} data-testid='live-rooms-knock' aria-label={t('Guests knock to come in')} />
          </label>
        )}

        {settings.enabled && (
          <p className='m-0 text-xs text-foreground/60'>{t('These are the defaults for every room. A room’s host can change them for one room in its post.')}</p>
        )}

        {settings.enabled && (
          <label className='flex items-center justify-between gap-4 rounded-lg border-2 border-foreground/15 bg-card p-3'>
            <span className='min-w-0'>
              <span className='block text-sm font-semibold text-foreground'>{t('Live captions')}</span>
              <span className='block text-xs text-foreground/60'>{t('What people say in a room is shown as text while they speak, and in a transcript beside the room. It is not saved. Captions use caption minutes for the whole time each person is in a room, whether or not they speak.')}</span>
            </span>
            <Switch checked={!!settings.captions} onCheckedChange={captions => save({ captions })} disabled={saving} data-testid='live-rooms-captions' aria-label={t('Live captions')} />
          </label>
        )}

        {settings.enabled && settings.captions && (
          <label className='flex items-center justify-between gap-4 rounded-lg border-2 border-foreground/15 bg-card p-3'>
            <span className='min-w-0'>
              <span className='block text-sm font-semibold text-foreground'>{t('Keep transcripts')}</span>
              <span className='block text-xs text-foreground/60'>{t('When a room ends, what the captions heard is kept for members of this group to read and search. Everyone in the room is told. Only rooms that start after you turn this on are kept.')}</span>
              {!hasTranscripts && <NeedsHigherPlan group={group} testId='live-rooms-transcripts-plan'>{t('Saved transcripts come with a higher Hylo Pro plan.')}</NeedsHigherPlan>}
            </span>
            <Switch checked={hasTranscripts && !!settings.keepTranscripts} onCheckedChange={keepTranscripts => save({ keepTranscripts })} disabled={saving || !hasTranscripts} data-testid='live-rooms-keep-transcripts' aria-label={t('Keep transcripts')} />
          </label>
        )}

        {settings.enabled && (
          <label className='flex items-center justify-between gap-4 rounded-lg border-2 border-foreground/15 bg-card p-3'>
            <span className='min-w-0'>
              <span className='block text-sm font-semibold text-foreground'>{t('Stewards can record rooms')}</span>
              <span className='block text-xs text-foreground/60'>{t('Everyone in the room is shown that it is being recorded. Recordings can be watched by members of this group only, and count toward your group’s recording minutes and storage.')}</span>
              {!hasRecording && <NeedsHigherPlan group={group} testId='live-rooms-recording-plan'>{t('Recording comes with a higher Hylo Pro plan.')}</NeedsHigherPlan>}
            </span>
            <Switch checked={hasRecording && !!settings.recording} onCheckedChange={recording => save({ recording })} disabled={saving || !hasRecording} data-testid='live-rooms-recording' aria-label={t('Stewards can record rooms')} />
          </label>
        )}

        <div className='flex flex-wrap gap-x-4 gap-y-1'>
          <Link to={groupUrl(group.slug, 'live-rooms')} className='text-sm font-bold text-selected' data-testid='live-rooms-settings-view-link'>
            {t('Open the Live rooms view')}
          </Link>
          <Link to={groupUrl(group.slug, 'rooms')} className='text-sm font-bold text-selected' data-testid='live-rooms-settings-records-link'>
            {t('Recordings and transcripts')}
          </Link>
        </div>
      </div>

      {error && <p className='m-0 text-sm text-accent' role='alert'>{error}</p>}
    </div>
  )
}
