/**
 * Whether an activity is about a comment on its reader's own post or under their own comment.
 * Needs the activity's `post` (or `comment.post`) and `parentComment` relations loaded.
 */
export function isReplyToReader (activity) {
  const readerId = activity.get('reader_id')
  if (!readerId || !activity.get('comment_id')) return false
  const { comment, parentComment, post } = activity.relations
  const repliedTo = [post?.id ? post : comment?.relations.post, parentComment]
  return repliedTo.some(item => item?.get('user_id') && String(item.get('user_id')) === String(readerId))
}
