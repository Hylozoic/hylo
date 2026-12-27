import { CalendarClock, Grid2x2, Grid3x3 } from 'lucide-react'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import Dropdown from 'components/Dropdown'
import Icon from 'components/Icon'
import Tooltip from 'components/Tooltip'
import { CONTEXT_MY } from 'store/constants'
import { COLLECTION_SORT_OPTIONS, STREAM_SORT_OPTIONS } from 'util/constants'
import { cn } from 'util/index'

import classes from './StreamViewControls.module.scss'

/** The kanban board searches as you type, from this many characters, once typing pauses. */
export const LIVE_SEARCH_MIN_LENGTH = 3
export const LIVE_SEARCH_DELAY_MS = 400

/** The term a live search uses: the trimmed text once it is long enough, otherwise none. */
export const liveSearchTerm = text => {
  const term = (text || '').trim()
  return term.length >= LIVE_SEARCH_MIN_LENGTH ? term : ''
}

const POST_TYPE_OPTIONS = [
  { id: undefined, label: 'All Posts' },
  { id: 'discussion', label: 'Discussions' },
  { id: 'event', label: 'Events' },
  { id: 'live_room', label: 'Live Rooms' },
  { id: 'offer', label: 'Offers' },
  { id: 'project', label: 'Projects' },
  { id: 'proposal', label: 'Proposals' },
  { id: 'request', label: 'Requests' },
  { id: 'resource', label: 'Resources' },
  { id: 'task', label: 'Tasks' }
]

// Each option's full sentence is in the menu and read by screen readers; the pill shows the short label
const DUE_DATE_OPTIONS = [
  { id: undefined, label: 'Both', shortLabel: 'Any due date' },
  { id: 'with', label: 'Show tasks with due dates', shortLabel: 'With due date' },
  { id: 'without', label: 'Show tasks without due dates', shortLabel: 'No due date' }
]

const TIMEFRAME_OPTIONS = [
  { id: 'future', label: 'Upcoming Events' },
  { id: 'past', label: 'Past Events' }
]

// groups and pills. The prototype hardcodes a dark palette; these carry the same
// shapes onto the theme tokens so the bar works in both schemes.
const GROUP_CLASS = 'inline-flex items-center gap-0.5 h-8 sm:h-9 p-[3px] box-border rounded-[9px] bg-background border-2 border-foreground/20 shrink-0'
const PILL_CLASS = 'inline-flex items-center gap-1 sm:gap-1.5 h-8 sm:h-9 px-2 sm:px-3 box-border rounded-[9px] bg-background border-2 border-foreground/20 text-foreground text-xs font-semibold cursor-pointer transition-colors hover:border-foreground/40 whitespace-nowrap'

/** One segmented-group button. Active reads as the selected green, per the design. */
function ToolBtn ({ active, onClick, tooltip, children, dataTour }) {
  return (
    <button
      type='button'
      onClick={onClick}
      className={cn(
        'grid place-items-center h-full aspect-square rounded-[7px] border-0 cursor-pointer transition-colors',
        active ? 'bg-selected text-white' : 'bg-transparent text-foreground/70 hover:text-foreground hover:bg-foreground/10'
      )}
      data-tooltip-content={tooltip}
      data-tooltip-id='stream-controls-tip'
      data-tour={dataTour}
      aria-pressed={active}
      aria-label={tooltip}
    >
      {children}
    </button>
  )
}

// Shared attrs for the prototype's line icons.
const ico = (props = {}) => ({
  width: 15,
  height: 15,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.9,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  ...props
})

const VIEW_MODE_ICONS = {
  kanban: <svg {...ico()}><rect x='3' y='4' width='5' height='16' rx='1.2' /><rect x='10' y='4' width='5' height='11' rx='1.2' /><rect x='17' y='4' width='4' height='7' rx='1.2' /></svg>,
  cards: <svg {...ico()}><rect x='3' y='4' width='18' height='16' rx='2' /><path d='M3 14h18' /></svg>,
  list: <svg {...ico()}><path d='M4 6h16M4 12h16M4 18h16' /></svg>,
  bigGrid: <Grid2x2 size={15} strokeWidth={1.9} />,
  grid: <Grid3x3 size={15} strokeWidth={1.9} />,
  calendar: <svg {...ico()}><rect x='3' y='4' width='18' height='17' rx='2' /><path d='M3 9h18M8 2v4M16 2v4' /></svg>
}

