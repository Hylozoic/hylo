export const PROJECT_CONTRIBUTIONS = 'PROJECT_CONTRIBUTIONS'
// Members sending invitations: the "Who can add new members?" controls
export const MEMBER_INVITES = 'MEMBER_INVITES'
// Group themes: a group's own colors and corner radius, from group.settings.theme (proof of concept)
export const GROUP_THEMES = 'GROUP_THEMES'

// Designed views: group pages built from blocks with an AI design chat ("Design your own view")
export const DESIGNED_VIEWS = 'DESIGNED_VIEWS'
export const GROUP_ASSISTANT = 'GROUP_ASSISTANT'
// Live rooms: audio and video rooms in a Hylo Pro group
export const LIVE_ROOMS = 'LIVE_ROOMS'

// Hylo Pro billing: the group Billing settings tab
export const HYLO_PRO = 'HYLO_PRO'

// Flags that default to 'on' in development, test and staging, and to off in production
const ON_OUTSIDE_PRODUCTION = [MEMBER_INVITES, GROUP_THEMES, DESIGNED_VIEWS, GROUP_ASSISTANT, LIVE_ROOMS, HYLO_PRO]
const NON_PRODUCTION_ENVIRONMENTS = ['development', 'test', 'staging']

// Staging runs a production build, so it is told apart by the environment name its error reports use
const environment = () => import.meta.env.VITE_SENTRY_ENV || import.meta.env.MODE

// VITE_FEATURE_FLAG_<KEY> ('on', 'testing' or 'off') overrides a flag's default
const featureFlag = key =>
  import.meta.env[`VITE_FEATURE_FLAG_${key}`] ||
  process.env['FEATURE_FLAG_' + key] ||
  (ON_OUTSIDE_PRODUCTION.includes(key) && NON_PRODUCTION_ENVIRONMENTS.includes(environment()) ? 'on' : undefined)

export default featureFlag
