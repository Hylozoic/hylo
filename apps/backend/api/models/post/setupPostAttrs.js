import { merge, pick } from 'lodash'
import { getOr } from 'lodash/fp'

export default async function setupPostAttrs (userId, params, create = false) {
  // A post can only be public when at least one of its groups is in the Commons
  // (allow_in_public), or is a space whose parent group is (an anti-spam rule from
  // Jan 2025), and none of its groups is hidden. Otherwise the choice is dropped
  const isPublic = (params.isPublic && !(await canBePublic(params.group_ids))) ? false : params.isPublic
  const attrs = merge({
    accept_contributions: params.acceptContributions,
    anonymous_voting: params.isAnonymousVote,
    announcement: params.announcement,
    completion_action: params.completionAction,
    completion_action_settings: params.completionActionSettings,
    donations_link: params.donationsLink,
    end_time: params.endTime ? new Date(Number(params.endTime)) : null,
    group_admins_can_edit: params.groupAdminsCanEdit,
    is_public: isPublic,
    link_preview_id: params.link_preview_id || getOr(null, 'id', params.linkPreview),
    meeting_link: params.meetingLink ?? params.meeting_link ?? null,
    parent_post_id: params.parent_post_id,
    project_management_link: params.projectManagementLink,
    voting_method: params.votingMethod,
    start_time: params.startTime ? new Date(Number(params.startTime)) : null,
    updated_at: new Date(),
    user_id: userId
  }, pick(params,
    'budget',
    'created_from',
    'description',
    'link_preview_featured',
    'location_id',
    'location',
    'name',
    'quorum',
    'timezone',
    'type'
  ))

  let proposalStatus = params.startTime && new Date(Number(params.startTime)) < new Date() ? Post.Proposal_Status.VOTING : Post.Proposal_Status.DISCUSSION
  if (params.endTime && new Date(Number(params.endTime)) < new Date()) proposalStatus = Post.Proposal_Status.COMPLETED
  const proposalAttrs = {
    proposal_status: params.startTime ? proposalStatus : Post.Proposal_Status.CASUAL
  }
  return Promise.resolve({ ...attrs, ...proposalAttrs })
}

// A post in both a hidden and a visible group stays private too: a public link
// would show the hidden group it was posted in
async function canBePublic (groupIds) {
  if (!groupIds || groupIds.length === 0) return false
  const inCommons = await bookshelf.knex('groups')
    .whereIn('id', groupIds)
    .whereIn('id', Group.selectIdsInCommons())
    .first('id')
  if (!inCommons) return false
  const hidden = await bookshelf.knex('groups')
    .whereIn('id', groupIds)
    .whereIn('id', Group.selectHiddenIds())
    .first('id')
  return !hidden
}
