import React from 'react'
import { useLocation } from 'react-router-dom'
import * as presenter from '@hylo/presenters/GroupViewPresenter'
import useRouteParams from 'hooks/useRouteParams'
import orm from 'store/models'
import { AllTheProviders, fireEvent, render, screen } from 'util/testing/reactTestingLibraryExtended'
import ContextMenu from './ContextMenu'
import ContextMenuGrid from './ContextMenuGrid'

jest.mock('driver.js', () => ({ driver: jest.fn() }))
jest.mock('hooks/useRouteParams', () => jest.fn())
jest.mock('@hylo/presenters/GroupViewPresenter', () => {
  const actual = jest.requireActual('@hylo/presenters/GroupViewPresenter')
  return {
    ...actual,
    __esModule: true,
    // With the item Hylo Pro adds, unless the real menu already has it
    getStaticMenuViews: args => {
      const views = actual.getStaticMenuViews(args)
      return args.isMyContext && !views.some(v => v.type === 'support')
        ? [...views, { type: 'support', context: 'my', icon: 'Heart', name: 'view-my-support', id: 'view-my-support', order: 99 }]
        : views
    }
  }
})

const NOTHING = { hasTracks: false, hasFundingRounds: false, hasTransactions: false, hasSavedSearches: false, hasSupport: false }
const FAINT_NAMES = ['view-my-tracks', 'view-my-funding-rounds', 'view-my-transactions', 'view-my-saved-searches']

function renderMenu (menu, me, pathname = '/my/posts') {
  useRouteParams.mockReturnValue({ context: 'my' })
  useLocation.mockReturnValue({ pathname, search: '' })
  const session = orm.mutableSession(orm.getEmptyState())
  session.Me.create({ id: '1', name: 'Test User', settings: {}, ...me })
  return render(menu, { wrapper: AllTheProviders({ orm: session.state }, [pathname]) })
}

describe.each([
  ['side menu', <ContextMenu key='menu' />, 'link'],
  ['card menu', <ContextMenuGrid key='grid' context='my' />, 'button']
])('empty My Home items in the %s', (_, menu, role) => {
  const item = name => screen.getByRole(role, { name })
  const faintNames = () => screen.getAllByRole(role)
    .filter(el => el.classList.contains('opacity-50'))
    .map(el => el.querySelector('.truncate, h3').textContent)

  it('has the support item in this test menu', () => {
    expect(presenter.getStaticMenuViews({ isMyContext: true }).some(v => v.type === 'support')).toBe(true)
  })

  it('makes the four empty items faint and nothing else, not even Support Hylo', () => {
    renderMenu(menu, NOTHING)
    expect(faintNames()).toEqual(FAINT_NAMES)
    expect(item('view-my-support')).not.toHaveClass('opacity-50')
    FAINT_NAMES.forEach(name => {
      expect(item(name)).toHaveClass('opacity-50', 'hover:opacity-70')
      expect(item(name)).not.toHaveClass('opacity-85')
      expect(item(name)).toHaveAccessibleDescription('Nothing here yet')
      expect(item(name)).not.toHaveAttribute('aria-disabled')
    })
  })

  it('shows the tooltip on keyboard focus', async () => {
    renderMenu(menu, NOTHING)
    fireEvent.focus(item('view-my-tracks'))
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Nothing here yet')
  })

  it.each([undefined, null, true])('looks normal when the fields are %p', value => {
    renderMenu(menu, { hasTracks: value, hasFundingRounds: value, hasTransactions: value, hasSavedSearches: value })
    expect(faintNames()).toEqual([])
    expect(item('view-my-tracks')).toHaveAccessibleDescription('')
  })
})

describe('the active item in the side menu', () => {
  const { innerWidth } = window
  afterEach(() => { window.innerWidth = innerWidth })

  it.each([['wide windows', 1200], ['the phone drawer', 400]])('is never faint in %s', (_, width) => {
    window.innerWidth = width
    renderMenu(<ContextMenu />, NOTHING, '/my/tracks')
    expect(screen.getByRole('link', { name: 'view-my-tracks' })).not.toHaveClass('opacity-50')
    expect(screen.getByRole('link', { name: 'view-my-tracks' })).toHaveAccessibleDescription('')
    expect(screen.getByRole('link', { name: 'view-my-transactions' })).toHaveClass('opacity-50')
  })
})
