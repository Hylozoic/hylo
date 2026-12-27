import { displayNameForView, getStaticMenuViews } from '@hylo/presenters/GroupViewPresenter'

const labels = {
  'view-developer-api-keys': 'API keys',
  'view-developer-oauth-apps': 'OAuth apps',
  'view-developer-docs': 'Docs'
}

const t = key => labels[key] || key

describe('developer menu views', () => {
  it('lists API keys, OAuth apps, and docs as menu links', () => {
    const views = getStaticMenuViews({ isDeveloperContext: true })

    expect(views.map(view => displayNameForView(view, t))).toEqual([
      'API keys',
      'OAuth apps',
      'Docs'
    ])
    expect(views.map(view => view.link)).toEqual([
      '/developer/keys',
      '/developer/apps',
      '/developer/docs'
    ])
  })
})
