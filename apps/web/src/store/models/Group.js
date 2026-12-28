import { attr, many, Model, fk } from 'redux-orm'

/** Parses a group's acceptedPostTypes attr (array, JSON string, or null = all types). */
export function normalizeAcceptedPostTypes (value) {
  if (value == null) return null
  if (Array.isArray(value)) return value
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      return Array.isArray(parsed) ? parsed : null
    } catch (e) {
      return null
    }
  }
  return null
}

export const GROUP_ACCESSIBILITY = {
  Closed: 0,
  Restricted: 1,
  Open: 2
}

export const GROUP_TYPES = {
  default: null,
  farm: 'farm',
  space: 'space'
}

export function accessibilityDescription (a) {
  switch (a) {
    case GROUP_ACCESSIBILITY.Closed:
      return 'This group is invitation only'
    case GROUP_ACCESSIBILITY.Restricted:
      return 'People can apply to join this group and must be approved'
    case GROUP_ACCESSIBILITY.Open:
      return 'Anyone who can see this group can join it'
  }
}

export function isRetainedAccessGroup (group) {
  return Boolean(
    group?.paywall &&
    group?.hasValidScope &&
    group?.currentUserMembershipActive === false &&
    group?.active !== false &&
    !['draft', 'archived'].includes(group?.status)
  )
}

/**
 * Human-readable access sentence for a space, shown on the join page and about
 * modal. requiredRoles are resolved role objects from the parent group.
 */
export function spaceAccessDescription ({ space, parentGroupName, requiredRoles = [], t }) {
  if (space.paywall) return t('A paid membership is required to join this space')
  if (requiredRoles.length > 0) {
    const roleNames = requiredRoles.map(role => [role.emoji, role.name].filter(Boolean).join(' ')).join(', ')
    return t('Only {{roleNames}} may join this space', { roleNames })
  }
  if (space.accessibility === GROUP_ACCESSIBILITY.Open) {
    return t('Anyone in {{groupName}} can access this space', { groupName: parentGroupName })
  }
  if (space.accessibility === GROUP_ACCESSIBILITY.Restricted) {
    return t('Members of {{groupName}} must request to join and be approved', { groupName: parentGroupName })
  }
  return t('You must be invited to join this space')
}

export function accessibilityIcon (a) {
  switch (a) {
    case GROUP_ACCESSIBILITY.Closed:
      return 'Lock'
    case GROUP_ACCESSIBILITY.Restricted:
      return 'Hand'
    case GROUP_ACCESSIBILITY.Open:
      return 'Enter-Door'
  }
}

export const GROUP_VISIBILITY = {
  Hidden: 0,
  Protected: 1,
  Public: 2
}

export function visibilityDescription (v) {
  switch (v) {
    case GROUP_VISIBILITY.Hidden:
      return 'Only members of this group or direct child groups can see it'
    case GROUP_VISIBILITY.Protected:
      return 'Only members of this group or direct parent or child groups can see this group'
    case GROUP_VISIBILITY.Public:
      return 'Anyone can find and see this group'
  }
}

export function visibilityIcon (v) {
  switch (v) {
    case GROUP_VISIBILITY.Hidden:
      return 'Hidden'
    case GROUP_VISIBILITY.Protected:
      return 'Shield'
    case GROUP_VISIBILITY.Public:
      return 'Public'
  }
}

export const accessibilityString = (accessibility) => {
  return Object.keys(GROUP_ACCESSIBILITY).find(key => GROUP_ACCESSIBILITY[key] === accessibility)
}

export const visibilityString = (visibility) => {
  return Object.keys(GROUP_VISIBILITY).find(key => GROUP_VISIBILITY[key] === visibility)
}

export const DEFAULT_DIGEST_FREQUENCY = {
  daily: 'Daily',
  weekly: 'Weekly'
}

export const LOCATION_PRECISION = {
  precise: 'Display exact location',
  near: 'Display only nearest city and show nearby location on the map',
  region: 'Display only nearest city and dont show on the map'
}

export class GroupSteward extends Model { }
GroupSteward.modelName = 'GroupSteward'
GroupSteward.fields = {
  group: fk('Group', 'groupstewards'),
  steward: fk('Person', 'groupstewards')
}

export class GroupJoinQuestion extends Model { }
GroupJoinQuestion.modelName = 'GroupJoinQuestion'
GroupJoinQuestion.fields = {
  id: attr(),
  questionId: attr(),
  text: attr(),
  group: fk('Group')
}

export class GroupToGroupJoinQuestion extends Model { }
GroupToGroupJoinQuestion.modelName = 'GroupToGroupJoinQuestion'
GroupToGroupJoinQuestion.fields = {
  id: attr(),
  questionId: attr(),
  text: attr(),
  group: fk('Group')
}

export class GroupTopic extends Model {}
GroupTopic.modelName = 'GroupTopic'
GroupTopic.fields = {
  group: fk('Group', 'grouptopics'),
  topic: fk('Topic', 'grouptopics')
}

export class GroupRelationship extends Model {}
GroupRelationship.modelName = 'GroupRelationship'
GroupRelationship.fields = {
  parentGroup: fk({ to: 'Group', as: 'parentGroup', relatedName: 'childRelationships' }),
  childGroup: fk({ to: 'Group', as: 'childGroup', relatedName: 'parentRelationships' })
}

