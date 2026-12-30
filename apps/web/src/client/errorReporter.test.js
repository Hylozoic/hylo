import * as Sentry from '@sentry/react'

describe('errorReporter', () => {
  const originalDsn = process.env.VITE_SENTRY_DSN
  let errorReporter, sentEvents

  beforeEach(() => {
    process.env.VITE_SENTRY_DSN = 'https://public@o1.ingest.sentry.io/1'
    jest.isolateModules(() => {
      jest.doMock('@sentry/react', () => Sentry)
      errorReporter = jest.requireActual('./errorReporter').default
    })
    // Swap the real client for one that records events instead of sending them
    sentEvents = []
    Sentry.init({
      dsn: 'https://public@o1.ingest.sentry.io/1',
      defaultIntegrations: false,
      beforeSend: event => {
        sentEvents.push(event)
        return null
      }
    })
    errorReporter.configure({ payload: { person: { id: '1', username: 'Ada', email: 'ada@example.com' } } })
  })

  afterEach(async () => {
    Sentry.setUser(null)
    await Sentry.close()
    if (originalDsn === undefined) delete process.env.VITE_SENTRY_DSN
    else process.env.VITE_SENTRY_DSN = originalDsn
  })

  it('leaves the user off one report with withoutUser, and only that one', async () => {
    errorReporter.error(new Error('private'), { checkoutSessionId: 'cs_1' }, { withoutUser: true })
    errorReporter.error(new Error('usual'))
    await Sentry.flush()

    expect(sentEvents).toHaveLength(2)
    expect(sentEvents[0].extra).toEqual({ checkoutSessionId: 'cs_1' })
    expect(sentEvents[0].user).toEqual({})
    expect(JSON.stringify(sentEvents[0])).not.toMatch(/Ada"|ada@/)
    expect(sentEvents[1].user).toEqual({ id: '1', username: 'Ada', email: 'ada@example.com' })
  })
})
