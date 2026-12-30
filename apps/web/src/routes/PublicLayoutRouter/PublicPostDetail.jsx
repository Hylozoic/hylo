import React, { useEffect, useState } from 'react'
import Div100vh from 'react-div-100vh'
import { useDispatch } from 'react-redux'
import { useNavigate, useParams, useLocation } from 'react-router-dom'
import { addQuerystringToPath } from '@hylo/navigation'
import { AnalyticsEvents } from '@hylo/shared'
import Loading from 'components/Loading'
import PostDetail from 'routes/PostDetail'
import checkIsPostPublic from 'store/actions/checkIsPostPublic'
import fetchPostTeaser from 'store/actions/fetchPostTeaser'
import getQuerystringParam from 'store/selectors/getQuerystringParam'
import trackAnalyticsEvent from 'store/actions/trackAnalyticsEvent'
import PrivatePostTeaser from './PrivatePostTeaser'
import PublicPageHeader from './PublicPageHeader'
import { DETAIL_COLUMN_ID } from 'util/scrolling'

// Without a teaser the visitor goes to the login page, so a failed query must not throw
async function loadTeaser (dispatch, postId) {
  try {
    const result = await dispatch(fetchPostTeaser(postId))
    return result?.payload?.data?.postTeaser
  } catch {
    return null
  }
}

// The private-post page must never sit at an address that says anything about a group. Email links
// carry the group's name (ctcn) and map links its slug (group), so only these params are kept.
const TEASER_PARAMS = ['commentId', 'ctt', 'cti']

function teaserPath (postId, location) {
  return addQuerystringToPath(`/post/${postId}`, getQuerystringParam(TEASER_PARAMS, location))
}

export default function PublicPostDetail (props) {
  const dispatch = useDispatch()
  const routeParams = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const [loading, setLoading] = useState(true)
  const [teaser, setTeaser] = useState(null)
  const postId = routeParams?.postId
  const postPath = location.pathname + location.search

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setLoading(true)
      setTeaser(null)

      const result = await dispatch(checkIsPostPublic(postId))
      if (cancelled) return
      const isPublicPost = result?.payload?.data?.post?.id
      // An email unfollow link needs a signed-in reader even when the post is public
      const unfollowRequested = getQuerystringParam('action', location) === 'unfollow'
      if (!isPublicPost || unfollowRequested) {
        dispatch(trackAnalyticsEvent(AnalyticsEvents.LOGIN_WALL_HIT, { kind: 'post' }))
        const postTeaser = unfollowRequested ? null : await loadTeaser(dispatch, postId)
        if (cancelled) return
        if (postTeaser?.exists) {
          navigate(teaserPath(postId, location), { replace: true })
          setTeaser(postTeaser)
        } else {
          navigate('/login?returnToUrl=' + encodeURIComponent(postPath), { replace: true })
        }
      }

      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [dispatch, postId])

  if (loading) {
    return <Loading />
  }

  if (teaser) {
    return <PrivatePostTeaser group={teaser.group} postPath={teaserPath(postId, location)} />
  }

  return (
    <Div100vh className='bg-background'>
      <PublicPageHeader />
      <div className='bg-midground w-full h-full overflow-y-auto'>
        <div className='w-full h-full max-w-[750px] mx-auto mt-4' id={DETAIL_COLUMN_ID}>
          <PostDetail {...props} />
        </div>
      </div>
    </Div100vh>
  )
}
