import { getStaticMenuViews } from '@hylo/presenters/GroupViewPresenter'
import { contextViewUrl } from './groupViewMenuUrl'

describe('my menu views', () => {
  it('links Authorized apps in the My menu', () => {
    const views = getStaticMenuViews({ isMyContext: true, profileUrl: '/all/members/1' })
    const authorizedApps = views.find(view => view.name === 'view-my-authorized-apps')

    expect(authorizedApps).toBeTruthy()
    expect(contextViewUrl(authorizedApps)).toBe('/my/authorized-apps')
    expect(views.findIndex(view => view.name === 'view-my-authorized-apps')).toBeLessThan(
      views.findIndex(view => view.name === 'view-my-account')
    )
  })
})
