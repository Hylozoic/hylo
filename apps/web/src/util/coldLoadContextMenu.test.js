import { isDrawerNavLayout } from 'util/mobile'
import { shouldOpenContextMenuOnColdLoad } from './coldLoadContextMenu'

jest.mock('util/mobile', () => ({
  isDrawerNavLayout: jest.fn()
}))

describe('shouldOpenContextMenuOnColdLoad', () => {
  beforeEach(() => {
    isDrawerNavLayout.mockReturnValue(true)
  })

  it('opens the menu when the screen cannot show menu and view together', () => {
    expect(shouldOpenContextMenuOnColdLoad({
      pathname: '/groups/hylo/all',
      viewportWidth: 390
    })).toBe(true)
    expect(isDrawerNavLayout).toHaveBeenCalledWith(390)
  })

  it('leaves a wide layout on the view', () => {
    isDrawerNavLayout.mockReturnValue(false)
    expect(shouldOpenContextMenuOnColdLoad({
      pathname: '/groups/hylo/all',
      viewportWidth: 1200
    })).toBe(false)
  })

  it('leaves post links on the post', () => {
    expect(shouldOpenContextMenuOnColdLoad({
      pathname: '/groups/hylo/post/12',
      viewportWidth: 390
    })).toBe(false)
    expect(shouldOpenContextMenuOnColdLoad({
      pathname: '/groups/hylo/chat',
      search: '?postId=12',
      viewportWidth: 390
    })).toBe(false)
  })

  it('leaves invite and DM thread links on their destination', () => {
    expect(shouldOpenContextMenuOnColdLoad({
      pathname: '/groups/hylo/join/abc',
      viewportWidth: 390
    })).toBe(false)
    expect(shouldOpenContextMenuOnColdLoad({
      pathname: '/messages/99',
      viewportWidth: 390
    })).toBe(false)
  })
})
