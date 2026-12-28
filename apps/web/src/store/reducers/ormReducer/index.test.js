import orm from 'store/models' // this initializes redux-orm
import ormReducer from './index'
import { RECEIVE_FUNDING_ROUND_VOTES, RECEIVE_POST } from 'components/SocketListener/SocketListener.store'
import { ALLOCATE_TOKENS_TO_SUBMISSION, ALLOCATE_TOKENS_TO_SUBMISSION_PENDING } from 'routes/FundingRounds/FundingRounds.store'
import toggleGroupTopicSubscribe from 'store/actions/toggleGroupTopicSubscribe'
import updatePost from 'store/actions/updatePost'
import { assignTask, unassignTask } from 'store/actions/taskActions'
import {
  CLEAR_MODERATION_ACTION_PENDING,
  CREATE_MESSAGE,
  CREATE_MODERATION_ACTION,
  CREATE_MODERATION_ACTION_PENDING,
  CREATE_POST,
  CREATE_POST_PENDING,
  CONVERT_GROUP_TO_SPACE_PENDING,
  DELETE_COMMENT_PENDING,
  DELETE_POST_PENDING,
  FETCH_FOR_GROUP_PENDING,
  LEAVE_GROUP_PENDING,
  FETCH_NOTIFICATIONS,
  MARK_ACTIVITY_READ_PENDING,
  MARK_VIEW_AS_READ,
  MARK_ALL_ACTIVITIES_READ_PENDING,
  TOGGLE_GROUP_TOPIC_SUBSCRIBE_PENDING,
  UPDATE_COMMENT_PENDING,
  UPDATE_MEMBERSHIP_NAV_ORDER_PENDING,
  UPDATE_POST,
  UPDATE_POST_PENDING,
  REACT_ON_COMMENT,
  REACT_ON_POST_PENDING,
  REMOVE_POST_PENDING,
  REMOVE_REACT_ON_POST_PENDING,
  UPDATE_THREAD_READ_TIME
} from 'store/constants'
import {
  UPDATE_MEMBERSHIP_SETTINGS_PENDING,
  UPDATE_USER_SETTINGS_PENDING,
  UPDATE_ALL_MEMBERSHIP_SETTINGS_PENDING
} from 'routes/UserSettings/UserSettings.store'
import {
  UPDATE_GROUP_SETTINGS,
  UPDATE_GROUP_SETTINGS_PENDING
} from 'routes/GroupSettings/GroupSettings.store'
import {
  CREATE_GROUP
} from 'routes/CreateGroup/CreateGroup.store'
import {
  REMOVE_MEMBER_PENDING
} from 'routes/Members/Members.store'
import {
  DELETE_GROUP_TOPIC_PENDING
} from 'routes/AllTopics/AllTopics.store'

import deep from 'deep-diff'

it('responds to an action with meta.extractModel', () => {
  const state = orm.getEmptyState()

  const action = {
    type: 'whatever',
    payload: {
      data: {
        post: {
          id: '1',
          title: 'Cat on the loose',
          groups: [
            {
              id: '1',
              name: 'Neighborhood'
            }
          ],
          creator: {
            id: '2',
            name: 'Greg'
          }
        }
      }
    },
    meta: {
      extractModel: 'Post'
    }
  }

  const newState = ormReducer(state, action)

  expect(newState).toMatchObject({
    Group: {
      items: ['1'],
      itemsById: { 1: { id: '1', name: 'Neighborhood' } }
    },
    Person: {
      items: ['2'],
      itemsById: { 2: { id: '2', name: 'Greg' } }
    },
    Post: {
      items: ['1'],
      itemsById: { 1: { id: '1', title: 'Cat on the loose', creator: '2' } }
    },
    PostGroups: {
      items: [0],
      itemsById: { 0: { fromPostId: '1', toGroupId: '1', id: 0 } }
    }
  })
})

it('ignores an action with meta.extractModel that is a promise', () => {
  const state = orm.getEmptyState()

  const action = {
    type: 'FOO',
    payload: new Promise(() => {}),
    meta: {
      extractModel: 'Post'
    }
  }

  const newState = ormReducer(state, action)
  expect(newState).toEqual(state)
})

describe('on REACT_ON_POST_PENDING', () => {
  const session = orm.session(orm.getEmptyState())

  session.Post.create({ id: '1', postReactions: [] })
  session.Me.create({ id: '1', name: 'Mary' })

  const state = session.state

  const action = {
    type: REACT_ON_POST_PENDING
  }

  describe('when someone reacts to a post', () => {
    it('optimistically updates state', () => {
      const newState = ormReducer(state, { ...action, meta: { postId: '1', data: { emojiFull: '\uD83D\uDC4D' } } })
      const newSession = orm.session(newState)
      expect(newSession.Post.withId('1').postReactions[0].emojiFull).toEqual('\uD83D\uDC4D')
      expect(newSession.Post.withId('1').postReactions[0].user.name).toEqual('Mary')
    })
  })
})

describe('on REMOVE_REACT_ON_POST_PENDING', () => {
  it('removes my reaction and keeps reactions that have no user', () => {
    const session = orm.session(orm.getEmptyState())
    session.Me.create({ id: '1', name: 'Mary' })
    session.Post.create({
      id: '1',
      postReactions: [
        { emojiFull: '\uD83D\uDC4D' },
        { emojiFull: '\uD83D\uDC4D', user: { id: '1', name: 'Mary' } }
      ]
    })

    const newState = ormReducer(session.state, {
      type: REMOVE_REACT_ON_POST_PENDING,
      meta: { postId: '1', data: { emojiFull: '\uD83D\uDC4D' } }
    })

    expect(orm.session(newState).Post.withId('1').postReactions).toEqual([{ emojiFull: '\uD83D\uDC4D' }])
  })
})

describe('on a failed REACT_ON_COMMENT', () => {
  it('takes back only my new reaction on the comment or message', () => {
    const session = orm.session(orm.getEmptyState())
    session.Me.create({ id: '1', name: 'Mary' })
    const theirs = { emojiFull: '🇧🇷', user: { id: '2', name: 'Pat' } }
    const mine = { emojiFull: '🇧🇷', user: { id: '1', name: 'Mary' } }
    session.Comment.create({ id: '5', commentReactions: [theirs, mine] })
    session.Message.create({ id: '5', commentReactions: [theirs, mine] })

    const newState = ormReducer(session.state, {
      type: REACT_ON_COMMENT,
      error: true,
      payload: new Error('failed'),
      meta: { commentId: '5', postId: '9', data: { emojiFull: '🇧🇷', entityType: 'comment' } }
    })

    const newSession = orm.session(newState)
    expect(newSession.Comment.withId('5').commentReactions).toEqual([theirs])
    expect(newSession.Message.withId('5').commentReactions).toEqual([theirs])
  })
})

