import { filter, isFunction } from 'lodash'
import { Pencil, Trash2, X } from 'lucide-react'
import React, { useState, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import CopyToClipboard from 'react-copy-to-clipboard'
import { Helmet } from 'react-helmet'
import { useSelector, useDispatch } from 'react-redux'
import { Tooltip } from 'react-tooltip'
import { useParams, useNavigate, useLocation, Routes, Route } from 'react-router-dom'
import { TextHelpers, DateTimeHelpers } from '@hylo/shared'
import { getLocaleFromLocalStorage } from 'util/locale'

import Affiliation from 'components/Affiliation'
import Button from 'components/Button'
import BadgeEmoji from 'components/BadgeEmoji'
import SupporterBadge from 'components/SupporterBadge/SupporterBadge'
import ClickCatcher from 'components/ClickCatcher'
import Dropdown from 'components/Dropdown'
import BlockFromRejoiningCheckbox from 'components/BlockFromRejoiningCheckbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from 'components/ui/dialog'
import HyloHTML from 'components/HyloHTML'
import Icon from 'components/Icon'
import ProfileLinkIcon from 'components/ProfileLinkIcon'
import NotFound from 'components/NotFound'
import RoundImage from 'components/RoundImage'
import RoundImageRow from 'components/RoundImageRow'
import Loading from 'components/Loading'
import RecentActivity from './RecentActivity'
import MemberPosts from './MemberPosts'
import { getMemberPosts } from './MemberPosts/MemberPosts.store'
import MemberComments from './MemberComments'
import Membership from 'components/Membership'
import MemberReactions from './MemberReactions'
import PostDialog from 'components/PostDialog'
import SkillsSection from 'components/SkillsSection'
import SkillsToLearnSection from 'components/SkillsToLearnSection'
import { useViewHeader } from 'contexts/ViewHeaderContext'
import { useEffectiveGroupSlug } from 'contexts/SpaceGroupContext'
import useRouteParams from 'hooks/useRouteParams'
import useViewPostDetails from 'hooks/useViewPostDetails'
import blockUser from 'store/actions/blockUser'
import { removeMember } from 'routes/Members/Members.store'
import { RESP_REMOVE_MEMBERS } from 'store/constants'
import { AXOLOTL_ID } from 'store/models/Person'
import { getResponsibilityTitlesForGroup } from 'store/selectors/getResponsibilitiesForGroup'
import getRolesForGroup from 'store/selectors/getRolesForGroup'
import isPendingFor from 'store/selectors/isPendingFor'
import getPreviousLocation from 'store/selectors/getPreviousLocation'
import getMe from 'store/selectors/getMe'
import getGroupForSlug from 'store/selectors/getGroupForSlug'
import fetchPerson from 'store/actions/fetchPerson'
import {
  FETCH_RECENT_ACTIVITY,
  FETCH_MEMBER_POSTS,
  FETCH_MEMBER_COMMENTS,
  FETCH_MEMBER_REACTIONS,
  getPresentedPerson
} from './MemberProfile.store'
import { cn } from 'util/index'
import { historyIndexBackDelta, profileDirectLoadBackPath } from 'util/mobileNavBack'
import orm from 'store/models'
import {
  currentUserSettingsUrl,
  messagePersonUrl,
  messagesUrl
} from '@hylo/navigation'

import styles from './MemberProfile.module.scss'

const GROUPS_DIV_HEIGHT = 200
const PROJECTS_DIV_HEIGHT = 220
const EVENTS_DIV_HEIGHT = 220

const MESSAGES = {
  invalid: "That doesn't seem to be a valid person ID."
}

/** Sort profile links by sortOrder, then id. */
function compareProfileLinks (a, b) {
  const orderDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
  if (orderDiff !== 0) return orderDiff
  return Number(a.id) - Number(b.id)
}

const MemberProfile = ({ currentTab = 'Overview', blockConfirmMessage, isSingleColumn, context }) => {
  const dispatch = useDispatch()
  const navigate = useNavigate()
  const routeParams = useParams()
  const { t } = useTranslation()
  const [container, setContainer] = useState(null)
  const isPublicView = context === 'public'

  const location = useLocation()
  const { groupSlug: routeGroupSlug } = useRouteParams()
  const personId = routeParams.personId
  // History index of the page this profile was opened from. Header back returns
  // there, including after posts opened from the profile have been closed.
  const entryHistoryIndexRef = useRef(null)
  const trackedPersonIdRef = useRef(null)
  const error = !Number.isSafeInteger(Number(personId)) ? MESSAGES.invalid : null
  const person = useSelector(state => getPresentedPerson(state, routeParams))
  const memberPosts = useSelector(state => getMemberPosts(state, { routeParams }))
  const personModel = useSelector(state => {
    const { Person } = orm.session(state.orm)
    return Person.idExists(personId) ? Person.withId(personId) : null
  })
  const contentLoading = useSelector(state => isPendingFor([
    FETCH_RECENT_ACTIVITY,
    FETCH_MEMBER_POSTS,
    FETCH_MEMBER_COMMENTS,
    FETCH_MEMBER_REACTIONS
  ], state))
  const personLoading = useSelector(state => isPendingFor(fetchPerson, state))
  const groupSlug = useEffectiveGroupSlug()
  const group = useSelector(state => getGroupForSlug(state, groupSlug))
  const roles = useSelector(state => getRolesForGroup(state, { person, groupId: group?.id }))
  const currentUser = useSelector(getMe)
  const isCurrentUser = currentUser && currentUser.id === personId
  const previousLocation = useSelector(getPreviousLocation) || { pathname: '/' }
  // Spaces inherit roles/responsibilities from the parent group
  const roleGroupId = group?.parentId || group?.id
  const currentUserResponsibilities = useSelector(state =>
    getResponsibilityTitlesForGroup(state, { person: currentUser, groupId: roleGroupId }))

  const fetchPersonAction = (id) => dispatch(fetchPerson(id))
  const blockUserAction = (id) => dispatch(blockUser(id))
  const removeMemberAction = (id, block) => dispatch(removeMember(id, group.id, groupSlug, block))
  const push = (url) => navigate(url)
  const goToPreviousLocation = () => navigate(previousLocation)

  const [currentTabState, setCurrentTabState] = useState(context === 'public' ? 'Posts' : currentTab)
  const [showAllGroups, setShowAllGroups] = useState(false)
  const [showExpandGroupsButton, setShowExpandGroupsButton] = useState(false)
  const groupsRef = useRef(null)

  const [showAllProjects, setShowAllProjects] = useState(false)
  const [showExpandProjectsButton, setShowExpandProjectsButton] = useState(false)
  const projectsRef = useRef(null)

  const [showAllEvents, setShowAllEvents] = useState(false)
  const [showExpandEventsButton, setShowExpandEventsButton] = useState(false)
  const eventsRef = useRef(null)

  const [showFullBio, setShowFullBio] = useState(false)
  const [isBioClamped, setIsBioClamped] = useState(false)
  const bioRef = useRef(null)

  useEffect(() => {
    if (isPublicView) setCurrentTabState('Posts')
  }, [isPublicView])
  const [confirmingRemove, setConfirmingRemove] = useState(false)
  const [blockOnRemove, setBlockOnRemove] = useState(false)

  const { setHeaderDetails } = useViewHeader()
  const postOverlayOpen = /\/post\/\d+/.test(location.pathname)
  useEffect(() => {
    if (trackedPersonIdRef.current !== personId) {
      trackedPersonIdRef.current = personId
      const idx = window.history.state?.idx
      entryHistoryIndexRef.current = typeof idx === 'number' ? idx - 1 : null
    }
    const historyBack = historyIndexBackDelta({
      currentIndex: window.history.state?.idx,
      entryIndex: entryHistoryIndexRef.current,
      postOverlayOpen
    })
    setHeaderDetails({
      title: t('Member Profile') + ': ' + (person ? person.name : t('Loading...')),
      icon: 'Person',
      info: '',
      search: !isCurrentUser,
      backButton: true,
      mobileBackButton: true,
      // No earlier history entry (profile opened directly): leave for the group home.
      backTo: historyBack != null
        ? historyBack
        : (postOverlayOpen ? null : profileDirectLoadBackPath({ context, groupSlug: routeGroupSlug }))
    })
  }, [person, personId, postOverlayOpen, context, routeGroupSlug, t])

  useEffect(() => {
    if (personId) fetchPersonAction(personId)
    setShowAllProjects(false)
    setShowExpandProjectsButton(false)
    setShowAllEvents(false)
    setShowExpandEventsButton(false)
    checkGroupsHeight()
  }, [personId])

  useEffect(() => {
    checkGroupsHeight()
    checkProjectsHeight()
    checkEventsHeight()
  })

  // Only offer the toggle when the bio actually outgrows the clamp. Measured against
  // the live node and re-checked on resize, since a narrower column costs more lines.
  useEffect(() => {
    if (showFullBio) return

    const measure = () => {
      const node = bioRef.current
      setIsBioClamped(Boolean(node && node.scrollHeight > node.clientHeight + 1))
    }

    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [person?.bio, showFullBio])

  const checkGroupsHeight = () => {
    if (groupsRef.current && groupsRef.current.scrollHeight > GROUPS_DIV_HEIGHT && !showExpandGroupsButton) {
      setShowExpandGroupsButton(true)
    }
  }

  const checkProjectsHeight = () => {
    if (projectsRef.current && projectsRef.current.scrollHeight > PROJECTS_DIV_HEIGHT && !showExpandProjectsButton) {
      setShowExpandProjectsButton(true)
    }
  }

  const checkEventsHeight = () => {
    if (eventsRef.current && eventsRef.current.scrollHeight > EVENTS_DIV_HEIGHT && !showExpandEventsButton) {
      setShowExpandEventsButton(true)
    }
  }

  const selectTab = tab => setCurrentTabState(tab)

  const handleBlockUser = personId => {
    if (window.confirm(t('blockConfirmMessage'))) {
      blockUserAction(personId).then(goToPreviousLocation)
    }
  }

  const openRemoveDialog = () => {
    setBlockOnRemove(false)
    setConfirmingRemove(true)
  }

  const confirmRemoveMember = () => {
    setConfirmingRemove(false)
    removeMemberAction(personId, blockOnRemove)
      .then(goToPreviousLocation)
      .catch(() => toast.error(t('Something went wrong. Please try again.')))
  }

  const toggleShowAllGroups = () => {
    setShowAllGroups(!showAllGroups)
  }

  const toggleShowAllProjects = () => {
    setShowAllProjects(!showAllProjects)
  }

  const toggleShowAllEvents = () => {
    setShowAllEvents(!showAllEvents)
  }

  if (error) return <Error>{error}</Error>
  if (personLoading) return <Loading />
  if (!person?.name) return <NotFound />

  const affiliations = person.affiliations && person.affiliations.items
  const events = person.eventsAttending && person.eventsAttending.items
  const memberships = (person.memberships || []).sort((a, b) => a.group.name.localeCompare(b.group.name))
  const projects = person.projects && person.projects.items
  const locationWithoutUsa = person.location && person.location.replace(', United States', '')
  const isAxolotl = AXOLOTL_ID === personId
  const canRemove = Boolean(group?.id) && currentUserResponsibilities.includes(RESP_REMOVE_MEMBERS)
  const contentDropDownItems = [
    !isPublicView && { id: 'Overview', label: t('Overview'), title: t('{{name}}\'s recent activity', { name: person.name }), component: RecentActivity },
    { id: 'Posts', label: t('Posts'), title: t('{{name}}\'s posts', { name: person.name }), component: MemberPosts },
    !isPublicView && { id: 'Comments', label: t('Comments'), title: t('{{name}}\'s comments', { name: person.name }), component: MemberComments },
    !isPublicView && { id: 'Reactions', label: t('Reactions'), title: t('{{name}}\'s reactions', { name: person.name }), component: MemberReactions }
  ].filter(Boolean).map(contentDropDownitem => ({
    ...contentDropDownitem, onClick: () => selectTab(contentDropDownitem.id)
  }))
  const profileLinks = (personModel?.profileLinks?.toRefArray() || []).slice().sort(compareProfileLinks)
  const actionButtonsItems = [
    {
      iconName: 'Messages',
      label: t('Message'),
      value: t('Message Member'),
      onClick: () => push(isCurrentUser ? messagesUrl() : messagePersonUrl(person)),
      hideCopyTip: true,
      placeholder: isPublicView
    },
    !isPublicView && { iconName: 'Phone', label: t('Phone'), value: person.contactPhone, onClick: () => handleContactPhone(person.contactPhone) },
    !isPublicView && { iconName: 'Email', label: t('Email'), value: person.contactEmail, onClick: () => handleContactEmail(person.contactEmail) }
  ].filter(Boolean)
  const actionDropdownItems = [
    { icon: <Pencil className='w-4 h-4 text-foreground' />, label: t('Edit Profile'), onClick: () => push(currentUserSettingsUrl()), hide: !isCurrentUser },
    { icon: <X className='w-4 h-4 text-foreground' />, label: t('Block this Member'), onClick: () => handleBlockUser(personId), hide: isCurrentUser || isAxolotl },
    { icon: <Trash2 className='w-4 h-4 text-destructive' />, label: t('Remove member from group'), onClick: openRemoveDialog, hide: isCurrentUser || isAxolotl || !canRemove }
  ]
  // Fall back to the first available tab if the current one isn't in the list
  // (e.g. a tab hidden in the public view)
  const currentContentItem = contentDropDownItems.find(contentItem => contentItem.id === currentTabState) || contentDropDownItems[0]
  const {
    label: currentContentLabel,
    title: currentContentTitle,
    component: CurrentContentComponent
  } = currentContentItem

  return (
    <div className='h-full overflow-auto flex flex-col items-center px-2 sm:px-0' ref={setContainer}>
      <div className={cn('w-full', styles.memberProfile)}>
        <Helmet>
          <title>{person.name} | Hylo</title>
          <meta name='description' content={`${person.name}: ${t('Member Profile')}`} />
        </Helmet>
        <div className='flex flex-col items-center w-full'>
          {isCurrentUser && !isPublicView &&
            <button className='absolute top-2 right-5 z-50 bg-foreground/50 hover:bg-selected/90 transition-all scale-100 hover:scale-105 rounded-lg text-background placeholder-foreground/40 w-[120px] p-1 transition-all outline-none hover:bg-darkening/80' onClick={() => push(currentUserSettingsUrl())}>
              <Icon name='Edit' /> {t('Edit Profile')}
            </button>}
          <div className='w-full h-[40vh] mt-4 relative flex flex-col items-center items-end justify-end pb-10 bg-cover'>
            <RoundImage className='relative z-10 shadow-2xl' url={person.avatarUrl} xxlarge />
            <h1 className='text-white text-center text-2xl font-bold max-w-md relative z-10 mb-0'>{person.name}</h1>
            {person.isSupporter && <SupporterBadge className='relative z-10 mt-1' />}
            {person.location && (
              <div className='flex items-center gap-2 text-sm relative z-10 text-white '>
                <Icon name='Location' />
                {locationWithoutUsa}
              </div>
            )}
            <div
              className='w-[96%] shadow-2xl max-w-[750px] rounded-xl mx-auto h-[40vh] flex flex-col absolute top-0 z-0 items-center opacity-100 bg-darkening/80 left-[50%] translate-x-[-50%]'
            >
              <div style={{ backgroundImage: `url(${person.bannerUrl || '/default-user-banner.svg'})` }} className='w-full h-full opacity-70 bg-cover bg-center rounded-xl absolute top-0 left-0 z-1' />
              <div className='w-full h-full bg-gradient-to-b absolute top-0 left-0 from-transparent to-black/90 opacity-60 rounded-xl z-2' />
            </div>
          </div>
          <div className={cn('-mt-5 center flex gap-2 flex-row w-full items-center justify-center', profileLinks.length > 0 ? 'mb-4' : 'mb-10')}>
            <ActionButtons items={actionButtonsItems} />
            <ActionDropdown items={actionDropdownItems} placeholder={isPublicView} />
          </div>
          {canRemove && (
            <Dialog open={confirmingRemove} onOpenChange={setConfirmingRemove}>
              <DialogContent className='max-w-md'>
                <DialogHeader>
                  <DialogTitle>{t('Remove member')}</DialogTitle>
                </DialogHeader>
                <DialogDescription asChild>
                  <div className='flex flex-wrap items-center gap-1.5 text-sm text-foreground/80'>
                    <span>{t('You are about to permanently remove')}</span>
                    <span className='font-semibold text-foreground'>{person.name}</span>
                    <span>{t('from the group. Are you sure?')}</span>
                  </div>
                </DialogDescription>
                {!group.parentId && <BlockFromRejoiningCheckbox checked={blockOnRemove} onChange={setBlockOnRemove} />}
                <DialogFooter>
                  <button
                    type='button'
                    onClick={confirmRemoveMember}
                    className='rounded-md bg-destructive text-white px-3 py-1.5 text-sm font-medium hover:opacity-90 transition-opacity'
                  >
                    {t('Remove')}
                  </button>
                  <button
                    type='button'
                    onClick={() => setConfirmingRemove(false)}
                    className='rounded-md border-2 border-foreground/20 px-3 py-1.5 text-sm font-medium text-foreground hover:border-foreground/50 transition-all'
                  >
                    {t('Cancel')}
                  </button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}
          {profileLinks.length > 0 && (
            <div className='mb-10 flex flex-wrap gap-2 justify-center items-center'>
              {profileLinks.map(link => (
                <a
                  key={link.id}
                  href={link.url}
                  target='_blank'
                  rel='noreferrer'
                  className='flex items-center gap-2 px-3 py-1 bg-background/50 hover:bg-background border border-foreground/10 hover:border-foreground/20 rounded-lg transition-all text-sm text-foreground hover:scale-105'
                >
                  <ProfileLinkIcon url={link.url} className='w-4 h-4' />
                  <span>{link.title || new URL(link.url).hostname.replace('www.', '')}</span>
                </a>
              ))}
            </div>
          )}
          {(person.tagline || person.bio) && (
            <div className='flex items-center flex-col mb-4'>
              {person.tagline && <div className='text-foreground text-center text-lg font-bold max-w-md break-words'>{person.tagline}</div>}
              {person.bio && (
                <div className='text-foreground text-center max-w-[720px] flex flex-col items-center'>
                  <div
                    ref={bioRef}
                    className={cn('w-full', !showFullBio && 'line-clamp-6')}
                  >
                    <ClickCatcher>
                      <HyloHTML
                        element='span'
                        html={TextHelpers.markdown(person.bio)}
                        className={cn(!showFullBio && 'child:first:mt-0 child:first:mb-0')}
                      />
                    </ClickCatcher>
                  </div>
                  {(isBioClamped || showFullBio) && (
                    <button
                      type='button'
                      onClick={() => setShowFullBio(prev => !prev)}
                      className='mt-1 text-sm font-semibold text-focus hover:underline'
                    >
                      {showFullBio ? t('Read less') : t('Read more')}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          <div className='flex flex-col max-w-[720px] w-full'>
            {roles.length > 0 && (
              <div className='border-2 mt-4 border-t-foreground/30 border-x-foreground/20 border-b-foreground/10 p-4 background-black/10 rounded-lg border-dashed relative mb-6'>
                <div className='bg-midground text-foreground-muted text-sm absolute -top-2.5 left-1/2 uppercase -translate-x-1/2 px-2 text-center'>{t('Roles in {{group}}', { group: group.name })}</div>
                <div className='flex flex-row flex-wrap items-center w-full relative gap-2 justify-center'>
                  {roles.map(role => (
                    <div key={role.id + role.common} className='flex flex-row p-2 bg-background rounded-lg items-center justify-center gap-2'>
                      <BadgeEmoji expanded {...role} responsibilities={role.responsibilities} id={person.id} />
                      <div className='text-sm text-foreground-muted'>{role.name}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {person.skills && person.skills.length > 0
              ? (
                <div className='border-2 mt-4 border-t-foreground/30 border-x-foreground/20 border-b-foreground/10 p-4 background-black/10 rounded-lg border-dashed relative mb-4 justify-center items-center'>
                  <div className='text-sm bg-midground text-foreground-muted uppercase absolute -top-2.5 left-1/2 -translate-x-1/2 px-2 text-center'>{t('Skills & Interests')}</div>
                  <SkillsSection personId={personId} editable={false} t={t} />
                </div>)
              : (currentUser && currentUser.id === personId && (
                <div className='border-2 mt-4 border-t-foreground/30 border-x-foreground/20 border-b-foreground/10 p-4 background-black/10 rounded-lg border-dashed relative mb-4 text-center justify-center items-center'>
                  <div className='text-sm bg-midground text-foreground-muted uppercase absolute -top-2.5 left-1/2 -translate-x-1/2 px-2 text-center'>{t('Skills & Interests')}</div>
                  <p className='text-foreground-muted mb-3'>{t('Add your skills and interests to your profile')}</p>
                  <button
                    onClick={() => push(currentUserSettingsUrl())}
                    className='focus:text-foreground relative text-sm border-2 border-foreground/20 hover:border-foreground/50 hover:text-foreground rounded-md py-1.5 px-4 bg-background text-white transition-all scale-100 hover:scale-105 opacity-85 hover:opacity-100 inline-flex items-center justify-center'
                  >
                    <Icon name='Edit' className='mr-2 text-white' />
                    {t('Edit Profile')}
                  </button>
                </div>
                ))}

            {person.skillsToLearn && person.skillsToLearn.length > 0 && (
              <div className='border-2 mt-4 border-t-foreground/30 border-x-foreground/20 border-b-foreground/10 p-4 background-black/10 rounded-lg border-dashed relative mb-4'>
                <div className='text-sm bg-midground text-foreground-muted uppercase absolute -top-2.5 left-1/2 -translate-x-1/2 px-2 text-center'>
                  {t('What I\'m Learning')}
                </div>
                <SkillsToLearnSection personId={personId} editable={false} t={t} />
              </div>
            )}

            {memberships && memberships.length > 0
              ? (
                <div className='border-2 mt-4 border-t-foreground/30 border-x-foreground/20 border-b-foreground/10 p-4 background-black/10 rounded-lg border-dashed relative mb-4'>
                  <div className='text-sm bg-midground text-foreground-muted uppercase absolute -top-2.5 left-1/2 -translate-x-1/2 px-2 text-center'>{t('Hylo Groups')}</div>
                  <div
                    ref={groupsRef}
                    className='flex flex-row flex-wrap items-center justify-center w-full overflow-hidden relative gap-2'
                    style={{
                      maxHeight: showAllGroups ? 'none' : `${GROUPS_DIV_HEIGHT}px`,
                      paddingBottom: showAllGroups ? '60px' : '0px'
                    }}
                  >
                    {memberships.map((m, index) => <Membership key={m.id} index={index} membership={m} />)}
                    {showExpandGroupsButton && (
                      <div>
                        <button onClick={toggleShowAllGroups} className='focus:text-foreground absolute bottom-0 left-1/2 -translate-x-1/2 text-sm border-2 border-foreground/20 z-10 hover:border-foreground/50 hover:text-foreground rounded-md py-1 px-2 bg-background text-foreground mb-[.5rem] transition-all scale-100 hover:scale-105 opacity-85 hover:opacity-100 flex w-[200px] align-items justify-center mx-auto shadow-lg'>
                          {showAllGroups
                            ? 'Show Less'
                            : `Show All ${memberships.length} Groups`}
                        </button>
                        <div className='w-full h-[60px] bg-gradient-to-t from-midground to-transparent absolute bottom-0 left-0 z-0' />
                      </div>
                    )}
                  </div>
                </div>)
              : (!isPublicView && (
                <div className='border-2 mt-8 border-t-foreground/30 border-x-foreground/20 border-b-foreground/10 p-4 background-black/10 rounded-lg border-dashed relative mb-4 text-center'>
                  <div className='text-sm bg-midground text-foreground-muted absolute -top-2.5 left-1/2 -translate-x-1/2 px-2 text-center'>{t('Hylo Groups')}</div>
                  <p className='text-foreground-muted mb-3'>{t('Find groups to join and collaborate with others')}</p>
                  <button
                    onClick={() => push('/groups/explorer')}
                    className='focus:text-foreground relative text-sm border-2 border-foreground/20 hover:border-foreground/50 hover:text-foreground rounded-md py-1.5 px-4 bg-background text-foreground transition-all scale-100 hover:scale-105 opacity-85 hover:opacity-100 inline-flex items-center justify-center'
                  >
                    <Icon name='Groups' className='mr-2' />
                    {t('Explore Groups')}
                  </button>
                </div>))}
            {affiliations && affiliations.length > 0
              ? (
                <div className='border-2 mt-4 border-t-foreground/30 border-x-foreground/20 border-b-foreground/10 p-4 background-black/10 rounded-lg border-dashed relative mb-6 items-center justify-center'>
                  <div className='text-sm bg-midground text-foreground-muted uppercase absolute -top-2.5 left-1/2 -translate-x-1/2 px-2 text-center'>{t('Other Affiliations')}</div>
                  <div className='flex flex-row flex-wrap items-center w-full relative gap-2'>
                    {affiliations.map((a, index) => <Affiliation key={a.id} index={index} affiliation={a} />)}
                  </div>
                </div>)
              : (currentUser && currentUser.id === personId && (
                <div className='border-2 mt-4 border-t-foreground/30 border-x-foreground/20 border-b-foreground/10 p-4 background-black/10 rounded-lg border-dashed relative mb-4 text-center'>
                  <p className='text-foreground-muted mb-3'>{t('Other Affiliations')}</p>
                  <button
                    onClick={() => push(currentUserSettingsUrl())}
                    className='focus:text-foreground relative text-sm border-2 border-foreground/20 hover:border-foreground/50 hover:text-foreground rounded-md py-1.5 px-4 bg-background text-foreground transition-all scale-100 hover:scale-105 opacity-85 hover:opacity-100 inline-flex items-center justify-center'
                  >
                    <Icon name='Edit' className='mr-2' />
                    {t('Edit Profile')}
                  </button>
                </div>))}

            {events && events.length > 0 && (
              <div className='border-2 mt-4 border-t-foreground/30 border-x-foreground/20 border-b-foreground/10 p-4 background-black/10 rounded-lg border-dashed relative mb-4'>
                <div className='text-sm bg-midground text-foreground-muted uppercase absolute -top-2.5 left-1/2 -translate-x-1/2 px-2 text-center'>{t('Upcoming Events')}</div>
                <div
                  ref={eventsRef}
                  className='flex flex-col w-full overflow-hidden relative gap-2'
                  style={{
                    maxHeight: showAllEvents ? 'none' : `${EVENTS_DIV_HEIGHT}px`,
                    paddingBottom: showAllEvents ? '60px' : '0px'
                  }}
                >
                  {events.map((e, index) => <Event key={e.id || index} memberCap={3} event={e} routeParams={routeParams} />)}
                  {showExpandEventsButton && (
                    <div>
                      <button
                        onClick={toggleShowAllEvents}
                        className='focus:text-foreground absolute bottom-0 left-1/2 -translate-x-1/2 text-sm border-2 border-foreground/20 z-10 hover:border-foreground/50 hover:text-foreground rounded-md py-1 px-2 bg-background text-foreground mb-[.5rem] transition-all scale-100 hover:scale-105 opacity-85 hover:opacity-100 flex w-[200px] align-items justify-center mx-auto shadow-lg'
                      >
                        {showAllEvents ? t('Show Less') : t('Show more')}
                      </button>
                      <div className='w-full h-[60px] bg-gradient-to-t from-midground to-transparent absolute bottom-0 left-0 z-0' />
                    </div>
                  )}
                </div>
              </div>
            )}

            {projects && projects.length > 0 && (
              <div className='border-2 mt-4 border-t-foreground/30 border-x-foreground/20 border-b-foreground/10 p-4 background-black/10 rounded-lg border-dashed relative mb-4'>
                <div className='text-sm bg-midground text-foreground-muted uppercase absolute -top-2.5 left-1/2 -translate-x-1/2 px-2 text-center'>{t('Projects')}</div>
                <div
                  ref={projectsRef}
                  className='flex flex-col w-full overflow-hidden relative gap-2'
                  style={{
                    maxHeight: showAllProjects ? 'none' : `${PROJECTS_DIV_HEIGHT}px`,
                    paddingBottom: showAllProjects ? '60px' : '0px'
                  }}
                >
                  {projects.map((p, index) => <Project key={p.id || index} memberCap={3} project={p} routeParams={routeParams} />)}
                  {showExpandProjectsButton && (
                    <div>
                      <button
                        onClick={toggleShowAllProjects}
                        className='focus:text-foreground absolute bottom-0 left-1/2 -translate-x-1/2 text-sm border-2 border-foreground/20 z-10 hover:border-foreground/50 hover:text-foreground rounded-md py-1 px-2 bg-background text-foreground mb-[.5rem] transition-all scale-100 hover:scale-105 opacity-85 hover:opacity-100 flex w-[200px] align-items justify-center mx-auto shadow-lg'
                      >
                        {showAllProjects ? t('Show Less') : t('Show more')}
                      </button>
                      <div className='w-full h-[60px] bg-gradient-to-t from-midground to-transparent absolute bottom-0 left-0 z-0' />
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
        <div className='flex flex-col align-items-center max-w-[720px] w-full'>
          {isPublicView && memberPosts?.length > 0 && (
            <h2 className='text-sm sm:text-base mb-2'>{t('{{name}}\'s public posts', { name: person.name })}</h2>
          )}
          {!isPublicView && (
            <div className='flex flex-row items-center justify-between w-full'>
              <h2 className='text-sm sm:text-base'>{currentContentTitle}</h2>
              {contentDropDownItems.length > 1 && (
                <Dropdown
                  id='member-profile-content-dropdown'
                  items={contentDropDownItems}
                  toggleChildren={
                    <button className='focus:text-foreground relative text-sm border-2 border-foreground/20 hover:border-foreground/50 hover:text-foreground rounded-md py-1 px-2 bg-background text-foreground transition-all scale-100 hover:scale-105 opacity-85 hover:opacity-100 flex items-center justify-center gap-2'>
                      {currentContentLabel} <Icon className='text-foreground' name='ArrowDown' />
                    </button>
                  }
                />
              )}
            </div>
          )}
          <CurrentContentComponent routeParams={routeParams} loading={contentLoading} />
        </div>
      </div>
      <Routes>
        <Route path='post/:postId' element={<PostDialog container={container} />} />
      </Routes>
    </div>
  )
}

function ActionTooltip ({ content, hideCopyTip, onClick }) {
  const [copied, setCopied] = useState(false)
  const { t } = useTranslation()

  return (
    <div className={styles.actionIconTooltip}>
      <span className={styles.actionIconTooltipContent} onClick={onClick}>
        {content}
      </span>
      {!hideCopyTip && (
        <CopyToClipboard text={content} onCopy={() => setCopied(true)}>
          <Button className={cn(styles.actionIconTooltipButton, { [styles.copied]: copied })}>
            <Icon name='Copy' />
            {copied ? t('Copied!') : t('Copy')}
          </Button>
        </CopyToClipboard>
      )}
    </div>
  )
}

function ActionButtons ({ items }) {
  const buttonClassName = 'shadow-lg relative text-sm border-2 border-foreground/20 rounded-md px-3 py-2 bg-background text-foreground flex items-center justify-center gap-1.5'

  return items.map((actionIconItem, index) => {
    const { iconName, label, value, onClick, hideCopyTip, placeholder } = actionIconItem

    if (placeholder) {
      return (
        <div
          key={index}
          className={cn(buttonClassName, 'invisible pointer-events-none')}
          aria-hidden='true'
        >
          <Icon name={iconName} />
          {label}
        </div>
      )
    }

    if (!value) return null

    const tooltipId = `tooltip-${index}`

    return (
      <React.Fragment key={index}>
        <button
          className={cn(buttonClassName, 'focus:text-foreground hover:border-foreground/50 hover:text-foreground transition-all scale-100 hover:scale-105')}
          onClick={onClick}
          data-tooltip-id={tooltipId}
          data-tooltip-content={value}
        >
          <Icon name={iconName} />
          {label}
        </button>
        <Tooltip
          id={tooltipId}
          place='bottom'
          type='light'
          effect='solid'
          clickable
          delayHide={500}
          delayShow={500}
          className={styles.tooltip}
          content={() =>
            <ActionTooltip content={value} onClick={onClick} key={index} hideCopyTip={hideCopyTip} />}
        />
      </React.Fragment>
    )
  })
}

function ActionDropdown ({ items, placeholder }) {
  const toggleClassName = 'shadow-lg relative text-base border-2 border-foreground/20 rounded-md p-2 bg-background text-foreground flex items-center justify-center'

  if (placeholder) {
    return (
      <div
        className={cn(toggleClassName, 'invisible pointer-events-none')}
        aria-hidden='true'
      >
        <Icon className='-mt-[3px] mb-[3px]' name='More' />
      </div>
    )
  }

  const activeItems = filter(items, item =>
    isFunction(item.onClick) && !item.hide)

  return activeItems.length > 0 &&
    <Dropdown
      id='member-profile-action-dropdown'
      alignRight
      items={activeItems}
      toggleChildren={
        <button
          className={cn(toggleClassName, 'focus:text-foreground hover:border-foreground/50 hover:text-foreground transition-all scale-100 hover:scale-105')}
        >
          <Icon className='-mt-[3px] mb-[3px]' name='More' />
        </button>
      }
    />
}

function Project ({ memberCap, project }) {
  const { title, createdAt, creator, members } = project
  const viewPostDetails = useViewPostDetails()
  return (
    <div className='bg-background border border-foreground/10 shadow-sm rounded-md cursor-pointer flex items-center justify-between min-h-[60px] p-2 px-3 w-full hover:border-foreground/30 transition-colors' onClick={() => viewPostDetails(project)}>
      <div>
        <div className='font-bold text-sm leading-[18px] text-foreground'>{title} </div>
        <div className='text-sm leading-[18px] text-foreground-muted'>{creator.name} - {DateTimeHelpers.toDateTime(createdAt, { locale: getLocaleFromLocalStorage() }).toRelative()} </div>
      </div>
      <RoundImageRow className={cn(styles.members, { [styles.membersPlus]: members.items.length > memberCap })} inline imageUrls={members.items.map(m => m.avatarUrl)} cap={memberCap} />
    </div>
  )
}

function Event ({ memberCap, event }) {
  const { location, eventInvitations, startTime, title } = event
  const viewPostDetails = useViewPostDetails()
  return (
    <div className='bg-background border border-foreground/10 shadow-sm rounded-md cursor-pointer flex items-center justify-start pr-3 w-full hover:border-foreground/30 transition-colors' onClick={() => viewPostDetails(event)}>
      <div className='bg-[rgba(254,72,80,0.5)] text-white rounded-l-md py-1 px-2 text-center uppercase min-w-[50px]'>
        <div className='text-sm'>{DateTimeHelpers.toDateTime(startTime, { locale: getLocaleFromLocalStorage() }).toFormat('MMM')}</div>
        <div className='text-[28px] leading-[23px]'>{DateTimeHelpers.toDateTime(startTime, { locale: getLocaleFromLocalStorage() }).toFormat('dd')}</div>
      </div>
      <div className='text-left px-3 block w-full justify-between'>
        <div className='font-bold text-sm leading-[18px] text-foreground'>{title}</div>
        <div className='text-foreground-muted max-w-[350px] text-ellipsis overflow-hidden whitespace-nowrap text-xs'><Icon name='Location' />{location}</div>
      </div>
      <RoundImageRow className={cn(styles.members, { [styles.membersPlus]: eventInvitations.items.length > memberCap })} inline imageUrls={eventInvitations.items.map(e => e.person.avatarUrl)} cap={memberCap} />
    </div>
  )
}

function Error ({ children }) {
  return (
    <div className={styles.memberProfile}>
      <span className={styles.error}>{children}</span>
    </div>
  )
}

function handleContactPhone (contactPhone) {
  return window.location.assign(`tel:${contactPhone}`)
}

function handleContactEmail (contactEmail) {
  return window.location.assign(`mailto:${contactEmail}`)
}

export default MemberProfile
