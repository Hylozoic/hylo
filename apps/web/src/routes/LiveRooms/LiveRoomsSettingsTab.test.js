import React from 'react'
import { render, screen } from 'util/testing/reactTestingLibraryExtended'
import LiveRoomsSettingsTab from './LiveRoomsSettingsTab'

const mockDispatch = jest.fn()

jest.mock('react-redux', () => ({
  ...jest.requireActual('react-redux'),
  useDispatch: () => mockDispatch
}))

const settings = { enabled: true, starters: 'stewards', captions: true, recording: true, keepTranscripts: true, keepTranscriptsSince: null }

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

  it('without live rooms in the plan, says rooms are part of Hylo Pro', async () => {
    const features = { liveAudioVideo: false, recording: false, transcriptions: false }
    answer(features)
    render(<LiveRoomsSettingsTab group={groupWith(features)} />)

    expect(await screen.findByTestId('live-rooms-settings-locked')).toHaveTextContent('Live rooms are part of Hylo Pro.')
    expect(screen.getByTestId('live-rooms-enabled')).toBeDisabled()
  })
})