describe('on REACT_ON_POST_PENDING for a "react to complete" post', () => {
  it('keeps an earlier completion, as the server does', () => {
    const session = orm.session(orm.getEmptyState())
    session.Me.create({ id: '1', name: 'Mary' })
    session.Post.create({ id: '1', postReactions: [], completionAction: 'reaction', completedAt: '2026-01-01T00:00:00.000Z', completionResponse: ['🌱'] })

    const newState = ormReducer(session.state, {
      type: REACT_ON_POST_PENDING,
      meta: { postId: '1', data: { emojiFull: '🎉' } }
    })

    const post = orm.session(newState).Post.withId('1')
    expect(post.completedAt).toEqual('2026-01-01T00:00:00.000Z')
    expect(post.completionResponse).toEqual(['🌱'])
  })
})

const makeActivityState = () => {
  const session = orm.session(orm.getEmptyState())

  session.Activity.create({ id: '1', unread: true })
  session.Activity.create({ id: '2', unread: true })

  return session.state
}

describe('on MARK_ACTIVITY_READ_PENDING', () => {
  it('marks the activity read', () => {
    const state = makeActivityState()
    const action = {
      type: MARK_ACTIVITY_READ_PENDING,
      meta: {
        id: '2'
      }
    }
    const newState = ormReducer(state, action)
    expect(deep(state, newState)).toMatchSnapshot()
  })
})

describe('on MARK_ALL_ACTIVITIES_READ_PENDING', () => {
  it('marks the activity read', () => {
    const state = makeActivityState()
    const action = {
      type: MARK_ALL_ACTIVITIES_READ_PENDING
    }

    const newState = ormReducer(state, action)
    expect(deep(state, newState)).toMatchSnapshot()
  })
})

describe('on TOGGLE_GROUP_TOPIC_SUBSCRIBE_PENDING', () => {
  it('will set isSubscribed to false and decrement followersTotal', () => {
    const session = orm.session(orm.getEmptyState())
    session.Topic.create({ id: '2' })
    session.Group.create({ id: '3' })
    const groupTopic = session.GroupTopic.create({
      id: '1',
      topic: '2',
      group: '3',
      followersTotal: 10,
      isSubscribed: true
    })
    const state = session.state
    const action = {
      ...toggleGroupTopicSubscribe(groupTopic),
      type: TOGGLE_GROUP_TOPIC_SUBSCRIBE_PENDING
    }
    const newState = ormReducer(state, action)
    expect(deep(state, newState)).toMatchSnapshot()
  })

  it('will set isSubscribed to true and increment followersTotal', () => {
    const session = orm.session(orm.getEmptyState())
    session.Topic.create({ id: '2' })
    session.Group.create({ id: '3' })
    const groupTopic = session.GroupTopic.create({
      id: '1',
      topic: '2',
      group: '3',
      followersTotal: 10
    })
    const state = session.state
    const action = {
      ...toggleGroupTopicSubscribe(groupTopic),
      type: TOGGLE_GROUP_TOPIC_SUBSCRIBE_PENDING
    }
    const newState = ormReducer(state, action)
    expect(deep(state, newState)).toMatchSnapshot()
  })
})

describe('on CREATE_MESSAGE', () => {
  const session = orm.session(orm.getEmptyState())
  session.Message.create({ id: 'temp' })
  session.MessageThread.create({ id: '1' })

  // this would be created by extractModelMiddleware
  session.Message.create({ id: '2' })

  it('replaces the temporary message with a permanent one', () => {
    const action = {
      type: CREATE_MESSAGE,
      payload: {
        data: {
          createMessage: {
            messageThread: {
              id: '1'
            },
            id: '2',
            text: 'hi'
          }
        }
      },
      meta: { tempId: 'temp' }
    }
    const newState = ormReducer(session.state, action)
    const newSession = orm.session(newState)
    expect(newSession.Message.idExists('temp')).toBeFalsy()
    expect(newSession.Message.idExists('2')).toBeTruthy()
    const thread = newSession.MessageThread.withId('1')
    expect(Date.now() - new Date(thread.updatedAt).getTime()).toBeLessThan(1000)
  })
})

describe('on DELETE_POST_PENDING for a chat shown on an activity card', () => {
  function sessionWithNotice (posts) {
    const session = orm.session(orm.getEmptyState())
    session.Group.create({ id: '10', slug: 'bar', name: 'Bar' })
    session.Post.create({ id: '2', type: 'chat' })
    session.Post.create({
      id: 'notice',
      type: 'chat_activity',
      createdAt: posts[0].createdAt,
      noticeData: {
        bucketKey: '10:2026-08-14T04',
        postCount: posts.length,
        recentPostIds: posts.map(p => p.id)
      },
      noticePosts: posts,
      groups: ['10']
    })
    return session
  }

  it('drops the chat from the card', () => {
    const session = sessionWithNotice([
      { id: '2', details: '<p>second</p>', createdAt: '2026-08-14T04:40:00.000Z' },
      { id: '1', details: '<p>first</p>', createdAt: '2026-08-14T04:10:00.000Z' }
    ])
    const state = ormReducer(session.state, { type: DELETE_POST_PENDING, meta: { id: '2' } })
    const next = orm.session(state)
    const notice = next.Post.withId('notice')
    expect(next.Post.idExists('2')).toBe(false)
    expect(notice.noticePosts.map(p => p.id)).toEqual(['1'])
    expect(notice.noticeData.postCount).toEqual(1)
  })

  it('removes the card when that chat was the only one', () => {
    const session = sessionWithNotice([
      { id: '2', details: '<p>only</p>', createdAt: '2026-08-14T04:40:00.000Z' }
    ])
    const state = ormReducer(session.state, { type: DELETE_POST_PENDING, meta: { id: '2' } })
    const next = orm.session(state)
    expect(next.Post.idExists('notice')).toBe(false)
    expect(next.Post.idExists('2')).toBe(false)
  })

  it('drops the card when the server says it is empty', () => {
    const session = sessionWithNotice([
      { id: '2', details: '<p>only</p>', createdAt: '2026-08-14T04:40:00.000Z' }
    ])
    const state = ormReducer(session.state, {
      type: RECEIVE_POST,
      payload: {
        data: {
          post: {
            id: 'notice',
            type: 'chat_activity',
            active: false,
            noticeData: { bucketKey: '10:2026-08-14T04', postCount: 0, recentPostIds: [] },
            noticePosts: [],
            groups: [{ id: '10', slug: 'bar', name: 'Bar' }]
          }
        }
      },
      meta: { extractModel: 'Post' }
    })
    expect(orm.session(state).Post.idExists('notice')).toBe(false)
  })
})