const DUE_DATE_ICON = <CalendarClock size={13} strokeWidth={1.9} />

const SORT_ICON = <svg {...ico({ width: 13, height: 13 })}><path d='M3 6h11M3 12h7M3 18h4' /><path d='M18 8V20M18 20l-3-3M18 20l3-3' /></svg>

const makeFilterDropdown = (selected, options, onChange, t, icon, id) => {
  // Load these strings in the component
  t('Upcoming Events')
  t('Past Events')
  const current = options.find(o => o.id === selected)

  return (
    <Dropdown
      id={id}
      // Pill styling lives on the toggle span: Dropdown forces inline-block on its
      // root, which would defeat the flex centering the pill needs.
      toggleChildren={
        // On phones the pill is just the current label — the glyph and chevron
        // spend width the row does not have
        <span className={PILL_CLASS}>
          {icon && <span className='inline-flex items-center max-sm:hidden'>{icon}</span>}
          {current?.shortLabel
            ? (
              <>
                <span className='sr-only'>{t(current.label)}</span>
                <span aria-hidden='true' className='truncate max-sm:max-w-[88px]'>{t(current.shortLabel)}</span>
              </>
              )
            : <span className='truncate max-sm:max-w-[88px]'>{t(current?.label)}</span>}
          <Icon name='ArrowDown' className='opacity-60 max-sm:hidden' />
        </span>
      }
      items={options.map(({ id, label }) => ({
        label: t(label),
        onClick: () => onChange(id)
      }))}
    />
  )
}

const RSVP_OPTIONS = [
  { id: undefined, label: 'All Events' },
  { id: 'yes+interested', label: 'Going/Interested' },
  { id: 'no', label: 'Not Going' }
]

