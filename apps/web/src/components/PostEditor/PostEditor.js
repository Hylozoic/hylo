/* global DOMParser */
import { cn } from 'util/index'
import useTour from 'tours/useTour'
import { POST_EDITOR_TOUR_ID, postEditorTourSteps } from 'tours/postEditorTour'
import { debounce, get, isEqual, isEmpty, uniqBy, uniqueId } from 'lodash/fp'
import { TriangleAlert, X } from 'lucide-react'
import { DateTimeHelpers, publicPostBlocker } from '@hylo/shared'
import { getLocaleFromLocalStorage } from 'util/locale'
import React, { useCallback, useMemo, useRef, useEffect, useState, forwardRef, useImperativeHandle } from 'react'
import { useSelector, useDispatch } from 'react-redux'
import { useLocation, useParams, useNavigate } from 'react-router-dom'
import useRouteParams from 'hooks/useRouteParams'
import useAllowedPostTypesForView from 'hooks/useAllowedPostTypesForView'
import { useEffectiveGroupSlug, useGroupRouteOpts } from 'contexts/SpaceGroupContext'
import { useTranslation } from 'react-i18next'
import { Tooltip as ReactTooltip } from 'react-tooltip'
import { createSelector } from 'reselect'
import { createSelector as ormCreateSelector } from 'redux-orm'
import orm from 'store/models'
import { toast } from 'sonner'
import { getHourCycle } from 'components/Calendar/calendar-util'
import AttachmentDropZone from 'components/AttachmentDropZone'
import AttachmentManager from 'components/AttachmentManager'
import Icon from 'components/Icon'
import LocationInput from 'components/LocationInput'
import HyloEditor from 'components/HyloEditor'
import Loading from 'components/Loading'
import PostTypeSelect from 'components/PostTypeSelect'
import LiveRoomOptions from 'components/LiveRoom/LiveRoomOptions'
import { groupHasLiveRooms } from 'util/liveRooms'
import useProFeature from 'hooks/useProFeature'
import useLiveRoomsGroup from 'hooks/useLiveRoomsGroup'
import ToField from 'components/ToField'
import MemberSelector from 'components/MemberSelector'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from 'components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from 'components/ui/dialog'
import LinkPreview from './LinkPreview'
import { DateTimePicker } from 'components/ui/datetimepicker'
import usePrefersNativeDateTimePicker from 'components/ui/usePrefersNativeDateTimePicker'
import TimezoneSelect from 'components/TimezoneSelect/TimezoneSelect'
import PublicToggle from 'components/PublicToggle'
import AnonymousVoteToggle from './AnonymousVoteToggle/AnonymousVoteToggle'
import SliderInput from 'components/SliderInput/SliderInput'
import useEventCallback from 'hooks/useEventCallback'
import fetchAllMyGroupsSpaces from 'store/actions/fetchAllMyGroupsSpaces'
import fetchForGroup from 'store/actions/fetchForGroup'
import fetchGroupSpaces from 'store/actions/fetchGroupSpaces'
import {
  PROPOSAL_ADVICE,
  PROPOSAL_CONSENSUS,
  PROPOSAL_CONSENT,
  PROPOSAL_GRADIENT,
  PROPOSAL_MULTIPLE_CHOICE,
  PROPOSAL_POLL_SINGLE,
  PROPOSAL_TEMPLATES,
  PROPOSAL_YESNO,
  POST_COMPLETION_ACTIONS,
  POST_TYPES,
  POST_TYPES_SHOW_LOCATION_BY_DEFAULT,
  VOTING_METHOD_MULTI_UNRESTRICTED,
  VOTING_METHOD_SINGLE
} from 'store/models/Post'
import { GROUP_TYPES, normalizeAcceptedPostTypes } from 'store/models/Group'
import isPendingFor from 'store/selectors/isPendingFor'
import getMe from 'store/selectors/getMe'
import getPost from 'store/selectors/getPost'
import presentPost from 'store/presenters/presentPost'
import getFundingRound from 'store/selectors/getFundingRound'
import getTopicForCurrentRoute from 'store/selectors/getTopicForCurrentRoute'
import getGroupForSlug from 'store/selectors/getGroupForSlug'
import getQuerystringParam from 'store/selectors/getQuerystringParam'
import hasResponsibilityForGroup from 'store/selectors/hasResponsibilityForGroup'
import { fetchLocation, ensureLocationIdIfCoordinate } from 'components/LocationInput/LocationInput.store'
import {
  FETCH_POST,
  RESP_ADMINISTRATION,
  RESP_MANAGE_CONTENT
} from 'store/constants'
import createPost from 'store/actions/createPost'
import updatePost from 'store/actions/updatePost'
import {
  addAttachment,
  attachmentsFromUrls,
  clearAttachments,
  getAttachments,
  getUploadAttachmentPending,
  setAttachments
} from 'components/AttachmentManager/AttachmentManager.store'
import {
  FETCH_LINK_PREVIEW,
  pollingFetchLinkPreview,
  removeLinkPreview,
  clearLinkPreview,
  getLinkPreview,
  getPostEditorDestinationGroups
} from './PostEditor.store'
import { MAX_POST_TITLE_LENGTH, MAX_POST_TOPICS } from 'util/constants'
import generateTempID from 'util/generateTempId'
import { setQuerystringParam } from '@hylo/navigation'
import { isMeetingUrl, sanitizeURL } from 'util/url'
import isPlayableVideoUrl from 'util/isPlayableVideoUrl'
import ActionsBar from './ActionsBar'
import TaskColumnSelectors from './TaskColumnSelectors'
import insertTextAtSelection from 'util/insertTextAtSelection'
import HyloHTML from 'components/HyloHTML'
import useDraft, { hasDraftContent, hasPostDraftPayloadContent } from 'hooks/useDraft'
import { buildPostDraftPayload, mergeDraftIntoPost } from './postDraftUtils'
import postSaveErrorMessage from './postSaveErrorMessage'

/**
 * Chat, action, and submission are not limited by a group's acceptedPostTypes. Nor is a live
 * room: whether a group has those is its own setting (see util/liveRooms).
 */
const UNRESTRICTED_POST_TYPES = ['action', 'chat', 'submission', 'live_room']

/** First post type as shown in PostTypeSelect (POST_TYPES order), among allowed types. */
function firstDropdownPostType (allowedPostTypes) {
  const dropdownOrder = Object.keys(POST_TYPES).filter(type => type !== 'action' && type !== 'chat')
  if (allowedPostTypes == null) return 'discussion'
  return dropdownOrder.find(type => allowedPostTypes.includes(type)) || 'discussion'
}

/** Returns true when a group/space accepts the given post type (null acceptedPostTypes = all). */
function groupAcceptsPostType (group, postType) {
  if (!group || !postType) return false
  if (UNRESTRICTED_POST_TYPES.includes(postType)) return true
  const types = normalizeAcceptedPostTypes(group.acceptedPostTypes)
  if (types == null) return true
  if (types.length === 0) return false
  return types.includes(postType)
}

/** Returns true when the group is a space (`type = space`). */
function isSpaceGroup (group) {
  return !!group && group.type === GROUP_TYPES.space
}

/** The group a destination belongs to: a space's parent group, otherwise the group itself. */
export function rootGroupIdOf (group) {
  if (!group?.id) return null
  return String(isSpaceGroup(group) && group.parentId ? group.parentId : group.id)
}

/** The single group these destinations belong to (several spaces of one group count once), or null. */
export function singleRootGroupId (groups = []) {
  const ids = [...new Set((groups || []).map(rootGroupIdOf).filter(Boolean))]
  return ids.length === 1 ? ids[0] : null
}

/** Post types whose creator can let other group admins edit them (mirrors the backend). */
const GROUP_ADMIN_EDITABLE_TYPES = ['discussion', 'event', 'offer', 'project', 'proposal', 'request', 'resource']

/** Compares group ids as strings so GraphQL/ORM number vs string ids still match. */
function sameGroupId (a, b) {
  return a != null && b != null && String(a) === String(b)
}

const emojiOptions = ['', '1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟', '✅✅', '👍', '👎', '⁉️', '‼️', '❓', '❗', '🚫', '➡️', '🛑', '✅', '🛑🛑', '🌈', '🔴', '🔵', '🟤', '🟣', '🟢', '🟡', '🟠', '⚫', '⚪', '🤷🤷', '📆', '🤔', '❤️', '👏', '🎉', '🔥', '🤣', '😢', '😡', '🤷', '💃🕺', '⛔', '🙏', '👀', '🙌', '💯', '🔗', '🚀', '💃', '🕺', '🫶💯']
const MAX_TITLE_LENGTH = MAX_POST_TITLE_LENGTH

const getGroupNameForId = ormCreateSelector(
  orm,
  (state, id) => id,
  ({ Group }, id) => (id ? Group.safeGet({ id })?.name : null) || null
)

const getMyAdminGroups = createSelector(
  [
    state => state,
    state => getMe(state),
    (state, groupOptions) => groupOptions
  ],
  (state, currentUser, groupOptions) => {
    if (!currentUser) return []
    return groupOptions.filter(g => hasResponsibilityForGroup(state, { person: currentUser, groupId: g.id, responsibility: RESP_ADMINISTRATION }))
  }
)

/**
 * PostEditor component for creating and editing various post types (discussions, events, projects, proposals, etc.)
 * @param {Object} props - Component props
 * @param {string} props.context - the overall route context (e.g., 'my', 'groups')
 * @param {Object} props.post - Post data when editing an existing post
 * @param {boolean} props.editing - Whether we're editing an existing post
 * @param {Function} props.setIsDirty - Callback to notify parent when content changes
 * @param {Function} props.onCancel - Callback when cancel is clicked
 * @param {Function} props.onSave - Callback when save is clicked
 * @param {Function} props.afterSave - Callback after post is successfully saved
 * @param {Function} props.onCarriedContentDeclined - Called when a saved draft is loaded in place of
 *   text brought along in location.state (newPostTitle / newPostDetails)
 * @param {string} props.selectedLocation - Pre-selected location if any
 */

