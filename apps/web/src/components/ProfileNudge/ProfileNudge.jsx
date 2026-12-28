import React, { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch, useSelector } from 'react-redux'
import { ImageUp, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import LocationInput from 'components/LocationInput'
import { ensureLocationIdIfCoordinate, fetchLocation as fetchLocationAction } from 'components/LocationInput/LocationInput.store'
import UploadAttachmentButton from 'components/UploadAttachmentButton'
import Button from 'components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from 'components/ui/dialog'
import updateUserSettings from 'store/actions/updateUserSettings'
import { UPLOAD_ATTACHMENT } from 'store/constants'
import getMe from 'store/selectors/getMe'
import { bgImageStyle } from 'util/index'
import isWebView from 'util/webView'
import {
  PROFILE_NUDGE_DISMISSED,
  PROFILE_NUDGE_DONE,
  PROFILE_NUDGE_PENDING,
  getHasOwnPost,
  isPlaceholderAvatar
} from './profileNudgeState'

// Lets the composer close first
const SHOW_DELAY_MS = 1000

// The photo picker and other overlays sit outside the dialog, and a stray click there
// must not count as an answer
const keepOpen = event => event.preventDefault()

/**
 * Asks once for a photo and a location, after the first post or chat message of someone who
 * skipped those welcome steps because they signed up with an invitation. Saving or closing
 * it is remembered in their user settings. Web only: the mobile app's web view never asks.
 */
export default function ProfileNudge () {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const currentUser = useSelector(getMe)
  const pending = currentUser?.settings?.profileNudge === PROFILE_NUDGE_PENDING && !isWebView()
  const hasOwnPost = useSelector(state => pending && getHasOwnPost(state, currentUser.id))
  const needsPhoto = isPlaceholderAvatar(currentUser?.avatarUrl)
  const needsLocation = !currentUser?.location
  const shouldAsk = pending && hasOwnPost && (needsPhoto || needsLocation)
  const uploading = useSelector(state => state.pending[UPLOAD_ATTACHMENT])

  const [open, setOpen] = useState(false)
  const [answered, setAnswered] = useState(false)
  const [avatarUrl, setAvatarUrl] = useState(null)
  const [location, setLocation] = useState({ text: '', id: null })

  useEffect(() => {
    if (!shouldAsk || answered) return
    const timer = setTimeout(() => setOpen(true), SHOW_DELAY_MS)
    return () => clearTimeout(timer)
  }, [shouldAsk, answered])

  // If this fails the ask stays pending on the server, and can come back after a reload
  const answer = useCallback(async changes => {
    setAnswered(true)
    setOpen(false)
    try {
      const result = await dispatch(updateUserSettings(changes))
      if (result?.error) throw result.payload
    } catch {
      toast.error(t('There was an error, please try again.'))
    }
  }, [dispatch, t])

  const dismiss = useCallback(() => answer({ settings: { profileNudge: PROFILE_NUDGE_DISMISSED } }), [answer])

  const save = useCallback(async () => {
    const changes = { settings: { profileNudge: PROFILE_NUDGE_DONE } }
    if (avatarUrl) changes.avatarUrl = avatarUrl
    if (location.text.trim()) {
      try {
        changes.locationId = await ensureLocationIdIfCoordinate({
          fetchLocation: loc => dispatch(fetchLocationAction(loc)),
          location: location.text,
          locationId: location.id
        })
        changes.location = location.text
      } catch {
        toast.error(t('There was an error, please try again.'))
        return
      }
    }
    return answer(changes)
  }, [answer, avatarUrl, dispatch, location, t])

  const handleOpenChange = useCallback(isOpen => { if (!isOpen) dismiss() }, [dismiss])
  const handleLocationChange = useCallback(loc => setLocation({ text: loc.fullText || '', id: loc.id }), [])
  const handlePhoto = useCallback(({ url }) => setAvatarUrl(url), [])

  if (!open || !currentUser) return null

  const canSave = !uploading && (!!avatarUrl || !!location.text.trim())

  return (
    // Not modal, as a modal dialog takes the focus back from the photo picker
    <Dialog modal={false} open onOpenChange={handleOpenChange}>
      <DialogContent
        overlayAsDiv
        className='max-w-md'
        data-testid='profile-nudge'
        onPointerDownOutside={keepOpen}
        onInteractOutside={keepOpen}
        onFocusOutside={keepOpen}
      >
        <DialogHeader>
          <DialogTitle>{t('Help people recognize you')}</DialogTitle>
          <DialogDescription>
            {t('Add a photo and where you live, so people in your groups know who they are talking with.')}
          </DialogDescription>
        </DialogHeader>
        <div className='flex flex-col items-center gap-6 py-2'>
          {needsPhoto && (
            <UploadAttachmentButton type='userAvatar' id={currentUser.id} onSuccess={handlePhoto}>
              <div className='relative w-28 h-28' role='button' aria-label={t('Upload a profile image')}>
                <div className='w-full h-full rounded-full bg-center bg-cover' style={bgImageStyle(avatarUrl || currentUser.avatarUrl)} />
                <span className='absolute bottom-0 right-0 flex items-center justify-center w-9 h-9 rounded-full bg-selected text-foreground shadow-md border-2 border-card'>
                  {uploading ? <Loader2 className='w-5 h-5 animate-spin' /> : <ImageUp className='w-5 h-5' />}
                </span>
              </div>
            </UploadAttachmentButton>
          )}
          {needsLocation && (
            <LocationInput
              saveLocationToDB
              location=''
              locationObject={null}
              onChange={handleLocationChange}
              placeholder={t('Where do you call home?')}
            />
          )}
        </div>
        <DialogFooter className='gap-2'>
          <Button variant='outline' className='justify-center' onClick={dismiss} data-testid='profile-nudge-not-now'>{t('Not now')}</Button>
          <Button variant='highVisibility' onClick={save} disabled={!canSave} data-testid='profile-nudge-save'>{t('Save')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