const StreamViewControls = ({
  activePostsOnly,
  allowKanban,
  changeActivePostsOnly,
  changeChildPostInclusion,
  changeDueDateFilter,
  changePostTypeFilter,
  changeRsvpFilter,
  changeSearch,
  changeSort,
  changeTimeframe,
  changeView,
  childPostInclusion,
  context,
  customViewType,
  dueDateFilter,
  hideChildPostToggle,
  postTypeFilter,
  postTypesAvailable,
  rsvpFilter,
  searchValue,
  sortBy,
  timeframe,
  view,
  viewMode
}) => {
  const { t } = useTranslation()
  const location = useLocation()
  const [searchActive, setSearchActive] = useState(!!searchValue)
  const [searchState, setSearchState] = useState('')
  // On the kanban board the search runs as you type (see LIVE_SEARCH_MIN_LENGTH), and the field
  // stays open showing the term instead of collapsing into a chip
  const liveSearch = viewMode === 'kanban'
  const liveTimer = useRef(null)
  useEffect(() => () => clearTimeout(liveTimer.current), [])
  const applyLiveSearch = useCallback(text => {
    clearTimeout(liveTimer.current)
    const term = liveSearchTerm(text)
    if (term !== (searchValue || '')) changeSearch(term, { replace: true })
  }, [changeSearch, searchValue])
  const handleSearchChange = useCallback(e => {
    const text = e.target.value
    setSearchState(text)
    if (!liveSearch) return
    clearTimeout(liveTimer.current)
    liveTimer.current = setTimeout(() => applyLiveSearch(text), LIVE_SEARCH_DELAY_MS)
  }, [liveSearch, applyLiveSearch])

  const defaultSortOptions = customViewType === 'collection' ? COLLECTION_SORT_OPTIONS : STREAM_SORT_OPTIONS
  const postHasDates = view !== 'discussions'
  let filterDropdown, sortDropdown, rsvpDropdown, dueDateDropdown

  if (!postTypesAvailable || postTypesAvailable.length > 1) {
    const postTypeOptionsForFilter = postTypesAvailable && postTypesAvailable.length > 1
      ? POST_TYPE_OPTIONS.filter(postType => postType.label === 'All Posts' || postTypesAvailable.includes(postType.id))
      : POST_TYPE_OPTIONS
    filterDropdown = makeFilterDropdown(postTypeFilter, postTypeOptionsForFilter, changePostTypeFilter, t, null, 'post-type-filter')
  }

  if (view === 'events' && viewMode !== 'calendar') {
    sortDropdown = makeFilterDropdown(timeframe, TIMEFRAME_OPTIONS, changeTimeframe, t, null, 'timeframe-filter')
  } else if (viewMode !== 'calendar' && viewMode !== 'kanban') {
    // The kanban board keeps its own order (each column's card order), so it has no sort
    sortDropdown = makeFilterDropdown(sortBy, defaultSortOptions, changeSort, t, SORT_ICON, 'sort-filter')
  }

  if (view === 'events' && changeRsvpFilter) {
    // Load RSVP filter option strings
    t('Going/Interested')
    t('Not Going')
    t('All Events')
    rsvpDropdown = makeFilterDropdown(rsvpFilter, RSVP_OPTIONS, changeRsvpFilter, t, null, 'rsvp-filter')
  }

  // Task views (board and list): tasks with a due date, without one, or both
  if (changeDueDateFilter) {
    // Load the due date filter strings
    t('Both')
    t('Any due date')
    t('Show tasks with due dates')
    t('With due date')
    t('Show tasks without due dates')
    t('No due date')
    dueDateDropdown = makeFilterDropdown(dueDateFilter, DUE_DATE_OPTIONS, changeDueDateFilter, t, DUE_DATE_ICON, 'due-date-filter')
  }

  const handleSearchToggle = () => {
    // The live search field opens with the current term, ready to change
    if (liveSearch && !searchActive) setSearchState(searchValue || '')
    setSearchActive(!searchActive)
  }

  const handleClickActivePostsOnly = useCallback(() => {
    changeActivePostsOnly(!activePostsOnly)
  }, [activePostsOnly, location])

  const handleChildPostInclusion = useCallback(() => {
    const updatedValue = childPostInclusion === 'yes' ? 'no' : 'yes'
    changeChildPostInclusion(updatedValue)
  }, [childPostInclusion, location]) // Location is needed to get the updated passed in changeChildPostInclusion callback

  const showChildPostToggle = ![CONTEXT_MY, 'all', 'public'].includes(context) && !hideChildPostToggle
  // The kanban board shows done tasks in its own done columns, so it has no completed filter
  const showActivePostsToggle = viewMode !== 'kanban'

  return (
    <div className={cn('flex flex-col gap-1 sm:gap-2 items-center w-full', { [classes.searchActive]: searchActive || searchValue, [classes.extend]: searchActive && searchValue })}>
      {/* Right-justified in the pinned header row, opposite the New button.
          Sort, filter, lenses, then the display toggles — the prototype's order */}
      <div className='flex w-full flex-row items-center justify-end flex-nowrap sm:flex-wrap min-w-0 gap-1 sm:gap-2'>
        {sortDropdown}
        {filterDropdown}
        {rsvpDropdown}
        {dueDateDropdown}

        {/* Phone: the lens group collapses into a dropdown showing the active lens */}
        <div className='sm:hidden'>
          <Dropdown
            id='view-mode-filter-mobile'
            toggleChildren={
              <span className={PILL_CLASS}>
                {VIEW_MODE_ICONS[viewMode] || VIEW_MODE_ICONS.cards}
                <Icon name='ArrowDown' className='opacity-60' />
              </span>
            }
            items={[
              ...(allowKanban ? [{ label: t('Kanban'), icon: VIEW_MODE_ICONS.kanban, onClick: () => changeView('kanban') }] : []),
              { label: t('Card'), icon: VIEW_MODE_ICONS.cards, onClick: () => changeView('cards') },
              { label: t('List'), icon: VIEW_MODE_ICONS.list, onClick: () => changeView('list') },
              { label: t('Large Grid'), icon: VIEW_MODE_ICONS.bigGrid, onClick: () => changeView('bigGrid') },
              { label: t('Small Grid'), icon: VIEW_MODE_ICONS.grid, onClick: () => changeView('grid') },
              ...(postHasDates ? [{ label: t('Calendar'), icon: VIEW_MODE_ICONS.calendar, onClick: () => changeView('calendar') }] : [])
            ]}
          />
        </div>

        <div className={cn(GROUP_CLASS, 'max-sm:hidden')} data-testid='stream-view-controls' data-tour='stream-view-modes'>
          {allowKanban && (
            <ToolBtn active={viewMode === 'kanban'} onClick={() => changeView('kanban')} tooltip={t('Kanban')}>
              {VIEW_MODE_ICONS.kanban}
            </ToolBtn>
          )}
          <ToolBtn active={viewMode === 'cards'} onClick={() => changeView('cards')} tooltip={t('Card')}>
            {VIEW_MODE_ICONS.cards}
          </ToolBtn>
          <ToolBtn active={viewMode === 'list'} onClick={() => changeView('list')} tooltip={t('List')}>
            {VIEW_MODE_ICONS.list}
          </ToolBtn>
          <ToolBtn active={viewMode === 'bigGrid'} onClick={() => changeView('bigGrid')} tooltip={t('Large Grid')}>
            {VIEW_MODE_ICONS.bigGrid}
          </ToolBtn>
          <ToolBtn active={viewMode === 'grid'} onClick={() => changeView('grid')} tooltip={t('Small Grid')}>
            {VIEW_MODE_ICONS.grid}
          </ToolBtn>
          {postHasDates && (
            <ToolBtn active={viewMode === 'calendar'} onClick={() => changeView('calendar')} tooltip={t('Calendar')}>
              {VIEW_MODE_ICONS.calendar}
            </ToolBtn>
          )}
        </div>

        {(showActivePostsToggle || showChildPostToggle) && (
          <div className={GROUP_CLASS}>
            {showActivePostsToggle && (
              <ToolBtn
                active={activePostsOnly}
                dataTour='stream-active-toggle'
                onClick={handleClickActivePostsOnly}
                tooltip={activePostsOnly ? t('Show both active and completed posts') : t('Hide complete posts, show only active ones')}
              >
                <svg {...ico()}><circle cx='12' cy='12' r='9' /><path d='M8.5 12.5l2.5 2.5 4.5-5' /></svg>
              </ToolBtn>
            )}
            {showChildPostToggle && (
              <ToolBtn
                active={childPostInclusion === 'yes'}
                dataTour='stream-child-toggle'
                onClick={handleChildPostInclusion}
                tooltip={childPostInclusion === 'yes' ? t('Hide posts from child groups and spaces you are a member of') : t('Show posts from child groups and spaces you are a member of')}
              >
                <svg {...ico()}><rect x='9' y='3' width='6' height='5' rx='1' /><rect x='3' y='16' width='6' height='5' rx='1' /><rect x='15' y='16' width='6' height='5' rx='1' /><path d='M12 8v4M6 16v-2h12v2' /></svg>
              </ToolBtn>
            )}
          </div>
        )}

        <div className={GROUP_CLASS}>
          <ToolBtn active={searchActive} onClick={handleSearchToggle} tooltip={t('Search posts')}>
            <svg {...ico()}><circle cx='11' cy='11' r='7' /><path d='M20 20l-3.5-3.5' /></svg>
          </ToolBtn>
        </div>
      </div>
      {searchActive &&
        <div className='w-full'>
          <input
            autoFocus
            className='bg-input text-foreground px-4 py-2 rounded flex items-center text-foreground w-full mt-2'
            type='text'
            data-testid='stream-search-input'
            onChange={handleSearchChange}
            onKeyUp={e => {
              if (e.keyCode === 13 && liveSearch) {
                applyLiveSearch(e.target.value)
              } else if (e.keyCode === 13) {
                setSearchState('')
                setSearchActive(false)
                changeSearch(e.target.value)
                e.target.blur()
              }
            }}
            placeholder={liveSearch ? t('Search tasks (3 or more characters)') : t('Search posts')}
            value={searchState}
          />
        </div>}
      {searchValue && !(liveSearch && searchActive) &&
        <div
          className={classes.searchValue}
          onClick={() => changeSearch('')}
        >
          &quot;{searchValue}&quot;
          <Icon name='Ex' className={classes.textEx} />
        </div>}
      <Tooltip id='stream-controls-tip' position='bottom' />
    </div>
  )
}

export default StreamViewControls
