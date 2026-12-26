/* eslint-env jest */
import React from 'react'
import { useLocation, useParams } from 'react-router-dom'
import { act, render, screen, AllTheProviders } from 'util/testing/reactTestingLibraryExtended'
import userEvent from '@testing-library/user-event'
import orm from 'store/models'
import ChatEditor from './ChatEditor'

let pickerHandlers = null

jest.mock('client/websockets', () => ({
  sendIsTypingGroup: jest.fn()
}))

jest.mock('client/filestack', () => ({
  filestackPicker: (handlers) => {
    pickerHandlers = handlers
    return {
      open: () => {
        handlers.onFileSelected?.()
      }
    }
  },
  attachmentFromUpload: (attachment) => attachment,
  uploadedFileToAttachment: (file) => file
}))

jest.mock('hooks/useDraft', () => {
  const actual = jest.requireActual('hooks/useDraft')
  return {
    __esModule: true,
    ...actual,
    default: () => ({
      loadedData: null,
      isLoaded: true,
      saveDraft: jest.fn(),
      cancelPendingSave: jest.fn(),
      clearDraft: jest.fn(() => Promise.resolve())
    })
  }
})

jest.mock('components/HyloEditor', () => {
  const React = require('react')
  const MockHyloEditor = React.forwardRef(({ contentHTML, onUpdate, readOnly, placeholder }, ref) => {
    const [value, setValue] = React.useState(contentHTML || '')
    const valueRef = React.useRef(value)
    valueRef.current = value

    React.useImperativeHandle(ref, () => ({
      blur: () => {},
      clearContent: () => {},
      focus: () => {},
      getHTML: () => valueRef.current,
      getText: () => valueRef.current.replace(/<[^>]*>/g, ''),
      insertContent: () => {},
      isEmpty: () => valueRef.current.replace(/<[^>]*>/g, '').trim().length === 0,
      setContent: (content) => {
        const next = content || ''
        valueRef.current = next
        setValue(next)
      }
    }), [])

    return (
      <textarea
        data-testid='chat-editor-input'
        placeholder={placeholder}
        readOnly={!!readOnly}
        value={value}
        onChange={(event) => {
          valueRef.current = event.target.value
          setValue(event.target.value)
          onUpdate?.(event.target.value)
        }}
      />
    )
  })
  MockHyloEditor.displayName = 'MockHyloEditor'
  return { __esModule: true, default: MockHyloEditor }
})

function renderChatEditor () {
  const ormSession = orm.mutableSession(orm.getEmptyState())
  ormSession.Me.create({ id: '1', name: 'Tester' })
  ormSession.Group.create({ id: '1', name: 'Test Group', slug: 'test-group' })

  return render(<ChatEditor />, {
    wrapper: AllTheProviders({ orm: ormSession.state }, ['/groups/test-group/chat'])
  })
}

describe('ChatEditor', () => {
  beforeEach(() => {
    useParams.mockReturnValue({})
    useLocation.mockReturnValue({ pathname: '/groups/test-group/chat', search: '' })
  })

  afterEach(() => {
    useParams.mockReturnValue({})
    useLocation.mockReturnValue({ pathname: '', search: '' })
  })

  it('keeps composed text when an image upload starts and finishes', async () => {
    const user = userEvent.setup()
    renderChatEditor()

    const input = await screen.findByPlaceholderText('Chat with Test Group')
    await user.type(input, 'hello from chat')
    expect(input).toHaveValue('hello from chat')

    await user.click(screen.getByTestId('chat-attach-button'))
    await user.click(await screen.findByTestId('add-image-icon'))

    const duringUpload = screen.getByTestId('chat-editor-input')
    expect(duringUpload).toHaveValue('hello from chat')
    expect(duringUpload).toHaveAttribute('readonly')

    await act(async () => {
      pickerHandlers.onCancel()
    })

    const afterUpload = screen.getByTestId('chat-editor-input')
    expect(afterUpload).toHaveValue('hello from chat')
    expect(afterUpload).not.toHaveAttribute('readonly')
  })
})