describe('on DELETE_POST_PENDING', () => {
  const session = orm.session(orm.getEmptyState())
  session.Post.create({ id: '1' })
  session.Post.create({ id: '2' })
  session.Post.create({ id: '3' })

  it('removes the post', () => {
    const action = {
      type: DELETE_POST_PENDING,
      meta: { id: '2' }
    }
    const newState = ormReducer(session.state, action)
    const newSession = orm.session(newState)
    expect(newSession.Post.idExists('2')).toBeFalsy()
    expect(newSession.Post.idExists('1')).toBeTruthy()
  })
})

describe('on REMOVE_POST_PENDING', () => {
  const session = orm.session(orm.getEmptyState())
  const group1 = session.Group.create({ id: '1', slug: 'foo' })
  const group2 = session.Group.create({ id: '2', slug: 'bar' })

  session.Post.create({ id: '1', groups: [group1, group2] })
  session.Post.create({ id: '2', groups: [group1, group2] })

  it('removes the post from the group', () => {
    const action = {
      type: REMOVE_POST_PENDING,
      meta: { postId: '1', slug: 'bar' }
    }
    const newState = ormReducer(session.state, action)
    const newSession = orm.session(newState)

    const post1Groups = newSession.Post.withId('1').groups.toModelArray()

    expect(post1Groups.length).toEqual(1)
    expect(post1Groups[0].id).toEqual('1')
    expect(newSession.Post.withId('2').groups.toModelArray().length).toEqual(2)
  })
})

describe('on UPDATE_GROUP_SETTINGS_PENDING', () => {
  const id = '1'
  const session = orm.session(orm.getEmptyState())
  const me = session.Me.create({ id: '1' })
  const group = session.Group.create({
    id,
    name: 'Old Name',
    description: 'Old description',
    settings: {
      showWelcomePage: true,
      showSuggestedSkills: true
    }
  })
  session.Membership.create({
    group: group.id,
    person: me.id,
    settings: {
      sendFoo: true,
      sendEmail: false
    }
  })

  it('updates the group settings', () => {
    const name = 'New Name'
    const description = 'New description'
    const action = {
      type: UPDATE_GROUP_SETTINGS_PENDING,
      meta: {
        id,
        changes: {
          name,
          description
        }
      }
    }
    const newState = ormReducer(session.state, action)
    const newSession = orm.session(newState)
    const group = newSession.Group.withId(id)
    expect(group.name).toEqual(name)
    expect(group.description).toEqual(description)
  })

  it('merges settings instead of replacing them', () => {
    const action = {
      type: UPDATE_GROUP_SETTINGS_PENDING,
      meta: {
        id,
        changes: {
          settings: {
            showWelcomePage: false
          }
        }
      }
    }
    const newState = ormReducer(session.state, action)
    const newSession = orm.session(newState)
    const group = newSession.Group.withId(id)
    expect(group.settings).toEqual({
      showWelcomePage: false,
      showSuggestedSkills: true
    })
  })

  it('updates acceptedPostTypes on the group', () => {
    const acceptedPostTypes = ['discussion', 'request', 'offer']
    const action = {
      type: UPDATE_GROUP_SETTINGS_PENDING,
      meta: {
        id,
        changes: { acceptedPostTypes }
      }
    }
    const newState = ormReducer(session.state, action)
    const newSession = orm.session(newState)
    expect(newSession.Group.withId(id).acceptedPostTypes).toEqual(acceptedPostTypes)
  })

  it('updates a newly created space that has no membership in the ORM yet', () => {
    const newSpaceSession = orm.session(orm.getEmptyState())
    newSpaceSession.Me.create({ id: '1' })
    const newSpace = newSpaceSession.Group.create({
      id: '99',
      name: 'New Track Space',
      settings: {}
    })

    const action = {
      type: UPDATE_GROUP_SETTINGS_PENDING,
      meta: {
        id: newSpace.id,
        changes: {
          settings: {
            showWelcomePage: true
          }
        }
      }
    }

    const newState = ormReducer(newSpaceSession.state, action)
    const resultSession = orm.session(newState)
    expect(resultSession.Group.withId('99').settings.showWelcomePage).toEqual(true)
  })
})

describe('on UPDATE_GROUP_SETTINGS', () => {
  it('keeps saved acceptedPostTypes when the mutation payload does not return an array', () => {
    const session = orm.session(orm.getEmptyState())
    session.Me.create({ id: '1' })
    session.Group.create({
      id: '1',
      name: 'Group',
      acceptedPostTypes: ['discussion', 'event']
    })

    const savedTypes = ['discussion']
    const action = {
      type: UPDATE_GROUP_SETTINGS,
      payload: {
        data: {
          updateGroupSettings: {
            id: '1',
            acceptedPostTypes: null
          }
        }
      },
      meta: {
        id: '1',
        extractModel: 'Group',
        changes: {
          acceptedPostTypes: savedTypes
        }
      }
    }

    const newState = ormReducer(session.state, action)
    expect(orm.session(newState).Group.withId('1').acceptedPostTypes).toEqual(savedTypes)
  })

  it('does not crash when the query returns agreements but the space has no membership yet', () => {
    const newSpaceSession = orm.session(orm.getEmptyState())
    newSpaceSession.Me.create({ id: '1' })
    newSpaceSession.Group.create({
      id: '99',
      name: 'New Track Space',
      settings: { showWelcomePage: true }
    })

    const action = {
      type: UPDATE_GROUP_SETTINGS,
      payload: {
        data: {
          updateGroupSettings: {
            id: '99',
            settings: { showWelcomePage: true },
            agreements: { items: [] }
          }
        }
      },
      meta: {
        id: '99',
        changes: {
          settings: { showWelcomePage: true }
        }
      }
    }

    expect(() => ormReducer(newSpaceSession.state, action)).not.toThrow()
  })
})

describe('on FETCH_NOTIFICATIONS', () => {
  const session = orm.session(orm.getEmptyState())

  session.Me.create({ newNotificationCount: 3 })

  const action = {
    type: FETCH_NOTIFICATIONS,
    meta: {
      resetCount: true
    }
  }

  it('resets new notification count', () => {
    const newState = ormReducer(session.state, action)
    const newSession = orm.session(newState)

    expect(newSession.Me.first().newNotificationCount).toEqual(0)
  })
})

