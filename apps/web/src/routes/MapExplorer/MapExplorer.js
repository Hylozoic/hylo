import { cn } from 'util/index'
import useTour from 'tours/useTour'
import { MAP_TOUR_ID, mapTourSteps } from 'tours/mapTour'
import React, { useState, useEffect, useMemo, useRef, useCallback, useContext } from 'react'
import { useSelector, useDispatch } from 'react-redux'
import { useNavigate, useLocation } from 'react-router-dom'
import { Helmet } from 'react-helmet'
import { useTranslation } from 'react-i18next'
import { createSelector } from 'reselect'
import { debounce, groupBy, isEqual, isEmpty } from 'lodash'
import { pick, pickBy } from 'lodash/fp'
import { Heart, Layers, Map as MapIcon } from 'lucide-react'
import bbox from '@turf/bbox'
import bboxPolygon from '@turf/bbox-polygon'
import center from '@turf/center'
import combine from '@turf/combine'
import { featureCollection, point } from '@turf/helpers'
import { isLegacyWebView } from 'util/webView'
import Dropdown from 'components/Dropdown'
import Icon from 'components/Icon'
import Loading from 'components/Loading'
import LocationInput from 'components/LocationInput'
import Map from 'components/Map/Map'
import { buildClusterLayerData, createIconLayerFromPostsAndMembers } from 'components/Map/layers/clusterLayer'
import { createIconLayerFromGroups } from 'components/Map/layers/iconLayer'
import { useCircularMarkerVersion } from 'components/Map/layers/iconLayer/circularMarkerDataUrl'
import { useLucideIconsLoaded } from 'components/LucideIcon/lucideIconSet'
import { createPolygonLayerFromGroups } from 'components/Map/layers/polygonLayer'
import SwitchStyled from 'components/SwitchStyled'
import Tooltip from 'components/Tooltip'
import LayoutFlagsContext from 'contexts/LayoutFlagsContext'
import { useViewHeader } from 'contexts/ViewHeaderContext'
import useRouteParams from 'hooks/useRouteParams'
import { useEffectiveGroupSlug } from 'contexts/SpaceGroupContext'
import getQuerystringParam from 'store/selectors/getQuerystringParam'
import { locationObjectToViewport, shapeCenter, shapeIntersectsBox } from 'util/geo'
import { getBrowserPosition } from 'util/browserPosition'
import { isMobileDevice } from 'util/mobile'
import { generateViewParams } from 'util/savedSearch'
import { updateUserSettings } from 'routes/UserSettings/UserSettings.store'
import changeQuerystringParam, { changeQuerystringParams } from 'store/actions/changeQuerystringParam'
import { FETCH_FOR_GROUP } from 'store/constants'
import presentPost from 'store/presenters/presentPost'
import getGroupForSlug from 'store/selectors/getGroupForSlug'
import getMe from 'store/selectors/getMe'
import { createPostModalUrl, personUrl, postUrl, groupDetailUrl, spaceHomeUrl } from '@hylo/navigation'

import {
  fetchSavedSearches, deleteSearch, saveSearch, viewSavedSearch
} from '../UserSettings/UserSettings.store'

import {
  FEATURE_TYPES,
  FETCH_POSTS_MAP,
  FETCH_POSTS_MAP_DRAWER,
  approximateBoundingBox,
  fetchMembers,
  fetchPostsForDrawer,
  fetchPostsForMap,
  fetchGroupsForMap,
  formatBoundingBox,
  getCurrentTopics,
  getGroupsFilteredByTopics,
  getMembersFilteredByTopics,
  getSortedFilteredPostsForDrawer,
  getFilteredPostsForMap,
  storeClientFilterParams,
  updateState
} from './MapExplorer.store'

import MapDrawer from './MapDrawer'
import SavedSearches from './SavedSearches'

import classes from './MapExplorer.module.scss'
import 'mapbox-gl/dist/mapbox-gl.css'

const MAP_BASE_LAYERS = [
  { id: 'light-v11', label: 'Basic' },
  { id: 'streets-v12', label: 'Streets' },
  { id: 'satellite-v9', label: 'Satellite' },
  { id: 'satellite-streets-v12', label: 'Satellite + Streets' }
]

function presentMember (person, groupId) {
  return {
    ...pick(['id', 'name', 'avatarUrl', 'groupRoles', 'tagline', 'skills'], person.ref),
    type: 'member',
    skills: person.skills.toModelArray(),
    locationObject: person.locationObject?.ref || (person.ref?.locationObject?.center ? person.ref.locationObject : null),
    group: person.memberships.first()
      ? person.memberships.first().group.name
      : null
  }
}

function presentGroup (group) {
  return {
    ...group.ref,
    locationObject: group.locationObject?.ref || (group.ref?.locationObject?.center ? group.ref.locationObject : null)
  }
}

/**
 * The group whose map we are viewing belongs in the drawer even when its
 * location has not hydrated or Mapbox has not emitted a bounding box yet.
 */
function withCurrentGroup (groups, group) {
  if (!group) return groups
  const presented = presentGroup(group)
  if (!presented || groups.some(g => String(g.id) === String(presented.id))) return groups
  return groups.concat(presented)
}

/** Map coordinates from a Location relation or nested GraphQL locationObject. */
function getLocationCenter (entity) {
  if (!entity) return null
  if (entity.locationObject?.center) return entity.locationObject.center
  if (entity.locationObject?.ref?.center) return entity.locationObject.ref.center
  return entity.ref?.locationObject?.center || null
}

/** Location pin, or the center of the boundary when a group has no pin. */
function getGroupMapCenter (entity) {
  return getLocationCenter(entity) || shapeCenter(entity?.geoShape || entity?.ref?.geoShape)
}

