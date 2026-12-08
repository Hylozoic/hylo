import { Video, Volume2 } from 'lucide-react'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from 'util/index'

/**
 * The part of the post editor that only a live room has: whether the room is
 * video or audio, and, for an audio room, whether listeners ask to speak.
 * `onChange` is given the fields that changed: { liveRoomMode } or { liveRoomSpeakers }.
 */
export default function LiveRoomOptions ({ mode = 'video', speakers = 'open', disabled, onChange }) {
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
      <p className='m-0 text-xs text-foreground/60'>
        {t('Leave the end time empty for a room that is always there. With an end time, the room is over once that has passed.')}
      </p>
    </div>
  )
}
