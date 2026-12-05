import React from 'react'
import { PRO_PLUS_UPLOAD_LIMIT_BYTES, PRO_UPLOAD_LIMIT_BYTES } from '@hylo/shared'
import { toast } from 'sonner'
import { filestackPicker } from 'client/filestack'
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
  filestackPicker: jest.fn(() => ({ open: jest.fn() }))
}))

function stateWithGroups () {
  const session = orm.mutableSession(orm.getEmptyState())
  session.Group.create({ id: '1', name: 'Pro', proFeatures: { largerUploads: true } })
  session.Group.create({ id: '2', name: 'Free', proFeatures: { largerUploads: false } })
  session.Group.create({ id: '3', name: 'Pro Plus', proFeatures: { largerUploads: true, higherUploadLimits: true } })
  return { orm: session.state }
}

const renderButton = props => render(
  <UploadAttachmentButton type='post' id='new' attachmentType='file' onSuccess={() => {}} {...props} />,
  {},
  AllTheProviders(stateWithGroups())
)

describe('UploadAttachmentButton', () => {
  beforeEach(() => {
    filestackPicker.mockClear()
    mockDispatch.mockReset()
    toast.error.mockClear()
  })

  describe('upload limit', () => {
    it('opens the picker with the free limit for a group without Hylo Pro', () => {
      renderButton({ groupIds: ['2'] })
      fireEvent.click(screen.getByTestId('upload-attachment-button'))
      expect(filestackPicker).toHaveBeenCalledWith(expect.objectContaining({ attachmentType: 'file', maxSize: 52428800 }))
    })

    it('opens the picker with the Pro limit for a group with largerUploads', () => {
      renderButton({ groupIds: ['1'] })
      fireEvent.click(screen.getByTestId('upload-attachment-button'))
      expect(filestackPicker).toHaveBeenCalledWith(expect.objectContaining({ maxSize: PRO_UPLOAD_LIMIT_BYTES }))
    })

    it('opens the picker with the Pro Plus limit for a group with higherUploadLimits', () => {
      renderButton({ groupIds: ['3'] })
      fireEvent.click(screen.getByTestId('upload-attachment-button'))
      expect(filestackPicker).toHaveBeenCalledWith(expect.objectContaining({ maxSize: PRO_PLUS_UPLOAD_LIMIT_BYTES }))
    })

    it('uses the free limit with no groups (a direct message)', () => {
      renderButton()
      fireEvent.click(screen.getByTestId('upload-attachment-button'))
      expect(filestackPicker).toHaveBeenCalledWith(expect.objectContaining({ maxSize: 52428800 }))
    })
  })

  describe('upload errors', () => {
    // The picker "finishes" as soon as it opens, with one file picked by URL
    beforeEach(() => {
      filestackPicker.mockImplementation(({ onUploadDone }) => ({
        open: () => onUploadDone({
          filesUploaded: [{ url: 'https://cdn.filestackcontent.com/abc123', filename: 'report.pdf', mimetype: 'application/pdf' }]
        })
      }))
    })

    afterEach(() => {
      filestackPicker.mockImplementation(() => ({ open: jest.fn() }))
    })

    // What fetchJSON rejects with when /noo/upload doesn't return a 200
    function uploadError (status, body) {
      const error = new Error(body)
      error.response = { status, body }
      return error
    }

    function clickUpload (props = {}) {
      renderButton({ onSuccess: jest.fn(), ...props })
      fireEvent.click(screen.getByTestId('upload-attachment-button'))
    }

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

      clickUpload()

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Upload failed. Please try again.'))
    })

    it('shows a message when the upload action resolves with an error', async () => {
      const error = uploadError(422, JSON.stringify({ error: 'Download failed (404)', code: 'REMOTE_DOWNLOAD_FAILED' }))
      mockDispatch.mockResolvedValue({ error: true, payload: error })

      clickUpload()

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
        "We couldn't download that file. The site may not allow it. Try downloading it and uploading it directly."
      ))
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
