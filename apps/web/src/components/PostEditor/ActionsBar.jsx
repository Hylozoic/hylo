import isMobile from 'ismobilejs'
import { ImagePlus, MapPin, Megaphone, Paperclip, SendHorizontal } from 'lucide-react'
import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch } from 'react-redux'
import Button from 'components/Button'
import Tooltip from 'components/Tooltip'
import SendAnnouncementModal from 'components/SendAnnouncementModal'
import UploadAttachmentButton from 'components/UploadAttachmentButton'
import GroupAdminsCanEditToggle from './GroupAdminsCanEditToggle'
import { cn } from 'util/index'

// Each action is a 24x24 Lucide icon centred in a 32x32 box (matches EmojiInsertButton)
const actionBoxClasses = 'w-8 h-8 flex items-center justify-center shrink-0'
const actionIconClasses = 'w-6 h-6 cursor-pointer hover:text-[#0DC39F]'
const highlightIconClasses = 'text-[#0DC39F] cursor-default'
// On state of a toggle that stays clickable
const activeToggleIconClasses = 'text-[#0DC39F]'

export default function ActionsBar ({
  id,
  groupIds,
  addAttachment,
  announcementSelected,
  canMakeAnnouncement,
  isEditing,
  groupAdminsCanEdit,
  groupAdminsGroupName,
  groupCount,
  groups,
  invalidMessage,
  loading,
  submitting = false,
  myAdminGroups,
  setAnnouncementSelected,
  setShowLocation,
  doSave, // Pops up announcement modal first if announcement is selected
  onAttachmentAdded,
  onInvalidSubmit,
  save, // Does actual save
  setIsDirty,
  showAnnouncementModal,
  showGroupAdminsCanEdit,
  showLocation,
  showFiles,
  showImages,
  submitButtonLabel,
  toggleAnnouncementModal,
  toggleGroupAdminsCanEdit,
  type,
  valid
}) {
  const dispatch = useDispatch()
  const { t } = useTranslation()

  const handleAttachmentUploaded = (attachment) => {
    dispatch(addAttachment('post', id, attachment))
    setIsDirty(true)
    onAttachmentAdded?.()
  }

  // Why Post can't be used yet is shown inline once someone tries, since the
  // hover tooltip never appears on touch screens
  const [showInvalidMessage, setShowInvalidMessage] = useState(false)
  useEffect(() => {
    if (valid) setShowInvalidMessage(false)
  }, [valid])

  const handleSubmitClick = () => {
    if (!valid) {
      setShowInvalidMessage(true)
      onInvalidSubmit?.()
      return
    }
    doSave()
  }

  return (
    <div className='w-full flex flex-wrap justify-between'>
      <div className='flex items-center gap-2'>
        <UploadAttachmentButton
          type='post'
          id={id}
          groupIds={groupIds}
          attachmentType='image'
          onSuccess={handleAttachmentUploaded}
          allowMultiple
          disable={showImages}
          className={actionBoxClasses}
        >
          <ImagePlus
            className={cn(actionIconClasses, { [highlightIconClasses]: showImages })}
            data-testid='add-image-icon'
          />
        </UploadAttachmentButton>
        <UploadAttachmentButton
          type='post'
          id={id}
          groupIds={groupIds}
          attachmentType='file'
          onSuccess={handleAttachmentUploaded}
          allowMultiple
          disable={showFiles}
          className={actionBoxClasses}
        >
          <Paperclip
            className={cn(actionIconClasses, { [highlightIconClasses]: showFiles })}
            data-testid='add-file-icon'
          />
        </UploadAttachmentButton>
        {type !== 'chat' && !showLocation && (
          <span className={actionBoxClasses} data-tooltip-content={t('Add Location')} data-tooltip-id='location-tt' onClick={() => setShowLocation(true)}>
            <MapPin className={actionIconClasses} />
          </span>
        )}
        {canMakeAnnouncement && (
          <span className={actionBoxClasses} data-tooltip-content={t('Send Announcement')} data-tooltip-id='announcement-tt'>
            <Megaphone
              data-testid='announcement-icon'
              onClick={() => {
                setAnnouncementSelected(!announcementSelected)
                setIsDirty(true)
              }}
              className={cn(actionIconClasses, {
                [highlightIconClasses]: announcementSelected
              })}
            />
            <Tooltip
              effect='solid'
              delayShow={10}
              id='announcement-tt'
            />
          </span>
        )}
        {showGroupAdminsCanEdit && (
          <GroupAdminsCanEditToggle
            groupAdminsCanEdit={groupAdminsCanEdit}
            toggleGroupAdminsCanEdit={toggleGroupAdminsCanEdit}
            groupName={groupAdminsGroupName}
            className={actionBoxClasses}
            iconClassName={actionIconClasses}
            activeIconClassName={activeToggleIconClasses}
          />
        )}
        {showAnnouncementModal && (
          <SendAnnouncementModal
            closeModal={toggleAnnouncementModal}
            save={save}
            groupCount={groupCount}
            myAdminGroups={myAdminGroups}
            groups={groups}
          />
        )}
      </div>

      <div className='flex items-center gap-2'>
        {!isMobile.any && (
          <label className='text-xs italic text-foreground-muted'>
            {isEditing
              ? t(navigator.platform.includes('Mac') ? 'Option-Enter to save' : 'Alt-Enter to save')
              : t(navigator.platform.includes('Mac') ? 'Option-Enter to post' : 'Alt-Enter to post')}
          </label>
        )}
        <Button
          disabled={loading || submitting}
          ariaDisabled={!valid}
          onClick={handleSubmitClick}
          className='border-2 border-foreground/30 bg-foreground/30 px-2 py-1 rounded flex items-center'
          dataTipHtml={!valid ? invalidMessage : ''}
          dataFor='submit-tt'
          dataTestId='post-editor-submit'
          name={submitButtonLabel}
        >
          <SendHorizontal className={!valid || loading || submitting ? 'text-muted-foreground' : 'text-highlight'} size={18} style={{ display: 'inline' }} />
        </Button>

        <Tooltip
          delay={10}
          position='bottom'
          id='submit-tt'
        />
      </div>
      {showInvalidMessage && !valid && invalidMessage && (
        <div role='alert' className='basis-full text-right text-xs text-destructive pt-1' data-testid='post-editor-invalid-message'>
          {invalidMessage.split('<br />').map(message => <div key={message}>{message}</div>)}
        </div>
      )}
    </div>
  )
}