function PostEditorInner ({
  context,
  customTopicName, // When we can't determine topic from the URL (e.g. funding rounds)
  markAsReadTopicName = null,
  autoFocus = true,
  post: propsPost,
  editing = false,
  setIsDirty = () => {},
  onCancel,
  onSave,
  afterSave,
  onCarriedContentDeclined,
  selectedLocation,
  draftId
}, ref) {
  const dispatch = useDispatch()
  const urlLocation = useLocation()
  const { pathname, search } = urlLocation
  const navigateToForDraft = `${pathname}${search || ''}`
  const routeParams = useParams()
  const parsedRouteParams = useRouteParams()
  // When inside a space, groupSlug is the space; parentGroupSlug / spaceSlug come from the URL
  const { groupSlug: spaceAwareGroupSlug, parentGroupSlug, spaceSlug } = useGroupRouteOpts()
  const groupSlug = spaceAwareGroupSlug || routeParams.groupSlug || parsedRouteParams.groupSlug
  const navigate = useNavigate()
  const hourCycle = getHourCycle()
  const nativeTimePickers = usePrefersNativeDateTimePicker()
  const { t, i18n } = useTranslation()

  const currentUser = useSelector(getMe)

  // First-time-in-the-editor tour, offered via a floating invitation
  const editorTourSteps = useMemo(() => postEditorTourSteps(t), [t])
  const { invitation: editorTourInvitation } = useTour({
    id: POST_EDITOR_TOUR_ID,
    steps: editorTourSteps,
    autoStart: true,
    inviteMessage: t('Want a quick tour of the post editor?')
  })
  const currentGroup = useSelector(state => getGroupForSlug(state, groupSlug))
  const routeParentGroup = useSelector(state => getGroupForSlug(state, parentGroupSlug))
  // Prefer the URL space segment so we still treat this as a space when type/parentId
  // have not been hydrated on the current group record.
  const inSpace = Boolean(spaceSlug) || isSpaceGroup(currentGroup)
  const currentParentGroupId = inSpace
    ? (routeParentGroup?.id || currentGroup?.parentId)
    : (currentGroup?.id || routeParentGroup?.id)
  // Track / funding-round spaces carry their config on the group itself.
  const currentTrack = currentGroup?.track || null
  const currentFundingRound = useSelector(state => {
    const nested = currentGroup?.fundingRound
    if (nested?.id) return getFundingRound(state, nested.id) || nested
    if (routeParams.fundingRoundId) return getFundingRound(state, routeParams.fundingRoundId)
    return null
  })
  // Restrict create-modal type options to the current view's post types (e.g. request/offer on requests-and-offers)
  // intersected with the current group's acceptedPostTypes when set.
  const allowedPostTypesForView = useAllowedPostTypesForView()
  // A room posted in a space is the parent group's: its plan decides whether the space has rooms
  const liveRoomsGroup = useLiveRoomsGroup(currentGroup)
  const hasLiveRooms = groupHasLiveRooms(liveRoomsGroup)
  // The group's Pro features may not be loaded yet; only a group known to leave live rooms out is refused one
  const liveRoomsFeature = useProFeature(liveRoomsGroup, 'liveAudioVideo')
  const knownWithoutLiveRooms = !!liveRoomsGroup?.proFeatures && !liveRoomsFeature
  const allowedPostTypes = useMemo(() => {
    if (editing) return null

    const fromView = allowedPostTypesForView
    const fromGroup = normalizeAcceptedPostTypes(currentGroup?.acceptedPostTypes)

    // null/undefined acceptedPostTypes = group accepts all types
    if (fromGroup == null) return fromView
    // A group that lists its post types still has live rooms if it has them at all
    const withLiveRooms = types => hasLiveRooms && !types.includes('live_room') ? [...types, 'live_room'] : types
    // Typed views (track-actions, funding-round-submissions) keep their post type even when
    // the space has empty acceptedPostTypes (track/FR spaces do not use stream post types).
    // Submission, action, and chat stay available even when the space lists other types.
    if (fromView != null) {
      if (fromGroup.length === 0) return fromView
      return fromView.filter(type => fromGroup.includes(type) || UNRESTRICTED_POST_TYPES.includes(type))
    }
    return withLiveRooms(fromGroup)
  }, [editing, allowedPostTypesForView, currentGroup?.acceptedPostTypes, hasLiveRooms])

  useEffect(() => {
    if (groupSlug && !currentGroup) dispatch(fetchForGroup(groupSlug))
  }, [dispatch, groupSlug, currentGroup])

  useEffect(() => {
    if (inSpace && parentGroupSlug && !routeParentGroup) dispatch(fetchForGroup(parentGroupSlug))
  }, [dispatch, inSpace, parentGroupSlug, routeParentGroup])

  const editingPostId = routeParams.postId || parsedRouteParams.postId
  const fromPostId = getQuerystringParam('fromPostId', urlLocation)
  const viewId = getQuerystringParam('viewId', urlLocation)

  const postType = getQuerystringParam('newPostType', urlLocation)
  // A new task's column, when the editor was opened from a board column (newTaskStatusId in the URL)
  const newTaskStatusId = getQuerystringParam('newTaskStatusId', urlLocation)
  // A new post's title brought along from elsewhere (the text typed in a board column's "Add task"),
  // and its details when that text was too long for a title (HTML)
  const carriedTitle = !editing && typeof urlLocation?.state?.newPostTitle === 'string' ? urlLocation.state.newPostTitle : ''
  const carriedDetails = !editing && typeof urlLocation?.state?.newPostDetails === 'string' ? urlLocation.state.newPostDetails : ''
  const hasCarriedContent = !!(carriedTitle || carriedDetails)
  const onCarriedContentDeclinedRef = useRef(onCarriedContentDeclined)
  onCarriedContentDeclinedRef.current = onCarriedContentDeclined
  // A new task's starting column on each board: { [groupId]: taskStatusId }, filled in by TaskColumnSelectors
  const [taskColumnChoices, setTaskColumnChoices] = useState({})
  const eventDateParam = getQuerystringParam('eventDate', urlLocation)
  // Prefer explicit newPostType (if still allowed), else top dropdown option (POST_TYPES order)
  const createPostType = (() => {
    const fallback = firstDropdownPostType(allowedPostTypes)
    if (!postType) return fallback
    if (postType === 'live_room' && knownWithoutLiveRooms) return fallback
    if (UNRESTRICTED_POST_TYPES.includes(postType)) return postType
    if (allowedPostTypes != null && !allowedPostTypes.includes(postType)) return fallback
    return postType
  })()
  // Optional topic from URL / caller (e.g. topic stream, funding round). Spaces/views do not load chat rooms.
  const topicName = customTopicName || (routeParams.topicName && decodeURIComponent(routeParams.topicName))
  const topic = useSelector(state => getTopicForCurrentRoute(state, topicName))

  const { loadedData: serverLoadedData, isLoaded: serverDraftLoaded, saveDraft: saveServerDraft, cancelPendingSave, clearDraft } = useDraft({
    type: 'post',
    postId: editing ? editingPostId : undefined,
    groupId: currentGroup?.id,
    postType: editing ? undefined : createPostType,
    isEdit: editing,
    navigateTo: navigateToForDraft,
    debounceMs: 1500,
    skip: !currentUser
  })

  // Stable key used to detect context changes (group / post type)
  const draftContextKey = useMemo(() => {
    if (editing) return `edit:${editingPostId}`
    return `new:${currentGroup?.id || 'none'}:${createPostType || 'none'}`
  }, [editing, editingPostId, currentGroup?.id, createPostType])

  const loadDraftJSON = useCallback(() => {
    if (!serverLoadedData) return null
    try {
      return typeof serverLoadedData === 'string' ? JSON.parse(serverLoadedData) : serverLoadedData
    } catch {
      return null
    }
  }, [serverLoadedData])

  const saveDraftJSON = useCallback((value) => {
    if (!value || !hasPostDraftPayloadContent(value)) return
    saveServerDraft(JSON.stringify(value))
  }, [saveServerDraft])

  const draftLoadedRef = useRef(false)
  /** True after post had title or description draft content — delete server draft when both cleared. */
  const postComposerHadBodyDraftRef = useRef(false)
  const inSessionDraftByTypeRef = useRef({})
  const pendingTypeSwitchRef = useRef(null)
  /** Set to true when the post has been successfully submitted, preventing draft saves during teardown/navigation. */
  const isSubmittedRef = useRef(false)
  /**
   * Set once the user has edited the To field (added or removed any destination).
   * After that, the current path's group/space is only applied when the modal
   * loads — the user's choice is respected and never re-injected.
   */
  const toFieldTouchedRef = useRef(false)
  /** Blocks duplicate create/update dispatches before Redux pending state updates. */
  const isSubmittingRef = useRef(false)
  const mountedRef = useRef(false)
  /**
   * Latest editor HTML. Kept in a ref so typing does not write into React state on every keystroke.
   * null means not hydrated yet — draft effect falls back to currentPost.details.
   */
  const detailsHtmlRef = useRef(null)

  const linkPreview = useSelector(state => getLinkPreview(state))
  const fetchLinkPreviewPending = useSelector(state => isPendingFor(FETCH_LINK_PREVIEW, state))
  const uploadAttachmentPending = useSelector(getUploadAttachmentPending)

  const attachmentPostId = (editingPostId || fromPostId)
  const uploadFileAttachmentPending = useSelector(state => getUploadAttachmentPending(state, { type: 'post', id: attachmentPostId, attachmentType: 'file' }))
  const uploadImageAttachmentPending = useSelector(state => getUploadAttachmentPending(state, { type: 'post', id: attachmentPostId, attachmentType: 'image' }))
  const imageAttachments = useSelector(
    state => getAttachments(state, { type: 'post', id: attachmentPostId, attachmentType: 'image' }),
    (a, b) => a.length === b.length && a.every((item, index) => item?.url === b[index]?.url)
  )
  const fileAttachments = useSelector(
    state => getAttachments(state, { type: 'post', id: attachmentPostId, attachmentType: 'file' }),
    (a, b) => a.length === b.length && a.every((item, index) => item?.url === b[index]?.url)
  )
  // The attachment bucket fills asynchronously when an existing post loads, so
  // drafts only take their attachments from it once the user (or a restored
  // draft) has changed them; until then the post's own attachments stand.
  const [attachmentsTouched, setAttachmentsTouched] = useState(false)
  const markAttachmentsTouched = useCallback(() => setAttachmentsTouched(true), [])
  const withDraftAttachments = useCallback(post => (
    attachmentsTouched
      ? { ...post, imageUrls: imageAttachments.map(a => a.url), fileUrls: fileAttachments.map(a => a.url) }
      : post
  ), [attachmentsTouched, fileAttachments, imageAttachments])
  const loading = useSelector(state => isPendingFor(FETCH_POST, state)) || !!uploadAttachmentPending
  // This editor's own save. The global CREATE_POST pending flag is also set by a chat
  // send, which would disable Post here until that request finished.
  const [isSubmitting, setIsSubmitting] = useState(false)

  let inputPost = propsPost
  const _editingPost = useSelector(state => getPost(state, editingPostId))
  const editingPost = useMemo(() => presentPost(_editingPost), [_editingPost])
  const _fromPost = useSelector(state => getPost(state, fromPostId))
  const fromPost = useMemo(() => presentPost(_fromPost), [_fromPost])
  const [titleFocused, setTitleFocused] = useState(false)
  const [toFieldFocused, setToFieldFocused] = useState(false)

  let isEditing = false
  if (editing) {
    inputPost = editingPost
    isEditing = !!editingPost || loading
  } else if (fromPostId && fromPost) {
    // A duplicate is a new post. Keep the content, drop the original event invites.
    inputPost = {
      ...fromPost,
      title: `Copy of ${fromPost.title.slice(0, MAX_TITLE_LENGTH - 8)}`,
      eventInvitations: []
    }
  }

  const showImages = !isEmpty(imageAttachments) || uploadImageAttachmentPending
  const showFiles = !isEmpty(fileAttachments) || uploadFileAttachmentPending

  const titleInputRef = useRef()
  // Which field the emoji button inserts into: 'title' or 'details' (never link or other fields)
  const lastFocusedTextFieldRef = useRef('details')
  const editorRef = useRef()
  const toFieldRef = useRef()
  const endTimeRef = useRef()
  const meetingLinkInputRef = useRef()

  // Track the topic that was injected from the current route so we can
  // replace it when the route changes without touching user-added topics
  const routeTopicIdRef = useRef(topic?.id || null)

  const initialPost = useMemo(() => {
    let prefilledEventTimes = {}
    if (!editing && createPostType === 'event' && eventDateParam && !inputPost?.startTime) {
      try {
        const parsed = DateTimeHelpers.toDateTime(eventDateParam, { locale: getLocaleFromLocalStorage() })
        if (parsed.isValid) {
          prefilledEventTimes = DateTimeHelpers.defaultEventTimesForDate(eventDateParam, getLocaleFromLocalStorage())
        }
      } catch {}
    }

    return {
      acceptContributions: false,
      completionAction: 'button',
      completionActionSettings: currentTrack?.actionDescriptor ? { instructions: t('postCompletionActions.button.instructions', { actionDescriptor: currentTrack?.actionDescriptor }) } : null,
      details: '',
      groups: currentGroup ? [currentGroup] : [],
      isAnonymousVote: false,
      isPublic: context === 'public',
      isStrictProposal: false,
      // A live room post's room: video or audio, and whether listeners ask to speak
      liveRoomMode: inputPost?.liveRoom?.mode || 'video',
      liveRoomSpeakers: inputPost?.liveRoom?.speakers || 'open',
      // What the room sets for itself over its group's room settings; {} uses the group's
      liveRoomSettings: inputPost?.liveRoom?.settings || {},
      meetingLink: '',
      proposalOptions: [],
      quorum: 0,
      timezone: DateTimeHelpers.getCurrentTimezone(),
      title: '',
      topics: topic ? [topic] : [],
      type: createPostType,
      votingMethod: VOTING_METHOD_SINGLE,
      ...(inputPost || {}),
      ...(!inputPost && carriedTitle ? { title: carriedTitle } : {}),
      ...(!inputPost && carriedDetails ? { details: carriedDetails } : {}),
      // The chat room loads its posts without their groups. A chat only lives in its
      // room's group, which the route gives us, so use that (as the inline chat edit does)
      ...(editing && inputPost?.type === 'chat' && isEmpty(inputPost.groups) && currentGroup ? { groups: [currentGroup] } : {}),
      ...prefilledEventTimes,
      location: inputPost?.location || selectedLocation || '',
      locationId: inputPost?.locationId || null,
      startTime: typeof inputPost?.startTime === 'string' ? new Date(inputPost.startTime) : (inputPost?.startTime || prefilledEventTimes.startTime),
      endTime: typeof inputPost?.endTime === 'string' ? new Date(inputPost.endTime) : (inputPost?.endTime || prefilledEventTimes.endTime)
    }
  }, [inputPost?.id, inputPost?.location, inputPost?.locationId, inputPost?.linkPreview?.id, inputPost?.linkPreviewFeatured, createPostType, currentGroup, topic, context, editing, eventDateParam, inputPost?.startTime, inputPost?.endTime, currentTrack?.actionDescriptor, selectedLocation, carriedTitle, carriedDetails, t])

  const [currentPost, setCurrentPostState] = useState(initialPost)
  const [editorInitialContent, setEditorInitialContent] = useState(initialPost.details || '')
  const [typeSwitchDialog, setTypeSwitchDialog] = useState(null)
  const [invalidMessage, setInvalidMessage] = useState('')
  const [hasDescription, setHasDescription] = useState(initialPost.details?.length > 0) // TODO: an optimization to not run isValid no every character changed in the description
  const [announcementSelected, setAnnouncementSelected] = useState(false)
  const [showAnnouncementModal, setShowAnnouncementModal] = useState(false)
  const [showAllSubmissionCriteria, setShowAllSubmissionCriteria] = useState(false)
  const [shouldShowSubmissionCriteriaToggle, setShouldShowSubmissionCriteriaToggle] = useState(false)
  const submissionCriteriaRef = useRef(null)
  const [titleLengthError, setTitleLengthError] = useState(initialPost.title?.length >= MAX_TITLE_LENGTH)
  const [dateError, setDateError] = useState(false)
  // Error returned by the server when saving fails (e.g. the space doesn't accept this post type)
  const [saveError, setSaveError] = useState(null)
  const [showLocation, setShowLocation] = useState(POST_TYPES_SHOW_LOCATION_BY_DEFAULT.includes(initialPost.type) || selectedLocation)

  // Joined groups and spaces, plus the current parent group. Unjoined spaces are omitted.
  // Reads Group inside an ORM selector so parentId hydrates when spaces load.
  const destinationGroups = useSelector(state => getPostEditorDestinationGroups(state, currentParentGroupId))
  const groupOptions = useMemo(() => {
    const groups = [...destinationGroups]
    const ensureGroup = (group) => {
      if (!group?.id || group.status === 'archived') return
      if (groups.some(g => sameGroupId(g.id, group.id))) return
      // Once we know the user, only spaces they have joined are destinations.
      if (isSpaceGroup(group) && currentUser && !destinationGroups.some(g => sameGroupId(g.id, group.id))) return
      groups.push(group)
    }
    ensureGroup(currentGroup)
    // Always keep the parent group available as a To destination when in a space
    if (inSpace) ensureGroup(routeParentGroup)
    return groups
  }, [destinationGroups, currentGroup, currentUser, inSpace, routeParentGroup])
  const isAction = currentPost.type === 'action'
  const isSubmission = currentPost.type === 'submission'
  const isChat = currentPost.type === 'chat'

  const myAdminGroups = useSelector(state => getMyAdminGroups(state, groupOptions))

  const initialDraftPayload = useMemo(() => buildPostDraftPayload(initialPost), [initialPost])

  const setCurrentPost = useCallback((value) => {
    if (typeof value === 'function') {
      setCurrentPostState(prev => {
        const next = value(prev)
        return next === prev ? prev : next
      })
    } else {
      setCurrentPostState(prev => {
        return value === prev ? prev : value
      })
    }
  }, [])

  // A new post that was asked to be a live room, in a group that turns out not to have them, is a discussion
  useEffect(() => {
    if (!editing && currentPost.type === 'live_room' && knownWithoutLiveRooms) {
      setCurrentPost(prev => ({ ...prev, type: 'discussion' }))
    }
  }, [editing, currentPost.type, knownWithoutLiveRooms, setCurrentPost])

  // A save error is about the type/destinations chosen at the time; drop it once they change.
  useEffect(() => {
    setSaveError(null)
  }, [currentPost.type, currentPost.groups])

  // Debounced write of editor HTML into React state. Typing stays in TipTap + detailsHtmlRef;
  // this only syncs for draft persistence (avoids re-rendering the whole form per keystroke).
  const syncDetailsToCurrentPost = useRef(
    debounce(400, (html) => {
      setCurrentPostState(prev => (prev.details === html ? prev : { ...prev, details: html }))
    })
  ).current

  const applyPostToEditor = useCallback((nextPost) => {
    let post = nextPost
    if (!editing && currentGroup?.id && !toFieldTouchedRef.current) {
      const hasCurrentGroup = post.groups?.some(g => sameGroupId(g?.id, currentGroup.id))
      if (!hasCurrentGroup) {
        post = { ...post, groups: [currentGroup, ...(post.groups || [])] }
      }
    }
    syncDetailsToCurrentPost.cancel()
    setCurrentPostState(post)
    const details = post.details || ''
    detailsHtmlRef.current = details
    setHasDescription(hasDraftContent(details))
    setEditorInitialContent(details)
    editorRef.current?.setContent(details)
    // Drafts saved before attachments were kept have no url lists; leave the bucket alone then
    if (Array.isArray(post.imageUrls) && Array.isArray(post.fileUrls)) {
      dispatch(setAttachments('post', attachmentPostId, 'image', attachmentsFromUrls(post.imageUrls, 'image')))
      dispatch(setAttachments('post', attachmentPostId, 'file', attachmentsFromUrls(post.fileUrls, 'file')))
      setAttachmentsTouched(true)
    }
    draftLoadedRef.current = true
  }, [attachmentPostId, currentGroup, dispatch, editing, syncDetailsToCurrentPost])

  /**
   * Filters the available group options to find only those groups
   * that are currently selected in the post.
   * This creates an intersection between all available groups and selected groups,
   * ensuring we only work with valid, accessible groups that the user has selected.
   * @returns {Array} Array of group objects that are both available and selected

  Might be worth cross-checking the use of selectedGroups (which is consistent in data shape),
  and currentPost.groups (which is not consistent in data shape). https://github.com/Hylozoic/hylo/discussions/605
  */

  useEffect(() => {
    draftLoadedRef.current = false
    detailsHtmlRef.current = initialPost.details || ''
    postComposerHadBodyDraftRef.current = false
  }, [draftContextKey, initialPost.details])

  useEffect(() => {
    if (isSubmittedRef.current) return
    if (!serverDraftLoaded || draftLoadedRef.current) return
    const activeType = createPostType
    const serverDraft = loadDraftJSON()
    const sessionDraft = inSessionDraftByTypeRef.current[activeType]
    const mergedServerPost = mergeDraftIntoPost(initialPost, serverDraft, groupOptions)

    const pendingTypeSwitch = pendingTypeSwitchRef.current
    if (!editing && pendingTypeSwitch?.toType === activeType) {
      pendingTypeSwitchRef.current = null
      const carriedPost = mergeDraftIntoPost(initialPost, pendingTypeSwitch.carriedPayload, groupOptions)
      const hasSavedForTarget = !!serverDraft && hasPostDraftPayloadContent(serverDraft)
      const hasCarriedContent = hasPostDraftPayloadContent(pendingTypeSwitch.carriedPayload)

      if (hasSavedForTarget && hasCarriedContent) {
        setTypeSwitchDialog({
          targetType: activeType,
          carriedPost,
          savedPost: mergedServerPost
        })
      }

      applyPostToEditor(carriedPost)
      return
    }

    // Carried text starts the post, unless a draft of a new post of this type was saved: the draft
    // is loaded instead, and the page the text came from is told (onCarriedContentDeclined), so it
    // can keep the text (a board column puts it back in its "Add task")
    if (!editing && hasCarriedContent && !sessionDraft) {
      if (serverDraft && hasPostDraftPayloadContent(serverDraft)) {
        onCarriedContentDeclinedRef.current?.()
        applyPostToEditor(mergeDraftIntoPost({ ...initialPost, title: '', details: '' }, serverDraft, groupOptions))
        return
      }
      applyPostToEditor(initialPost)
      return
    }

    let mergedPost = mergeDraftIntoPost(initialPost, sessionDraft || serverDraft, groupOptions)
    // Chat edits only restore the body. Type and the other post fields stay as saved.
    if (editing && initialPost.type === 'chat') {
      mergedPost = {
        ...initialPost,
        details: mergedPost.details,
        linkPreview: mergedPost.linkPreview,
        linkPreviewFeatured: mergedPost.linkPreviewFeatured,
        skipLinkPreview: mergedPost.skipLinkPreview,
        type: 'chat'
      }
    }
    applyPostToEditor(mergedPost)
  }, [applyPostToEditor, hasCarriedContent, createPostType, draftContextKey, editing, serverDraftLoaded, groupOptions, initialPost, loadDraftJSON])

  useEffect(() => {
    if (editing || !currentGroup?.id) return
    if (toFieldTouchedRef.current) return
    const currentSpaceIsJoined = !isSpaceGroup(currentGroup) ||
      !currentUser ||
      destinationGroups.some(g => sameGroupId(g.id, currentGroup.id))
    if (!currentSpaceIsJoined) {
      setCurrentPost(prev => {
        const groups = (prev.groups || []).filter(g => !sameGroupId(g?.id, currentGroup.id))
        if (groups.length === (prev.groups || []).length) return prev
        return { ...prev, groups }
      })
      return
    }
    setCurrentPost(prev => {
      const hasCurrentGroup = prev.groups?.some(g => sameGroupId(g?.id, currentGroup.id))
      if (hasCurrentGroup) return prev
      return { ...prev, groups: [currentGroup, ...(prev.groups || [])] }
    })
  }, [currentGroup, currentUser, destinationGroups, editing, setCurrentPost])

  // Flush pending details into currentPost on unmount so drafts are not truncated.
  useEffect(() => () => {
    syncDetailsToCurrentPost.flush?.()
    syncDetailsToCurrentPost.cancel()
  }, [syncDetailsToCurrentPost])

  // Persist structural updates (title, metadata, etc.) whenever the draft changes after initial hydration.
  // When the user edits before the server responds, mark draftLoadedRef = true immediately so the
  // server load effect cannot overwrite their changes when the response eventually arrives.
  //
  // When the payload matches initial values we only reset local dirty state.
  // When title and description are both empty, cancel pending saves and delete the server draft
  // if the user had draft body content this session.
  useEffect(() => {
    if (isSubmittedRef.current) return
    if (typeSwitchDialog) return
    // Prefer live editor HTML so title/metadata draft saves include latest typing
    // even before the debounced details → currentPost sync lands.
    const details = detailsHtmlRef.current ?? (currentPost.details || '')
    const postForDraft = details === currentPost.details
      ? currentPost
      : { ...currentPost, details }

    const payload = buildPostDraftPayload(withDraftAttachments(postForDraft))

    if (!hasPostDraftPayloadContent(payload)) {
      saveServerDraft(JSON.stringify(payload))
      setIsDirty(false)
      if (postComposerHadBodyDraftRef.current) {
        postComposerHadBodyDraftRef.current = false
        clearDraft({ deleteOnServer: true }).catch(() => {})
      }
      if (!isEqual(payload, initialDraftPayload)) {
        draftLoadedRef.current = true
      }
      return
    }

    postComposerHadBodyDraftRef.current = true

    if (!isEqual(payload, initialDraftPayload)) {
      draftLoadedRef.current = true
      saveDraftJSON(payload)
      setIsDirty(true)
      return
    }
    setIsDirty(false)
  }, [currentPost, initialDraftPayload, saveDraftJSON, saveServerDraft, setIsDirty, typeSwitchDialog, clearDraft, withDraftAttachments])

  const selectedGroups = useMemo(() => {
    if (!groupOptions || !currentPost?.groups) return []
    return groupOptions.filter((g) =>
      g && currentPost.groups.some((g2) => g2 && sameGroupId(g.id, g2.id))
    )
  }, [currentPost?.groups, groupOptions])

  // A post can be public only when one of its groups is in The Commons (a space is in the Commons
  // when its parent group is) and none is hidden or a space of a hidden group: the same rule as the
  // backend, which drops isPublic otherwise. Null when it can be public, else the reason
  const publicBlocker = useMemo(() => publicPostBlocker(selectedGroups, g => {
    const parentId = g.parentId || g.parentGroup?.id
    if (!isSpaceGroup(g) || !parentId) return null
    return groupOptions.find(p => p && sameGroupId(p.id, parentId)) || g.parentGroup || null
  }), [groupOptions, selectedGroups])

  // Someone other than the creator editing (a group admin the creator allowed, #1727): they can
  // change the content, but only the creator decides where it is posted and who else can edit
  const editingCreatorId = editingPost?.creator?.id
  const isOtherEditor = !!(editing && editingCreatorId && currentUser?.id &&
    String(editingCreatorId) !== String(currentUser.id))
  const isCreatorEditing = !!(editing && editingCreatorId && currentUser?.id &&
    String(editingCreatorId) === String(currentUser.id))
  // Offered only while the post is in a single group (and/or its spaces), to its admins
  const groupAdminsGroupId = singleRootGroupId(currentPost.groups)
  const groupAdminsGroupName = useSelector(state => getGroupNameForId(state, groupAdminsGroupId))
  const canManageContentInPostGroup = useSelector(state => !!(groupAdminsGroupId && currentUser &&
    hasResponsibilityForGroup(state, { person: currentUser, groupId: groupAdminsGroupId, responsibility: [RESP_MANAGE_CONTENT, RESP_ADMINISTRATION] })))
  const showGroupAdminsCanEdit = (!editing || isCreatorEditing) && canManageContentInPostGroup &&
    GROUP_ADMIN_EDITABLE_TYPES.includes(currentPost.type)

  // Extract groupIds array for scoping topic and mention searches
  // Priority:
  // 1. Use selectedGroups if available (most common case - user has selected groups)
  // 2. For public posts with no groups, allow all accessible topics/people (pass undefined)
  // 3. Otherwise, fallback to currentGroup from route context
  // Passing undefined allows backend to return all accessible topics/people based on user's group memberships
  const groupIds = useMemo(() => {
    if (selectedGroups && selectedGroups.length > 0) {
      return selectedGroups.map(g => g.id).filter(Boolean)
    }
    // For public posts with no groups selected, allow all accessible topics/people
    if (currentPost.isPublic && (!currentPost.groups || currentPost.groups.length === 0)) {
      return undefined
    }
    // Fallback to currentGroup from route context
    if (currentGroup?.id) {
      return [currentGroup.id]
    }
    // No groups available - allow all accessible topics/people
    return undefined
  }, [selectedGroups, currentGroup, currentPost.isPublic, currentPost.groups])

  const toOptions = useMemo(() => {
    if (!groupOptions) return []

    const postTypeForOptions = currentPost.type
    const topLevelGroups = groupOptions.filter(g => g && !isSpaceGroup(g))
    const spaces = groupOptions.filter(g => g && isSpaceGroup(g))
    const currentTopLevelId = currentParentGroupId || routeParentGroup?.id || currentGroup?.parentId || currentGroup?.id

    const parentOption = (parent) => ({
      id: parent.id,
      group: parent,
      name: parent.name,
      avatarUrl: parent.avatarUrl,
      allowInPublic: parent.allowInPublic,
      isSpace: false
    })
    const spaceOption = (space, parent) => ({
      id: space.id,
      group: space,
      parentGroup: parent,
      name: parent ? `${parent.name} / ${space.name}` : space.name,
      avatarUrl: parent?.avatarUrl || space.avatarUrl,
      icon: space.icon,
      allowInPublic: space.allowInPublic,
      isSpace: true
    })
    const childSpacesFor = (parent) => spaces
      .filter(space =>
        String(space.parentId || space.parentGroup?.id) === String(parent.id) &&
        groupAcceptsPostType(space, postTypeForOptions)
      )
      .sort((a, b) => a.name.localeCompare(b.name))

    const optionsForParent = (parent, includeParent) => {
      const options = []
      if (includeParent) options.push(parentOption(parent))
      childSpacesFor(parent).forEach(space => options.push(spaceOption(space, parent)))
      return options
    }

    // Current parent group and its spaces first, then everyone else alphabetically.
    // The parent row is omitted when it does not accept the selected post type.
    const currentParent = topLevelGroups.find(g => String(g.id) === String(currentTopLevelId)) ||
      (inSpace && routeParentGroup && !isSpaceGroup(routeParentGroup) ? routeParentGroup : null)
    const leading = currentParent
      ? optionsForParent(currentParent, groupAcceptsPostType(currentParent, postTypeForOptions))
      : []

    const rest = topLevelGroups
      .filter(g => String(g.id) !== String(currentTopLevelId))
      .sort((a, b) => a.name.localeCompare(b.name))
      .flatMap(parent => {
        const includeParent = groupAcceptsPostType(parent, postTypeForOptions)
        if (!includeParent && childSpacesFor(parent).length === 0) return []
        return optionsForParent(parent, includeParent)
      })

    return [...leading, ...rest]
  }, [groupOptions, currentParentGroupId, currentGroup?.id, currentGroup?.parentId, currentPost.type, inSpace, routeParentGroup])

  const selectedToOptions = useMemo(() => {
    return selectedGroups.map((g) => {
      if (!g) return null

      if (isSpaceGroup(g)) {
        const parent = groupOptions.find(p => p && String(p.id) === String(g.parentId || g.parentGroup?.id))
        return {
          id: g.id,
          group: g,
          parentGroup: parent,
          name: parent ? `${parent.name} / ${g.name}` : g.name,
          avatarUrl: parent?.avatarUrl || g.avatarUrl,
          icon: g.icon,
          isSpace: true
        }
      }

      return {
        id: g.id,
        group: g,
        name: g.name,
        avatarUrl: g.avatarUrl,
        isSpace: false
      }
    }).filter(Boolean)
  }, [selectedGroups, groupOptions])

  useEffect(() => {
    if (currentTrack?.actionDescriptor && !currentPost.completionActionSettings) {
      setCurrentPost(prev => {
        if (prev.completionActionSettings) return prev
        return {
          ...prev,
          completionActionSettings: { instructions: t('postCompletionActions.button.instructions', { actionDescriptor: currentTrack?.actionDescriptor }) }
        }
      })
    }
  }, [currentPost.completionActionSettings, currentTrack?.actionDescriptor, setCurrentPost, t])

  useEffect(() => {
    if (autoFocus) {
      setTimeout(() => {
        if (initialPost.type === 'chat') {
          editorRef.current?.focus?.('end')
        } else if (titleInputRef.current) {
          titleInputRef.current.focus()
        }
      }, 100)
    }
    return () => {
      dispatch(clearLinkPreview())
      dispatch(clearAttachments('post', 'new', 'image'))
    }
  }, [])

  // Membership groups and spaces, plus the current parent's space list so joined
  // spaces pick up parentId for the To field.
  const hasFetchedToFieldDataRef = useRef(false)
  useEffect(() => {
    if (hasFetchedToFieldDataRef.current) return
    hasFetchedToFieldDataRef.current = true
    dispatch(fetchAllMyGroupsSpaces())
  }, [dispatch])

  useEffect(() => {
    if (currentParentGroupId) dispatch(fetchGroupSpaces(currentParentGroupId))
  }, [dispatch, currentParentGroupId])

  useEffect(() => {
    setShowLocation(POST_TYPES_SHOW_LOCATION_BY_DEFAULT.includes(initialPost.type) || selectedLocation)
  }, [initialPost.type])

  useEffect(() => {
    if (initialPost.id) reset()
  }, [initialPost.id])

  // Hydrate a late-arriving post preview (e.g. FETCH_POST completes after first paint)
  // without overwriting a user-fetched or user-removed preview.
  useEffect(() => {
    if (!initialPost.linkPreview) return
    setCurrentPost(prev => {
      if (prev.skipLinkPreview || prev.linkPreview) return prev
      return {
        ...prev,
        linkPreview: initialPost.linkPreview,
        linkPreviewFeatured: !!initialPost.linkPreviewFeatured
      }
    })
  }, [initialPost.linkPreview, initialPost.linkPreviewFeatured, setCurrentPost])

  useEffect(() => {
    setCurrentPost(prev => {
      if (!linkPreview) return prev
      if (prev.linkPreview === linkPreview) return prev
      const isNewPreview = !prev.linkPreview || prev.linkPreview.id !== linkPreview.id
      return {
        ...prev,
        linkPreview,
        skipLinkPreview: false,
        linkPreviewFeatured: isNewPreview && isPlayableVideoUrl(linkPreview.url || linkPreview.ref?.url)
          ? true
          : prev.linkPreviewFeatured
      }
    })
  }, [linkPreview, setCurrentPost])

  useEffect(() => {
    // When switching between topic streams (route topic changes), reset topics to only the new route topic
    setCurrentPost(prev => {
      // If route topic changed, reset topics to only contain the new route topic
      if (topic?.id && topic.id !== routeTopicIdRef.current) {
        routeTopicIdRef.current = topic.id
        return { ...prev, topics: [topic] }
      }

      // If route topic was removed, clear route topic reference
      if (!topic?.id && routeTopicIdRef.current) {
        const priorTopicId = routeTopicIdRef.current
        routeTopicIdRef.current = null
        // Remove the prior route topic if it exists
        const nextTopics = (prev.topics || []).filter(t => t && t.id !== priorTopicId)
        return { ...prev, topics: nextTopics }
      }

      // If route topic is the same, ensure it's present
      if (topic?.id && topic.id === routeTopicIdRef.current) {
        const exists = prev.topics?.some(t => t && t.id === topic.id)
        if (!exists) {
          return { ...prev, topics: [...(prev.topics || []), topic] }
        }
      }

      return prev
    })
  }, [topic?.id])

  useEffect(() => {
    setCurrentPost(prev => (prev.sendAnnouncement === announcementSelected ? prev : { ...prev, sendAnnouncement: announcementSelected }))
  }, [announcementSelected, setCurrentPost])

  /**
   * Resets the editor to its initial state
   * Clears compose-time attachments and fetched previews, but keeps the post's existing link preview
   */
  const reset = useCallback(() => {
    syncDetailsToCurrentPost.cancel()
    const details = initialPost.details || ''
    detailsHtmlRef.current = details
    editorRef.current?.setContent(details)
    setHasDescription(details.length > 0)
    dispatch(clearLinkPreview())
    setCurrentPost(() => ({
      ...initialPost,
      linkPreview: initialPost.linkPreview || null,
      linkPreviewFeatured: !!initialPost.linkPreviewFeatured
    }))
    setEditorInitialContent(details)
    dispatch(clearAttachments('post', 'new', 'image'))
    dispatch(clearAttachments('post', 'new', 'file'))
    setAttachmentsTouched(false)
    setShowLocation(POST_TYPES_SHOW_LOCATION_BY_DEFAULT.includes(initialPost.type) || selectedLocation)
    setAnnouncementSelected(false)
    setShowAnnouncementModal(false)
    clearDraft()
    postComposerHadBodyDraftRef.current = false
    isSubmittedRef.current = false
    setIsDirty(false)
    if (autoFocus) {
      toFieldRef?.current?.reset()
      setTimeout(() => {
        if (initialPost.type === 'chat') {
          editorRef.current?.focus?.('end')
        } else if (titleInputRef.current) {
          titleInputRef.current.focus()
        }
      }, 100)
    } else {
      toFieldRef?.current?.reset()
    }
  }, [clearDraft, initialPost, autoFocus, selectedLocation, setCurrentPost, syncDetailsToCurrentPost])

  // Events require a start and an end time (see isValid); other post types' times are optional
  const timesAreClearable = currentPost.type !== 'event'

  /**
   * Calculates an end time based on start time, preserving duration if both times exist
   * @param {Date} startTime - The new start time
   * @returns {Date} - The calculated end time
   */
  const getPostTimezone = useCallback(() => {
    return currentPost.timezone || DateTimeHelpers.getCurrentTimezone()
  }, [currentPost.timezone])

  const calcEndTime = useCallback((startInstant) => {
    const tz = getPostTimezone()
    let msDiff = 3600000 // ms in one hour
    if (currentPost.startTime && currentPost.endTime) {
      const start = DateTimeHelpers.toDateTime(currentPost.startTime, { timezone: tz })
      const end = DateTimeHelpers.toDateTime(currentPost.endTime, { timezone: tz })
      msDiff = end.diff(start).milliseconds
    }
    return DateTimeHelpers.toDateTime(startInstant, { timezone: tz }).plus({ milliseconds: msDiff }).toJSDate()
  }, [currentPost.startTime, currentPost.endTime, getPostTimezone])

  const handlePostTypeSelection = useCallback((type) => {
    if (type === currentPost.type) return

    syncDetailsToCurrentPost.flush?.()
    const postWithDetails = {
      ...currentPost,
      details: detailsHtmlRef.current ?? currentPost.details
    }
    const currentPayload = buildPostDraftPayload(withDraftAttachments(postWithDetails))
    inSessionDraftByTypeRef.current[currentPost.type] = currentPayload
    pendingTypeSwitchRef.current = {
      fromType: currentPost.type,
      toType: type,
      carriedPayload: {
        ...currentPayload,
        type
      }
    }

    navigate({
      pathname: urlLocation.pathname,
      search: setQuerystringParam('newPostType', type, urlLocation)
    }, { replace: true })

    setCurrentPost(prev => ({
      ...prev,
      type,
      details: postWithDetails.details,
      // Drop destinations that do not accept the newly selected post type
      groups: (prev.groups || []).filter(g => groupAcceptsPostType(g, type))
    }))
    setTimeout(() => { titleInputRef.current && titleInputRef.current.focus() }, 100)
  }, [currentPost, navigate, setCurrentPost, syncDetailsToCurrentPost, urlLocation, withDraftAttachments])

  const handleKeepCurrentTypeContent = useCallback(() => {
    if (typeSwitchDialog?.targetType && typeSwitchDialog?.carriedPost) {
      inSessionDraftByTypeRef.current[typeSwitchDialog.targetType] = buildPostDraftPayload(typeSwitchDialog.carriedPost)
    }
    setTypeSwitchDialog(null)
  }, [typeSwitchDialog])

  const handleLoadSavedTypeDraft = useCallback(() => {
    if (!typeSwitchDialog?.savedPost || !typeSwitchDialog?.targetType) {
      setTypeSwitchDialog(null)
      return
    }

    inSessionDraftByTypeRef.current[typeSwitchDialog.targetType] = buildPostDraftPayload(typeSwitchDialog.savedPost)
    applyPostToEditor(typeSwitchDialog.savedPost)
    setTypeSwitchDialog(null)
  }, [applyPostToEditor, typeSwitchDialog])

  const handleTitleChange = useCallback((event) => {
    const title = event.target.value
    setTitleLengthError(title.length >= MAX_TITLE_LENGTH)
    setCurrentPost(prev => (title === prev.title ? prev : { ...prev, title }))
  }, [setCurrentPost])

  const handleTitleFocus = useCallback(() => {
    setTitleFocused(true)
    lastFocusedTextFieldRef.current = 'title'
  }, [])

  const handleDetailsFocus = useCallback(() => {
    lastFocusedTextFieldRef.current = 'details'
  }, [])

  const handleInsertEmoji = useCallback((emoji) => {
    const input = titleInputRef.current
    if (lastFocusedTextFieldRef.current === 'title' && input) {
      const { value, caret } = insertTextAtSelection(input.value, input.selectionStart, input.selectionEnd, emoji)
      if (value.length > MAX_TITLE_LENGTH) return
      handleTitleChange({ target: { value } })
      // Put the cursor back after the emoji once React has applied the new value
      window.requestAnimationFrame(() => {
        input.focus()
        input.setSelectionRange(caret, caret)
      })
      return
    }
    editorRef.current?.insertContent?.(emoji)
  }, [handleTitleChange])

  /**
   * TipTap onUpdate handler. Avoid putting full HTML into React state on every keystroke —
   * that re-renders the entire PostEditor and causes typing lag / out-of-order characters
   * as content grows. Keep HTML in a ref; only flip hasDescription when emptiness changes;
   * debounce syncing details into currentPost for draft persistence.
   */
  const handleDetailsChange = useCallback((html) => {
    detailsHtmlRef.current = html
    const hasContent = (editorRef.current?.getText?.() || '').length > 0
    // queueMicrotask: TipTap updates synchronously; deferring avoids render-cycle conflicts
    // that can surface as characters appearing out of order under load.
    queueMicrotask(() => {
      setHasDescription(prev => (prev === hasContent ? prev : hasContent))
      syncDetailsToCurrentPost(html)
    })
  }, [syncDetailsToCurrentPost])

  const handleBudgetChange = useCallback((evt) => {
    const budget = evt.target.value
    setCurrentPost({ ...currentPost, budget })
  }, [currentPost])

  /**
   * Validates time inputs to ensure end time is after start time
   * @param {Date} startTime - The start time to validate
   * @param {Date} endTime - The end time to validate
   */
  const validateTimeChange = useCallback((startTime, endTime) => {
    if (endTime) {
      startTime < endTime
        ? setDateError(false)
        : setDateError(true)
    }
  }, [])

  const handleStartTimeChange = (pickerStart) => {
    const tz = getPostTimezone()
    const startTime = DateTimeHelpers.fromPickerDate(pickerStart, tz)
    // A post that has a start but its end was removed keeps having no end
    const keepWithoutEnd = timesAreClearable && currentPost.startTime && !currentPost.endTime
    const endTime = keepWithoutEnd ? null : calcEndTime(startTime)
    validateTimeChange(startTime, endTime)
    setCurrentPost(prev => ({ ...prev, startTime, endTime }))
    if (endTime) endTimeRef.current?.setValue(DateTimeHelpers.toPickerDate(endTime, tz))
  }

  /**
   * Removes the start time. The end time can't exist without a start, so it goes too.
   * Saved as null, which clears the stored times.
   */
  const handleClearStartTime = useCallback(() => {
    setDateError(false)
    setCurrentPost(prev => ({ ...prev, startTime: null, endTime: null }))
  }, [setCurrentPost])

  const handleClearEndTime = useCallback(() => {
    setDateError(false)
    setCurrentPost(prev => ({ ...prev, endTime: null }))
  }, [setCurrentPost])

  /**
   * A proposal's voting window drives its status (see the backend's setupPostAttrs and
   * Post.updateProposalStatuses), so removing part of it asks first and says what will happen:
   * - no start time: a casual proposal, with no voting
   * - a start but no end: the status job never moves it on, so voting that has started stays
   *   open forever, and voting that hasn't started never opens on its own
   */
  const [timeRemovalConfirm, setTimeRemovalConfirm] = useState(null)

  const handleRequestClearStartTime = useCallback(() => {
    if (currentPost.type === 'proposal') {
      setTimeRemovalConfirm('start')
    } else {
      handleClearStartTime()
    }
  }, [currentPost.type, handleClearStartTime])

  const handleRequestClearEndTime = useCallback(() => {
    if (currentPost.type === 'proposal' && currentPost.startTime) {
      setTimeRemovalConfirm(new Date(currentPost.startTime) <= new Date() ? 'end-started' : 'end-not-started')
    } else {
      handleClearEndTime()
    }
  }, [currentPost.type, currentPost.startTime, handleClearEndTime])

  const handleConfirmTimeRemoval = useCallback(() => {
    if (timeRemovalConfirm === 'start') {
      handleClearStartTime()
    } else {
      handleClearEndTime()
    }
    setTimeRemovalConfirm(null)
  }, [timeRemovalConfirm, handleClearStartTime, handleClearEndTime])

  const handleEndTimeChange = useCallback((pickerEnd) => {
    const tz = getPostTimezone()
    const endTime = DateTimeHelpers.fromPickerDate(pickerEnd, tz)
    setCurrentPost(prev => {
      validateTimeChange(prev.startTime, endTime)
      return { ...prev, endTime }
    })
  }, [getPostTimezone, validateTimeChange])

  const handleTimezoneChange = useCallback((newTimezone) => {
    setCurrentPost(prev => {
      const oldTimezone = prev.timezone || DateTimeHelpers.getCurrentTimezone()
      return {
        ...prev,
        timezone: newTimezone,
        startTime: DateTimeHelpers.preserveWallClockOnTimezoneChange(prev.startTime, oldTimezone, newTimezone),
        endTime: DateTimeHelpers.preserveWallClockOnTimezoneChange(prev.endTime, oldTimezone, newTimezone)
      }
    })
  }, [])

  const handleDonationsLinkChange = useCallback((evt) => {
    const donationsLink = evt.target.value
    setCurrentPost(prev => ({ ...prev, donationsLink }))
  }, [setCurrentPost])

  const handleProjectManagementLinkChange = useCallback((evt) => {
    const projectManagementLink = evt.target.value
    setCurrentPost(prev => ({ ...prev, projectManagementLink }))
  }, [setCurrentPost])

  const handleMeetingLinkChange = useCallback((evt) => {
    const meetingLink = evt.target.value
    setCurrentPost(prev => ({ ...prev, meetingLink }))
  }, [setCurrentPost])

  const handleLocationChange = useCallback((locationObject) => {
    setCurrentPost(prev => ({
      ...prev,
      location: locationObject.fullText,
      locationId: locationObject.id
    }))
  }, [setCurrentPost])

  // The useRef and useEventCallback is needed to make sure the currentPost.linkPreview is updated in the debounce function
  const debouncedFetchLinkPreview = useRef(
    debounce(500, (url, force, currentLinkPreview) => {
      if (currentLinkPreview && !force) return
      pollingFetchLinkPreview(dispatch, url)
    })
  ).current

  const handleAddLinkPreview = useEventCallback((url, force) => {
    debouncedFetchLinkPreview(url, force, currentPost.linkPreview)
    if (currentPost.type === 'event' && isMeetingUrl(url)) {
      setCurrentPost(prev => (prev.meetingLink ? prev : { ...prev, meetingLink: url }))
    }
  }, [currentPost.linkPreview, currentPost.type, debouncedFetchLinkPreview, setCurrentPost])

  const handleAddTopic = useEventCallback((topic) => {
    setCurrentPost(prev => {
      const topics = prev.topics || []
      if (topics.length >= MAX_POST_TOPICS) return prev
      return { ...prev, topics: [...topics, topic] }
    })
  }, [setCurrentPost])

  const handleFeatureLinkPreview = useCallback(featured => {
    setCurrentPost(prev => ({ ...prev, linkPreviewFeatured: featured }))
  }, [setCurrentPost])

  const handleRemoveLinkPreview = useCallback(() => {
    dispatch(removeLinkPreview())
    setCurrentPost(prev => ({ ...prev, linkPreview: null, linkPreviewFeatured: false, skipLinkPreview: true }))
  }, [dispatch, setCurrentPost])

  const handleAddToOption = useCallback((toOptions) => {
    toFieldTouchedRef.current = true
    const groups = uniqBy('id', toOptions.map(toOption => toOption.group).filter(Boolean))
    setCurrentPost(prev => ({ ...prev, groups }))
  }, [setCurrentPost])

  /** Removes a selected group or space destination from the To field. */
  const handleToOptionDelete = useCallback((deletedOption, allSelected) => {
    const groupId = deletedOption.group?.id
    return allSelected.filter(o => o.group?.id !== groupId)
  }, [])

  const togglePublic = useCallback(() => {
    setCurrentPost(prev => ({ ...prev, isPublic: !prev.isPublic }))
  }, [setCurrentPost])

  const toggleAnonymousVote = useCallback(() => {
    setCurrentPost(prev => ({ ...prev, isAnonymousVote: !prev.isAnonymousVote }))
  }, [setCurrentPost])

  const toggleGroupAdminsCanEdit = useCallback(() => {
    setCurrentPost(prev => ({ ...prev, groupAdminsCanEdit: !prev.groupAdminsCanEdit }))
  }, [setCurrentPost])

  // const toggleStrictProposal = () => {
  //   const { isStrictProposal } = currentPost
  //   setCurrentPost({ ...currentPost, isStrictProposal: !isStrictProposal })
  // }

  const handleUpdateProjectMembers = useCallback((members) => {
    setCurrentPost(prev => ({ ...prev, members }))
  }, [setCurrentPost])

  const handleUpdateEventInvitations = useCallback((eventInvitations) => {
    setCurrentPost(prev => ({ ...prev, eventInvitations }))
  }, [setCurrentPost])

  /**
   * Determines if the current form state is valid for submission
   * Checks various conditions based on post type and sets error messages
   */
  const attachmentCount = imageAttachments.length + fileAttachments.length
  const isValid = useMemo(() => {
    const { type, title, groups, startTime, endTime, donationsLink, projectManagementLink, meetingLink, proposalOptions } = currentPost

    const errorMessages = []

    switch (type) {
      case 'event':
        if (!endTime || !startTime || startTime >= endTime) {
          errorMessages.push(t('Valid start and end time required'))
        }
        if (meetingLink?.length > 0 && !sanitizeURL(meetingLink)) {
          errorMessages.push(t('Video call link must be a valid URL'))
        }
        break
      case 'project':
      case 'task':
        if ((donationsLink?.length > 0 && !sanitizeURL(donationsLink)) || (projectManagementLink?.length > 0 && !sanitizeURL(projectManagementLink))) {
          errorMessages.push(t('Donations and project management links must be valid URLs'))
        }
        break
      case 'proposal':
        if (proposalOptions?.length === 0) {
          errorMessages.push(t('At least one proposal option required'))
        }
        break
    }

    if (type === 'chat') {
      // Chat posts have no title. Text or an attachment is enough.
      if (!hasDescription && attachmentCount === 0) {
        errorMessages.push(t('Chat must have text or an attachment'))
      }
    } else if (title?.length === 0 || title?.length > MAX_TITLE_LENGTH) {
      errorMessages.push(t('Title is required'))
    }

    if (groups?.length === 0) {
      errorMessages.push(t('At least one group required'))
    }

    if (errorMessages.length > 0) {
      setInvalidMessage(errorMessages.join('<br />'))
    }

    return errorMessages.length === 0
  }, [attachmentCount, hasDescription, currentPost.type, currentPost.title, currentPost.groups, currentPost.startTime, currentPost.endTime, currentPost.donationsLink, currentPost.projectManagementLink, currentPost.meetingLink, currentPost.proposalOptions])

  // const handleCancel = () => {
  //   if (onCancel) {
  //     onCancel()
  //     return true
  //   }
  // }

  /**
   * Keeps the post in the editor after a failed create/update, turns draft
   * autosave back on (re-queueing the draft) and shows why the save failed
   * above the Post button, which retries it. If the editor has closed while
   * saving, the draft is still re-queued and a toast says the save failed.
   */
  const handleSaveFailed = useEventCallback((wasAnnouncement, error) => {
    isSubmittedRef.current = false
    isSubmittingRef.current = false
    setIsSubmitting(false)
    setAnnouncementSelected(!!wasAnnouncement)
    const details = editorRef.current?.getHTML?.() ?? detailsHtmlRef.current ?? currentPost.details
    saveDraftJSON(buildPostDraftPayload(withDraftAttachments({ ...currentPost, details })))
    if (!mountedRef.current) {
      toast.error(isEditing ? t('Your changes couldn\'t be saved') : t('Your post couldn\'t be sent'))
      return
    }
    setSaveError(postSaveErrorMessage(error, t, i18n?.language))
  })

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  /**
   * Saves the post to the server
   * Collects all form data and dispatches the appropriate action (create or update)
   */
  const save = useCallback(async () => {
    if (isSubmittingRef.current) return
    isSubmittingRef.current = true
    setIsSubmitting(true)
    setSaveError(null)
    const wasAnnouncement = announcementSelected

    try {
      const {
        acceptContributions,
        budget,
        completionAction,
        completionActionSettings,
        donationsLink,
        endTime,
        eventInvitations,
        groupAdminsCanEdit,
        groups,
        id,
        isAnonymousVote,
        isPublic,
        isStrictProposal,
        linkPreview,
        linkPreviewFeatured,
        skipLinkPreview,
        liveRoomMode,
        liveRoomSpeakers,
        liveRoomSettings,
        locationId,
        meetingLink,
        members,
        projectManagementLink,
        proposalOptions,
        votingMethod,
        quorum,
        startTime,
        timezone,
        title,
        topics,
        type: postType
      } = currentPost
      // Editing a chat never converts it to another post type.
      const type = editing && editingPost?.type === 'chat' ? 'chat' : postType
      const rawDetails = editorRef.current.getHTML()
      // Empty TipTap HTML would render as a blank line on attachment-only chat posts.
      const details = type === 'chat' && !hasDraftContent(rawDetails) ? '' : rawDetails
      const topicNames = topics?.map((t) => t.name)
      const memberIds = members?.map((m) => m.id) || []
      if (type === 'project') {
        // Add the creator to the project members (another admin may be editing)
        memberIds.push(isOtherEditor ? editingPost.creator.id : currentUser.id)
      }
      const eventInviteeIds =
        eventInvitations && eventInvitations.map((m) => m.id)
      const imageUrls =
        imageAttachments && imageAttachments.map((attachment) => attachment.url)
      const fileUrls =
        fileAttachments && fileAttachments.map((attachment) => attachment.url)
      const postLocation = currentPost.location || selectedLocation
      const actualLocationId = await ensureLocationIdIfCoordinate({
        fetchLocation: (data) => dispatch(fetchLocation(data)),
        location: postLocation,
        locationId
      })
      const meetingLinkValue = meetingLinkInputRef.current?.value ?? meetingLink
      // A new task starts in the column chosen on each of its boards
      const taskPlacements = type === 'task' && !isEditing
        ? (groups || []).filter(g => g && taskColumnChoices[String(g.id)])
            .map(g => ({ groupId: g.id, taskStatusId: taskColumnChoices[String(g.id)] }))
        : undefined

      const postToSave = {
        id,
        acceptContributions,
        budget,
        commenters: [], // For optimistic display of the new post
        createdAt: DateTimeHelpers.dateTimeNow(getLocaleFromLocalStorage()).toISO(), // For optimistic display of the new post
        creator: currentUser, // For optimistic display of the new post
        completionAction,
        completionActionSettings,
        details,
        donationsLink: sanitizeURL(donationsLink),
        endTime,
        eventInviteeIds,
        fileAttachments, // For optimistic display of the new post
        fileUrls,
        fundingRoundId: currentFundingRound?.id,
        // Only sent while the toggle is offered; otherwise the server keeps the current setting
        groupAdminsCanEdit: showGroupAdminsCanEdit ? !!groupAdminsCanEdit : undefined,
        groups,
        imageAttachments, // For optimistic display of the new post
        imageUrls,
        isAnonymousVote,
        isPublic: type === 'submission' || publicBlocker ? false : isPublic,
        isStrictProposal,
        linkPreview,
        linkPreviewFeatured,
        skipLinkPreview,
        localId: uniqueId('post_'), // For optimistic display of the new post
        location: postLocation,
        locationId: actualLocationId,
        // Only a live room has these; only an audio room can have a stage
        liveRoomMode: type === 'live_room' ? liveRoomMode : undefined,
        liveRoomSpeakers: type === 'live_room' ? (liveRoomMode === 'audio' ? liveRoomSpeakers : 'open') : undefined,
        liveRoomSettings: type === 'live_room' ? (liveRoomSettings || {}) : undefined,
        meetingLink: sanitizeURL(meetingLinkValue?.trim()),
        memberIds,
        pending: true, // For optimistic display of the new post
        projectManagementLink: sanitizeURL(projectManagementLink),
        proposalOptions: proposalOptions.map(({ color, emoji, text, id }) => {
          return { color, text, emoji, id }
        }),
        votingMethod,
        quorum,
        sendAnnouncement: announcementSelected,
        startTime,
        taskPlacements,
        timezone,
        title,
        topicNames,
        trackId: currentTrack?.id,
        markAsReadTopicName,
        viewId,
        type
      }

      const saveFunc = isEditing ? updatePost : createPost
      setAnnouncementSelected(false)
      if (onSave) onSave(postToSave)
      // Prevent any draft saves triggered by re-renders during or after the mutation.
      isSubmittedRef.current = true
      // Drop pending details→state sync and cancel in-flight draft save so neither
      // fires during the async mutation. Save already reads HTML from the editor.
      syncDetailsToCurrentPost.cancel()
      cancelPendingSave()

      // The GraphQL middleware rejects on server errors; it can also resolve with `error` set.
      let savedPost
      try {
        savedPost = await dispatch(saveFunc(postToSave))
      } catch (error) {
        savedPost = { error: true, payload: error }
      }
      if (!savedPost?.error) {
        await clearDraft()
        setIsDirty(false)
        if (afterSave) {
          const returnedPost = isEditing
            ? savedPost?.payload?.data?.updatePost
            : savedPost?.payload?.data?.createPost
          afterSave(returnedPost)
        }
      } else {
        handleSaveFailed(wasAnnouncement, savedPost?.payload)
      }
    } catch (error) {
      isSubmittingRef.current = false
      setIsSubmitting(false)
      throw error
    }
  }, [afterSave, announcementSelected, cancelPendingSave, clearDraft, currentFundingRound?.id, currentPost, currentTrack?.id, currentUser, dispatch, editing, editingPost?.type, editingPost?.creator?.id, fileAttachments, imageAttachments, isEditing, handleSaveFailed, isOtherEditor, onSave, publicBlocker, selectedLocation, setIsDirty, showGroupAdminsCanEdit, syncDetailsToCurrentPost, t, i18n?.language, taskColumnChoices, viewId])

  /** Adds an image or file dropped or pasted onto the description as an attachment */
  const handleDroppedAttachment = useCallback((attachment) => {
    dispatch(addAttachment('post', currentPost.id, attachment))
    markAttachmentsTouched()
    setIsDirty(true)
  }, [currentPost.id, dispatch, markAttachmentsTouched, setIsDirty])

  /**
   * Initiates the save process with validation and confirmation checks
   * Shows announcement modal or warning if needed
   */
  const doSave = useEventCallback(() => {
    if (!isValid || loading || isSubmittingRef.current) return

    const _save = announcementSelected ? toggleAnnouncementModal : save
    if (currentPost.type === 'proposal' && isEditing) {
      if (window.confirm(t('Changing proposal options will reset the votes. Are you sure you want to continue?'))) {
        _save()
      }
    } else {
      _save()
    }
  }, [announcementSelected, currentPost.type, currentPost.proposalOptions, isEditing, isValid, initialPost.proposalOptions, save, loading])

  // Allow parents (e.g. CreatePostModal) to trigger save/reset flows without duplicating editor logic
  useImperativeHandle(ref, () => ({
    submit: () => doSave(),
    resetToInitial: () => reset()
  }))

  const buttonLabel = useCallback(() => {
    if (isSubmitting) return t('Posting...')
    if (isEditing) return t('Save')
    return t('Post')
  }, [isSubmitting, isEditing])

  const handleInvalidSubmit = useCallback(() => {
    if (!currentPost.title) titleInputRef.current?.focus()
  }, [currentPost.title])

  const toggleAnnouncementModal = useCallback(() => {
    setShowAnnouncementModal(!showAnnouncementModal)
  }, [showAnnouncementModal])

  const handleSetQuorum = useCallback((quorum) => {
    setCurrentPost(prev => ({ ...prev, quorum }))
  }, [setCurrentPost])

  const handleSetProposalType = useCallback((votingMethod) => {
    setCurrentPost(prev => ({ ...prev, votingMethod }))
  }, [setCurrentPost])

  /**
   * Applies a proposal template to the current post
   * @param {string} template - Template identifier
   */
  const handleUseTemplate = useCallback((template) => {
    const templateData = PROPOSAL_TEMPLATES[template]
    setCurrentPost(prev => ({
      ...prev,
      proposalOptions: templateData.form.proposalOptions.map(option => { return { ...option, tempId: generateTempID() } }),
      title: prev.title.length > 0 ? prev.title : templateData.form.title,
      quorum: templateData.form.quorum,
      votingMethod: templateData.form.votingMethod
    }))
  }, [setCurrentPost])

  const handleAddOption = useCallback(() => {
    setCurrentPost(prev => {
      const newOptions = [...(prev.proposalOptions || []), { text: '', emoji: '', color: '', tempId: generateTempID() }]
      return { ...prev, proposalOptions: newOptions }
    })
  }, [setCurrentPost])

  /**
   * Checks if the current user can make an announcement in all selected groups
   * @returns {boolean} - True if user has admin rights in all selected groups
   */
  const canMakeAnnouncement = useCallback(() => {
    if (currentPost.type === 'action' || currentPost.type === 'submission' || currentPost.type === 'chat') return false
    const { groups = [] } = currentPost
    const myAdminGroupsSlugs = myAdminGroups.map(group => group.slug)
    for (let index = 0; index < groups.length; index++) {
      if (!myAdminGroupsSlugs.includes(groups[index].slug)) return false
    }
    return true
  }, [currentPost, myAdminGroups])

  const canHaveTimes = !['discussion', 'action', 'submission', 'chat'].includes(currentPost.type)
  const eventTimezone = currentPost.timezone || DateTimeHelpers.getCurrentTimezone()
  const startTimePickerValue = currentPost.startTime
    ? DateTimeHelpers.toPickerDate(currentPost.startTime, eventTimezone)
    : undefined
  const endTimePickerValue = currentPost.endTime
    ? DateTimeHelpers.toPickerDate(currentPost.endTime, eventTimezone)
    : undefined
  // Remove buttons, shown inside each picker's field (see DateTimePicker's endAdornment)
  const clearStartTimeButton = timesAreClearable && currentPost.startTime && (
    <ClearTimeButton
      label={t('Remove start time')}
      testId='post-editor-clear-start-time'
      onClick={handleRequestClearStartTime}
      disabled={loading}
    />
  )
  const clearEndTimeButton = timesAreClearable && currentPost.endTime && (
    <ClearTimeButton
      label={t('Remove end time')}
      testId='post-editor-clear-end-time'
      onClick={handleRequestClearEndTime}
      disabled={loading}
    />
  )
  const postLocation = currentPost.location || selectedLocation
  const locationPrompt = currentPost.type === 'proposal'
    ? t('Is there a relevant location for this proposal?')
    : currentPost.type === 'event'
      ? t('Where is the event taking place?')
      : t('Where is your {{type}} located?', { type: currentPost.type })
  const locationLabel = currentPost.type === 'event' ? t('Venue') : t('Location')

  /**
   * Handles the To field container click, focusing the actual ToField
   * This improves UX by making the entire container clickable
   */
  const handleToFieldContainerClick = () => {
    toFieldRef.current?.focus() // This will call the focus method on ToField
  }

  useEffect(() => {
    setShowAllSubmissionCriteria(false)
    setShouldShowSubmissionCriteriaToggle(false)
  }, [isSubmission, currentFundingRound?.id])

  const showSubmissionCriteria = useMemo(() => isSubmission && currentFundingRound?.criteria && !!(new DOMParser().parseFromString(currentFundingRound.criteria, 'text/html').body.textContent?.trim()), [isSubmission, currentFundingRound?.criteria])

  useEffect(() => {
    if (!showSubmissionCriteria) {
      setShouldShowSubmissionCriteriaToggle(false)
      return
    }

    if (showAllSubmissionCriteria) return

    const node = submissionCriteriaRef.current
    if (!node) return

    const isOverflowing = node.scrollHeight > node.clientHeight + 1
    setShouldShowSubmissionCriteriaToggle(isOverflowing)
  }, [showSubmissionCriteria, showAllSubmissionCriteria, currentFundingRound?.criteria])

  return (
    <div className={cn('flex flex-col rounded-lg bg-background p-3 shadow-2xl relative gap-4 border-2 border-foreground/30 min-w-0 max-w-full')} data-testid='post-editor'>
      <div
        className='absolute -top-[20px] left-0 right-0 h-[20px] bg-gradient-to-t from-black/10 to-transparent'
        style={{
          maskImage: 'linear-gradient(to right, rgba(0,0,0,0) 0%, rgba(0,0,0,1) 40px, rgba(0,0,0,1) calc(100% - 40px), rgba(0,0,0,0) 100%)',
          WebkitMaskImage: 'linear-gradient(to right, rgba(0,0,0,0) 0%, rgba(0,0,0,1) 40px, rgba(0,0,0,1) calc(100% - 40px), rgba(0,0,0,0) 100%)'
        }}
      />
      {editorTourInvitation}
      <div className={cn('PostEditorHeader relative')} data-tour='post-type'>
        {isChat
          ? (
            <div>{t('Editing Chat')}</div>
            )
          : isAction
            ? (
              <div className=''>{isEditing ? t('Edit {{actionDescriptor}}', { actionDescriptor: currentTrack?.actionDescriptor }) : t('Add {{actionDescriptor}}', { actionDescriptor: currentTrack?.actionDescriptor })}</div>
              )
            : isSubmission
              ? (
                <div className=''>{isEditing ? t('Edit {{submissionDescriptor}}', { submissionDescriptor: currentFundingRound?.submissionDescriptor || t('Submission') }) : t('Add {{submissionDescriptor}}', { submissionDescriptor: currentFundingRound?.submissionDescriptor || t('Submission') })}</div>
                )
              : (
                <PostTypeSelect
                  allowedPostTypes={allowedPostTypes}
                  liveRooms={hasLiveRooms}
                  disabled={loading}
                  postType={currentPost.type}
                  setPostType={handlePostTypeSelection}
                  className={cn({ hidden: !!currentFundingRound })}
                />
                )}
      </div>
      {showSubmissionCriteria && (
        <div className='flex flex-col gap-2 rounded-lg border border-foreground/20 bg-foreground/5 p-3 text-xs text-foreground/80'>
          <div className='text-xs uppercase tracking-wide text-foreground-muted'>{t('Submission Criteria')}</div>
          <div
            ref={submissionCriteriaRef}
            className={cn(
              'leading-relaxed space-y-2',
              !showAllSubmissionCriteria && 'line-clamp-2'
            )}
          >
            <HyloHTML
              html={currentFundingRound.criteria}
              className={cn(!showAllSubmissionCriteria && 'child:first:mt-0 child:first:mb-0')}
            />
          </div>
          {shouldShowSubmissionCriteriaToggle && (
            <button
              type='button'
              onClick={() => setShowAllSubmissionCriteria(prev => !prev)}
              className='self-start text-xs font-semibold text-foreground underline'
            >
              {showAllSubmissionCriteria ? t('Hide') : t('Show all')}
            </button>
          )}
        </div>
      )}
      {!isAction && !isSubmission && !isChat && (
        <div
          className={cn('PostEditorTo flex w-full items-center bg-input rounded p-1 border-2 border-transparent transition-all', { 'border-2 border-focus': toFieldFocused })}
          data-tour='post-to'
          onClick={handleToFieldContainerClick}
        >
          <div className='text-xs text-foreground-muted px-2'>{t('To')}</div>
          <div className='border-foreground w-full min-w-0'>
            <ToField
              options={toOptions}
              selected={selectedToOptions}
              onChange={handleAddToOption}
              onDelete={handleToOptionDelete}
              readOnly={loading || isOtherEditor}
              ref={toFieldRef}
              onFocus={() => setToFieldFocused(true)}
              onBlur={() => setToFieldFocused(false)}
              backgroundClassName='bg-midground rounded-lg p-2 shadow-md'
            />
          </div>
        </div>
      )}
      {!isChat && (
        <div className={cn('PostEditorTitle flex w-full items-center bg-input rounded p-1 transition-all border-2 border-transparent', { 'border-2 border-focus': titleFocused })}>
          <div className='text-xs text-foreground-muted px-2'>{t('Title')}</div>
          <input
            type='text'
            data-testid='post-editor-title'
            className='bg-transparent focus:outline-none flex-1 placeholder:text-foreground/50 border-transparent'
            value={currentPost.title || ''}
            onChange={handleTitleChange}
            disabled={loading}
            ref={titleInputRef}
            maxLength={MAX_TITLE_LENGTH}
            onFocus={handleTitleFocus}
            onBlur={() => setTitleFocused(false)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && event.altKey) {
                doSave()
              }
            }}
          />
          {titleLengthError && (
            <span className='text-black bg-[#FFB949] w-full relative -top-[15px] pb-[2px] px-[10px] rounded-[7px]'>{t('Title limited to {{maxTitleLength}} characters', { maxTitleLength: MAX_TITLE_LENGTH })}</span>
          )}
        </div>
      )}
      <AttachmentDropZone
        type='post'
        id={currentPost.id}
        groupIds={groupIds}
        onAttachment={handleDroppedAttachment}
        disabled={loading}
        className='w-full'
      >
        <div
          className={cn(
            'PostEditorContent w-full bg-input rounded p-1',
            'flex flex-col !items-start border-2 border-transparent shadow-md transition-all duration-200 overflow-x-hidden focus-within:border-2 focus-within:border-focus'
          )}
          data-tour='post-body'
        >
          {currentPost.details === null || loading
            ? <div><Loading /></div>
            : <HyloEditor
                placeholder={t('Add a description')}
                onUpdate={handleDetailsChange}
                onAltEnter={doSave}
                onAddTopic={handleAddTopic}
                onAddLink={handleAddLinkPreview}
                onFocus={handleDetailsFocus}
                onInsertEmoji={handleInsertEmoji}
                contentHTML={editorInitialContent}
                groupIds={groupIds}
                suggestParentMembers
                showMenu
                readOnly={loading}
                ref={editorRef}
              />}
          {(currentPost.linkPreview || fetchLinkPreviewPending) && (
            <LinkPreview
              loading={fetchLinkPreviewPending}
              linkPreview={currentPost.linkPreview}
              featured={currentPost.linkPreviewFeatured}
              onFeatured={handleFeatureLinkPreview}
              onClose={handleRemoveLinkPreview}
            />
          )}
          <AttachmentManager
            type='post'
            id={currentPost.id}
            groupIds={groupIds}
            attachmentType='image'
            showAddButton
            showLabel
            showLoading
            onChange={markAttachmentsTouched}
          />
          <AttachmentManager
            type='post'
            id={currentPost.id}
            groupIds={groupIds}
            attachmentType='file'
            showAddButton
            showLabel
            showLoading
            onChange={markAttachmentsTouched}
          />
        </div>
      </AttachmentDropZone>
      {(currentPost.type === 'task' || currentPost.type === 'project') && (
        <div className='flex items-center border-2 border-transparent transition-all bg-input rounded-md p-2 gap-2' data-testid='task-assignees-field'>
          <div className='text-xs text-foreground-muted w-[120px]'>{currentPost.type === 'project' ? t('Project Members') : t('Who’s on it')}</div>
          <div className='w-full'>
            <MemberSelector
              initialMembers={currentPost.members || []}
              onChange={handleUpdateProjectMembers}
              forGroups={currentPost.groups}
              readOnly={loading}
              className='w-full outline-none border-none bg-transparent placeholder:text-foreground/50 pt-0'
              backgroundClassName='bg-midground rounded-lg p-1 shadow-md'
            />
          </div>
        </div>
      )}
      {currentPost.type === 'task' && !editing && (
        <TaskColumnSelectors
          groups={currentPost.groups}
          choices={taskColumnChoices}
          onChange={setTaskColumnChoices}
          preselectStatusId={newTaskStatusId}
          readOnly={loading}
        />
      )}
      {/* <div className='flex w-full items-center bg-input rounded p-1'>
        <div className='text-sm text-foreground/80 whitespace-nowrap mr-4'>{t('Topics')}</div>
        <div>
          <TopicSelector
            forGroups={selectedGroups && selectedGroups.length > 0 ? selectedGroups : (currentPost?.groups || (currentGroup ? [currentGroup] : []))}
            selectedTopics={currentPost.topics}
            onChange={handleTopicSelectorOnChange}
          />
        </div>
      </div> */}
      {!isAction && !isSubmission && !isChat && (
        <div className='PostEditorPublic flex w-full items-center bg-input rounded p-1' data-tour='post-public'>
          <PublicToggle
            togglePublic={togglePublic}
            isPublic={!!currentPost.isPublic}
            blocker={publicBlocker}
          />
        </div>
      )}
      {currentPost.type === 'proposal' && currentPost.proposalOptions.length === 0 && (
        <div className='border-2 border-transparent transition-all flex items-center gap-2 bg-input rounded-md p-2'>
          <div className='text-xs text-foreground-muted'>{t('Proposal template')}</div>
          <div>
            <Select
              onValueChange={(template) => handleUseTemplate(template)}
            >
              <SelectTrigger className='w-fit border-2 bg-transparent border-foreground/30 rounded-md p-2 text-base'>
                <SelectValue placeholder={t('Select a template')}>
                  <span className='flex items-center gap-2'>
                    {t('Select a template')}
                  </span>
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={PROPOSAL_YESNO}>{t(PROPOSAL_YESNO)}</SelectItem>
                <SelectItem value={PROPOSAL_POLL_SINGLE}>{t(PROPOSAL_POLL_SINGLE)}</SelectItem>
                <SelectItem value={PROPOSAL_MULTIPLE_CHOICE}>{t(PROPOSAL_MULTIPLE_CHOICE)}</SelectItem>
                <SelectItem value={PROPOSAL_ADVICE}>{t(PROPOSAL_ADVICE)}</SelectItem>
                <SelectItem value={PROPOSAL_CONSENT}>{t(PROPOSAL_CONSENT)}</SelectItem>
                <SelectItem value={PROPOSAL_CONSENSUS}>{t(PROPOSAL_CONSENSUS)}</SelectItem>
                <SelectItem value={PROPOSAL_GRADIENT}>{t(PROPOSAL_GRADIENT)}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      )}
      {currentPost.type === 'proposal' && currentPost.proposalOptions && (
        <div className='border-2 border-transparent transition-all flex items-center gap-2 bg-input rounded-md p-2'>
          <div className='text-xs text-foreground-muted w-[130px]'>
            {t('Proposal options')}*
          </div>
          <div className='flex flex-col gap-2'>
            {currentPost.proposalOptions.map((option, index) => (
              <div className='flex items-center gap-2 relative' key={index}>
                {/* Replace emoji dropdown with Select */}
                <Select
                  value={option.emoji || 'no_emoji'}
                  onValueChange={(emoji) => {
                    setCurrentPost(prev => {
                      const newOptions = [...(prev.proposalOptions || [])]
                      newOptions[index] = {
                        ...newOptions[index],
                        emoji: emoji === 'no_emoji' ? '' : emoji
                      }
                      return { ...prev, proposalOptions: newOptions }
                    })
                  }}
                >
                  <SelectTrigger className='w-fit p-2 border-2 border-foreground/30 rounded-md'>
                    <SelectValue placeholder={t('Emoji')}>
                      <span className='text-base p-[3px] whitespace-nowrap'>
                        {option.emoji || t('Emoji')}
                      </span>
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value='no_emoji'>{t('No emoji')}</SelectItem>
                    {emojiOptions.filter(emoji => emoji !== '').map((emoji, i) => (
                      <SelectItem key={i} value={emoji}>
                        {emoji}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <input
                  type='text'
                  className='w-full rounded-md bg-midground p-2 text-foreground placeholder:text-foreground/50'
                  placeholder={t('Describe option')}
                  value={option.text}
                  onChange={(evt) => {
                    const value = evt.target.value
                    setCurrentPost(prev => {
                      const newOptions = [...(prev.proposalOptions || [])]
                      newOptions[index] = {
                        ...newOptions[index],
                        text: value
                      }
                      return { ...prev, proposalOptions: newOptions }
                    })
                  }}
                  disabled={loading}
                />
                <div
                  className='p-2 hover:cursor-pointer hover:scale-125 transition-all'
                  onClick={() => {
                    setCurrentPost(prev => {
                      const newOptions = (prev.proposalOptions || []).filter(element => {
                        if (option.id) return element.id !== option.id
                        return element.tempId !== option.tempId
                      })
                      return { ...prev, proposalOptions: newOptions }
                    })
                  }}
                >
                  <X className='w-4 h-4 text-foreground' />
                </div>
              </div>
            ))}
            <div className='border-2 border-foreground/30 rounded-md p-2 flex items-center gap-2 cursor-pointer' onClick={() => handleAddOption()}>
              <Icon name='Plus' className='text-foreground' />
              <span className='rounded-md'>{t('Add an option to vote on...')}</span>
            </div>
            {isEditing && currentPost && !isEqual(currentPost.proposalOptions, initialPost.proposalOptions) && (
              <div className='text-accent text-xs flex items-center gap-2'>
                <TriangleAlert className='h-5 w-5' />
                <span>{t('When options are changed, existing votes will be discarded')}</span>
              </div>
            )}
            {currentPost.proposalOptions.length === 0 && (
              <div className='flex items-center gap-2 text-foreground-muted text-xs'>
                <TriangleAlert className='h-5 w-5' />
                <span>{t('Proposals require at least one option')}</span>
              </div>
            )}
          </div>
        </div>
      )}
      {currentPost.type === 'proposal' && (
        <div className='flex items-center border-2 border-transparent transition-all bg-input rounded-md p-2 gap-2'>
          <div className='text-xs text-foreground-muted'>{t('Voting method')}</div>

          <div>
            <Select
              value={currentPost.votingMethod}
              onValueChange={handleSetProposalType}
            >
              <SelectTrigger className='w-fit border-2 bg-transparent border-foreground/30 rounded-md p-2 text-base'>
                <SelectValue>
                  <span className='text-foreground'>
                    {currentPost.votingMethod === VOTING_METHOD_SINGLE ? t('Single vote per person') : t('Multiple votes allowed')}
                  </span>
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={VOTING_METHOD_SINGLE}>{t('Single vote per person')}</SelectItem>
                <SelectItem value={VOTING_METHOD_MULTI_UNRESTRICTED}>{t('Multiple votes allowed')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      )}
      {currentPost.type === 'proposal' && (
        <div className='border-2 border-transparent transition-all flex items-center gap-2 bg-input rounded-md p-2'>
          <div className='text-xs text-foreground-muted w-[100px]'>{t('Quorum')} <Icon name='Info' className='text-xs' data-tip={t('quorumExplainer')} data-tip-for='quorum-tt' /></div>
          <SliderInput percentage={currentPost.quorum || 0} setPercentage={handleSetQuorum} />
          <ReactTooltip
            backgroundColor='rgba(35, 65, 91, 1.0)'
            effect='solid'
            delayShow={0}
            id='quorum-tt'
          />
        </div>
      )}
      {currentPost.type === 'proposal' && (
        <AnonymousVoteToggle
          isAnonymousVote={!!currentPost.isAnonymousVote}
          toggleAnonymousVote={toggleAnonymousVote}
        />
      )}
      {/* {isProposal && (
        <StrictProposalToggle
          isStrictProposal={!!currentPost.isStrictProposal}
          toggleStrictProposal={toggleStrictProposal}
        />
      )} */}
      {canHaveTimes && (
        <>
          {nativeTimePickers
            ? (
              <div className='flex flex-col border-2 border-transparent transition-all bg-input rounded-md p-2 gap-2 min-w-0' data-testid='post-editor-timeframe'>
                <div className='text-xs text-foreground-muted'>{currentPost.type === 'proposal' ? t('Voting window') : t('Timeframe')}</div>
                {/* Touch devices: OS date/time pickers, one full-width row each for start and end */}
                <div className='grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-2'>
                  <span aria-hidden='true' />
                  <DateTimePicker
                    id='post-editor-start-time'
                    label={t('Select Start')}
                    granularity='minute'
                    value={startTimePickerValue}
                    placeholder={t('Select Start')}
                    onChange={handleStartTimeChange}
                    endAdornment={clearStartTimeButton}
                  />
                  <div className='text-xs text-foreground-muted'>{t('to')}</div>
                  <DateTimePicker
                    id='post-editor-end-time'
                    ref={endTimeRef}
                    label={t('Select End')}
                    granularity='minute'
                    value={endTimePickerValue}
                    placeholder={t('Select End')}
                    onChange={handleEndTimeChange}
                    endAdornment={clearEndTimeButton}
                  />
                </div>
              </div>
              )
            : (
              <div className='flex flex-wrap items-center border-2 border-transparent transition-all bg-input rounded-md p-2 gap-2 min-w-0' data-testid='post-editor-timeframe'>
                <div className='text-xs text-foreground-muted shrink-0'>{currentPost.type === 'proposal' ? t('Voting window') : t('Timeframe')}</div>
                <div className='flex flex-1 flex-wrap items-center gap-1 min-w-0'>
                  <DateTimePicker
                    hourCycle={hourCycle}
                    granularity='minute'
                    value={startTimePickerValue}
                    placeholder={t('Select Start')}
                    onChange={handleStartTimeChange}
                    onMonthChange={() => {}}
                    endAdornment={clearStartTimeButton}
                  />
                  <div className='text-xs text-foreground-muted shrink-0'>{t('to')}</div>
                  <DateTimePicker
                    ref={endTimeRef}
                    hourCycle={hourCycle}
                    granularity='minute'
                    value={endTimePickerValue}
                    placeholder={t('Select End')}
                    onChange={handleEndTimeChange}
                    onMonthChange={() => {}}
                    endAdornment={clearEndTimeButton}
                  />
                </div>
              </div>
              )}
          {/* Grid, not flex: the select's column is capped by the card (minmax(0, 1fr)) whatever the trigger's intrinsic width */}
          <div className='grid grid-cols-[auto_minmax(0,1fr)] items-center border-2 border-transparent transition-all bg-input rounded-md py-0 px-2 gap-2 min-w-0 max-w-full' data-testid='post-editor-timezone-row'>
            <div className='text-xs text-foreground-muted'>{t('Timezone')}</div>
            <TimezoneSelect
              data-testid='post-editor-timezone'
              className='border-none bg-transparent'
              value={eventTimezone}
              onChange={handleTimezoneChange}
              disabled={loading}
            />
          </div>
        </>
      )}
      {canHaveTimes && dateError && (
        <span className='text-white bg-destructive w-full ml-[10px] pb-[2px] px-[10px] rounded-[7px]'>
          {t('End Time must be after Start Time')}
        </span>
      )}
      {isAction && (
        <CompletionActionSection
          currentPost={currentPost}
          loading={loading}
          setCurrentPost={setCurrentPost}
        />
      )}
      {showLocation && !isChat && (
        <div className={cn('flex items-center border-2 border-transparent transition-all bg-input rounded-md p-2 gap-2')}>
          <div className='text-xs text-foreground-muted'>{locationLabel}</div>
          <LocationInput
            saveLocationToDB
            inputPosition='top'
            locationObject={currentPost.locationObject}
            location={postLocation}
            onChange={handleLocationChange}
            placeholder={locationPrompt}
            className='w-full outline-none border-none bg-transparent placeholder:text-foreground/50'
          />
        </div>
      )}
      {currentPost.type === 'live_room' && (
        <LiveRoomOptions
          mode={currentPost.liveRoomMode}
          speakers={currentPost.liveRoomSpeakers}
          settings={currentPost.liveRoomSettings}
          disabled={loading}
          onChange={change => setCurrentPost(prev => ({ ...prev, ...change }))}
        />
      )}
      {currentPost.type === 'event' && (
        <div className='flex items-center border-2 border-transparent transition-all bg-input rounded-md p-2 gap-2'>
          <div className={cn('text-xs text-foreground-muted w-[100px]', { 'text-destructive': !!currentPost.meetingLink && !sanitizeURL(currentPost.meetingLink) })}>{t('Join link')}</div>
          <input
            type='text'
            className='w-full outline-none border-none bg-transparent placeholder:text-foreground/50'
            placeholder={t('Add a video call link (Zoom, Meet, Jitsi, etc.)')}
            value={currentPost.meetingLink || ''}
            onChange={handleMeetingLinkChange}
            ref={meetingLinkInputRef}
            disabled={loading}
          />
        </div>
      )}
      {currentPost.type === 'event' && (
        <div className='flex items-center border-2 border-transparent transition-all bg-input rounded-md p-2'>
          <div className='text-xs text-foreground-muted w-[100px]'>{t('Invite People')}</div>
          <div className='w-full'>
            <MemberSelector
              initialMembers={currentPost.eventInvitations || []}
              onChange={handleUpdateEventInvitations}
              forGroups={currentPost.groups}
              readOnly={loading}
              className='w-full outline-none border-none bg-transparent placeholder:text-foreground/50'
            />
          </div>
        </div>
      )}
      {/* The donation link, project management link and budget are not offered on tasks for now; legacy projects keep them */}
      {currentPost.type === 'project' && (
        <div className='flex items-center border-2 border-transparent transition-all bg-input rounded-md p-2 gap-2'>
          <div className={cn('text-xs text-foreground-muted w-[100px]', { 'text-destructive': !!currentPost.donationsLink && !sanitizeURL(currentPost.donationsLink) })}>{t('Donation Link')}</div>
          <div className='w-full'>
            <input
              type='text'
              className='w-full outline-none border-none bg-transparent placeholder:text-foreground/50'
              placeholder={t('Add a donation link (must be valid URL)')}
              value={currentPost.donationsLink || ''}
              onChange={handleDonationsLinkChange}
              disabled={loading}
            />
          </div>
        </div>
      )}
      {currentPost.type === 'project' && (
        <div className='flex items-center border-2 border-transparent transition-all bg-input rounded-md p-2 gap-2'>
          <div className={cn('text-xs text-foreground-muted w-[160px]', { 'text-destructive': !!currentPost.projectManagementLink && !sanitizeURL(currentPost.projectManagementLink) })}>{t('Project Management')}</div>
          <div className='w-full'>
            <input
              type='text'
              className='w-full outline-none border-none bg-transparent placeholder:text-foreground/50'
              placeholder={t('Add a project management link (must be valid URL)')}
              value={currentPost.projectManagementLink || ''}
              onChange={handleProjectManagementLinkChange}
              disabled={loading}
            />
          </div>
        </div>
      )}
      {(currentPost.type === 'project' || (currentPost.type === 'submission' && currentFundingRound?.requireBudget)) && (
        <div className='flex items-center border-2 border-transparent transition-all bg-input rounded-md p-2 gap-2'>
          <div className='text-xs text-foreground-muted mr-2 whitespace-nowrap'>
            {t('Budget Total')}
          </div>
          <div className='w-full'>
            <input
              type='text'
              className='w-full outline-none border-none bg-transparent placeholder:text-foreground/50'
              value={currentPost.budget || ''}
              onChange={handleBudgetChange}
              disabled={loading}
            />
          </div>
        </div>
      )}
      {saveError && (
        <div role='alert' data-testid='post-editor-save-error' className='text-white bg-destructive w-full py-1 px-[10px] rounded-[7px]'>
          {saveError}
        </div>
      )}
      <ActionsBar
        id={currentPost.id}
        groupIds={groupIds}
        addAttachment={addAttachment}
        announcementSelected={announcementSelected}
        canMakeAnnouncement={canMakeAnnouncement()}
        groupAdminsCanEdit={!!currentPost.groupAdminsCanEdit}
        groupAdminsGroupName={groupAdminsGroupName || ''}
        groupCount={get('groups', currentPost).length}
        groups={currentPost.groups}
        invalidMessage={invalidMessage}
        isEditing={isEditing}
        loading={loading}
        submitting={isSubmitting}
        myAdminGroups={myAdminGroups}
        doSave={doSave}
        onAttachmentAdded={markAttachmentsTouched}
        onInvalidSubmit={handleInvalidSubmit}
        save={save}
        setAnnouncementSelected={setAnnouncementSelected}
        setIsDirty={setIsDirty}
        setShowLocation={setShowLocation}
        showAnnouncementModal={showAnnouncementModal}
        showGroupAdminsCanEdit={showGroupAdminsCanEdit}
        showFiles={showFiles}
        showImages={showImages}
        showLocation={showLocation}
        submitButtonLabel={buttonLabel()}
        toggleAnnouncementModal={toggleAnnouncementModal}
        toggleGroupAdminsCanEdit={toggleGroupAdminsCanEdit}
        type={currentPost.type}
        valid={isValid}
      />
      <Dialog open={!!typeSwitchDialog} onOpenChange={(open) => !open && handleKeepCurrentTypeContent()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('Load saved {{type}} draft?', { type: typeSwitchDialog?.targetType ? t(typeSwitchDialog?.targetType) : t('post') })}</DialogTitle>
            <DialogDescription>
              {t('You already have a saved draft for this post type. Keep what you are currently writing, or replace it with the saved draft.')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <button
              type='button'
              className='rounded-lg px-4 py-2 text-sm border border-foreground/20 hover:bg-foreground/10 transition-colors'
              onClick={handleKeepCurrentTypeContent}
            >
              {t('Keep what I am writing')}
            </button>
            <button
              type='button'
              className='rounded-lg px-4 py-2 text-sm font-medium text-white bg-destructive hover:bg-destructive/80 transition-colors'
              onClick={handleLoadSavedTypeDraft}
            >
              {t('Load saved draft')}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!timeRemovalConfirm} onOpenChange={(open) => !open && setTimeRemovalConfirm(null)}>
        <DialogContent data-testid='post-editor-remove-voting-time-dialog'>
          <DialogHeader>
            <DialogTitle>{timeRemovalConfirm === 'start' ? t('Remove the voting window?') : t('Remove the voting end time?')}</DialogTitle>
            <DialogDescription>
              {timeRemovalConfirm === 'start'
                ? t('This makes it a casual proposal: there will be no voting period and no deadline.')
                : timeRemovalConfirm === 'end-started'
                  ? t('Voting will stay open with no deadline, and the proposal will never be marked as complete.')
                  : t('Without an end time, voting will not open on its own at the start time, and there will be no deadline.')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <button
              type='button'
              className='rounded-lg px-4 py-2 text-sm border border-foreground/20 hover:bg-foreground/10 transition-colors'
              onClick={() => setTimeRemovalConfirm(null)}
            >
              {t('Cancel')}
            </button>
            <button
              type='button'
              data-testid='post-editor-confirm-remove-voting-time'
              className='rounded-lg px-4 py-2 text-sm font-medium text-white bg-destructive hover:bg-destructive/80 transition-colors'
              onClick={handleConfirmTimeRemoval}
            >
              {t('Remove')}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/**
 * Small "x" button, shown inside a date/time field, that removes the start or end time.
 * It sits over the field but isn't part of the picker, so its click mustn't reach the picker.
 */
function ClearTimeButton ({ label, testId, onClick, disabled }) {
  return (
    <button
      type='button'
      aria-label={label}
      title={label}
      data-testid={testId}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        onClick()
      }}
      disabled={disabled}
      className='flex items-center justify-center shrink-0 h-8 w-8 sm:h-7 sm:w-7 rounded-full text-foreground-muted hover:text-foreground hover:bg-foreground/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50 touch-manipulation'
    >
      <X className='h-4 w-4' />
    </button>
  )
}

function CompletionActionSection ({ currentPost, loading, setCurrentPost }) {
  const { t } = useTranslation()
  const routeParams = useRouteParams()
  const effectiveGroupSlug = useEffectiveGroupSlug()
  const group = useSelector(state => getGroupForSlug(state, effectiveGroupSlug || routeParams.groupSlug))
  const currentTrack = group?.track || null

  const { completionAction, completionActionSettings } = currentPost

  const handleCompletionActionChange = useCallback((value) => {
    setCurrentPost(prev => {
      const nextSettings = {
        instructions: t('postCompletionActions.' + value + '.instructions', { actionDescriptor: currentTrack?.actionDescriptor })
      }
      if (value === 'selectMultiple' || value === 'selectOne') {
        nextSettings.options = []
      }
      return { ...prev, completionAction: value, completionActionSettings: nextSettings }
    })
  }, [currentTrack?.actionDescriptor, setCurrentPost, t])

  const handleAddOption = useCallback(() => {
    setCurrentPost(prev => {
      const options = [...(prev.completionActionSettings?.options || []), '']
      return {
        ...prev,
        completionActionSettings: {
          ...(prev.completionActionSettings || {}),
          options
        }
      }
    })
  }, [setCurrentPost])

  const handleInstructionsChange = useCallback((evt) => {
    const value = evt.target.value
    setCurrentPost(prev => ({
      ...prev,
      completionActionSettings: {
        ...(prev.completionActionSettings || {}),
        instructions: value
      }
    }))
  }, [setCurrentPost])

  return (
    <div className='flex flex-col items-start border-2 border-dashed border-foreground/30 transition-all bg-background rounded-md p-3 mt-4 mb-2 gap-2'>
      <div>{t('How can people complete this {{actionDescriptor}}?', { actionDescriptor: currentTrack?.actionDescriptor })}</div>
      <div className='w-full mb-2'>
        <Select value={completionAction} onValueChange={handleCompletionActionChange}>
          <SelectTrigger className={cn('w-fit py-1 h-8 border-2')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {POST_COMPLETION_ACTIONS.map((type) => (
              <SelectItem key={type} value={type}>{t('postCompletionActions.' + type)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className='w-full p-2 bg-darkening/20 rounded-md'>
        <label className='inline-block mb-2'>{t('Completion Instructions for Members')}</label>
        <textarea
          className='w-full outline-none border-none bg-input rounded-md p-2 placeholder:text-foreground/50'
          placeholder={t('Add instructions for completing this {{actionDescriptor}}', { actionDescriptor: currentTrack?.actionDescriptor })}
          value={completionActionSettings?.instructions}
          onChange={handleInstructionsChange}
        />
        {(completionAction === 'selectMultiple' || completionAction === 'selectOne') && (
          <div className='w-full flex flex-col gap-2'>
            {completionActionSettings?.options?.map((option, index) => (
              <div className='flex flex-row gap-2 items-center bg-input rounded-md p-2' key={index}>
                <label className='whitespace-nowrap font-normal'>{t('Option {{index}}', { index: index + 1 })}</label>
                <input
                  type='text'
                  className='w-full outline-none border-none bg-transparent placeholder:text-foreground/50'
                  placeholder={t('Add description')}
                  value={option}
                  onChange={(evt) => {
                    const value = evt.target.value
                    setCurrentPost(prev => {
                      const options = [...(prev.completionActionSettings?.options || [])]
                      options[index] = value
                      return {
                        ...prev,
                        completionActionSettings: {
                          ...(prev.completionActionSettings || {}),
                          options
                        }
                      }
                    })
                  }}
                  disabled={loading}
                />
                <Icon
                  name='Ex'
                  onClick={() => {
                    setCurrentPost(prev => {
                      const options = (prev.completionActionSettings?.options || []).filter(element => element !== option)
                      return {
                        ...prev,
                        completionActionSettings: {
                          ...(prev.completionActionSettings || {}),
                          options
                        }
                      }
                    })
                  }}
                />
              </div>
            ))}
            <div className='w-full flex flex-row gap-2 items-center border-2 border-foreground/30 rounded-md p-2' onClick={() => handleAddOption()}>
              <Icon name='Plus' className='text-foreground' />
              <span>{t('Add an option')}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export default forwardRef(PostEditorInner)