describe('on LEAVE_MESSAGE_THREAD', () => {
  function leave (threadAttrs, action = {}) {
    const session = orm.mutableSession(orm.getEmptyState())
    session.Me.create({ id: '1', unseenThreadCount: 2 })
    session.MessageThread.create({ id: '10', ...threadAttrs })
    session.MessageThread.create({ id: '11', unreadCount: 1 })
    session.Message.create({ id: '100', messageThread: '10' })
    session.Message.create({ id: '101', messageThread: '11' })
    return orm.session(ormReducer(session.state, { type: 'LEAVE_MESSAGE_THREAD', meta: { messageThreadId: '10' }, ...action }))
  }

  it('removes the conversation and its messages, and lowers unseenThreadCount', () => {
    const session = leave({ unreadCount: 3 })
    expect(session.MessageThread.all().toRefArray().map(t => t.id)).toEqual(['11'])
    expect(session.Message.all().toRefArray().map(m => m.id)).toEqual(['101'])
    expect(session.Me.first().unseenThreadCount).toEqual(1)
  })

  it('leaves unseenThreadCount alone for a read or muted conversation', () => {
    expect(leave({ unreadCount: 0 }).Me.first().unseenThreadCount).toEqual(2)
    expect(leave({ unreadCount: 3, isMuted: true }).Me.first().unseenThreadCount).toEqual(2)
  })

  it('keeps the conversation when leaving failed', () => {
    expect(leave({ unreadCount: 3 }, { error: true }).MessageThread.idExists('10')).toBe(true)
  })
})

describe('on UPDATE_THREAD_READ_TIME', () => {
  function setup () {
    const session = orm.session(orm.getEmptyState())
    session.Me.create({ id: '1', unseenThreadCount: 2 })
    session.MessageThread.create({ id: '10', unreadCount: 3 })
    session.MessageThread.create({ id: '11', unreadCount: 0 })
    return session.state
  }

  const action = id => ({ type: UPDATE_THREAD_READ_TIME, payload: {}, meta: { id } })

  it('marks an unread thread read and lowers unseenThreadCount', () => {
    const newSession = orm.session(ormReducer(setup(), action('10')))
    expect(newSession.MessageThread.withId('10').unreadCount).toEqual(0)
    expect(newSession.Me.first().unseenThreadCount).toEqual(1)
  })

  it('leaves unseenThreadCount alone when the thread was already read', () => {
    let state = ormReducer(setup(), action('10'))
    state = ormReducer(state, action('10'))
    state = ormReducer(state, action('11'))
    expect(orm.session(state).Me.first().unseenThreadCount).toEqual(1)
  })

  it('ignores a failed or skipped update', () => {
    const state = setup()
    expect(ormReducer(state, { ...action('10'), error: true })).toBe(state)
    const skipped = orm.session(ormReducer(state, { type: UPDATE_THREAD_READ_TIME, meta: { skipped: true } }))
    expect(skipped.Me.first().unseenThreadCount).toEqual(2)
    expect(skipped.MessageThread.withId('10').unreadCount).toEqual(3)
  })
})

describe(' on UPDATE_MEMBERSHIP_SETTINGS_PENDING', () => {
  const session = orm.session(orm.getEmptyState())
  session.Me.create({ id: 1 })
  const groupId = 3

  session.Membership.create({
    group: groupId,
    person: 1,
    settings: {
      sendFoo: true,
      sendEmail: false
    }
  })

  const action = {
    type: UPDATE_MEMBERSHIP_SETTINGS_PENDING,
    meta: {
      groupId,
      settings: {
        sendEmail: true,
        sendPushNotifications: false
      }
    }
  }

  it('updates membership settings, keeping current settings where unchanged', () => {
    const newState = ormReducer(session.state, action)
    const newSession = orm.session(newState)
    const membership = newSession.Membership.safeGet({ group: groupId })
    expect(membership.settings).toEqual({
      sendFoo: true,
      sendEmail: true,
      sendPushNotifications: false
    })
  })
})

describe('on UPDATE_USER_SETTINGS_PENDING', () => {
  const session = orm.session(orm.getEmptyState())

  session.Me.create({
    location: 'original location',
    tagline: 'old tagline',
    settings: {
      dmNotifications: 'both'
    }
  })

  const action = {
    type: UPDATE_USER_SETTINGS_PENDING,
    meta: {
      changes: {
        tagline: 'new tagline',
        settings: {
          commentNotifications: 'email'
        }
      }
    }
  }

  it('updates user, keeping current settings where unchanged', () => {
    const newState = ormReducer(session.state, action)
    const newSession = orm.session(newState)
    const me = newSession.Me.first()
    expect(me.location).toEqual('original location')
    expect(me.tagline).toEqual('new tagline')
    expect(me.settings).toEqual({
      dmNotifications: 'both',
      commentNotifications: 'email'
    })
  })
})

describe('on MARK_VIEW_AS_READ', () => {
  const session = orm.session(orm.getEmptyState())
  session.Group.create({
    id: '1',
    slug: 'space',
    groupViews: {
      items: [
        { id: 'discussions-1', type: 'discussions', newPostCount: 4 }
      ]
    }
  })

  it('zeros newPostCount even when the payload still has a stale unread count', () => {
    const newState = ormReducer(session.state, {
      type: MARK_VIEW_AS_READ,
      payload: {
        data: {
          markViewAsRead: {
            id: 'discussions-1',
            lastReadPostId: '99',
            newPostCount: 4
          }
        }
      },
      meta: { id: 'discussions-1', groupId: '1' }
    })
    const group = orm.session(newState).Group.withId('1')
    expect(group.groupViews.items[0].newPostCount).toEqual(0)
    expect(group.groupViews.items[0].lastReadPostId).toEqual('99')
  })
})

describe('on FETCH_FOR_GROUP_PENDING', () => {
  const session = orm.session(orm.getEmptyState())
  const me = session.Me.create({ id: '1' })

  const group = session.Group.create({
    id: '1',
    slug: 'foo'
  })

  session.Membership.create({
    id: '2',
    newPostCount: 99,
    group,
    person: me.id
  })

  const action = {
    type: FETCH_FOR_GROUP_PENDING,
    meta: {
      slug: group.slug
    }
  }

  it('does not clear membership newPostCount on visit', () => {
    const newState = ormReducer(session.state, action)
    const newSession = orm.session(newState)
    const membership = newSession.Membership.withId('2')
    expect(membership.newPostCount).toEqual(99)
  })
})

