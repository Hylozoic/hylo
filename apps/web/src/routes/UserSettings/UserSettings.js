import { get } from 'lodash/fp'
import React, { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useSelector, useDispatch } from 'react-redux'
import { Navigate, useLocation } from 'react-router-dom'

import { PROJECT_CONTRIBUTIONS } from 'config/featureFlags'
import EditProfileTab from './EditProfileTab/EditProfileTab'
import UserGroupsTab from './UserGroupsTab/'
import BlockedUsersTab from './BlockedUsersTab'
import ManageInvitesTab from './ManageInvitesTab/'
import LocaleTab from './LocaleTab'
import AppearanceTab from './AppearanceTab'
import NotificationSettingsTab from './NotificationSettingsTab'
import AccountSettingsTab from './AccountSettingsTab/AccountSettingsTab'
import PaymentSettingsTab from './PaymentSettingsTab/PaymentSettingsTab'
import SavedSearchesTab from './SavedSearchesTab/SavedSearchesTab'
import AuthorizedAppsTab from './AuthorizedAppsTab/AuthorizedAppsTab'
import FullPageModal from 'routes/FullPageModal'
import deactivateMe from 'store/actions/deactivateMe'
import deleteMe from 'store/actions/deleteMe'
import fetchUserSettings from 'store/actions/fetchUserSettings'
import logout from 'store/actions/logout'
import unBlockUser from 'store/actions/unBlockUser'
import { FETCH_USER_SETTINGS } from 'store/constants'
import getBlockedUsers from 'store/selectors/getBlockedUsers'
import getMe from 'store/selectors/getMe'
import getMyMemberships from 'store/selectors/getMyMemberships'
import getQuerystringParam from 'store/selectors/getQuerystringParam'
import {
  updateUserSettings,
  registerStripeAccount
} from './UserSettings.store'
import { logoutFromMobileWebView } from 'util/webView'
import { fetchLocation } from 'components/LocationInput/LocationInput.store'
import { setConfirmBeforeClose } from '../FullPageModal/FullPageModal.store'

const UserSettings = () => {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const location = useLocation()

  const currentUser = useSelector(getMe)
  const blockedUsers = useSelector(getBlockedUsers)
  const memberships = useSelector(state => getMyMemberships(state).sort((a, b) => a.group.name.localeCompare(b.group.name)))
  const confirm = useSelector(state => get('FullPageModal.confirm', state))
  const fetchPending = useSelector(state => state.pending[FETCH_USER_SETTINGS])
  const queryParams = {
    registered: getQuerystringParam('registered', location)
  }

  useEffect(() => {
    dispatch(fetchUserSettings())
  }, [])

  // Logout deletes Me before this route unmounts. Building tabs below reads currentUser.id.
  if (!currentUser) return null

  const setConfirm = newState => {
    if (newState === confirm) return
    return dispatch(setConfirmBeforeClose(newState))
  }

  const content = [
    {
      name: t('Edit Profile'),
      path: 'edit-profile',
      component: (
        <EditProfileTab
          currentUser={currentUser}
          updateUserSettings={(...args) => dispatch(updateUserSettings(...args))}
          setConfirm={setConfirm}
          fetchLocation={(...args) => dispatch(fetchLocation(...args))}
          fetchPending={fetchPending}
        />
      )
    },
    {
      name: t('Groups'),
      path: 'groups',
      component: <UserGroupsTab personId={currentUser.id} />
    },
    {
      name: t('Invites & Requests'),
      path: 'invitations',
      component: <ManageInvitesTab currentUser={currentUser} />
    },
    {
      name: t('Language'),
      path: 'locale',
      component: <LocaleTab currentUser={currentUser} />
    },
    {
      name: t('Appearance'),
      path: 'appearance',
      component: <AppearanceTab />
    },
    {
      name: t('Notifications'),
      path: 'notifications',
      component: (
        <NotificationSettingsTab
          currentUser={currentUser}
          memberships={memberships}
        />
      )
    },
    {
      name: t('Account'),
      path: 'account',
      component: (
        <AccountSettingsTab
          currentUser={currentUser}
          deactivateMe={(...args) => dispatch(deactivateMe(...args))}
          deleteMe={(...args) => dispatch(deleteMe(...args))}
          logout={() => logoutFromMobileWebView(dispatch, logout())}
          setConfirm={setConfirm}
          updateUserSettings={(...args) => dispatch(updateUserSettings(...args))}
        />
      )
    },
    {
      name: t('Saved Searches'),
      path: 'saved-searches',
      component: <SavedSearchesTab />
    },
    {
      name: t('Authorized apps'),
      path: 'authorized-apps',
      component: <AuthorizedAppsTab />
    },
    {
      path: 'subscriptions',
      component: <Navigate to='/my/transactions' replace />
    }
  ]

  if (currentUser) {
    content.push({
      name: t('Blocked Users'),
      path: 'blocked-users',
      component: (
        <BlockedUsersTab
          blockedUsers={blockedUsers}
          unBlockUser={(...args) => dispatch(unBlockUser(...args))}
          loading={fetchPending}
        />
      )
    })
  }

  if (currentUser && currentUser.hasFeature(PROJECT_CONTRIBUTIONS)) {
    content.push({
      name: t('Payment'),
      path: 'payment',
      component: (
        <PaymentSettingsTab
          currentUser={currentUser}
          updateUserSettings={(...args) => dispatch(updateUserSettings(...args))}
          setConfirm={setConfirm}
          queryParams={queryParams}
          registerStripeAccount={(...args) => dispatch(registerStripeAccount(...args))}
        />
      )
    })
  }

  return <FullPageModal content={content} />
}

export default UserSettings
