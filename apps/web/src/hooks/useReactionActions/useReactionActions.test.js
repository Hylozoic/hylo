import React from 'react'
import { Provider } from 'react-redux'
import { http, HttpResponse } from 'msw'
import { renderHook, act, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import orm from 'store/models'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { generateStore } from 'util/testing/reactTestingLibraryExtended'
import useReactionActions from './index'

jest.mock('sonner', () => ({
  ...jest.requireActual('sonner'),
  toast: Object.assign(jest.fn(), { error: jest.fn() })
}))

const seedling = { emojiFull: '🌱', user: { id: '2', name: 'Pat' } }

function setup () {
  const session = orm.session(orm.getEmptyState())
  session.Me.create({ id: '1', name: 'Mary' })
  session.Post.create({ id: '10', postReactions: [seedling] })
  session.Post.create({ id: '20', postReactions: [] })
  session.Post.create({ id: '30', postReactions: [], completionAction: 'reaction', completedAt: null })
  const store = generateStore({ orm: session.state })
  const { result } = renderHook(() => useReactionActions(), {
    wrapper: ({ children }) => <Provider store={store}>{children}</Provider>
  })
  const post = id => orm.session(store.getState().orm).Post.withId(id)
  return { store, actions: result.current, post }
}

// Answers reactOn per post: an error for the ids in `failFor`, success for the rest.
// `holdFailures` keeps the failing responses back until it resolves.
function mockReactOn ({ failFor = [], holdFailures = Promise.resolve() }) {
  mockGraphqlServer.use(
    http.post('*/noo/graphql', async ({ request }) => {
      const { query, variables } = await request.clone().json()
      if (!query.includes('reactOn')) return
      if (failFor.includes(variables.entityId)) {
        await holdFailures
        return HttpResponse.json({
          errors: [{ message: "Cannot read properties of null (reading 'shortcodes')" }],
          data: { reactOn: null }
        })
      }
      return HttpResponse.json({ data: { reactOn: { id: variables.entityId } } })
    })
  )
}

describe('useReactionActions', () => {
  afterEach(() => {
    toast.error.mockClear()
  })

  it('keeps a reaction the server saved, without an error', async () => {
    mockReactOn({})
    const { actions, post } = setup()

    await act(() => actions.reactOnEntity({ emojiFull: '🇧🇷', entityType: 'post', postId: '10' }))

    expect(post('10').postReactions.map(r => r.emojiFull)).toEqual(['🌱', '🇧🇷'])
    expect(toast.error).not.toHaveBeenCalled()
  })

  // #1839: the whole-store rollback made the emoji vanish silently, along with anything else changed meanwhile
  it('takes back only the failed reaction, says so, and keeps changes made while it was saving', async () => {
    let releaseFailure
    mockReactOn({ failFor: ['10'], holdFailures: new Promise(resolve => { releaseFailure = resolve }) })
    const { actions, post } = setup()

    let failing
    act(() => { failing = actions.reactOnEntity({ emojiFull: '🇧🇷', entityType: 'post', postId: '10' }) })
    expect(post('10').postReactions.map(r => r.emojiFull)).toEqual(['🌱', '🇧🇷'])

    // Another reaction saves while the first one is still waiting
    await act(() => actions.reactOnEntity({ emojiFull: '🎉', entityType: 'post', postId: '20' }))

    await act(async () => {
      releaseFailure()
      await failing
    })

    expect(post('10').postReactions).toEqual([seedling])
    expect(post('20').postReactions.map(r => r.emojiFull)).toEqual(['🎉'])
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Couldn't add your reaction. Please try again."))
  })

  it('undoes the completion a failed reaction gave a "react to complete" post', async () => {
    mockReactOn({ failFor: ['30'] })
    const { actions, post } = setup()

    await act(() => actions.reactOnEntity({ emojiFull: '👍', entityType: 'post', postId: '30' }))

    expect(post('30').postReactions).toEqual([])
    expect(post('30').completedAt).toBeNull()
    expect(toast.error).toHaveBeenCalledTimes(1)
  })
})
