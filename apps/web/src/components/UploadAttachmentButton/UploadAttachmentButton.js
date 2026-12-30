import React, { useState } from 'react'
import PropTypes from 'prop-types'
import { useTranslation } from 'react-i18next'
import { useDispatch } from 'react-redux'
import { toast } from 'sonner'
import {
  attachmentFromUpload,
  uploadedFileToAttachment,
  filestackPicker
} from 'client/filestack'
import { ID_FOR_NEW, uploadTargetId } from 'components/AttachmentManager/AttachmentManager.store'
import Icon from 'components/Icon'
import useUploadLimit from 'hooks/useUploadLimit'
import uploadAttachment from 'store/actions/uploadAttachment'
import { cn } from 'util/index'
import { uploadErrorMessage } from 'util/uploadErrorMessage'

import classes from './UploadAttachmentButton.module.scss'

export default function UploadAttachmentButton ({
  type,
  id = ID_FOR_NEW,
  groupIds, // the groups the attachment is for: sets the size limit (Hylo Pro) and is sent with the upload
  attachmentType,
  onInitialUpload, // If set then we won't upload the file to the server, we'll call this instead
  onSuccess,
  onError = () => {},
  onLoadingChange,
  customRender,
  allowMultiple,
  disable,
  maxFiles = 1,
  // passed to customRender
  ...uploadButtonProps
}) {
  const [loading, setLoading] = useState(false)
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const maxSize = useUploadLimit(groupIds)

  const uploadFailed = error => {
    toast.error(uploadErrorMessage(error, t))
    return onError(error)
  }

  const uploadAttachmentComplete = (response, attachment) => {
    if (!response) {
      return uploadFailed(new Error('No response returned from uploader'))
    }
    if (response.error) return uploadFailed(response.payload)
    if (response.payload) return onSuccess(attachmentFromUpload(attachment, response.payload))
  }

  // Filestack callbacks

  const onFileUploadFinished = async fileUploaded => {
    const attachment = uploadedFileToAttachment({ ...fileUploaded, attachmentType })
    if (onInitialUpload) {
      // If set then we won't upload the file to the server, we'll call this instead
      onInitialUpload(attachment)
    } else {
      let uploadedAttachment
      try {
        uploadedAttachment = await dispatch(uploadAttachment(type, id, attachment, uploadTargetId(id), { groupIds }))
      } catch (error) {
        // The upload action rejects when /noo/upload responds with an error
        return uploadFailed(error)
      }
      return uploadAttachmentComplete(uploadedAttachment, attachment)
    }
  }

  const finishLoading = () => {
    setLoading(false)
    onLoadingChange?.(false)
  }

  const onUploadDone = async ({ filesUploaded = [], filesFailed = [] }) => {
    if (filesFailed.length > 0) uploadFailed(new Error('File upload failed'))
    try {
      for (const filestackFileObject of filesUploaded) {
        await onFileUploadFinished(filestackFileObject)
      }
    } finally {
      finishLoading()
    }
  }

  const onCancel = () => finishLoading()

  const onClick = () => {
    setLoading(true)
    filestackPicker({
      attachmentType,
      maxFiles: allowMultiple ? 10 : 1,
      maxSize,
      onFileSelected: () => {
        onLoadingChange?.(true)
      },
      onUploadDone,
      onCancel,
      t
    }).open()
  }

  const renderProps = {
    onClick: disable || loading
      ? () => {}
      : onClick,
    disable,
    loading,
    ...uploadButtonProps
  }

  if (customRender) return customRender(renderProps)

  return <UploadButton {...renderProps} />
}

UploadAttachmentButton.propTypes = {
  type: PropTypes.string.isRequired,
  id: PropTypes.string,
  groupIds: PropTypes.array,
  attachmentType: PropTypes.string, // for useFilestackLibrary
  onInitialUpload: PropTypes.func,
  onSuccess: PropTypes.func,
  onError: PropTypes.func,
  onLoadingChange: PropTypes.func,
  customRender: PropTypes.func,
  allowMultiple: PropTypes.bool,
  disable: PropTypes.bool,
  loading: PropTypes.bool
}

function UploadButton ({
  onClick,
  loading,
  className,
  iconName = 'AddImage',
  children
}) {
  const loadingIconName = loading ? 'Clock' : iconName

  return (
    <div onClick={onClick} className={cn(className, 'cursor-pointer')} data-testid='upload-attachment-button'>
      {children && children}
      {!children && <Icon name={loadingIconName} className={cn(classes.icon)} />}
    </div>
  )
}