describe('on LEAVE_GROUP_PENDING', () => {
  it('marks the cached group as no longer actively joined while preserving scope state', () => {
    const session = orm.session(orm.getEmptyState())
    const me = session.Me.create({ id: '1' })
    const group = session.Group.create({
      id: '10',
      slug: 'paid-space',
      hasValidScope: true,
      currentUserMembershipActive: true
    })
    session.Membership.create({ id: '5', person: me.id, group })

    const state = ormReducer(session.state, {
      type: LEAVE_GROUP_PENDING,
      meta: { id: group.id }
    })
    const updated = orm.session(state)

    expect(updated.Group.withId(group.id).currentUserMembershipActive).toEqual(false)
    expect(updated.Group.withId(group.id).hasValidScope).toEqual(true)
    expect(updated.Membership.idExists('5')).toBe(false)
  })
})

describe('on DELETE_COMMENT_PENDING', () => {
  const session = orm.session(orm.getEmptyState())

  session.Comment.create({
    id: '1'
  })
  session.Comment.create({
    id: '2'
  })

  const action = {
    type: DELETE_COMMENT_PENDING,
    meta: {
      id: '1'
    }
  }

  it('clears newPostCount', () => {
    const newState = ormReducer(session.state, action)
    const newSession = orm.session(newState)
    const comments = newSession.Comment.all().toModelArray()
    expect(comments.length).toEqual(1)
    expect(comments[0].id).toEqual('2')
  })
})

describe('on UPDATE_POST_PENDING', () => {
  const postId = '123'
  const session = orm.session(orm.getEmptyState())

  session.Attachment.create({
    id: '1',
    post: postId
  })

  session.Attachment.create({
    id: '1',
    post: postId
  })

  session.Post.create({
    id: postId
  })

  const action = {
    type: UPDATE_POST_PENDING,
    meta: {
      id: postId
    }
  }

  it('removes attachments', () => {
    const newState = ormReducer(session.state, action)
    const newSession = orm.session(newState)
    const attachments = newSession.Post.withId(postId).attachments.toModelArray()
    expect(attachments.length).toEqual(0)
  })

  it('updates post details optimistically', () => {
    const theNewDetails = 'updated chat message'
    session.Post.withId(postId).update({ details: 'old message' })

    const newState = ormReducer(session.state, {
      type: UPDATE_POST_PENDING,
      meta: {
        id: postId,
        data: {
          details: theNewDetails,
          editedAt: '2024-03-01T12:00:00.000Z'
        }
      }
    })
    const newSession = orm.session(newState)
    const post = newSession.Post.withId(postId)
    expect(post.details).toEqual(theNewDetails)
    expect(post.editedAt).toEqual('2024-03-01T12:00:00.000Z')
  })

  it('does not clear topics when topicNames are not being updated', () => {
    const topic = session.Topic.create({ id: 't1', name: 'general' })
    session.Post.withId(postId).update({ topics: [topic.id] })

    const newState = ormReducer(session.state, {
      type: UPDATE_POST_PENDING,
      meta: {
        id: postId,
        data: {
          details: 'updated chat message'
        }
      }
    })
    const newSession = orm.session(newState)
    const post = newSession.Post.withId(postId)
    expect(post.topics.toModelArray().map(t => t.id)).toEqual(['t1'])
  })

  it('skips the optimistic update when the post is not in the store', () => {
    const pendingAction = {
      type: UPDATE_POST_PENDING,
      meta: {
        id: 'not-in-store',
        topicNames: [],
        data: { details: 'edited chat message' }
      }
    }

    let newState
    expect(() => { newState = ormReducer(session.state, pendingAction) }).not.toThrow()
    expect(orm.session(newState).Post.idExists('not-in-store')).toBe(false)
  })
})

describe('on UPDATE_POST', () => {
  it('saves the edited post even when it was not in the store', () => {
    const session = orm.session(orm.getEmptyState())
    const action = updatePost({
      id: '456',
      details: 'edited chat message',
      groups: [{ id: '1' }]
    })
    const pendingState = ormReducer(session.state, { ...action, type: UPDATE_POST_PENDING })

    const newState = ormReducer(pendingState, {
      type: UPDATE_POST,
      payload: {
        data: {
          updatePost: {
            id: '456',
            details: 'edited chat message',
            groups: [{ id: '1' }]
          }
        }
      },
      meta: action.meta
    })

    expect(orm.session(newState).Post.withId('456').details).toEqual('edited chat message')
  })
})

describe('on ASSIGN_TASK and UNASSIGN_TASK', () => {
  const memberIds = state => orm.session(state).Post.withId('70').members.toModelArray().map(m => m.id)
  const respond = (action, field, ids) => ({
    ...action,
    payload: { data: { [field]: { id: '70', members: { total: ids.length, hasMore: false, items: ids.map(id => ({ id, name: `P${id}`, avatarUrl: '' })) } } } }
  })

  it('replaces the task\'s members with the ones the server returns', () => {
    const session = orm.session(orm.getEmptyState())
    session.Person.create({ id: '1', name: 'P1' })
    session.Post.create({ id: '70', type: 'task', members: ['1'] })

    const assigned = ormReducer(session.state, respond(assignTask({ postId: '70', userId: '2' }), 'assignTask', ['1', '2']))
    expect(memberIds(assigned)).toEqual(['1', '2'])

    const unassigned = ormReducer(assigned, respond(unassignTask({ postId: '70', userId: '1' }), 'unassignTask', ['2']))
    expect(memberIds(unassigned)).toEqual(['2'])
  })
})

describe('on CREATE_GROUP', () => {
  const session = orm.session(orm.getEmptyState())
  const group1 = session.Group.create({ id: 'c1' })
  const group2 = session.Group.create({ id: 'c2' })
  const membership = session.Membership.create({ id: 'm1', group: group1.id })
  session.Membership.create({ id: 'm2', group: group2.id })
  session.Me.create({
    id: 1,
    memberships: [membership.id]
  })
  const action = {
    type: CREATE_GROUP,
    payload: {
      data: {
        createGroup: {
          id: 'g2',
          groupRoles: {
            items: [{
              id: 'coord-1',
              name: 'Administrator',
              groupId: 'g2',
              emoji: '🪄',
              active: true,
              responsibilities: {
                items: [{ id: '1', title: 'Administration', description: '' }]
              }
            }]
          },
          memberships: {
            items: [
              {
                id: 'm2',
                person: {
                  id: 1
                }
              }
            ]
          }
        }
      }
    }
  }

  it('adds a membership to the currentUser', () => {
    const newState = ormReducer(session.state, action)
    const newSession = orm.session(newState)
    const currentUser = newSession.Me.first()
    expect(currentUser.memberships.toModelArray()).toHaveLength(2)
  })

  it('adds the administrator groupRole to the currentUser', () => {
    const newState = ormReducer(session.state, action)
    const newSession = orm.session(newState)
    const currentUser = newSession.Me.first()
    expect(currentUser.groupRoles.items).toHaveLength(1)
    expect(currentUser.groupRoles.items[0].name).toBe('Administrator')
    expect(currentUser.groupRoles.items[0].responsibilities.items[0].title).toBe('Administration')
  })
})