export class GroupPrerequisite extends Model {}
GroupPrerequisite.modelName = 'GroupPrerequisite'
GroupPrerequisite.fields = {
  prerequisiteGroup: fk({ to: 'Group', as: 'prerequisiteGroup', relatedName: 'antireqs' }),
  forGroup: fk({ to: 'Group', as: 'forGroup', relatedName: 'prereqs' })
}

class Group extends Model {
  toString () {
    return `Group: ${this.name}`
  }
}

export default Group

Group.modelName = 'Group'

Group.fields = {
  accessibility: attr(),
  // Hylo supporter badge: opted in and currently supporting (#1754)
  isSupporter: attr(),
  // Which Hylo Pro features the group has now: { [registry key]: boolean } (see hooks/useProFeature)
  proFeatures: attr(),
  // Hylo Pro state: 'active', 'grace', 'lapsed' or 'none' (see hooks/useProFeature)
  proState: attr(),
  acceptedPostTypes: attr(),
  activeProjects: many({
    to: 'Post',
    as: 'activeProjects',
    relatedName: 'activeProjectGroups'
  }),
  agreements: many('Agreement'),
  announcements: many({
    to: 'Post',
    as: 'announcements',
    relatedName: 'announcementGroups'
  }),
  childGroups: many({
    to: 'Group',
    relatedName: 'parentGroups',
    through: 'GroupRelationship',
    throughFields: ['childGroup', 'parentGroup']
  }),
  peerGroups: many('Group'),
  feedOrder: attr(),
  geoShape: attr(),
  hasPro: attr(),
  assistantEnabled: attr(),
  // { consent, summarize, answerMembers } for the viewer: see assistantForMe in schema.graphql
  assistantForMe: attr(),
  groupToGroupJoinQuestions: many('GroupToGroupJoinQuestion'),
  groupRoles: attr(),
  groupViews: attr(),
  homeRoute: attr(),
  menuViewCount: attr(),
  moreSpacesCount: attr(),
  icon: attr(),
  id: attr(),
  invitePath: attr(),
  inviteLinks: attr(),
  invitePolicy: attr(),
  joinQuestions: many('GroupJoinQuestion'),
  location: attr(),
  locationObject: fk({
    to: 'Location',
    as: 'locationObject'
  }),
  members: many('Person'),
  memberCount: attr(),
  setupChecklist: attr(),
  memberRole: attr(),
  myInviteAccess: attr(),
  myInviteAllowance: attr(),
  openJoinRequestCount: attr(),
  openModerationActionCount: attr(),
  stewards: many({
    to: 'Person',
    relatedName: 'stewardedGroups',
    through: 'GroupSteward',
    throughFields: ['group', 'steward']
  }),
  stewardDescriptor: attr(),
  stewardDescriptorPlural: attr(),
  name: attr(),
  parentGroup: fk({ to: 'Group', as: 'parentGroup', relatedName: 'childSpaceGroups' }),
  parentId: attr(),
  openOffersAndRequests: many({
    to: 'Post',
    as: 'openOffersAndRequests',
    relatedName: 'groupsWithOffersAndRequests'
  }),
  posts: many('Post'),
  postCount: attr(),
  prerequisiteGroups: many({
    to: 'Group',
    relatedName: 'antirequisiteGroups',
    through: 'GroupPrerequisite',
    throughFields: ['prerequisiteGroup', 'forGroup']
  }),
  purpose: attr(),
  requiredRoles: attr(),
  settings: attr(),
  slug: attr(),
  spaces: attr(),
  status: attr(),
  active: attr(),
  suggestedSkills: many('Skill'),
  track: attr(),
  tracks: many('Track'),
  fundingRound: attr(),
  type: attr(),
  upcomingEvents: many({
    to: 'Post',
    as: 'upcomingEvents',
    relatedName: 'eventGroups'
  }),
  visibility: attr(),
  stripeAccountId: attr(),
  stripeDashboardUrl: attr(),
  stripeChargesEnabled: attr(),
  stripePayoutsEnabled: attr(),
  stripeDetailsSubmitted: attr(),
  paywall: attr(),
  hasValidScope: attr(),
  currentUserMembershipActive: attr()
}

export const DEFAULT_BANNER = '/default-group-banner.svg'
export const DEFAULT_AVATAR = '/default-group-avatar.svg'

export const ALL_GROUPS_ID = 'all-groups'
export const ALL_GROUPS_AVATAR_PATH = '/assets/white-merkaba.svg'

export const GROUP_EXPLORER_ID = 'group-explorer'
export const GROUP_EXPLORER_AVATAR_PATH = '/assets/group-explorer.svg'

export const PUBLIC_MAP_ID = 'public-map'
export const PUBLIC_MAP_AVATAR_PATH = '/assets/earth.svg'

export const PUBLIC_CONTEXT_ID = 'public-context'
export const PUBLIC_CONTEXT_AVATAR_PATH = '/public.svg'

export const MY_HOME_ID = 'my-home'
export const MY_HOME_AVATAR_PATH = '/my-home.svg'

export const DEFAULT_CHAT_TOPIC = 'general'
