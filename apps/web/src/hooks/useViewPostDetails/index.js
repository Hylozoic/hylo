import { get } from 'lodash/fp'
import queryString from 'query-string'
import { useCallback } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import useRouteParams from 'hooks/useRouteParams'
import { CONTEXT_MY, VIEW_MENTIONS } from 'store/constants'
import { postUrl, primaryPostUrl } from '@hylo/navigation'

export default function useViewPostDetails () {
  const routeParams = useRouteParams()
  const location = useLocation()
  const querystringParams = queryString.parse(location.search)
  const navigate = useNavigate()

  // opts.focusComment rides navigation state, not the querystring — this hook
  // spreads current query params into future post URLs, so a param would
  // persist and re-trigger on later opens
  const viewPostDetails = useCallback((post, opts = {}) => {
    const postId = get('id', post) || post
    // A chat message in My Mentions opens in its chat room, highlighted among the messages around it.
    // The router moves a space's /groups/:spaceSlug URL under its parent group.
    const chatGroupSlug = get('type', post) === 'chat' && get('groups.0.slug', post)
    if (chatGroupSlug && routeParams.context === CONTEXT_MY && routeParams.view === VIEW_MENTIONS) {
      navigate(primaryPostUrl(post, { context: 'groups', groupSlug: chatGroupSlug }))
      return
    }
    navigate(postUrl(postId, routeParams, querystringParams), opts.focusComment ? { state: { focusComment: true } } : undefined)
  }, [routeParams, querystringParams])

  return viewPostDetails
}