describe('on REMOVE_MEMBER_PENDING', () => {
  it('decrements the member count and removes the member', () => {
    const action = {
      type: REMOVE_MEMBER_PENDING,
      meta: {
        groupId: '3',
        personId: '4'
      }
    }
    const session = orm.session(orm.getEmptyState())
    session.Person.create({ id: '2', name: 'Foo' })
    session.Person.create({ id: '4', name: 'Bar' })
    session.Group.create({ id: '3', memberCount: 8, members: ['2', '4'] })

    const newState = ormReducer(session.state, action)
    const group = orm.session(newState).Group.withId('3')
    expect(group.memberCount).toBe(7)
    const members = group.members.toRefArray()
    expect(members.length).toBe(1)
    expect(members[0].name).toBe('Foo')
  })
})

describe('on DELETE_GROUP_TOPIC_PENDING', () => {
  const session = orm.session(orm.getEmptyState())
  session.GroupTopic.create({ id: '1' })
  session.GroupTopic.create({ id: '2' })

  it('removes the GroupTopic', () => {
    const action = {
      type: DELETE_GROUP_TOPIC_PENDING,
      meta: { id: '1' }
    }
    const newState = ormReducer(session.state, action)
    const newSession = orm.session(newState)
    expect(newSession.GroupTopic.idExists('1')).toBeFalsy()
    expect(newSession.GroupTopic.idExists('2')).toBeTruthy()
  })
})

describe('on UPDATE_ALL_MEMBERSHIP_SETTINGS_PENDING', () => {
  it('should update all the memberships settings', () => {
    const session = orm.mutableSession(orm.getEmptyState())
    const meId = 'meId'
    session.Me.create({ id: meId })
    session.Membership.create({ person: meId, settings: {} })
    session.Membership.create({ person: meId, settings: {} })
    session.Membership.create({ person: meId, settings: {} })

    const action = {
      type: UPDATE_ALL_MEMBERSHIP_SETTINGS_PENDING,
      meta: {
        settings: {
          sendEmail: true
        }
      }
    }

    const newSession = orm.session(ormReducer(session.state, action))
    const membershipsAfterAction = newSession.Membership.all().toModelArray()
    membershipsAfterAction.forEach(membership => {
      expect(membership.settings.sendEmail).toEqual(true)
    })
  })
})

describe('on UPDATE_COMMENT_PENDING', () => {
  const commentId = '123'
  const session = orm.session(orm.getEmptyState())
  const theNewText = 'lalala'
  const editedAt = '2024-03-01T12:00:00.000Z'

  session.Comment.create({
    id: commentId,
    text: 'ufufuf'
  })

  session.Message.create({
    id: commentId,
    text: 'ufufuf'
  })

  const action = {
    type: UPDATE_COMMENT_PENDING,
    meta: {
      id: commentId,
      data: {
        text: theNewText,
        editedAt
      }
    }
  }

  it('updates the text on Comment and Message', () => {
    const newState = ormReducer(session.state, action)
    const newSession = orm.session(newState)
    const comment = newSession.Comment.withId(commentId)
    const message = newSession.Message.withId(commentId)
    expect(comment.text).toEqual(theNewText)
    expect(comment.editedAt).toEqual(editedAt)
    expect(message.text).toEqual(theNewText)
    expect(message.editedAt).toEqual(editedAt)
  })
})

describe('on CREATE_MODERATION_ACTION', () => {
  const session = orm.session(orm.getEmptyState())
  session.Me.create({ id: 'me-1', name: 'Reporter', avatarUrl: 'me.png' })
  session.Person.create({ id: 'author-1', name: 'Author', avatarUrl: 'author.png' })
  session.Group.create({ id: 'g1', name: 'Hylo', slug: 'hylo', type: null, openModerationActionCount: 2 })
  session.Agreement.create({ id: 'a1', title: 'Be kind', description: 'Please', order: 1 })
  session.Post.create({
    id: 'p1',
    title: 'Hello',
    details: 'World',
    type: 'discussion',
    creator: 'author-1',
    flaggedGroups: []
  })

  const pendingAction = {
    type: CREATE_MODERATION_ACTION_PENDING,
    meta: {
      tempId: 'temp-mod-1',
      data: {
        postId: 'p1',
        groupId: 'g1',
        text: 'This breaks an agreement',
        anonymous: false,
        agreements: ['a1'],
        platformAgreements: ['plat-1']
      }
    }
  }

  it('creates a renderable optimistic moderation action', () => {
    const newState = ormReducer(session.state, pendingAction)
    const newSession = orm.session(newState)
    const action = newSession.ModerationAction.withId('temp-mod-1')
    expect(action.status).toEqual('active')
    expect(action.text).toEqual('This breaks an agreement')
    expect(action.reporter.name).toEqual('Reporter')
    expect(action.post.title).toEqual('Hello')
    expect(action.post.creator.name).toEqual('Author')
    expect(action.group.slug).toEqual('hylo')
    expect(action.agreements[0].title).toEqual('Be kind')
    expect(action.platformAgreements[0].id).toEqual('plat-1')
    expect(newSession.Post.withId('p1').flaggedGroups).toContain('g1')
    expect(newSession.Group.withId('g1').openModerationActionCount).toEqual(3)
  })

  it('shows a reported comment in the list without flagging its post', () => {
    const commentSession = orm.session(session.state)
    commentSession.Person.create({ id: 'commenter-1', name: 'Commenter', avatarUrl: 'commenter.png' })
    commentSession.Post.create({ id: 'p2', title: 'Calm post', creator: 'author-1', flaggedGroups: [] })
    commentSession.Comment.create({ id: 'c1', text: '<p>Rude</p>', post: 'p2', creator: 'commenter-1' })
    const newSession = orm.session(ormReducer(commentSession.state, {
      ...pendingAction,
      meta: { ...pendingAction.meta, data: { ...pendingAction.meta.data, postId: 'p2', commentId: 'c1' } }
    }))
    const action = newSession.ModerationAction.withId('temp-mod-1')
    expect(action.commentId).toEqual('c1')
    expect(action.comment).toEqual({
      id: 'c1',
      text: '<p>Rude</p>',
      creator: { id: 'commenter-1', name: 'Commenter', avatarUrl: 'commenter.png' }
    })
    expect(newSession.Post.withId('p2').flaggedGroups).toEqual([])
    expect(newSession.Group.withId('g1').openModerationActionCount).toEqual(3)
  })

  it('replaces the temp id with the server id', () => {
    const pendingState = ormReducer(session.state, pendingAction)
    const newState = ormReducer(pendingState, {
      type: CREATE_MODERATION_ACTION,
      payload: { data: { createModerationAction: { id: 'real-9' } } },
      meta: { tempId: 'temp-mod-1' }
    })
    const newSession = orm.session(newState)
    expect(newSession.ModerationAction.idExists('temp-mod-1')).toBe(false)
    const action = newSession.ModerationAction.withId('real-9')
    expect(action.text).toEqual('This breaks an agreement')
    expect(action.reporter.name).toEqual('Reporter')
  })
})

