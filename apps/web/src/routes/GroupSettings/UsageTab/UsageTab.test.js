import {
  ACTION_USAGE_ALMOST_OUT,
  bodyForNotification,
  imageForNotification,
  titleForNotification,
  urlForNotification
} from '@hylo/presenters/NotificationPresenter'
import { formatUsage } from './UsageTab'

// Fills in {{placeholders}} the way the real translator does, so the tests read the finished sentence
const t = (key, values = {}) => key.replace(/{{(\w+)}}/g, (_, name) => values[name])

describe('formatUsage', () => {
  it('shows time in minutes, storage in MB or GB, and tokens in thousands or millions', () => {
    expect(formatUsage(442, 'seconds')).toEqual('7')
    expect(formatUsage(90000, 'seconds')).toEqual('1,500')
    expect(formatUsage(5000000, 'bytes')).toEqual('5 MB')
    expect(formatUsage(38400000000, 'bytes')).toEqual('38.4 GB')
    expect(formatUsage(950, 'tokens')).toEqual('950')
    expect(formatUsage(250000, 'tokens')).toEqual('250K')
    expect(formatUsage(2500000, 'tokens')).toEqual('2.5M')
  })
})

describe('the "almost out" notification', () => {
  // Sent by Hylo itself, so there is nobody it is from
  const notification = {
    id: '1',
    activity: {
      action: ACTION_USAGE_ALMOST_OUT,
      actor: null,
      group: { name: 'Regen Studio', slug: 'regen-studio', avatarUrl: 'https://example.com/group.png' },
      meta: { reasons: ['usageAlmostOut'], usageMeter: 'room_video_seconds', usagePercent: 95 }
    }
  }

  it('says what the group is almost out of, and how much it has used', () => {
    expect(titleForNotification(notification, t)).toEqual('Almost out of video room minutes')
    expect(bodyForNotification(notification, t)).toEqual('<strong>Regen Studio</strong> has used 95% of what it has for this. Add more in Group Settings.')
  })

  it('links to the group\'s usage page and shows the group, not a person', () => {
    expect(urlForNotification(notification)).toEqual('/groups/regen-studio/settings/usage')
    expect(imageForNotification(notification)).toEqual('https://example.com/group.png')
  })
})
