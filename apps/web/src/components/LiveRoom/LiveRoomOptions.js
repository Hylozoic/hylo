import { ChevronDown, ChevronRight, Video, Volume2 } from 'lucide-react'
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from 'util/index'

/**
 * The part of the post editor that only a live room has: whether the room is
 * video or audio, for an audio room whether listeners ask to speak, and the
 * room's own settings over its group's (collapsed, "Use the group's settings"
 * until someone changes one).
 * `onChange` is given the fields that changed: { liveRoomMode }, { liveRoomSpeakers }
 * or { liveRoomSettings } (only the settings this room sets for itself).
 */
export default function LiveRoomOptions ({ mode = 'video', speakers = 'open', settings, disabled, onChange }) {
  const { t } = useTranslation()
  const modes = [['video', t('Video room'), Video], ['audio', t('Audio room'), Volume2]]

  return (
    <div className='flex flex-col gap-2 border-2 border-transparent bg-input rounded-md p-2' data-testid='live-room-options'>
      <div className='flex flex-wrap items-center gap-2'>
        <div className='text-xs text-foreground/50 w-[100px]'>{t('Room')}</div>
        {modes.map(([id, label, Icon]) => (
          <button
            key={id}
            type='button'
            disabled={disabled}
            onClick={() => onChange({ liveRoomMode: id })}
            aria-pressed={mode === id}
            data-testid={`live-room-mode-${id}`}
            className={cn(
              'inline-flex items-center gap-1.5 h-8 px-3 rounded-full border-2 text-xs font-semibold transition-colors',
              mode === id ? 'border-events bg-events text-white' : 'border-foreground/20 bg-transparent text-foreground/70'
            )}
          >
            <Icon className='w-4 h-4' />{label}
          </button>
        ))}
      </div>
      {mode === 'audio' && (
        <label className='flex items-start gap-2 text-xs text-foreground/80 sm:pl-[108px]'>
          <input
            type='checkbox'
            className='mt-0.5'
            disabled={disabled}
            checked={speakers === 'stage'}
            onChange={event => onChange({ liveRoomSpeakers: event.target.checked ? 'stage' : 'open' })}
            data-testid='live-room-stage'
          />
          <span>
            <b className='block text-foreground'>{t('Listeners ask to speak')}</b>
            {t('For larger rooms. You and the stewards speak; everyone else listens until one of you lets them up.')}
          </span>
        </label>
      )}
      <RoomSettings mode={mode} settings={settings || {}} disabled={disabled} onChange={liveRoomSettings => onChange({ liveRoomSettings })} />
      <p className='m-0 text-xs text-foreground/60'>
        {t('Leave the end time empty for a room that is always there. With an end time, the room is over once that has passed.')}
      </p>
    </div>
  )
}

// Each setting a room can set for itself, with its choices; '' follows the group's setting
function roomSettingChoices (t, mode) {
  const yesNo = [['true', t('Yes')], ['false', t('No')]]
  return [
    ['micOnJoin', t('Microphones when people join'), [['muted', t('Muted')], ['unmuted', t('Unmuted')], ['choice', t('Each person’s choice')]]],
    mode === 'video' && ['cameraPrompt', t('Ask people to turn their camera on'), yesNo],
    mode === 'video' && ['screenShare', t('Who can share their screen'), [['everyone', t('Everyone')], ['hosts', t('Hosts only')]]],
    mode === 'video' && ['askToSpeak', t('People ask before speaking'), yesNo],
    ['chat', t('Chat'), [['on', t('Everyone can write')], ['hosts', t('Only hosts can write')], ['off', t('Off')]]],
    ['knock', t('Guests knock to come in'), yesNo]
  ].filter(Boolean)
}

const BOOLEAN_SETTINGS = ['cameraPrompt', 'askToSpeak', 'knock']

function RoomSettings ({ mode, settings, disabled, onChange }) {
  const { t } = useTranslation()
  const changed = Object.keys(settings).length
  const [open, setOpen] = useState(changed > 0)
  const set = (key, value) => {
    const next = { ...settings }
    if (value === '') delete next[key]
    else next[key] = BOOLEAN_SETTINGS.includes(key) ? value === 'true' : value
    onChange(next)
  }
  return (
    <div className='flex flex-col gap-2' data-testid='live-room-settings'>
      <button
        type='button'
        onClick={() => setOpen(now => !now)}
        aria-expanded={open}
        className='self-start inline-flex items-center gap-1 text-xs font-semibold text-foreground/80'
        data-testid='live-room-settings-toggle'
      >
        {open ? <ChevronDown className='w-4 h-4' /> : <ChevronRight className='w-4 h-4' />}
        {t('Room settings')}
        <span className='font-normal text-foreground/60'>· {changed ? t('Changed for this room: {{count}}', { count: changed }) : t('Use the group’s settings')}</span>
      </button>
      {open && (
        <div className='flex flex-col gap-2 sm:pl-[108px]'>
          {roomSettingChoices(t, mode).map(([key, label, choices]) => (
            <label key={key} className='flex flex-wrap items-center justify-between gap-2 text-xs text-foreground/80'>
              <span>{label}</span>
              <select
                value={key in settings ? String(settings[key]) : ''}
                disabled={disabled}
                onChange={event => set(key, event.target.value)}
                className='h-8 rounded-md border-2 border-foreground/20 bg-card px-2 text-xs text-foreground'
                data-testid={`live-room-setting-${key}`}
              >
                <option value=''>{t('Group’s setting')}</option>
                {choices.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
              </select>
            </label>
          ))}
          <p className='m-0 text-xs text-foreground/60'>{t('Guests knock only in a room on a public post. Only you and the group’s stewards and moderators can change these.')}</p>
          {changed > 0 && (
            <button type='button' disabled={disabled} onClick={() => onChange({})} className='self-start text-xs font-semibold text-selected' data-testid='live-room-settings-reset'>
              {t('Use the group’s settings')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
