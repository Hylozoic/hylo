import React from 'react'
import userEvent from '@testing-library/user-event'
import { render, screen } from 'util/testing/reactTestingLibraryExtended'
import LiveRoomsSettingsTab from './LiveRoomsSettingsTab'

const mockDispatch = jest.fn()

jest.mock('react-redux', () => ({
  ...jest.requireActual('react-redux'),
  useDispatch: () => mockDispatch
}))

const settings = { enabled: true, starters: 'stewards', captions: true, recording: true, keepTranscripts: true, keepTranscriptsSince: null, micOnJoin: 'muted', cameraPrompt: false, screenShare: 'everyone', chat: 'on', askToSpeak: false, knock: false }

// What the groupLiveRooms query answers, for a group whose plan has these features
function answer (features) {
  mockDispatch.mockResolvedValue({ payload: { data: { groupLiveRooms: { features, configured: true, settings, canManage: true, canOpen: true, modes: ['video', 'audio'], liveCount: 0 } } } })
}

const groupWith = proFeatures => ({ id: '42', slug: 'regen-studio', proState: 'active', proFeatures })

describe('LiveRoomsSettingsTab', () => {
  beforeEach(() => mockDispatch.mockReset())

  it('on Pro, offers rooms and captions but says recording and saved transcripts need a higher plan', async () => {
    const features = { liveAudioVideo: true, recording: false, transcriptions: false }
    answer(features)
    render(<LiveRoomsSettingsTab group={groupWith(features)} />)

    expect(await screen.findByTestId('live-rooms-settings')).toBeInTheDocument()
    expect(screen.queryByTestId('live-rooms-settings-locked')).not.toBeInTheDocument()
    expect(screen.getByTestId('live-rooms-captions')).not.toBeDisabled()

    // Saved settings left on from a higher plan show as off, and can't be changed
    expect(screen.getByTestId('live-rooms-recording')).toBeDisabled()
    expect(screen.getByTestId('live-rooms-recording')).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByTestId('live-rooms-recording-plan')).toHaveTextContent('Recording comes with a higher Hylo Pro plan.')
    expect(screen.getByTestId('live-rooms-keep-transcripts')).toBeDisabled()
    expect(screen.getByTestId('live-rooms-keep-transcripts')).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByTestId('live-rooms-transcripts-plan')).toHaveTextContent('Saved transcripts come with a higher Hylo Pro plan.')
  })

  it('on Pro Plus, recording and saved transcripts are there to turn on', async () => {
    const features = { liveAudioVideo: true, recording: true, transcriptions: true }
    answer(features)
    render(<LiveRoomsSettingsTab group={groupWith(features)} />)

    expect(await screen.findByTestId('live-rooms-recording')).not.toBeDisabled()
    expect(screen.getByTestId('live-rooms-recording')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('live-rooms-keep-transcripts')).not.toBeDisabled()
    expect(screen.queryByTestId('live-rooms-recording-plan')).not.toBeInTheDocument()
    expect(screen.queryByTestId('live-rooms-transcripts-plan')).not.toBeInTheDocument()
  })

  it('lets a steward choose how people come in: microphone, a camera prompt, and who may share their screen', async () => {
    const features = { liveAudioVideo: true, recording: true, transcriptions: true }
    answer(features)
    render(<LiveRoomsSettingsTab group={groupWith(features)} />)

    expect(await screen.findByTestId('live-rooms-mic-muted')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('live-rooms-camera-prompt')).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByTestId('live-rooms-screen-share-everyone')).toHaveAttribute('aria-pressed', 'true')

    // Each choice is saved at once, as only that setting
    const saved = () => mockDispatch.mock.calls[mockDispatch.mock.calls.length - 1][0].graphql.variables.settings
    mockDispatch.mockResolvedValue({ payload: { data: { updateLiveRoomSettings: { features, settings: { ...settings, micOnJoin: 'choice' } } } } })
    await userEvent.click(screen.getByTestId('live-rooms-mic-choice'))
    expect(saved()).toEqual({ micOnJoin: 'choice' })
    expect(await screen.findByTestId('live-rooms-mic-choice')).toHaveAttribute('aria-pressed', 'true')

    mockDispatch.mockResolvedValue({ payload: { data: { updateLiveRoomSettings: { features, settings: { ...settings, micOnJoin: 'choice', cameraPrompt: true } } } } })
    await userEvent.click(screen.getByTestId('live-rooms-camera-prompt'))
    expect(saved()).toEqual({ cameraPrompt: true })

    mockDispatch.mockResolvedValue({ payload: { data: { updateLiveRoomSettings: { features, settings: { ...settings, micOnJoin: 'choice', cameraPrompt: true, screenShare: 'hosts' } } } } })
    await userEvent.click(screen.getByTestId('live-rooms-screen-share-hosts'))
    expect(saved()).toEqual({ screenShare: 'hosts' })
    expect(await screen.findByTestId('live-rooms-screen-share-hosts')).toHaveAttribute('aria-pressed', 'true')
  })

  it('lets a steward choose the chat, asking before speaking and knocking for every room', async () => {
    const features = { liveAudioVideo: true, recording: true, transcriptions: true }
    answer(features)
    render(<LiveRoomsSettingsTab group={groupWith(features)} />)
    expect(await screen.findByTestId('live-rooms-chat-on')).toHaveAttribute('aria-pressed', 'true')

    const saved = () => mockDispatch.mock.calls[mockDispatch.mock.calls.length - 1][0].graphql.variables.settings
    mockDispatch.mockResolvedValue({ payload: { data: { updateLiveRoomSettings: { features, settings: { ...settings, chat: 'hosts' } } } } })
    await userEvent.click(screen.getByTestId('live-rooms-chat-hosts'))
    expect(saved()).toEqual({ chat: 'hosts' })
    expect(await screen.findByTestId('live-rooms-chat-hosts')).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByTestId('live-rooms-ask-to-speak'))
    expect(saved()).toEqual({ askToSpeak: true })
    await userEvent.click(screen.getByTestId('live-rooms-knock'))
    expect(saved()).toEqual({ knock: true })
  })

  it('on a Hylo Pro plan without live rooms, says rooms come with a higher plan', async () => {
    const features = { liveAudioVideo: false, recording: false, transcriptions: false }
    answer(features)
    render(<LiveRoomsSettingsTab group={groupWith(features)} />)

    const locked = await screen.findByTestId('live-rooms-settings-locked')
    expect(locked).toHaveTextContent('Live rooms come with a higher Hylo Pro plan.')
    expect(locked.querySelector('a')).toHaveAttribute('href', '/groups/regen-studio/settings/billing')
    expect(screen.getByTestId('live-rooms-enabled')).toBeDisabled()
  })

  it('without Hylo Pro, says rooms are part of Hylo Pro', async () => {
    const features = { liveAudioVideo: false, recording: false, transcriptions: false }
    answer(features)
    render(<LiveRoomsSettingsTab group={{ ...groupWith(features), proState: 'none' }} />)

    expect(await screen.findByTestId('live-rooms-settings-locked')).toHaveTextContent('Live rooms are part of Hylo Pro.')
  })

  it('says rooms are posts, found in the Live rooms view, and links there and to recordings and transcripts', async () => {
    const features = { liveAudioVideo: true, recording: true, transcriptions: true }
    answer(features)
    render(<LiveRoomsSettingsTab group={groupWith(features)} />)

    expect(await screen.findByTestId('live-rooms-settings')).toHaveTextContent('Each room is a post')
    expect(screen.queryByText(/group’s menu/)).not.toBeInTheDocument()
    expect(screen.getByTestId('live-rooms-settings-view-link')).toHaveAttribute('href', '/groups/regen-studio/live-rooms')
    expect(screen.getByTestId('live-rooms-settings-records-link')).toHaveAttribute('href', '/groups/regen-studio/rooms')
  })
})