/** True when a location center falls inside [west, south, east, north]. */
function centerWithinBounds (locationObject, boundingBox) {
  if (!boundingBox) return false
  const [west, south, east, north] = boundingBox
  const center = locationObject?.center
  if (!center) return false
  const lng = parseFloat(center.lng)
  const lat = parseFloat(center.lat)
  return lng >= west && lng <= east && lat >= south && lat <= north
}

function MapExplorer (props) {
  const { t } = useTranslation()
  const lucideIconsLoaded = useLucideIconsLoaded()
  const circularMarkerVersion = useCircularMarkerVersion()

  // First-visit tour of the map's floating controls, offered by invitation
  const mapTourStepList = useMemo(() => mapTourSteps(t), [t])
  const { invitation: mapTourInvitation } = useTour({
    id: MAP_TOUR_ID,
    steps: mapTourStepList,
    autoStart: true,
    inviteMessage: t('New to the map? Take a quick tour.')
  })
  const dispatch = useDispatch()
  const navigate = useNavigate()
  const location = useLocation()
  const routeParams = useRouteParams()
  const layoutFlags = useContext(LayoutFlagsContext)

  const mapRef = useRef(null)

  const context = useMemo(() => routeParams.context || props.context, [routeParams.context, props.context])
  const groupSlug = useEffectiveGroupSlug()
  const group = useSelector(state => getGroupForSlug(state, groupSlug))
  const groupId = group?.id
  const queryGroupSlugs = getQuerystringParam('group', location)
  // Scope child-group queries to the current group as soon as we have a slug.
  // Waiting for the group model left parentSlugs empty and loaded every nearby group.
  const groupSlugs = useMemo(() => {
    if (!groupSlug) return queryGroupSlugs
    return (queryGroupSlugs || []).concat(groupSlug)
  }, [groupSlug, queryGroupSlugs])

  const currentUser = useSelector(state => getMe(state, { location }))
  const defaultChildPostInclusion = currentUser?.settings?.streamChildPosts || 'yes'
  const childPostInclusion = useMemo(() => getQuerystringParam('c', location) || defaultChildPostInclusion, [location])

  const [hideDrawer, setHideDrawer] = useState(getQuerystringParam('hideDrawer', location) === 'true')
  const queryParams = useMemo(() => getQuerystringParam(['search', 'sortBy', 'hide', 'topics', 'group'], location), [location])

  const reduxState = useSelector(state => state.MapExplorer)
  const mapScopeKey = `${context}:${groupSlug || ''}`
  const scopedMapState = reduxState.mapScopeKey === mapScopeKey

  const totalBoundingBoxLoaded = useMemo(
    () => scopedMapState ? reduxState.totalBoundingBoxLoaded : null,
    [scopedMapState, reduxState.totalBoundingBoxLoaded]
  )

  // Selector keys omit boundingBox (not in queryResults whitelist). Keep those
  // params stable across pans so the same selector sees FETCH_POSTS_MAP appends.
  const mapPostsQueryParams = useMemo(() => ({
    childPostInclusion,
    context,
    slug: groupSlug,
    groupSlugs
  }), [childPostInclusion, context, groupSlug, groupSlugs])

  const fetchPostsParams = useMemo(() => ({
    ...mapPostsQueryParams,
    boundingBox: totalBoundingBoxLoaded
  }), [mapPostsQueryParams, totalBoundingBoxLoaded])

  const topicsFromPosts = useSelector(state => getCurrentTopics(state, fetchPostsParams))

  const filters = useMemo(() => {
    const filters = {
      ...reduxState.clientFilterParams,
      ...pick(['search', 'sortBy'], queryParams)
    }
    if (queryParams.hide) {
      // TODO: track groups and members separately from post types so we dont reload posts when we toggle groups or members
      filters.featureTypes = Object.keys(filters.featureTypes).reduce((types, type) => { types[type] = !queryParams.hide.includes(type); return types }, {})
    }
    if (queryParams.topics) {
      filters.topics = topicsFromPosts.filter(topic => queryParams.topics.includes(topic.id))
    }
    return filters
  }, [reduxState.clientFilterParams, queryParams.search, queryParams.sortBy, queryParams.hide, queryParams.topics])

  const fetchPostsForDrawerParams = useMemo(() => ({
    childPostInclusion,
    context,
    slug: groupSlug,
    groupSlugs,
    ...filters,
    topics: filters.topics.map(topic => topic.id),
    types: !isEmpty(filters.featureTypes) ? Object.keys(filters.featureTypes).filter(ft => filters.featureTypes[ft]) : null,
    currentBoundingBox: (scopedMapState && filters.currentBoundingBox) || totalBoundingBoxLoaded
  }), [childPostInclusion, context, groupSlug, groupSlugs, filters, scopedMapState, totalBoundingBoxLoaded])

  const mapGroupQueryParams = useMemo(() => ({
    context,
    parentSlugs: groupSlugs
  }), [context, groupSlugs])

  const fetchGroupParams = useMemo(() => ({
    boundingBox: totalBoundingBoxLoaded,
    ...mapGroupQueryParams
  }), [totalBoundingBoxLoaded, mapGroupQueryParams])

  const mapMemberQueryParams = useMemo(() => ({
    context,
    slug: groupSlug,
    sortBy: 'name'
  }), [context, groupSlug])

  const fetchMemberParams = useMemo(() => ({
    boundingBox: totalBoundingBoxLoaded,
    ...mapMemberQueryParams
  }), [totalBoundingBoxLoaded, mapMemberQueryParams])

  // Selectors are memoized per param set — recreating them inline on every
  // render defeated the memoization, so each render re-presented every post
  // and member and handed the map fresh array identities, cascading into full
  // recluster + GPU re-upload on every pan. Keep them stable.
  const membersSelector = useMemo(() => createSelector(
    (state) => getMembersFilteredByTopics(state, mapMemberQueryParams),
    (members) => members.map(m => presentMember(m, groupId))
  ), [mapMemberQueryParams, groupId])
  const members = useSelector(membersSelector)

  const postsForDrawerSelector = useMemo(() => createSelector(
    (state) => getSortedFilteredPostsForDrawer(state, fetchPostsForDrawerParams),
    (posts) => posts.map(p => presentPost(p, groupId))
  ), [fetchPostsForDrawerParams, groupId])
  const postsForDrawer = useSelector(postsForDrawerSelector)

  const postsForMapSelector = useMemo(() => createSelector(
    (state) => getFilteredPostsForMap(state, mapPostsQueryParams),
    (posts) => posts.map(p => presentPost(p, groupId))
  ), [mapPostsQueryParams, groupId])
  const postsForMap = useSelector(postsForMapSelector)

  const groupsSelector = useMemo(() => createSelector(
    (state) => getGroupsFilteredByTopics(state, mapGroupQueryParams),
    (groups) => groups.map(g => presentGroup(g))
  ), [mapGroupQueryParams])
  const groups = useSelector(groupsSelector)

  // Use browser location if center location is not otherwise provided
  const [browserLocation, setBrowserLocation] = useState(null)
  useEffect(() => {
    if (!centerParam &&
        !(scopedMapState && reduxState.centerLocation) &&
        !getGroupMapCenter(group) &&
        !getLocationCenter(currentUser)) {
      getBrowserPosition(({ lat, lng }) => {
        setBrowserLocation({ lat, lng })
        setViewport({
          ...viewport,
          zoom: 10,
          latitude: lat,
          longitude: lng
        })
      })
    }
  }, [])

  const groupCenter = getGroupMapCenter(group)
  const userCenter = getLocationCenter(currentUser)
  const centerParam = getQuerystringParam('center', location)
  const centerLocation = useMemo(() => {
    if (centerParam) {
      const decodedCenter = decodeURIComponent(centerParam).split(',')
      return { lat: parseFloat(decodedCenter[0]), lng: parseFloat(decodedCenter[1]) }
    }

    // Prefer a saved pan, then the group's pin or boundary center, so maps
    // aren't stuck on a previous scope's pan or the Africa fallback (35.44, 7.92).
    return (scopedMapState && reduxState.centerLocation) ||
      groupCenter ||
      userCenter ||
      browserLocation ||
      { lat: 35.442845, lng: 7.916598 }
  }, [centerParam, scopedMapState, reduxState.centerLocation, groupCenter, userCenter, browserLocation])

  const { setHeaderDetails } = useViewHeader()
  useEffect(() => {
    setHeaderDetails({
      title: t('Map'),
      icon: <MapIcon />,
      info: ''
    })
  }, [])

  const defaultZoom = useMemo(() => (centerLocation ? 10 : 2), [centerLocation])

  const zoomParam = getQuerystringParam('zoom', location)
  const zoom = useMemo(() => zoomParam ? parseFloat(zoomParam) : (scopedMapState && reduxState.zoom) || defaultZoom, [zoomParam, scopedMapState, reduxState.zoom, defaultZoom])

  const baseStyleParam = getQuerystringParam('style', location)
  const [baseLayerStyle, setBaseLayerStyle] = useState(baseStyleParam || reduxState.baseLayerStyle || currentUser?.settings?.mapBaseLayer || 'satellite-streets-v12')
  if (!MAP_BASE_LAYERS.find(o => o.id === baseLayerStyle)) {
    setBaseLayerStyle('satellite-streets-v12')
  }

  // Members can only be loaded for a single group
  const possibleFeatureTypes = useMemo(() => context === 'groups'
    ? ['discussion', 'request', 'offer', 'resource', 'project', 'task', 'proposal', 'event', 'member', 'group']
    : ['discussion', 'request', 'offer', 'resource', 'project', 'task', 'proposal', 'event', 'group'], [context])

  const groupPending = useSelector(state => state.pending[FETCH_FOR_GROUP])
  const pendingPostsMap = useSelector(state => state.pending[FETCH_POSTS_MAP])
  const pendingPostsDrawer = useSelector(state => state.pending[FETCH_POSTS_MAP_DRAWER])
  const selectedSearch = useSelector(state => state.SavedSearches.selectedSearch) // TODO: need this?

  const [currentBoundingBox, setCurrentBoundingBox] = useState(null)
  const [hoveredObject, setHoveredObject] = useState(null)
  const [isAddingItemToMap, setIsAddingItemToMap] = useState(false)
  const [pointerCoords, setPointerCoords] = useState([0, 0])
  const [otherLayers, setOtherLayers] = useState({})
  // const [selectedObject, setSelectedObject] = useState(null)
  const [showFeatureFilters, setShowFeatureFilters] = useState(false)
  const [showLayersSelector, setShowLayersSelector] = useState(false)
  const [showSavedSearches, setShowSavedSearches] = useState(false)

  const [viewport, setViewport] = useState({
    width: 800,
    height: 600,
    latitude: parseFloat(centerLocation.lat),
    longitude: parseFloat(centerLocation.lng),
    zoom,
    bearing: 0,
    pitch: 0
  })

  // Clicking the map to create goes straight into the post editor with the
  // clicked location prefilled (CreatePostModal reads lat/lng), no type chooser
  const goToCreatePostAtLocation = useCallback((lngLat) => {
    navigate(createPostModalUrl(location, { lat: lngLat.lat, lng: lngLat.lng }))
  }, [location, navigate])

  const updateUrlFromStore = useCallback((params, replace) => {
    const querystringParams = getQuerystringParam(['sortBy', 'search', 'hide', 'topics'], location)

    let newQueryParams = { ...pick(['search', 'sortBy'], params) }
    if (params.featureTypes) {
      newQueryParams.hide = Object.keys(params.featureTypes).filter(type => !params.featureTypes[type])
    }
    if (params.topics) {
      newQueryParams.topics = params.topics.map(topic => topic.id)
    }
    newQueryParams = pickBy((val, key) => {
      return !isEqual(val, querystringParams[key])
    }, newQueryParams)

    if (!isEmpty(newQueryParams)) {
      dispatch(changeQuerystringParams(location, newQueryParams, replace))
    }
  }, [dispatch, location])

  const changeChildPostInclusion = useCallback(childPostsBool => {
    dispatch(updateUserSettings({ settings: { streamChildPosts: childPostsBool } }))
    return dispatch(changeQuerystringParam(location, 'c', childPostsBool, 'yes'))
  }, [dispatch, location])

  const doFetchPostsForDrawer = useCallback((offset = 0, replace = true) => dispatch(fetchPostsForDrawer({ ...fetchPostsForDrawerParams, offset, replace })), [fetchPostsForDrawerParams])
  const doFetchSavedSearches = useCallback(() => dispatch(fetchSavedSearches(currentUser.id)), [currentUser?.id])
  const handleDeleteSearch = useCallback((searchId) => dispatch(deleteSearch(searchId)), [])

  const handleSaveSearch = useCallback((name) => {
    const { featureTypes, search: searchText, topics } = filters

    const postTypes = Object.keys(featureTypes).reduce((selected, type) => {
      if (featureTypes[type]) selected.push(type)
      return selected
    }, [])

    const topicIds = topics.map(topic => topic.id)

    const boundingBox = [
      { lat: currentBoundingBox[1], lng: currentBoundingBox[0] },
      { lat: currentBoundingBox[3], lng: currentBoundingBox[2] }
    ]

    const attributes = { boundingBox, groupSlug, context, name, postTypes, searchText, topicIds, userId: currentUser.id }

    dispatch(saveSearch(attributes))
  }, [context, currentBoundingBox, currentUser?.id, dispatch, filters, groupSlug])

  const showDetails = useCallback((postId) => navigate(postUrl(postId, { ...routeParams, view: 'map' }, getQuerystringParam(['hideDrawer', 't', 'group'], location))), [navigate, routeParams, location])

  const showGroupDetails = useCallback((groupSlug) => navigate(groupDetailUrl(groupSlug, { ...routeParams, view: 'map' }, getQuerystringParam(['hideDrawer', 't', 'group'], location))), [navigate, routeParams, location])

  const showSpace = useCallback((space) => {
    const parentSlug = space.parentSlug || (space.parentId === group?.id ? groupSlug : null)
    if (!parentSlug || !space.slug) return
    navigate(spaceHomeUrl(parentSlug, space))
  }, [group?.id, groupSlug, navigate])

  const gotoMember = useCallback((memberId) => navigate(personUrl(memberId, groupSlug)), [dispatch, groupSlug, navigate])

  const toggleDrawer = useCallback(() => {
    dispatch(changeQuerystringParam(location, 'hideDrawer', !hideDrawer))
    setHideDrawer(!hideDrawer)
    setTimeout(() => {
      mapRef.current.resize()
    }, 100)
  }, [dispatch, hideDrawer, location])

  const doStoreClientFilterParams = useCallback(params => {
    return dispatch(storeClientFilterParams(params)).then(() => {
      updateUrlFromStore(params, true)
    })
  }, [dispatch, updateUrlFromStore])

  const updateBaseLayerStyle = useCallback((style) => {
    if (currentUser) {
      dispatch(updateUserSettings({ settings: { mapBaseLayer: style } }))
    }
    dispatch(changeQuerystringParams(location, { style }, true))
    setBaseLayerStyle(style)
  }, [dispatch, currentUser, location])

  const updateBoundingBox = useCallback(bbox => dispatch(updateState({ totalBoundingBoxLoaded: bbox, mapScopeKey })), [dispatch, mapScopeKey])

  // Ask for pins as soon as the center is known. Waiting for the map's load event left the pin
  // query unsent whenever the Mapbox style had not loaded yet. Without a center in the URL,
  // wait for the group so the box isn't the Africa fallback.
  useEffect(() => {
    if (totalBoundingBoxLoaded || !centerLocation) return
    if (!centerParam && groupPending) return
    const lat = parseFloat(centerLocation.lat)
    const lng = parseFloat(centerLocation.lng)
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(zoom)) return
    updateBoundingBox(approximateBoundingBox({ lat, lng, zoom }))
  }, [totalBoundingBoxLoaded, centerLocation, centerParam, groupPending, zoom, updateBoundingBox])

  const updateQueryParams = useCallback((params, replace) => updateUrlFromStore(params, replace), [updateUrlFromStore])

  const updateView = useCallback(({ centerLocation, zoom }) => {
    const newUrlParams = {
      zoom
    }
    newUrlParams.center = encodeURIComponent(centerLocation.lat + ',' + centerLocation.lng)
    dispatch(updateState({ centerLocation, zoom, mapScopeKey })).then(() => dispatch(changeQuerystringParams(location, newUrlParams, true)))
  }, [dispatch, location, mapScopeKey])

  const handleViewSavedSearch = useCallback((search) => {
    const { mapPath } = generateViewParams(search)
    dispatch(viewSavedSearch(search))
    dispatch(navigate(mapPath))
  }, [dispatch, navigate])

  const onMapLoad = (map) => {
    let bounds = map.target.getBounds()
    bounds = [bounds._sw.lng, bounds._sw.lat, bounds._ne.lng, bounds._ne.lat]
    updateBoundingBoxQuery(bounds)
  }

  const onMapHover = useCallback((info) => {
    setHoveredObject(info.objects || info.object)
    setPointerCoords([info.x, info.y])
  }, [setHoveredObject, setPointerCoords])

  const onMapClick = useCallback((info, e) => {
    if (info.objects) {
      const currentZoom = mapRef.current?.getZoom?.() ?? 0
      // On mobile, at high zoom levels (18-20), toggle drawer when clicking cluster
      if (isMobileDevice() && currentZoom >= 18 && currentZoom <= 20) {
        toggleDrawer()
      } else if (currentZoom >= 20 && hideDrawer) {
        setHideDrawer(false)
        setTimeout(() => {
          mapRef.current.resize()
        }, 100)
      } else {
        const features = featureCollection(info.objects.map(o => point([o.coordinates[0], o.coordinates[1]])))
        const c = center(features)
        const nextZoom = Math.max(currentZoom, info.expansionZoom)

        setViewport(v => ({
          ...v,
          longitude: c.geometry.coordinates[0],
          latitude: c.geometry.coordinates[1],
          zoom: nextZoom
        }))

        mapRef.current.flyTo({
          center: [c.geometry.coordinates[0], c.geometry.coordinates[1]],
          zoom: nextZoom,
          duration: 500,
          essential: true
        })
      }
    } else {
      // setSelectedObject(info.object)
      if (info.object.type === 'member') {
        gotoMember(info.object.id)
      } else if (info.object.type === 'space') {
        showSpace(info.object)
      } else if (info.object.type === 'group') {
        showGroupDetails(info.object.slug)
      } else {
        showDetails(info.object.id)
      }
    }
  }, [gotoMember, hideDrawer, showDetails, showGroupDetails, showSpace, toggleDrawer])

  const creatingPostRef = useRef(false)

  const onMapMouseDown = useCallback((e) => {
    // close all open menus or popups whenever the map is clicked
    setShowFeatureFilters(false)
    setShowLayersSelector(false)
    setShowSavedSearches(false)
    if (currentUser) {
      creatingPostRef.current = e.point
      setTimeout(() => {
        // Make sure the point is still the same as the one we clicked on
        if (creatingPostRef.current === e.point) {
          goToCreatePostAtLocation(e.lngLat)
        }
      }, isAddingItemToMap ? 0 : 1000)
    }
  }, [isAddingItemToMap, goToCreatePostAtLocation, currentUser])

  const onMapMouseUp = useCallback(() => {
    if (creatingPostRef.current) {
      creatingPostRef.current = false
      setIsAddingItemToMap(false)
    }
  }, [])

  const onDragStart = useCallback((e) => {
    // Stop the create popup from appearing when dragging
    creatingPostRef.current = false
  }, [])

  // Stable identity across pans: only changes when the fetched features do
  const clusterLayerData = useMemo(
    () => buildClusterLayerData({ posts: postsForMap, members }),
    [postsForMap, members]
  )

  // Filter drawer lists to the viewport. Pin layers get the full fetched set;
  // PostClusterLayer's getClusters(boundingBox) handles view filtering.
  const viewMembers = useMemo(() => (
    members.filter(member => centerWithinBounds(member.locationObject, currentBoundingBox))
  ), [members, currentBoundingBox])

  const viewPosts = useMemo(() => (
    postsForMap.filter(post => centerWithinBounds(post.locationObject, currentBoundingBox))
  ), [postsForMap, currentBoundingBox])

  const viewGroups = useMemo(() => {
    if (!currentBoundingBox) return withCurrentGroup([], group)
    return withCurrentGroup(groups.filter(mapGroup => {
      if (shapeIntersectsBox(mapGroup.geoShape, currentBoundingBox)) return true
      return centerWithinBounds(mapGroup.locationObject, currentBoundingBox)
    }), group)
      .map(mapGroup => {
        if (mapGroup.type === 'space' && !mapGroup.parentGroup?.slug && group && mapGroup.parentId === group.id) {
          return { ...mapGroup, parentGroup: { id: group.id, slug: group.slug || groupSlug } }
        }
        return mapGroup
      })
  }, [currentBoundingBox, groups, group, groupSlug])

  // Fresh layer descriptors each time source data or the viewport bbox changes.
  // Do not store deck.gl instances in React state — deck mutates them in place.
  const clusterLayer = useMemo(() => {
    if (!currentBoundingBox) return null
    return createIconLayerFromPostsAndMembers({
      data: clusterLayerData,
      onHover: onMapHover,
      onClick: onMapClick,
      boundingBox: currentBoundingBox
    })
  }, [clusterLayerData, currentBoundingBox, onMapHover, onMapClick])

  const groupIconLayer = useMemo(() => {
    if (!currentBoundingBox) return null
    return createIconLayerFromGroups({
      groups: viewGroups,
      onHover: onMapHover,
      onClick: onMapClick,
      boundingBox: currentBoundingBox,
      lucideIconsLoaded,
      circularMarkerVersion
    })
  }, [viewGroups, currentBoundingBox, onMapHover, onMapClick, lucideIconsLoaded, circularMarkerVersion])

  const polygonLayers = useMemo(() => {
    if (!currentBoundingBox || context === 'public') return []
    return createPolygonLayerFromGroups({
      groups: viewGroups,
      onHover: onMapHover,
      boundingBox: currentBoundingBox,
      t
    })
  }, [viewGroups, currentBoundingBox, onMapHover, context, t])

  const updateViewportWithBbox = useCallback((bbox, zoom = false) => {
    if (zoom) {
      setViewport({ ...locationObjectToViewport(viewport, { bbox }), zoom })
    } else {
      setViewport(locationObjectToViewport(viewport, { bbox }))
    }
  }, [viewport])

  const lastFittedScopeRef = useRef(null)
  const lastFittedGroupCenterRef = useRef(null)
  useEffect(() => {
    if (groupPending || !centerLocation) return
    const groupCenterKey = groupCenter ? `${groupCenter.lat},${groupCenter.lng}` : null
    const scopeChanged = lastFittedScopeRef.current !== mapScopeKey
    const groupCenterArrived = groupCenterKey && groupCenterKey !== lastFittedGroupCenterRef.current
    if (!scopeChanged && !groupCenterArrived) return
    lastFittedScopeRef.current = mapScopeKey
    lastFittedGroupCenterRef.current = groupCenterKey
    setViewport(v => ({
      ...v,
      latitude: parseFloat(centerLocation.lat),
      longitude: parseFloat(centerLocation.lng),
      zoom
    }))
  }, [groupPending, mapScopeKey, groupCenter, centerLocation, zoom])

  /* Lifecycle methods */
  useEffect(() => {
    if (isMobileDevice()) {
      setHideDrawer(true)
    }

    if (currentUser) {
      doFetchSavedSearches()
    }

    const missingInUrl = {}
    const missingInState = {}
    Object.keys(reduxState.clientFilterParams).forEach(key => {
      if (isEmpty(queryParams[key])) {
        missingInUrl[key] = filters[key]
      } else if (!isEqual(reduxState.clientFilterParams[key], filters[key])) {
        missingInState[key] = filters[key]
      }
    })
    if (!isEmpty(missingInUrl)) {
      updateQueryParams(missingInUrl, true)
    }
    if (!isEmpty(missingInState)) {
      doStoreClientFilterParams(missingInState)
    }
  }, [])

  useEffect(() => {
    if (totalBoundingBoxLoaded) {
      dispatch(fetchPostsForMap({ ...fetchPostsParams }))
    }
  }, [fetchPostsParams])

  useEffect(() => {
    if (totalBoundingBoxLoaded) {
      doFetchPostsForDrawer()
    }
  }, [fetchPostsForDrawerParams])

  useEffect(() => {
    if (totalBoundingBoxLoaded) {
      if (context === 'groups' && isEmpty(fetchGroupParams.parentSlugs)) return
      dispatch(fetchGroupsForMap({ ...fetchGroupParams }))
    }
  }, [fetchGroupParams])

  useEffect(() => {
    if (totalBoundingBoxLoaded) {
      dispatch(fetchMembers({ ...fetchMemberParams }))
    }
  }, [fetchMemberParams])

  useEffect(() => {
    if (selectedSearch) {
      const { boundingBox, featureTypes, searchText, topics } = generateViewParams(selectedSearch)
      // updateQueryParams({ boundingBox, featureTypes, search: searchText, topics })
      updateBoundingBoxQuery(boundingBox)
      doStoreClientFilterParams({ featureTypes, search: searchText, topics })
      updateViewportWithBbox(formatBoundingBox(boundingBox))
    }
  }, [selectedSearch])

  const handleLocationInputSelection = useCallback((value) => {
    if (value.mapboxId) {
      if (value.bbox) {
        // Calculate zoom based on bounding box size
        const westLng = value.bbox[0].lng
        const southLat = value.bbox[0].lat
        const eastLng = value.bbox[1].lng
        const northLat = value.bbox[1].lat
        const longitudeDelta = Math.abs(eastLng - westLng)
        const latitudeDelta = Math.abs(northLat - southLat)

        // Use the larger of the two deltas to determine zoom
        const maxDelta = Math.max(longitudeDelta, latitudeDelta)
        // log2(360 / delta) gives us a rough zoom level where 360 is the total longitude span
        const zoom = Math.min(Math.log2(360 / maxDelta), 20)

        updateViewportWithBbox(value.bbox, zoom)
      } else {
        setViewport({ ...viewport, latitude: value.center.lat, longitude: value.center.lng, zoom: 13 })
      }
    }
  }, [viewport])

  const updateBoundingBoxQuery = useCallback((newBoundingBox) => {
    let finalBbox
    if (totalBoundingBoxLoaded) {
      const curBbox = bboxPolygon(totalBoundingBoxLoaded)
      const newBbox = bboxPolygon(newBoundingBox)
      const fc = featureCollection([curBbox, newBbox])
      const combined = combine(fc)
      finalBbox = bbox(combined)
    } else {
      finalBbox = newBoundingBox
    }

    if (!isEqual(finalBbox, totalBoundingBoxLoaded)) {
      updateBoundingBox(finalBbox)
    }

    if (!isEqual(filters.currentBoundingBox, newBoundingBox)) {
      doStoreClientFilterParams({ currentBoundingBox: newBoundingBox })
    }

    setCurrentBoundingBox(newBoundingBox)
  }, [doStoreClientFilterParams, filters.currentBoundingBox, totalBoundingBoxLoaded, updateBoundingBox])

  // Keep a stable debounce: a new lodash debounce every render left trailing
  // calls holding stale clusterLayerData, which wiped pins after FETCH_POSTS_MAP.
  const updateBoundingBoxQueryRef = useRef(updateBoundingBoxQuery)
  updateBoundingBoxQueryRef.current = updateBoundingBoxQuery
  const updateViewRef = useRef(updateView)
  updateViewRef.current = updateView
  const centerLocationRef = useRef(centerLocation)
  centerLocationRef.current = centerLocation
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom

  const afterViewportUpdate = useMemo(() => debounce(() => {
    if (!mapRef.current) return
    let bounds = mapRef.current.getBounds()
    bounds = [bounds._sw.lng, bounds._sw.lat, bounds._ne.lng, bounds._ne.lat]
    updateBoundingBoxQueryRef.current(bounds)
    const newCenter = mapRef.current.getCenter()
    const newZoom = mapRef.current.getZoom()
    if (!isEqual(centerLocationRef.current, newCenter) || !isEqual(zoomRef.current, newZoom)) {
      updateViewRef.current({ centerLocation: newCenter, zoom: newZoom })
    }
    creatingPostRef.current = false
  }, 300), [])

  useEffect(() => () => afterViewportUpdate.cancel(), [afterViewportUpdate])

  const toggleFeatureType = useCallback((type, checked) => {
    const newFeatureTypes = { ...filters.featureTypes }
    newFeatureTypes[type] = checked
    doStoreClientFilterParams({ featureTypes: newFeatureTypes })
  }, [doStoreClientFilterParams, filters.featureTypes])

  const renderTooltip = useCallback(() => {
    if (hoveredObject) {
      let message
      let type
      if (Array.isArray(hoveredObject) && hoveredObject.length > 0) {
        const types = groupBy(hoveredObject, 'type')
        message = Object.keys(types).map(type => <p key={type}>{types[type].length} {type}{types[type].length === 1 ? '' : 's'}</p>)
        type = 'cluster'
      } else {
        message = hoveredObject.message
        type = hoveredObject.type
      }

      return (
        <div data-testid='map-hover-tip' className={cn(classes.postTip, classes[type])} style={{ left: pointerCoords[0] + 15, top: pointerCoords[1] }}>
          {message}
        </div>
      )
    }
    return ''
  }, [hoveredObject, pointerCoords])

  const toggleMapLayer = useCallback((layer) => {
    const newLayers = { ...otherLayers }
    if (otherLayers[layer]) {
      delete newLayers[layer]
    } else {
      switch (layer) {
        case 'native_territories':
          newLayers[layer] = true
          break
      }
    }
    setOtherLayers(newLayers)
  }, [otherLayers])

  const handleAddItemToMap = useCallback(() => {
    setIsAddingItemToMap(!isAddingItemToMap)
  }, [isAddingItemToMap])

  const toggleFeatureFilters = useCallback(() => {
    setShowFeatureFilters(!showFeatureFilters)
  }, [showFeatureFilters])

  const toggleLayersSelector = useCallback(() => {
    setShowLayersSelector(!showLayersSelector)
  }, [showLayersSelector])

  const toggleSavedSearches = useCallback(() => {
    setShowSavedSearches(!showSavedSearches)
  }, [showSavedSearches])

  const { hideNavLayout } = layoutFlags
  const withoutNav = isLegacyWebView() || hideNavLayout

  return (
    <div className={cn(classes.container, { [classes.noUser]: !currentUser, [classes.withoutNav]: withoutNav })}>
      <Helmet>
        <title>Map | {group ? `${group.name} | ` : context === 'public' ? 'Public | ' : `${t('All My Groups')} | `}Hylo</title>
      </Helmet>

      {/* isolate: the deck.gl overlay lives in a Mapbox control (z-index 2). Without a
          stacking context here that canvas paints over the map menus. */}
      <div className={cn('flex-1 h-full relative isolate', classes.mapZoomControls, { [classes.drawerOpen]: !hideDrawer })} data-testid='map-container'>
        {mapTourInvitation}
        <Map
          baseLayerStyle={baseLayerStyle}
          hyloLayers={[...polygonLayers, groupIconLayer, clusterLayer]}
          isAddingItemToMap={isAddingItemToMap}
          otherLayers={Object.keys(otherLayers)}
          ref={mapRef}
          onMouseDown={onMapMouseDown}
          onMouseUp={onMapMouseUp}
          onDragStart={onDragStart}
          onLoad={onMapLoad}
          afterViewportUpdate={afterViewportUpdate}
          setViewport={setViewport}
          viewport={viewport}
        />
        {renderTooltip()}
        {pendingPostsMap && <Loading className={classes.loading} />}
      </div>
      {/* Reopen control only — while the drawer is open, its own X is the
          single, easy-to-find way to close it (per the design) */}
      {hideDrawer && (
        <button
          data-tooltip-id='helpTip'
          data-tooltip-content={t('Open Drawer')}
          className={cn(
            'border-2 border-foreground/20 hover:border-foreground/50 hover:text-foreground rounded-md p-2 bg-background text-foreground transition-all scale-100 hover:scale-105 opacity-85 hover:opacity-100 flex items-center absolute top-5 gap-1 text-xs z-40 ',
            classes.toggleDrawerButton
          )}
          onClick={toggleDrawer}
          data-testid='drawer-toggle-button'
        >
          <Icon name='Hamburger' className={classes.openDrawer} />
        </button>
      )}
      {!hideDrawer && (
        <MapDrawer
          changeChildPostInclusion={changeChildPostInclusion}
          onClose={toggleDrawer}
          childPostInclusion={childPostInclusion}
          context={context}
          currentUser={currentUser}
          fetchPostsForDrawer={doFetchPostsForDrawer}
          filters={filters}
          group={group}
          groups={viewGroups}
          members={viewMembers}
          numFetchedPosts={postsForDrawer.length}
          numTotalPosts={viewPosts.length}
          onUpdateFilters={doStoreClientFilterParams}
          pendingPostsDrawer={pendingPostsDrawer}
          posts={postsForDrawer}
          queryParams={queryParams}
          routeParams={routeParams}
          topics={topicsFromPosts}
        />
      )}
      <div className='absolute top-5 left-[74px] w-80 max-w-[calc(100%-6rem)]'>
        <LocationInput saveLocationToDB={false} onChange={handleLocationInputSelection} className='bg-input rounded-md text-base h-9 text-foreground placeholder-foreground/40 w-full px-2 py-0 transition-all outline-none mb-0 border-2 border-foreground/20 hover:border-foreground/50 hover:text-foreground focus:border-focus hover:scale-105' />
      </div>
      <button className={cn('border-2 border-foreground/20 hover:border-foreground/50 hover:text-foreground rounded-md py-1.5 px-2 bg-background text-foreground transition-all scale-100 hover:scale-105 opacity-85 hover:opacity-100 flex items-center absolute bottom-2 sm:bottom-10 left-2 sm:left-5 gap-1 text-xs', classes.toggleFeatureFiltersButton, { [classes.open]: showFeatureFilters, [classes.withoutNav]: withoutNav })} data-tour='map-features' onClick={toggleFeatureFilters}>
        {t('Features:')} <strong>{possibleFeatureTypes.filter(featureType => filters.featureTypes[featureType]).length}/{possibleFeatureTypes.length}</strong>
      </button>

      {currentUser && (
        <>
          <button
            onClick={toggleSavedSearches}
            className={cn('border-2 border-foreground/20 hover:border-foreground/50 hover:text-foreground rounded-md w-9 h-9 bg-background text-foreground transition-all scale-100 hover:scale-105 opacity-85 hover:opacity-100 flex items-center justify-center absolute top-5 text-base left-5', { 'border-selected/50 text-selected': showSavedSearches })}
            data-tour='map-saved-searches'
          >
            <Heart className='w-5 h-5' />
          </button>
          {showSavedSearches && (
            <SavedSearches
              deleteSearch={handleDeleteSearch}
              filters={filters}
              saveSearch={handleSaveSearch}
              searches={reduxState.searches}
              toggle={toggleSavedSearches}
              viewSavedSearch={handleViewSavedSearch}
            />
          )}
        </>
      )}

      <div className={cn('absolute bottom-[80px] left-5 z-10 hidden bg-background rounded-md p-2 drop-shadow-md flex-col', { flex: showFeatureFilters, [classes.withoutNav]: withoutNav })}>
        <h3 className='text-sm font-medium mb-2 text-foreground/80'>{t('What do you want to see on the map?')}</h3>
        {possibleFeatureTypes.map(featureType => {
          const color = FEATURE_TYPES[featureType].primaryColor
          return (
            <div
              key={featureType}
              className={classes.featureTypeSwitch}
            >
              <SwitchStyled
                backgroundColor={`rgba(${color[0]}, ${color[1]}, ${color[2]}, ${color[3] / 255})`}
                name={featureType}
                checked={filters.featureTypes[featureType]}
                onChange={(checked, name) => toggleFeatureType(name, !checked)}
              />
              <span>
                {featureType === 'group'
                  ? t('Related Groups & Spaces')
                  : featureType.charAt(0).toUpperCase() + featureType.slice(1) + 's'}
              </span>
            </div>
          )
        })}
      </div>

      <button
        data-tooltip-id='helpTip'
        data-tooltip-content={showLayersSelector ? null : t('Change Map Layers')}
        onClick={toggleLayersSelector}
        className={cn(
          'border-2 border-foreground/20 hover:border-foreground/50 hover:text-foreground rounded-md p-2 bg-background text-foreground transition-all scale-100 hover:scale-105 opacity-85 hover:opacity-100 flex items-center absolute bottom-[80px] right-5 gap-1 text-xs',
          classes.drawerAdjacentButton,
          {
            [classes.open]: showLayersSelector,
            [classes.withoutNav]: withoutNav,
            [classes.drawerOpen]: !hideDrawer
          })}
        data-testid='layers-selector-button'
      >
        <Layers className='w-4 h-4' />
      </button>
      <div className={cn(
        'absolute bottom-[120px] z-10 w-[200px] right-5 hidden bg-background rounded-md p-2 drop-shadow-md flex-col',
        classes.drawerAdjacentButton,
        {
          flex: showLayersSelector,
          [classes.withoutNav]: withoutNav,
          [classes.drawerOpen]: !hideDrawer
        })}
      >
        <div className='flex flex-col pb-2 border-b-2 border-foreground/20 mb-2'>
          <span className='text-sm font-medium text-foreground-muted'>{t('Base Layer')}</span>
          <Dropdown
            id='map-explorer-base-layer-dropdown'
            className={classes.layersDropdown}
            menuAbove
            toggleChildren={(
              <span className={classes.layersDropdownLabel}>
                {t(MAP_BASE_LAYERS.find(o => o.id === baseLayerStyle)?.label || '')}
                <Icon name='ArrowDown' />
              </span>
            )}
            items={MAP_BASE_LAYERS.map(({ id, label }) => ({
              label: t(label),
              onClick: () => updateBaseLayerStyle(id)
            }))}
          />
        </div>

        <div>
          <span className='text-sm gap-1 font-medium mb-2 text-foreground-muted'>{t('Other Layers')}</span>
          <div className='flex flex-row gap-1'>
            <SwitchStyled
              backgroundColor='rgb(0, 163, 227)'
              name={t('Native Territories')}
              checked={!!otherLayers.native_territories}
              onChange={(checked, name) => toggleMapLayer('native_territories')}
            />
            <span className={classes.layerLabel}>
              {t('Native Territories')}
            </span>
            <a href='https://native-land.ca' target='__blank'>
              <Icon name='Info' tooltipContent='Credit to native-land.ca' tooltipId='helpTipTwo' />
            </a>
          </div>
        </div>
      </div>

      {currentUser && (
        <div
          className={cn(
            'absolute bottom-10 right-5 flex items-center gap-2',
            classes.drawerAdjacentButton,
            { [classes.drawerOpen]: !hideDrawer }
          )}
        >
          {/* Placement-mode hint, so the armed + isn't a silent state */}
          {isAddingItemToMap && (
            <span className='rounded-full bg-background border-2 border-foreground/20 px-3 py-1 text-xs font-semibold text-foreground shadow-md whitespace-nowrap'>
              {t('Press where you want to create')}
            </span>
          )}
          <button
            data-tooltip-id='helpTip'
            data-tooltip-content='Add item to map'
            className={cn(
              'border-2 rounded-md p-2 bg-background transition-all flex items-center gap-1 text-xs',
              isAddingItemToMap
                ? 'border-selected bg-selected/20 text-foreground scale-90 translate-y-px shadow-inner opacity-100'
                : 'border-foreground/20 hover:border-foreground/50 hover:text-foreground text-foreground scale-100 hover:scale-105 opacity-85 hover:opacity-100',
              { [classes.active]: isAddingItemToMap }
            )}
            onClick={handleAddItemToMap}
          >
            <Icon name='Plus' className={cn({ [classes.openDrawer]: !hideDrawer, [classes.closeDrawer]: hideDrawer })} />
          </button>
        </div>
      )}
      <Tooltip
        delay={550}
        id='helpTip'
        position='left'
      />
      <Tooltip
        delay={550}
        id='helpTipTwo'
        position='bottom'
        className={classes.helpTipTwo}
      />

    </div>
  )
}

export default MapExplorer