describe('on CLEAR_MODERATION_ACTION_PENDING', () => {
  function setupSession () {
    const session = orm.session(orm.getEmptyState())
    session.Group.create({ id: 'g1', name: 'Hylo', slug: 'hylo', openModerationActionCount: 2 })
    session.ModerationAction.create({
      id: 'ma-1',
      postId: 'p1',
      groupId: 'g1',
      status: 'active'
    })
    return session
  }

  it('marks the action cleared and decrements the group badge count', () => {
    const session = setupSession()
    const newState = ormReducer(session.state, {
      type: CLEAR_MODERATION_ACTION_PENDING,
      meta: { moderationActionId: 'ma-1', groupId: 'g1', postId: 'p1' }
    })
    const newSession = orm.session(newState)
    expect(newSession.ModerationAction.withId('ma-1').status).toEqual('cleared')
    expect(newSession.Group.withId('g1').openModerationActionCount).toEqual(1)
  })

  it('does not decrement again when the action is already cleared', () => {
    const session = setupSession()
    session.ModerationAction.withId('ma-1').update({ status: 'cleared' })
    const newState = ormReducer(session.state, {
      type: CLEAR_MODERATION_ACTION_PENDING,
      meta: { moderationActionId: 'ma-1', groupId: 'g1', postId: 'p1' }
    })
    const newSession = orm.session(newState)
    expect(newSession.Group.withId('g1').openModerationActionCount).toEqual(2)
  })
})

describe('on UPDATE_MEMBERSHIP_NAV_ORDER_PENDING', () => {
  function createSession () {
    const session = orm.session(orm.getEmptyState())
    const me = session.Me.create({ id: '1' })
    session.Person.create({ id: me.id, name: 'Me' })
    const parent = session.Group.create({ id: 'parent', name: 'Parent', slug: 'parent' })
    const space = session.Group.create({ id: 'space', name: 'Space', slug: 'parent-space', type: 'space', parentId: parent.id })
    const other = session.Group.create({ id: 'other', name: 'Other', slug: 'other' })
    return { session, me, parent, space, other }
  }

  it('pins a space into the existing group order', () => {
    const { session, me, parent, space, other } = createSession()
    session.Membership.create({ id: 'm-parent', group: parent.id, person: me.id, navOrder: 0 })
    session.Membership.create({ id: 'm-space', group: space.id, person: me.id, navOrder: null })
    session.Membership.create({ id: 'm-other', group: other.id, person: me.id, navOrder: 1 })

    const nextState = ormReducer(session.state, {
      type: UPDATE_MEMBERSHIP_NAV_ORDER_PENDING,
      meta: { groupId: space.id, navOrder: 0 }
    })
    const nextSession = orm.session(nextState)

    expect(nextSession.Membership.withId('m-space').navOrder).toEqual(0)
    expect(nextSession.Membership.withId('m-parent').navOrder).toEqual(1)
    expect(nextSession.Membership.withId('m-other').navOrder).toEqual(2)
  })

  it('reorders a pinned space with groups in the same sequence', () => {
    const { session, me, parent, space, other } = createSession()
    session.Membership.create({ id: 'm-parent', group: parent.id, person: me.id, navOrder: 0 })
    session.Membership.create({ id: 'm-space', group: space.id, person: me.id, navOrder: 1 })
    session.Membership.create({ id: 'm-other', group: other.id, person: me.id, navOrder: 2 })

    const nextState = ormReducer(session.state, {
      type: UPDATE_MEMBERSHIP_NAV_ORDER_PENDING,
      meta: { groupId: space.id, navOrder: 2 }
    })
    const nextSession = orm.session(nextState)

    expect(nextSession.Membership.withId('m-parent').navOrder).toEqual(0)
    expect(nextSession.Membership.withId('m-other').navOrder).toEqual(1)
    expect(nextSession.Membership.withId('m-space').navOrder).toEqual(2)
  })
})

describe('on CONVERT_GROUP_TO_SPACE_PENDING', () => {
  function setupSession () {
    const session = orm.session(orm.getEmptyState())
    const me = session.Me.create({ id: '1' })
    session.Person.create({ id: '1', name: 'Me' })
    const parent = session.Group.create({ id: 'parent', name: 'Parent', slug: 'parent' })
    const child = session.Group.create({ id: 'child', name: 'Child', slug: 'child' })
    const other = session.Group.create({ id: 'other', name: 'Other', slug: 'other' })
    session.GroupRelationship.create({ id: 'rel-1', parentGroup: parent.id, childGroup: child.id })
    session.Membership.create({ id: 'm-parent', group: parent.id, person: me.id, navOrder: 0 })
    session.Membership.create({ id: 'm-child', group: child.id, person: me.id, navOrder: 1 })
    session.Membership.create({ id: 'm-other', group: other.id, person: me.id, navOrder: 2 })
    return session
  }

  it('marks the group as a space and removes it from the parent child relationship', () => {
    const session = setupSession()
    const newState = ormReducer(session.state, {
      type: CONVERT_GROUP_TO_SPACE_PENDING,
      meta: { id: 'child', parentGroupId: 'parent' }
    })
    const newSession = orm.session(newState)
    const converted = newSession.Group.withId('child')
    expect(converted.type).toEqual('space')
    expect(converted.parentId).toEqual('parent')
    expect(newSession.GroupRelationship.idExists('rel-1')).toBeFalsy()
  })

  it('unpins the converted group and compact remaining pin order', () => {
    const session = setupSession()
    const newState = ormReducer(session.state, {
      type: CONVERT_GROUP_TO_SPACE_PENDING,
      meta: { id: 'child', parentGroupId: 'parent' }
    })
    const newSession = orm.session(newState)
    expect(newSession.Membership.withId('m-child').navOrder).toBeNull()
    expect(newSession.Membership.withId('m-parent').navOrder).toEqual(0)
    expect(newSession.Membership.withId('m-other').navOrder).toEqual(1)
  })
})

