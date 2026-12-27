import React from 'react'
import { graphql, HttpResponse } from 'msw'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { act, render, screen, waitFor } from 'util/testing/reactTestingLibraryExtended'
import SpaceSlugField from './SpaceSlugField'
import { fitSpaceUrl } from './fitSpaceUrl'

const measure = text => text.length * 10

describe('fitSpaceUrl', () => {
  const url = 'hylo.com/groups/regional-energy-and-climate-hub-reach-ca/spaces/san-francisco-bay-area'

  it('returns the full url when it fits', () => {
    expect(fitSpaceUrl(url, measure(url), measure)).toBe(url)
  })

  it('keeps the host and the end of the url with an ellipsis in the middle', () => {
    const fitted = fitSpaceUrl(url, 400, measure)
    expect(fitted).toBe('hylo.com/…/spaces/san-francisco-bay-area')
    expect(measure(fitted)).toBeLessThanOrEqual(400)
  })

  it('snaps a partial path segment back to the next slash', () => {
    const fitted = fitSpaceUrl(url, 410, measure)
    expect(fitted).toBe('hylo.com/…/spaces/san-francisco-bay-area')
  })

  it('drops characters from the middle of the tail before the end of the slug', () => {
    const fitted = fitSpaceUrl(url, 300, measure)
    expect(fitted.startsWith('hylo.com/…')).toBe(true)
    expect(fitted.endsWith('francisco-bay-area')).toBe(true)
    expect(measure(fitted)).toBeLessThanOrEqual(300)
  })
})

describe('SpaceSlugField availability check', () => {
  const parentSlug = 'regional-energy-and-climate-hub' // 31 characters
  const localSlug = 'san-francisco-bay-area' // stored slug is 54 characters

  function mockGroupExists (respond) {
    const slugs = []
    mockGraphqlServer.use(
      graphql.operation(({ query, variables }) => {
        if (query.includes('groupExists')) {
          slugs.push(variables.slug)
          return respond(variables.slug)
        }
        return HttpResponse.json({ data: {} })
      })
    )
    return slugs
  }

  function renderField (props = {}) {
    const onValidityChange = jest.fn()
    render(
      <SpaceSlugField parentSlug={parentSlug} value={localSlug} onChange={() => {}} onValidityChange={onValidityChange} {...props} />
    )
    return onValidityChange
  }

  it('checks stored slugs longer than 40 characters', async () => {
    const slugs = mockGroupExists(() => HttpResponse.json({ data: { groupExists: { exists: true } } }))
    renderField()

    await waitFor(() => expect(slugs).toEqual([`${parentSlug}-${localSlug}`]))
    expect(await screen.findByText('This URL already exists. Try another.')).toBeInTheDocument()
  })

  it('does not crash or flag the handle when the check fails', async () => {
    const slugs = mockGroupExists(() => HttpResponse.json({ errors: [{ message: 'Slug is invalid' }] }))
    const onValidityChange = renderField()

    await waitFor(() => expect(slugs).toHaveLength(1))
    await act(() => new Promise(resolve => setTimeout(resolve, 50)))
    expect(screen.queryByText('This URL already exists. Try another.')).not.toBeInTheDocument()
    expect(onValidityChange).toHaveBeenLastCalledWith(true)
  })

  it('skips the check when the parent slug does not fit the backend rule', async () => {
    const slugs = mockGroupExists(() => HttpResponse.json({ data: { groupExists: { exists: false } } }))
    renderField({ parentSlug: 'Legacy_Group' })

    await act(() => new Promise(resolve => setTimeout(resolve, 400)))
    expect(slugs).toEqual([])
  })
})
