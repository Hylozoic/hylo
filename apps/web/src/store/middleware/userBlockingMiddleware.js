import { BLOCK_USER, UNBLOCK_USER } from '../constants'
import checkLogin from 'store/actions/checkLogin'
import resetStore from '../actions/resetStore'

export default function userBlockingMiddleware (store) {
  return next => action => {
    if ((action.type === BLOCK_USER || action.type === UNBLOCK_USER) && !action.error) {
      store.dispatch(resetStore())
      // The reset also clears the known session, and RootRouter shows a loading screen
      // until it is checked again. The app then mounts afresh and loads its own data.
      store.dispatch(checkLogin()).catch(() => {}) // RootRouter shows a failed check
    }
    return next(action)
  }
}
