import { useDispatch } from 'react-redux'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import reactAction from 'store/actions/reactOnEntity'
import removeAction from 'store/actions/removeReactOnEntity'

export default function useReactOnEntity () {
  const dispatch = useDispatch()
  const { t } = useTranslation()

  const reactOnEntity = ({ commentId, emojiFull, entityType, postId, groupIds }) => {
    // The orm reducer takes a refused reaction back; say so rather than let it silently vanish
    const showFailure = () => toast.error(t("Couldn't add your reaction. Please try again."))
    return Promise.resolve(dispatch(reactAction({ commentId, emojiFull, entityType, postId, groupIds })))
      .then(result => { if (result?.error) showFailure() })
      .catch(showFailure)
  }

  const removeReactOnEntity = ({ commentId, emojiFull, entityType, postId }) => {
    dispatch(removeAction({ commentId, emojiFull, entityType, postId }))
  }

  return { reactOnEntity, removeReactOnEntity }
}
