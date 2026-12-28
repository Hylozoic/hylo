/**
 * Every My Home menu item (MY_CONTEXT_VIEWS in @hylo/presenters), by view type, with the Me
 * field that says whether it has anything in it. Items with an empty one are shown faint.
 * `null` means the item is never faint. Add new items here too: a test checks that none is missing.
 */
export const MY_HOME_ITEM_FIELDS = {
  // Can be empty, but stay normal: the four items further down are the only faint ones (#1877)
  all: null,
  map: null,
  events: null,
  posts: null,
  drafts: null,
  interactions: null,
  mentions: null,
  'saved-posts': null,
  groups: null,
  invitations: null,
  'blocked-users': null,

  // Can be empty, and are faint when they are
  tracks: 'hasTracks',
  'funding-rounds': 'hasFundingRounds',
  transactions: 'hasTransactions',
  'saved-searches': 'hasSavedSearches',

  // Never empty: headings, links, forms and actions
  text: null,
  link: null,
  'edit-profile': null,
  notifications: null,
  appearance: null,
  locale: null,
  account: null,
  logout: null,
  // "Support Hylo", which Hylo Pro adds to the menu. Not faint even when nothing was given yet
  support: null
}

/** Classes for a faint menu item. It stays clickable. */
export const EMPTY_MENU_ITEM_CLASS = 'opacity-50 hover:opacity-70'

/**
 * Marks the My Home views that have nothing in them with `isEmpty`. Only an explicit `false`
 * counts, so items look normal until the fields have loaded.
 */
export function markEmptyMyHomeViews (views, currentUser) {
  return views.map(view => {
    const field = MY_HOME_ITEM_FIELDS[view.type]
    return field && currentUser?.[field] === false ? { ...view, isEmpty: true } : view
  })
}
