/* global Group, Post */

const isPublicGroup = group =>
  !!group && !!group.get('active') && group.get('visibility') === Group.Visibility.PUBLIC

const isSpace = group => group.get('type') === 'space' || !!group.get('parent_id')

// Signed-out visitors can already open this group's page, so naming it reveals nothing new.
// A Public space can sit in a group that isn't Public, so its parent must be Public as well.
function canBeNamed (group) {
  if (!isPublicGroup(group)) return false
  if (!isSpace(group)) return true
  const parent = group.related('parentGroup')
  return isPublicGroup(parent) && !isSpace(parent)
}

/**
 * What a signed-out visitor may learn about a post they can't see: that it exists and, when it
 * is in a Public group, which one. Never add anything about the post itself, or anything that
 * hints at a group that isn't Public.
 */
export async function postTeaser (id) {
  const notFound = { exists: false, group: null }
  // At most 18 digits, so it always fits the bigint id column
  if (!/^\d{1,18}$/.test(String(id))) return notFound

  const post = await Post.where({ id, active: true }).fetch()
  if (!post || post.get('type') === Post.Type.THREAD) return notFound

  // Only active groups: see Post.groups
  const groups = (await post.groups().fetch({ withRelated: ['parentGroup'] })).models
  if (groups.length === 0) return notFound

  const [group] = groups.filter(canBeNamed).sort((a, b) => Number(a.id) - Number(b.id))
  return {
    exists: true,
    group: group
      ? { name: group.get('name'), slug: group.get('slug'), avatarUrl: group.get('avatar_url') }
      : null
  }
}
