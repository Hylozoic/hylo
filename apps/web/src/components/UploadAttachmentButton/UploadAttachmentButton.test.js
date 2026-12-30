import React from 'react'
import { toast } from 'sonner'
import { PRO_PLUS_UPLOAD_LIMIT_BYTES, PRO_UPLOAD_LIMIT_BYTES } from '@hylo/shared'
import { filestackPicker } from 'client/filestack'
import { CHAT_ID_FOR_NEW } from 'components/AttachmentManager/AttachmentManager.store'
import orm from 'store/models'
import { AllTheProviders, fireEvent, render, screen, waitFor } from 'util/testing/reactTestingLibraryExtended'
import UploadAttachmentButton from './UploadAttachmentButton'

const mockDispatch = jest.fn()
jest.mock('react-redux', () => ({
  ...jest.requireActual('react-redux'),
  useDispatch: () => mockDispatch
}))

jest.mock('sonner', () => ({ toast: { error: jest.fn() } }))

jest.mock('client/filestack', () => ({
  ...jest.requireActual('client/filestack'),
  filestackPicker: jest.fn()
}))

// What fetchJSON rejects with when /noo/upload doesn't return a 200
function uploadError (status, body) {
  const error = new Error(body)
  error.response = { status, body }
  return error
}

function stateWithGroups () {
  const session = orm.mutableSession(orm.getEmptyState())
  session.Group.create({ id: '1', name: 'Pro', proFeatures: { largerUploads: true } })
  session.Group.create({ id: '2', name: 'Free', proFeatures: { largerUploads: false } })
  session.Group.create({ id: '3', name: 'Pro Plus', proFeatures: { largerUploads: true, higherUploadLimits: true } })
  return { orm: session.state }
}

function clickUpload (props = {}) {
  render(
    <UploadAttachmentButton type='post' id='new' attachmentType='file' onSuccess={jest.fn()} {...props} />,
    {},
    AllTheProviders(stateWithGroups())
  )
  fireEvent.click(screen.getByTestId('upload-attachment-button'))
}

describe('UploadAttachmentButton', () => {
  beforeEach(() => {
    mockDispatch.mockReset()
    toast.error.mockClear()
    filestackPicker.mockReset()
    filestackPicker.mockImplementation(() => ({ open: jest.fn() }))
  })

  describe('upload size limit', () => {
    it('opens the picker with the free limit for a group without Hylo Pro', () => {
      clickUpload({ groupIds: ['2'] })
      expect(filestackPicker).toHaveBeenCalledWith(expect.objectContaining({ attachmentType: 'file', maxSize: 52428800 }))
    })

    it('opens the picker with the Pro limit for a group with largerUploads', () => {
      clickUpload({ groupIds: ['1'] })
      expect(filestackPicker).toHaveBeenCalledWith(expect.objectContaining({ maxSize: PRO_UPLOAD_LIMIT_BYTES }))
    })

    it('opens the picker with the Pro Plus limit for a group with higherUploadLimits', () => {
      clickUpload({ groupIds: ['3'] })
      expect(filestackPicker).toHaveBeenCalledWith(expect.objectContaining({ maxSize: PRO_PLUS_UPLOAD_LIMIT_BYTES }))
    })

    it('uses the free limit with no groups (a direct message)', () => {
      clickUpload()
      expect(filestackPicker).toHaveBeenCalledWith(expect.objectContaining({ maxSize: 52428800 }))
    })
  })

  describe('after the picker finishes', () => {
    beforeEach(() => {
      // The picker "finishes" as soon as it opens, with one file picked by URL
      filestackPicker.mockImplementation(({ onUploadDone }) => ({
        open: () => onUploadDone({
          filesUploaded: [{ url: 'https://cdn.filestackcontent.com/abc123', filename: 'report.pdf', mimetype: 'application/pdf' }]
        })
      }))
    })

    it('sends the groups with the upload, so the server applies their limit', async () => {
      mockDispatch.mockResolvedValue({ payload: { url: 'https://s3/report.pdf', attachmentType: 'file' } })
      const onSuccess = jest.fn()

      clickUpload({ groupIds: ['1'], onSuccess })

      await waitFor(() => expect(onSuccess).toHaveBeenCalled())
      expect(mockDispatch.mock.calls[0][0].payload.api.params.groupIds).toEqual(['1'])
    })

    it('tells the user when the remote site refused the download', async () => {
      const error = uploadError(422, JSON.stringify({ error: 'Download failed (403)', code: 'REMOTE_DOWNLOAD_FAILED' }))
      mockDispatch.mockRejectedValue(error)
      const onError = jest.fn()

      clickUpload({ onError })

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
        "We couldn't download that file. The site may not allow it. Try downloading it and uploading it directly."
      ))
      expect(onError).toHaveBeenCalledWith(error)
    })

    it('shows a generic message for other upload failures', async () => {
      mockDispatch.mockRejectedValue(uploadError(500, ''))
      const onError = jest.fn()
      const onSuccess = jest.fn()

      clickUpload({ onError, onSuccess })

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Upload failed. Please try again.'))
      expect(onError).toHaveBeenCalled()
      expect(onSuccess).not.toHaveBeenCalled()
    })

    it('shows a message when the upload action resolves with an error', async () => {
      const error = uploadError(422, JSON.stringify({ error: 'Download failed (404)', code: 'REMOTE_DOWNLOAD_FAILED' }))
      mockDispatch.mockResolvedValue({ error: true, payload: error })

      clickUpload()

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
        "We couldn't download that file. The site may not allow it. Try downloading it and uploading it directly."
      ))
    })

    it('shows a message and calls onError when the picker reports failed files', async () => {
      filestackPicker.mockImplementation(({ onUploadDone }) => ({
        open: () => onUploadDone({ filesUploaded: [], filesFailed: [{ filename: 'report.pdf' }] })
      }))
      const onError = jest.fn()

      clickUpload({ onError })

      await waitFor(() => expect(onError).toHaveBeenCalled())
      expect(toast.error).toHaveBeenCalledWith('Upload failed. Please try again.')
    })

    it('uploads chat attachments as a new post while keeping the chat bucket id', async () => {
      mockDispatch.mockResolvedValue({ payload: { url: 'https://s3/report.pdf', attachmentType: 'file' } })
      const onSuccess = jest.fn()

      clickUpload({ id: CHAT_ID_FOR_NEW, groupIds: ['1'], onSuccess })

      await waitFor(() => expect(onSuccess).toHaveBeenCalled())
      const action = mockDispatch.mock.calls[0][0]
      expect(action.payload.api.params).toMatchObject({ id: 'new', groupIds: ['1'] })
      expect(action.meta.id).toEqual(CHAT_ID_FOR_NEW)
    })

    it('passes a successful upload to onSuccess without an error message', async () => {
      mockDispatch.mockResolvedValue({ payload: { url: 'https://s3/report.pdf', attachmentType: 'file' } })
      const onSuccess = jest.fn()

      clickUpload({ onSuccess })

      await waitFor(() => expect(onSuccess).toHaveBeenCalled())
      expect(onSuccess.mock.calls[0][0].url).toEqual('https://s3/report.pdf')
      expect(toast.error).not.toHaveBeenCalled()
    })
  })
})
