import postCardFieldsFragment from '@graphql/fragments/postCardFieldsFragment'

const postsQueryFragment = `
posts(
  activePostsOnly: $activePostsOnly,
  afterTime: $afterTime,
  announcementsOnly: $announcementsOnly,
  beforeTime: $beforeTime,
  boundingBox: $boundingBox,
  collectionToFilterOut: $collectionToFilterOut,
  createdBy: $createdBy,
  cursor: $cursor,
  filter: $filter,
  first: $first,
  forCollection: $forCollection,
  groupSlugs: $groupSlugs,
  hasDueDate: $hasDueDate,
  interactedWithBy: $interactedWithBy,
  mentionsOf: $mentionsOf,
  isFulfilled: $isFulfilled,
  offset: $offset,
  context: $context,
  order: $order,
  sortBy: $sortBy,
  savedBy: $savedBy,
  search: $search,
  topic: $topic,
  topics: $topics,
  rsvpResponse: $rsvpResponse,
  types: $types
) {
  hasMore
  total
  items {
    ${postCardFieldsFragment()}
  }
}`

export default postsQueryFragment
