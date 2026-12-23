import React from 'react'
import userEvent from '@testing-library/user-event'
import { render, screen } from 'util/testing/reactTestingLibraryExtended'
import LiveRoomOptions from './LiveRoomOptions'

describe('LiveRoomOptions room settings', () => {
  it('uses the group\'s settings until someone changes one, and sends only what the room sets for itself', async () => {
    const onChange = jest.fn()
    render(<LiveRoomOptions mode='video' settings={{}} onChange={onChange} />)
    const toggle = screen.getByTestId('live-room-settings-toggle')
    expect(toggle).toHaveTextContent('Use the group’s settings')
    expect(screen.queryByTestId('live-room-setting-chat')).not.toBeInTheDocument()

    await userEvent.click(toggle)
    await userEvent.selectOptions(screen.getByTestId('live-room-setting-screenShare'), 'hosts')
    expect(onChange).toHaveBeenLastCalledWith({ liveRoomSettings: { screenShare: 'hosts' } })
    await userEvent.selectOptions(screen.getByTestId('live-room-setting-askToSpeak'), 'true')
    expect(onChange).toHaveBeenLastCalledWith({ liveRoomSettings: { askToSpeak: true } })
  })

  it('opens on a room that sets its own, lets each go back to the group\'s, and leaves video-only settings out of an audio room', async () => {
    const onChange = jest.fn()
    render(<LiveRoomOptions mode='audio' settings={{ chat: 'off', micOnJoin: 'muted' }} onChange={onChange} />)
    expect(screen.getByTestId('live-room-settings-toggle')).toHaveTextContent('Changed for this room: 2')
    expect(screen.getByTestId('live-room-setting-chat')).toHaveValue('off')
    expect(screen.queryByTestId('live-room-setting-screenShare')).not.toBeInTheDocument()
    expect(screen.queryByTestId('live-room-setting-askToSpeak')).not.toBeInTheDocument()

    await userEvent.selectOptions(screen.getByTestId('live-room-setting-chat'), '')
    expect(onChange).toHaveBeenLastCalledWith({ liveRoomSettings: { micOnJoin: 'muted' } })
    await userEvent.click(screen.getByTestId('live-room-settings-reset'))
    expect(onChange).toHaveBeenLastCalledWith({ liveRoomSettings: {} })
  })
})
