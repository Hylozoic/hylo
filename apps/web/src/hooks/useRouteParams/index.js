import { useMemo } from 'react'
import {
  useParams,
  useLocation
} from 'react-router-dom'
import queryString from 'query-string'

// Used to overcome React Router 6's inability to have named URL paramaters that are also validated
// This all feels super hacky, but it works for now
export default function useRouteParams () {
  const params = useParams()
  const location = useLocation()

  // Mix query params and path params into one object, query params take precedence
  return useMemo(() => {
    const pathParts = location.pathname.split('/')

    // if context is not set, then look for the first part of the url to set as the context
    if (!params.context) {
      const firstPart = pathParts[1]
      if (['groups', 'all', 'public', 'my', 'welcome', 'messages', 'search', 'management', 'developer'].includes(firstPart)) {
        params.context = firstPart
      } else if (['post'].includes(firstPart)) {
        // Special case of hylo.com/post/postId
        params.context = ''
        params.view = 'post'
        params.postId = pathParts[2]
      } else {
        params.context = 'all'
      }
    }

    // if view is not set, then set it
    if (!params.view) {
      // Standalone post URL (e.g. /groups/:slug/post/:postId) uses "post" as a path segment, not a stream view name
      if (params.context === 'groups' && pathParts[3] === 'spaces') {
        params.spaceSlug = pathParts[4]
        const spaceView = pathParts[5]
        if (!spaceView) {
          params.view = ''
        } else if (spaceView === 'custom' || spaceView === 'collection' || spaceView === 'page') {
          params.view = spaceView
          params.customViewId = pathParts[6]
          if (spaceView === 'page') params.viewId = pathParts[6]
        } else if (spaceView === 'members') {
          params.view = 'members'
          if (pathParts[6]) params.memberId = pathParts[6]
        } else if (spaceView === 'settings') {
          params.view = `settings/${pathParts[6]}`
        } else if (spaceView === 'post' && pathParts[6]) {
          params.view = 'post'
          params.postId = pathParts[6]
        } else {
          params.view = spaceView
        }
      } else if (params.context === 'groups') {
        const isGroupPostDetail = pathParts[3] === 'post' && pathParts[4] && /^\d+$/.test(pathParts[4])
        if (isGroupPostDetail) {
          params.view = 'post'
        } else if (!['create', 'post'].includes(pathParts[3])) {
          params.view = pathParts[3]
          if (pathParts[3] === 'page' && pathParts[4]) {
            params.viewId = pathParts[4]
            params.customViewId = pathParts[4]
          } else if ((pathParts[3] === 'custom' || pathParts[3] === 'collection') && pathParts[4]) {
            params.customViewId = pathParts[4]
          }
        } else {
          params.view = ''
        }
      } else {
        const isContextPostDetail = ['all', 'public', 'my'].includes(params.context) &&
          pathParts[2] === 'post' &&
          pathParts[3] &&
          /^\d+$/.test(pathParts[3])
        if (isContextPostDetail) {
          params.view = 'post'
        } else if (!['create', 'post'].includes(pathParts[2])) {
          params.view = pathParts[2]
        } else {
          params.view = ''
        }
      }
    }

    // Set groupSlug
    if (params.context === 'groups') {
      params.groupSlug = pathParts[2]
    }

    // Set memberId
    if (params.view === 'members') {
      if (params.spaceSlug) {
        params.memberId = pathParts[6]
      } else {
        params.memberId = params.context === 'groups' ? pathParts[4] : pathParts[3]
      }
    }

    // Set topicName for topic streams (/topics/:topicName). Chat is /chat with no topic segment.
    if (params.view === 'topic') {
      if (!params.spaceSlug) {
        params.topicName = pathParts[4]
      }
    }

    // Set fundingRoundId
    if (params.view === 'funding-rounds') {
      if (params.spaceSlug) {
        params.fundingRoundId = pathParts[6]
        params.tab = pathParts[7]
      } else {
        params.fundingRoundId = pathParts[4]
        params.tab = pathParts[5]
      }
    }

    // If I'm in the group settings then I want the view to include the specific settings tab
    if (params.view === 'settings') {
      params.view = `${params.view}/${pathParts[4]}`
    }

    // CreatePostModal is mounted outside route params, so pull postId from the path
    if (!params.postId) {
      const postIdMatch = location.pathname.match(/\/post\/(\d+)/)
      if (postIdMatch) params.postId = postIdMatch[1]
    }

    return {
      ...queryString.parse(location.search), // Convert string to object
      ...params
    }
  }, [params, location])
}
