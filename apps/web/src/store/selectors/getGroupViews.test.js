import orm from 'store/models'
import { getGroupViews } from 'store/selectors/getGroupViews'

const VIEWS = [
  { id: '1', type: 'chat', order: 1 },
  { id: '2', type: 'designed', order: 2, settings: { design: { blocks: [] } } },
  { id: '3', type: 'events', order: 3 }
]

function stateWith (proState) {
  const session = orm.session(orm.getEmptyState())
  session.Group.create({ id: '10', slug: 'g', proState, groupViews: { items: VIEWS } })
  return { orm: session.state }
}

describe('getGroupViews', () => {
  it('lists designed views while the group has Pro, and after a lapse', () => {
    for (const proState of ['active', 'lapsed', undefined]) {
      expect(getGroupViews(stateWith(proState), { id: '10' }).map(view => view.id)).toEqual(['1', '2', '3'])
    }
  })

  it('hides designed views, without losing them, after a refund of the group\'s Hylo Pro', () => {
    expect(getGroupViews(stateWith('refunded'), { id: '10' }).map(view => view.id)).toEqual(['1', '3'])
  })
})
