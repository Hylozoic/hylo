import { useCallback } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { updateMembershipSettings } from 'routes/UserSettings/UserSettings.store'
import { RESP_ADMINISTRATION } from 'store/constants'
import getGroupForSlug from 'store/selectors/getGroupForSlug'
import getMyGroupMembership from 'store/selectors/getMyGroupMembership'
import hasResponsibilityForGroup from 'store/selectors/hasResponsibilityForGroup'
import { setupChecklistPossible } from './setupChecklistState'

/**
 * Returns a function to call when a link to the group is copied. The first time a founder does it,
 * while their setup checklist can still show, it is saved in their membership settings to tick
 * "Invite people". The server can't tell: every group already has a link nobody may have shared.
 */
export default function useRecordInviteShared ({ id, slug }) {
  const dispatch = useDispatch()
  const group = useSelector(state => getGroupForSlug(state, slug))
  const membership = useSelector(state => getMyGroupMembership(state, slug))
  const canAdminister = useSelector(state => hasResponsibilityForGroup(state, { responsibility: RESP_ADMINISTRATION, groupId: id }))
  const shouldRecord = !membership?.settings?.setupChecklistInvitedAt &&
    setupChecklistPossible({ group, membership, canAdminister })

  return useCallback(() => {
    if (!shouldRecord) return
    dispatch(updateMembershipSettings(id, { setupChecklistInvitedAt: new Date().toISOString() }))
  }, [dispatch, id, shouldRecord])
}