describe('on a failed CREATE_POST for a chat', () => {
  const chatAction = (localId, details) => ({
    meta: {
      type: 'chat',
      groupIds: ['10'],
      graphql: { variables: { localId, details } }
    }
  })
  const chatNotices = state => orm.session(state).Post.all().toModelArray().filter(p => p.type === 'chat_activity')

  function sessionWithGroup () {
    const session = orm.session(orm.getEmptyState())
    session.Me.create({ id: '1', name: 'Me' })
    session.Group.create({ id: '10', name: 'Bar', slug: 'bar' })
    return session
  }

  it('drops the hour notice that only held the failed chat', () => {
    const pendingState = ormReducer(sessionWithGroup().state, { type: CREATE_POST_PENDING, ...chatAction('post_1', '<p>hi</p>') })
    expect(chatNotices(pendingState)).toHaveLength(1)

    const failedState = ormReducer(pendingState, { type: CREATE_POST, error: true, payload: new Error('offline'), ...chatAction('post_1', '<p>hi</p>') })

    expect(chatNotices(failedState)).toHaveLength(0)
  })

  it('takes the failed chat out of the preview and count, keeping the rest', () => {
    let state = ormReducer(sessionWithGroup().state, { type: CREATE_POST_PENDING, ...chatAction('post_1', '<p>sent</p>') })
    state = ormReducer(state, { type: CREATE_POST_PENDING, ...chatAction('post_2', '<p>failed</p>') })
    expect(chatNotices(state)[0].noticeData.postCount).toEqual(2)

    state = ormReducer(state, { type: CREATE_POST, error: true, payload: new Error('offline'), ...chatAction('post_2', '<p>failed</p>') })

    const [notice] = chatNotices(state)
    expect(notice.noticeData.postCount).toEqual(1)
    expect(notice.noticeData.recentPostIds).toEqual(['post_1'])
    expect(notice.noticePosts.map(p => p.details)).toEqual(['<p>sent</p>'])
  })

  it('leaves the store alone for other failed posts', () => {
    const state = sessionWithGroup().state
    expect(ormReducer(state, { type: CREATE_POST, error: true, payload: new Error('offline'), meta: { type: 'discussion' } })).toBe(state)
  })
})

describe('on RECEIVE_FUNDING_ROUND_VOTES', () => {
  it('updates the submission total and the round total', () => {
    const session = orm.session(orm.getEmptyState())
    session.Post.create({ id: '5', totalTokensAllocated: 10, tokensAllocated: 4 })
    session.FundingRound.create({ id: '9', totalTokensAllocated: 10 })

    const state = ormReducer(session.state, {
      type: RECEIVE_FUNDING_ROUND_VOTES,
      payload: {
        fundingRoundId: '9',
        posts: [{ id: '5', totalTokensAllocated: 30 }],
        totalTokensAllocated: 30
      }
    })

    const next = orm.session(state)
    expect(next.Post.withId('5').totalTokensAllocated).toEqual(30)
    expect(next.Post.withId('5').tokensAllocated).toEqual(4)
    expect(next.FundingRound.withId('9').totalTokensAllocated).toEqual(30)
  })

  it('moves the voter\'s own saved amount with the live total', () => {
    const session = orm.session(orm.getEmptyState())
    session.Post.create({ id: '5', totalTokensAllocated: 10, tokensAllocated: 4 })

    const state = ormReducer(session.state, {
      type: RECEIVE_FUNDING_ROUND_VOTES,
      meta: { currentUserId: '7' },
      payload: {
        voterUserId: '7',
        posts: [{ id: '5', totalTokensAllocated: 9, tokensAllocated: 3 }],
        totalTokensAllocated: 9
      }
    })

    const post = orm.session(state).Post.withId('5')
    expect(post.totalTokensAllocated).toEqual(9)
    expect(post.tokensAllocated).toEqual(3)
  })

  it('records my new vote even when the round id is missing', () => {
    const session = orm.session(orm.getEmptyState())
    session.Post.create({ id: '5', totalTokensAllocated: 10, tokensAllocated: 4 })

    const state = ormReducer(session.state, {
      type: ALLOCATE_TOKENS_TO_SUBMISSION_PENDING,
      meta: { postId: '5', tokens: 3 }
    })

    const post = orm.session(state).Post.withId('5')
    expect(post.tokensAllocated).toEqual(3)
    expect(post.totalTokensAllocated).toEqual(9)
  })

  it('undoes only the failed vote, keeping other votes and live totals', () => {
    const session = orm.session(orm.getEmptyState())
    session.Post.create({ id: '5', totalTokensAllocated: 11, tokensAllocated: 1 })
    session.Post.create({ id: '6', totalTokensAllocated: 4, tokensAllocated: 1 })
    session.FundingRound.create({ id: '9', tokensRemaining: 3 })

    const state = ormReducer(session.state, {
      type: ALLOCATE_TOKENS_TO_SUBMISSION,
      error: true,
      payload: new Error('Not enough tokens remaining'),
      meta: { postId: '5', tokens: 1, previousTokens: 0, fundingRoundId: '9' }
    })

    const next = orm.session(state)
    expect(next.Post.withId('5').tokensAllocated).toEqual(0)
    expect(next.Post.withId('5').totalTokensAllocated).toEqual(10)
    expect(next.Post.withId('6').tokensAllocated).toEqual(1)
    expect(next.FundingRound.withId('9').tokensRemaining).toEqual(4)
  })

  it('takes the saved vote and total from the server response', () => {
    const session = orm.session(orm.getEmptyState())
    session.Post.create({ id: '5', totalTokensAllocated: 9, tokensAllocated: 1 })

    const state = ormReducer(session.state, {
      type: ALLOCATE_TOKENS_TO_SUBMISSION,
      payload: { data: { allocateTokensToSubmission: { id: '5', tokensAllocated: 1, totalTokensAllocated: 12 } } },
      meta: { postId: '5', tokens: 1, previousTokens: 0 }
    })

    const post = orm.session(state).Post.withId('5')
    expect(post.tokensAllocated).toEqual(1)
    expect(post.totalTokensAllocated).toEqual(12)
  })
})
