import PropTypes from 'prop-types'
import { useEffect } from 'react'
import { useSelector } from 'react-redux'
import { getSocket, socketUrl } from 'client/websockets'
import reportSocketSubscribeFailure from 'client/reportSocketSubscribeFailure'
import getMe from 'store/selectors/getMe'

export default function SocketSubscriber ({ id, type }) {
  const currentUserId = useSelector(getMe)?.id

  useEffect(() => {
    if (!['post', 'group', 'user'].includes(type)) {
      throw new Error(`unrecognized SocketSubscriber type "${type}"`)
    }

    // Subscribe endpoints need a session, so logged-out visitors to public
    // pages would only get "Unauthorized" back
    if (!id || !currentUserId) {
      return undefined
    }

    const socket = getSocket()
    if (!socket) return undefined

    const subscribe = (oldHandler) => {
      if (oldHandler) {
        socket.off('connect', oldHandler)
        socket.off('reconnect', oldHandler)
      }

      const newHandler = () => {
        const label = `SocketSubscriber(${type})`
        if (process.env.NODE_ENV === 'development') {
          console.log(`connecting ${label} ${id}...`)
        }
        socket.post(socketUrl(`/noo/${type}/${id}/subscribe`), (body, jwr) =>
          reportSocketSubscribeFailure(label, body, jwr))
      }

      // 'connect' fires on every successful connection, including reconnections
      // after a server restart — 'reconnect' alone never reached this socket, so
      // rooms silently stayed unjoined until a hard refresh. Subscribing twice is
      // harmless: joins are idempotent server-side.
      socket.on('connect', newHandler)
      socket.on('reconnect', newHandler)
      newHandler()

      return newHandler
    }

    const unsubscribe = (oldHandler) => {
      const s = getSocket()
      s.off('connect', oldHandler)
      s.off('reconnect', oldHandler)
      s.post(socketUrl(`/noo/${type}/${id}/unsubscribe`))
    }

    const reconnectHandler = subscribe()

    // Waking the tab re-posts the (idempotent) subscribe: the server answers
    // with a fresh roster, reconciling any presence events missed while asleep
    const handleVisible = () => {
      if (document.visibilityState === 'visible') reconnectHandler()
    }
    document.addEventListener('visibilitychange', handleVisible)

    return () => {
      document.removeEventListener('visibilitychange', handleVisible)
      unsubscribe(reconnectHandler)
    }
  }, [id, type, currentUserId])

  return null
}

SocketSubscriber.propTypes = {
  id: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  type: PropTypes.string.isRequired
}
