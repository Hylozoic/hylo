/* eslint-env jest */
import React from 'react'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { graphql, HttpResponse } from 'msw'
import { fireEvent } from '@testing-library/react'
import { render, screen, waitFor, act, AllTheProviders } from 'util/testing/reactTestingLibraryExtended'
import userEvent from '@testing-library/user-event'
import updatePost from 'store/actions/updatePost'
import orm from 'store/models'
import createPost from 'store/actions/createPost'
import PostEditor from './PostEditor'
import ActionsBar from './ActionsBar'

jest.mock('store/actions/createPost', () => {
  return jest.fn(() => {
    return {
      type: 'CREATE_POST_SUCCESS',
      payload: {}
    }
  })
})
jest.mock('store/actions/updatePost', () => {
  return jest.fn(() => {
    return {
      type: 'UPDATE_POST_SUCCESS',
      payload: {}
    }
  })
})

jest.mock('lodash/debounce', () => fn => {
  fn.cancel = jest.fn()
  return fn
})

jest.mock('sonner', () => ({
  toast: {
    error: jest.fn(() => 'toast-id'),
    dismiss: jest.fn()
  }
}))

jest.mock('store/actions/draftActions', () => ({
  ...jest.requireActual('store/actions/draftActions'),
  saveDraft: jest.fn(() => ({ type: 'TEST_SAVE_DRAFT' }))
}))

function testProviders ({ withLinkPreview, postType = 'discussion', title = 'Test Post', groups = [{ id: '1', name: 'Test Group' }], details, postAttrs: extraPostAttrs = {}, meAttrs = {}, extraGroups = [], people = [], eventInvitees = [], extraState = {}, linkGroup } = {}) {
  const ormSession = orm.mutableSession(orm.getEmptyState())
  ormSession.Me.create({ id: '1', ...meAttrs })
  ormSession.Group.create({ id: '1', name: 'Test Group', slug: 'test-group' })
  extraGroups.forEach(group => ormSession.Group.create(group))
  people.forEach(person => ormSession.Person.create(person))
  const postAttrs = { id: '1', title, type: postType, groups, topics: [{ name: 'design' }], ...(details ? { details } : {}), ...extraPostAttrs }
  if (linkGroup) postAttrs.groups = ['1']
  if (withLinkPreview) {
    ormSession.LinkPreview.create({
      id: 'lp1',
      title: 'Example Site',
      description: 'A description',
      url: 'https://example.com',
      imageUrl: 'https://example.com/img.png'
    })
    postAttrs.linkPreview = 'lp1'
    postAttrs.linkPreviewFeatured = false
  }
  const post = ormSession.Post.create(postAttrs)
  eventInvitees.forEach(invitee => {
    const person = ormSession.Person.create(invitee)
    ormSession.EventInvitation.create({ response: 'yes', person, event: post })
  })
  const reduxState = { orm: ormSession.state, ...extraState }

  return AllTheProviders(reduxState)
}

describe('PostEditor', () => {
  beforeEach(() => {
    mockGraphqlServer.use(
      graphql.query('FetchPost', () => {
        return HttpResponse.json({
          data: {
            post: null
          }
        })
      }),
      graphql.query('FetchTopics', () => {
        return HttpResponse.json({
          data: {
            topics: []
          }
        })
      }),
      graphql.query('FetchGroupChatRooms', () => {
        return HttpResponse.json({ data: { me: { memberships: [] } } })
      }),
      graphql.query('FetchAllMyGroupsSpaces', () => {
        return HttpResponse.json({ data: { me: { memberships: [] } } })
      }),
      graphql.query('FetchGroupSpaces', () => {
        return HttpResponse.json({ data: { group: { id: '1', spaces: { items: [] } } } })
      }),
      graphql.mutation('CreatePost', () => {
        return HttpResponse.json({
          data: {
            post: {
              id: '1',
              title: 'Test Post',
              groups: [{ id: '1', name: 'Test Group' }],
              topics: [{ name: 'design' }]
            }
          }
        })
      })
    )
  })

  const baseProps = {
    currentUser: { id: '1', avatarUrl: 'https://example.com/avatar.jpg' },
    groupOptions: [{ id: '1', name: 'Test Group' }],
    myAdminGroups: [],
    context: 'group',
    onClose: jest.fn()
  }

  const renderComponent = (props = {}, providerOptions) => {
    return render(
      <PostEditor {...baseProps} {...props} />,
      { wrapper: testProviders(providerOptions) }
    )
  }

  it('renders with min props', async () => {
    renderComponent()

    await waitFor(() => {
      expect(screen.getByText('Title')).toBeInTheDocument()
    })
  })

  describe('for a new post', () => {
    it('posts while another createPost is still pending', async () => {
      createPost.mockClear()
      render(
        <PostEditor {...baseProps} post={{ type: 'discussion', title: 'Hello', groups: [{ id: '1', name: 'Test Group' }] }} />,
        { wrapper: testProviders({ extraState: { pending: { CREATE_POST: true } } }) }
      )

      await userEvent.click(await screen.findByTestId('post-editor-submit'))
      await waitFor(() => expect(createPost).toHaveBeenCalled())
    })

    it('renders title field and description editor', async () => {
      const { container } = renderComponent({ initialPrompt: 'a test prompt' })
      await waitFor(() => {
        expect(screen.getByText('Title')).toBeInTheDocument()
        expect(container.querySelector('.hyloEditor')).toBeInTheDocument()
      })
    })

    it('says why it cannot post and focuses the title when the title is missing', async () => {
      jest.spyOn(require('react-router-dom'), 'useParams').mockReturnValue({ groupSlug: 'test-group' })
      const { container } = renderComponent({ autoFocus: false })
      const titleInput = await waitFor(() => {
        const input = container.querySelector('.PostEditorTitle input')
        expect(input).toBeInTheDocument()
        return input
      })

      fireEvent.click(screen.getByTestId('post-editor-submit'))

      expect(screen.getByRole('alert')).toHaveTextContent('Title is required')
      expect(titleInput).toHaveFocus()
    })

    it('restores attachments from a saved draft and saves changes to them', async () => {
      const { saveDraft } = require('store/actions/draftActions')
      saveDraft.mockClear()
      jest.spyOn(require('react-router-dom'), 'useParams').mockReturnValue({ groupSlug: 'test-group' })
      mockGraphqlServer.use(
        graphql.query('FetchDraft', ({ variables }) => HttpResponse.json({
          data: {
            draft: {
              id: 'draft-1',
              type: 'post',
              data: JSON.stringify({
                title: 'Draft with pictures',
                details: '',
                type: variables.postType,
                groups: ['1'],
                imageUrls: ['https://example.com/a.png', 'https://example.com/b.png'],
                fileUrls: []
              }),
              groupId: '1',
              topicId: null,
              postId: null,
              messageThreadId: null,
              postType: variables.postType,
              isEdit: false,
              navigateTo: '/',
              updatedAt: '2026-09-01T00:00:00.000Z',
              group: { id: '1', name: 'Test Group', slug: 'test-group' },
              post: null,
              messageThread: null
            }
          }
        }))
      )

      const { container } = renderComponent()
      await screen.findByDisplayValue('Draft with pictures')
      await screen.findByText('Images')
      expect(container.querySelectorAll('.image')).toHaveLength(2)

      fireEvent.click(container.querySelector('.image').parentElement.querySelector('.icon-Ex'))

      await waitFor(() => {
        const lastSave = saveDraft.mock.calls[saveDraft.mock.calls.length - 1]?.[0]
        expect(lastSave?.data).toContain('https://example.com/b.png')
        expect(lastSave?.data).not.toContain('https://example.com/a.png')
      }, { timeout: 4000 })
    }, 20000)
  })

  describe('the title', () => {
    it('takes up to 144 characters, for every post type', async () => {
      for (const type of ['discussion', 'event', 'task']) {
        const { unmount } = renderComponent({ post: { type, groups: [] } })
        expect(await screen.findByTestId('post-editor-title')).toHaveAttribute('maxLength', '144')
        unmount()
      }
    })

    it('says when the title reaches the limit', async () => {
      const user = userEvent.setup()
      renderComponent()
      const title = await screen.findByTestId('post-editor-title')
      await user.clear(title)
      await user.click(title)
      await user.paste('a'.repeat(143))
      expect(screen.queryByText(/Title limited to/)).not.toBeInTheDocument()
      await user.type(title, 'b')
      expect(title).toHaveValue('a'.repeat(143) + 'b')
      expect(screen.getByText('Title limited to 144 characters')).toBeInTheDocument()
    })
  })

  describe('for a new event', () => {
    it('renders correctly', async () => {
      renderComponent({ post: { type: 'event', groups: [] } })

      await waitFor(() => {
        expect(screen.getByText('Timeframe')).toBeInTheDocument()
        expect(screen.getByText('Venue')).toBeInTheDocument()
      })
    })
  })

  describe('for a new task', () => {
    it('does not ask for a donation link, project management link or budget', async () => {
      renderComponent({ post: { type: 'task', groups: [] } })

      expect(await screen.findByTestId('task-assignees-field')).toBeInTheDocument()
      expect(screen.queryByText('Donation Link')).not.toBeInTheDocument()
      expect(screen.queryByText('Project Management')).not.toBeInTheDocument()
      expect(screen.queryByText('Budget Total')).not.toBeInTheDocument()
    })
  })

  describe('a new task opened from a board column with text typed in its "Add task"', () => {
    const fromColumn = state => ({ pathname: '/', search: '?create=post&newPostType=task&newTaskStatusId=21', state })

    afterEach(() => {
      require('react-router-dom').useLocation.mockReturnValue({ pathname: '', search: '' })
    })

    it('starts with that text as the title', async () => {
      require('react-router-dom').useLocation.mockReturnValue(fromColumn({ newPostTitle: 'Water the roses' }))
      renderComponent()
      expect(await screen.findByTestId('post-editor-title')).toHaveValue('Water the roses')
      expect(screen.queryByText('Load saved draft')).not.toBeInTheDocument()
    })

    it('starts with an empty title when nothing was typed', async () => {
      require('react-router-dom').useLocation.mockReturnValue(fromColumn(undefined))
      renderComponent()
      expect(await screen.findByTestId('post-editor-title')).toHaveValue('')
    })

    const savedDraft = (data) => graphql.query('FetchDraft', ({ variables }) => HttpResponse.json({
      data: {
        draft: {
          id: 'd1',
          type: 'post',
          data: JSON.stringify({ details: '', type: 'task', groups: [], ...data }),
          groupId: variables.groupId || null,
          topicId: null,
          postId: null,
          messageThreadId: null,
          postType: variables.postType,
          isEdit: false,
          navigateTo: null,
          updatedAt: new Date().toISOString(),
          group: null
        }
      }
    }))

    it('loads a saved draft instead of the text, and says so, so the board can keep the text', async () => {
      mockGraphqlServer.use(savedDraft({ title: 'An older task' }))
      require('react-router-dom').useLocation.mockReturnValue(fromColumn({ newPostTitle: 'Water the roses' }))
      const onCarriedContentDeclined = jest.fn()
      renderComponent({ onCarriedContentDeclined })
      await waitFor(() => expect(screen.getByTestId('post-editor-title')).toHaveValue('An older task'))
      expect(onCarriedContentDeclined).toHaveBeenCalledTimes(1)
      expect(screen.queryByText('Load saved draft')).not.toBeInTheDocument()
    })

    it('does not mix the text into a saved draft that has no title', async () => {
      mockGraphqlServer.use(savedDraft({ title: '', details: '<p>Notes from before</p>' }))
      require('react-router-dom').useLocation.mockReturnValue(fromColumn({ newPostTitle: 'Water the roses' }))
      const onCarriedContentDeclined = jest.fn()
      renderComponent({ onCarriedContentDeclined })
      await waitFor(() => expect(onCarriedContentDeclined).toHaveBeenCalled())
      expect(screen.getByTestId('post-editor-title')).toHaveValue('')
    })

    it('uses the text, without saying anything, when there is no saved draft', async () => {
      require('react-router-dom').useLocation.mockReturnValue(fromColumn({ newPostTitle: 'Water the roses' }))
      const onCarriedContentDeclined = jest.fn()
      renderComponent({ onCarriedContentDeclined })
      expect(await screen.findByTestId('post-editor-title')).toHaveValue('Water the roses')
      await new Promise(resolve => setTimeout(resolve, 50))
      expect(onCarriedContentDeclined).not.toHaveBeenCalled()
    })

    it('starts the details with text too long for the title', async () => {
      require('react-router-dom').useLocation.mockReturnValue(fromColumn({ newPostTitle: 'Water the roses...', newPostDetails: '<p>...and the tulips</p>' }))
      renderComponent()
      expect(await screen.findByTestId('post-editor-title')).toHaveValue('Water the roses...')
      expect(await screen.findByText('...and the tulips')).toBeInTheDocument()
    })
  })

  describe('choosing a new task\'s column on each board', () => {
    const boards = {
      1: [{ id: '10', name: 'To do', category: 'todo', order: 0 }, { id: '11', name: 'Doing', category: 'active', order: 1 }],
      2: [{ id: '20', name: 'Backlog', category: 'todo', order: 0 }, { id: '21', name: 'This week', category: 'active', order: 1 }],
      3: []
    }
    const groups = [{ id: '1', name: 'Test Group' }, { id: '2', name: 'Kitchen' }, { id: '3', name: 'No board yet' }]

    beforeEach(() => {
      mockGraphqlServer.use(
        graphql.query('FetchExistingTaskStatuses', ({ variables }) =>
          HttpResponse.json({ data: { group: { id: variables.id, taskStatuses: boards[variables.id] || [] } } }))
      )
    })

    afterEach(() => {
      require('react-router-dom').useLocation.mockReturnValue({ pathname: '', search: '' })
    })

    it('offers a column for each group whose board has columns, and starts the task there', async () => {
      const ref = React.createRef()
      render(
        <PostEditor {...baseProps} ref={ref} post={{ type: 'task', title: 'Sow seeds', groups }} />,
        { wrapper: testProviders() }
      )
      await waitFor(() => expect(screen.getAllByTestId('task-column-select-row')).toHaveLength(2))
      expect(screen.queryByText('No board yet', { selector: '[data-testid="task-column-select-row"] *' })).not.toBeInTheDocument()

      createPost.mockClear()
      await act(async () => { ref.current.submit() })
      await waitFor(() => expect(createPost).toHaveBeenCalled())
      expect(createPost.mock.calls[0][0].taskPlacements).toEqual([
        { groupId: '1', taskStatusId: '10' },
        { groupId: '2', taskStatusId: '20' }
      ])
    })

    it('starts on the column the editor was opened from', async () => {
      require('react-router-dom').useLocation.mockReturnValue({ pathname: '/', search: '?create=post&newPostType=task&newTaskStatusId=21' })
      const ref = React.createRef()
      render(
        <PostEditor {...baseProps} ref={ref} post={{ type: 'task', title: 'Sow seeds', groups: groups.slice(0, 2) }} />,
        { wrapper: testProviders() }
      )
      await waitFor(() => expect(screen.getAllByTestId('task-column-select-row')).toHaveLength(2))
      await waitFor(() => expect(screen.getAllByRole('combobox').map(c => c.textContent)).toEqual(expect.arrayContaining(['To do', 'This week'])))

      createPost.mockClear()
      await act(async () => { ref.current.submit() })
      await waitFor(() => expect(createPost).toHaveBeenCalled())
      expect(createPost.mock.calls[0][0].taskPlacements).toEqual([
        { groupId: '1', taskStatusId: '10' },
        { groupId: '2', taskStatusId: '21' }
      ])
    })

    it('is not offered for other post types', async () => {
      renderComponent({ post: { type: 'discussion', title: 'Hello', groups } })
      await screen.findByText('Title')
      expect(screen.queryByTestId('task-column-select-row')).not.toBeInTheDocument()
    })

    it('is not offered when editing a task, whose columns the status menu changes', async () => {
      jest.spyOn(require('react-router-dom'), 'useParams').mockReturnValue({ groupSlug: 'test-group', postId: '1' })
      render(<PostEditor {...baseProps} editing />, { wrapper: testProviders({ postType: 'task', postAttrs: { groups: ['1'] } }) })
      await waitFor(() => expect(screen.getByDisplayValue('Test Post')).toBeInTheDocument())
      expect(screen.queryByTestId('task-column-select-row')).not.toBeInTheDocument()
    })
  })

  describe('duplicating a post', () => {
    afterEach(() => {
      require('react-router-dom').useLocation.mockReturnValue({ pathname: '', search: '' })
    })

    it('does not copy event invites from the original post', async () => {
      require('react-router-dom').useLocation.mockReturnValue({
        pathname: '/',
        search: '?fromPostId=1&create=post'
      })
      const ref = React.createRef()
      render(
        <PostEditor {...baseProps} ref={ref} />,
        {
          wrapper: testProviders({
            postType: 'event',
            title: 'Garden party',
            postAttrs: {
              groups: ['1'],
              startTime: '2030-05-01T10:00:00.000Z',
              endTime: '2030-05-01T12:00:00.000Z',
              timezone: 'UTC'
            },
            eventInvitees: [{ id: '42', name: 'Invited Person' }]
          })
        }
      )

      await waitFor(() => {
        expect(screen.getByDisplayValue('Copy of Garden party')).toBeInTheDocument()
      })
      expect(screen.queryByText('Invited Person')).not.toBeInTheDocument()

      createPost.mockClear()
      await act(async () => { ref.current.submit() })
      await waitFor(() => expect(createPost).toHaveBeenCalled())
      expect(createPost.mock.calls[0][0].eventInviteeIds).toEqual([])
    })
  })

  describe('editing a post', () => {
    const editProps = {
      editing: true,
      editPostId: '1',
      post: {
        id: '1',
        type: 'request',
        title: 'Test Title',
        groups: [{ id: '1', name: 'Test Group', slug: 'test-group' }],
        topics: [{ name: 'design' }]
      },
      showImagePreviews: true,
      ensureLocationIdIfCoordinate: jest.fn().mockResolvedValue('555'),
      setIsDirty: jest.fn()
    }

    it('loads post data into fields', async () => {
      jest.spyOn(require('react-router-dom'), 'useParams').mockReturnValue({ groupSlug: 'test-group', postId: '1' })
      renderComponent(editProps)
      await waitFor(() => {
        expect(screen.getByDisplayValue('Test Post')).toBeInTheDocument()
      })
    })

    it('shows the existing link preview', async () => {
      jest.spyOn(require('react-router-dom'), 'useParams').mockReturnValue({ groupSlug: 'test-group', postId: '1' })
      renderComponent(editProps, { withLinkPreview: true })
      await waitFor(() => {
        expect(screen.getByText('Example Site')).toBeInTheDocument()
        expect(screen.getByText('example.com')).toBeInTheDocument()
      })
    })

    it('keeps the post, re-enables draft saving and says why when saving fails, and Save retries', async () => {
      const updatePost = require('store/actions/updatePost')
      const { saveDraft } = require('store/actions/draftActions')
      const { toast } = require('sonner')
      toast.error.mockClear()
      updatePost.mockImplementationOnce(() => ({ type: 'TEST_UPDATE_POST_FAILED', payload: Promise.reject(new Error('offline')) }))
      jest.spyOn(require('react-router-dom'), 'useParams').mockReturnValue({ groupSlug: 'test-group', postId: '1' })
      const afterSave = jest.fn()
      const editorRef = React.createRef()

      render(
        <PostEditor {...baseProps} {...editProps} afterSave={afterSave} ref={editorRef} />,
        { wrapper: testProviders({ linkGroup: true }) }
      )
      await screen.findByDisplayValue('Test Post')

      await act(async () => { await editorRef.current.submit() })

      expect(await screen.findByTestId('post-editor-save-error')).toHaveTextContent('offline')
      expect(toast.error).not.toHaveBeenCalled()
      expect(afterSave).not.toHaveBeenCalled()
      expect(screen.getByDisplayValue('Test Post')).toBeInTheDocument()

      fireEvent.change(screen.getByDisplayValue('Test Post'), { target: { value: 'Test Post, edited' } })
      await waitFor(() => {
        expect(saveDraft).toHaveBeenCalledWith(expect.objectContaining({
          data: expect.stringContaining('Test Post, edited')
        }))
      }, { timeout: 4000 })

      await act(async () => { await editorRef.current.submit() })
      await waitFor(() => expect(afterSave).toHaveBeenCalled())
      expect(screen.queryByTestId('post-editor-save-error')).not.toBeInTheDocument()
      expect(updatePost).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Test Post, edited' }))
    }, 20000)

    it('reports a failure that arrives after the editor has closed without offering a retry, and keeps the draft', async () => {
      const updatePost = require('store/actions/updatePost')
      const { saveDraft } = require('store/actions/draftActions')
      const { toast } = require('sonner')
      toast.error.mockClear()
      saveDraft.mockClear()
      let rejectSave
      updatePost.mockImplementationOnce(() => ({
        type: 'TEST_UPDATE_POST',
        payload: new Promise((resolve, reject) => { rejectSave = reject })
      }))
      jest.spyOn(require('react-router-dom'), 'useParams').mockReturnValue({ groupSlug: 'test-group', postId: '1' })
      const editorRef = React.createRef()

      const { unmount } = render(
        <PostEditor {...baseProps} {...editProps} afterSave={jest.fn()} ref={editorRef} />,
        { wrapper: testProviders({ linkGroup: true }) }
      )
      await screen.findByDisplayValue('Test Post')
      await act(async () => { editorRef.current.submit() })
      await waitFor(() => expect(updatePost).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Test Post' })))

      unmount()
      await act(async () => { rejectSave(new Error('offline')) })

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Your changes couldn\'t be saved'))
      expect(toast.error.mock.calls[0]).toHaveLength(1)
      await waitFor(() => {
        expect(saveDraft).toHaveBeenCalledWith(expect.objectContaining({ data: expect.stringContaining('Test Post') }))
      }, { timeout: 4000 })
    }, 20000)
  })

  describe('when the server rejects a new post', () => {
    const newPostProps = {
      post: { type: 'discussion', title: 'Hello', groups: [{ id: '1', name: 'Test Group' }] }
    }
    const threeDestinations = [
      { id: '1', name: 'Test Group' },
      { id: '3', name: 'Other Group' },
      { id: '2', name: 'partnerships', type: 'space', parentId: '1' }
    ]

    // Run the real createPost action against an msw CreatePost response with these errors
    function rejectCreatePost (errors) {
      createPost.mockImplementationOnce(jest.requireActual('store/actions/createPost').default)
      mockGraphqlServer.use(
        graphql.mutation('CreatePost', () => HttpResponse.json({ data: null, errors }))
      )
    }

    // The backend's post-type rejection: structured data plus an English fallback message
    const postTypeRejection = (destinations, postType = 'discussion') => ({
      message: 'English fallback from the server',
      path: ['createPost'],
      extensions: { code: 'POST_TYPE_NOT_ACCEPTED', postType, destinations }
    })

    // useTranslation is mocked globally (t returns the key); use real i18next for these tests
    async function withRealTranslation (lng) {
      const i18next = require('i18next')
      const i18n = i18next.createInstance()
      await i18n.init({
        lng,
        fallbackLng: 'en',
        resources: {
          en: { translation: require('../../../public/locales/en.json') },
          de: { translation: require('../../../public/locales/de.json') }
        },
        keySeparator: false,
        nsSeparator: false,
        interpolation: { escapeValue: false }
      })
      return jest.spyOn(require('react-i18next'), 'useTranslation')
        .mockReturnValue({ t: i18n.t.bind(i18n), i18n })
    }

    async function submitAndGetBanner () {
      const submit = await screen.findByTestId('post-editor-submit')
      await waitFor(() => expect(submit).not.toBeDisabled())
      await userEvent.click(submit)
      return screen.findByTestId('post-editor-save-error')
    }

    let translationSpy
    afterEach(() => {
      if (translationSpy) translationSpy.mockRestore()
      translationSpy = null
    })

    it('builds the message from the error data, naming only the blocking space', async () => {
      translationSpy = await withRealTranslation('en-US')
      rejectCreatePost([postTypeRejection(['Test Group / partnerships'])])
      const afterSave = jest.fn()
      renderComponent({ post: { type: 'discussion', title: 'Hello', groups: threeDestinations }, afterSave })

      const banner = await submitAndGetBanner()
      expect(banner.textContent).toBe('Test Group / partnerships does not accept Discussion posts')
      expect(banner).not.toHaveTextContent('Other Group')
      expect(afterSave).not.toHaveBeenCalled()
    })

    it('joins two blockers and uses the plural verb', async () => {
      translationSpy = await withRealTranslation('en-US')
      rejectCreatePost([postTypeRejection(['Test Group / partnerships', 'Other Group'])])
      renderComponent({ post: { type: 'discussion', title: 'Hello', groups: threeDestinations } })

      const banner = await submitAndGetBanner()
      expect(banner.textContent).toBe('Test Group / partnerships and Other Group do not accept Discussion posts')
    })

    it("builds the message in the user's language", async () => {
      translationSpy = await withRealTranslation('de-DE')
      rejectCreatePost([postTypeRejection(['Test Group / partnerships', 'Other Group'])])
      renderComponent({ post: { type: 'discussion', title: 'Hello', groups: threeDestinations } })

      const banner = await submitAndGetBanner()
      expect(banner.textContent).toBe('Test Group / partnerships und Other Group akzeptieren keine Beiträge vom Typ „Diskussion“')
    })

    it("shows the server's message for other errors", async () => {
      rejectCreatePost([{ message: 'unable to post to all those groups', path: ['createPost'] }])
      renderComponent(newPostProps)

      const banner = await submitAndGetBanner()
      expect(banner.textContent).toBe('unable to post to all those groups')
    })

    it('shows a generic error when the action resolves with an error and no message', async () => {
      createPost.mockImplementationOnce(() => ({ type: 'CREATE_POST', error: true, payload: {} }))
      renderComponent(newPostProps)

      const banner = await submitAndGetBanner()
      expect(banner).toHaveTextContent('There was an error, please try again.')
    })
  })

  describe('removing times', () => {
    const timedPost = {
      startTime: '2030-05-01T10:00:00.000Z',
      endTime: '2030-05-01T12:00:00.000Z',
      timezone: 'UTC'
    }
    const renderTimedPost = (postType, props = {}, times = timedPost) => {
      jest.spyOn(require('react-router-dom'), 'useParams').mockReturnValue({ groupSlug: 'test-group', postId: '1' })
      return renderComponent({ editing: true, ...props }, { postType, postAttrs: { ...times, groups: ['1'] } })
    }

    beforeEach(() => {
      updatePost.mockClear()
    })

    it('removing the start time removes the end time too, and saves both as null', async () => {
      const ref = React.createRef()
      renderTimedPost('request', { ref })
      const user = userEvent.setup()

      await user.click(await screen.findByTestId('post-editor-clear-start-time'))

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.getByText('Select Start')).toBeInTheDocument()
      expect(screen.getByText('Select End')).toBeInTheDocument()
      expect(screen.queryByTestId('post-editor-clear-start-time')).not.toBeInTheDocument()
      expect(screen.queryByTestId('post-editor-clear-end-time')).not.toBeInTheDocument()

      await act(async () => { ref.current.submit() })
      await waitFor(() => expect(updatePost).toHaveBeenCalled())
      expect(updatePost.mock.calls[0][0]).toMatchObject({ id: '1', startTime: null, endTime: null })
    })

    it('can remove only the end time', async () => {
      const ref = React.createRef()
      renderTimedPost('project', { ref })
      const user = userEvent.setup()

      await user.click(await screen.findByTestId('post-editor-clear-end-time'))

      expect(screen.queryByText('Select Start')).not.toBeInTheDocument()
      expect(screen.getByText('Select End')).toBeInTheDocument()
      expect(screen.getByTestId('post-editor-clear-start-time')).toBeInTheDocument()
      expect(screen.queryByTestId('post-editor-clear-end-time')).not.toBeInTheDocument()

      await act(async () => { ref.current.submit() })
      await waitFor(() => expect(updatePost).toHaveBeenCalled())
      const saved = updatePost.mock.calls[0][0]
      expect(saved.startTime.toISOString()).toEqual('2030-05-01T10:00:00.000Z')
      expect(saved.endTime).toBeNull()
    })

    describe('of a proposal', () => {
      const votingStarted = {
        startTime: '2020-05-01T10:00:00.000Z',
        endTime: '2030-05-01T12:00:00.000Z',
        timezone: 'UTC'
      }

      it('asks before removing the voting window, and Cancel keeps both times', async () => {
        renderTimedPost('proposal', {}, votingStarted)
        const user = userEvent.setup()

        await user.click(await screen.findByTestId('post-editor-clear-start-time'))

        const dialog = await screen.findByRole('dialog')
        expect(dialog).toHaveTextContent('Remove the voting window?')
        expect(dialog).toHaveTextContent('This makes it a casual proposal: there will be no voting period and no deadline.')
        await user.click(screen.getByRole('button', { name: 'Cancel' }))

        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
        expect(screen.queryByText('Select Start')).not.toBeInTheDocument()
        expect(screen.queryByText('Select End')).not.toBeInTheDocument()
        expect(screen.getByTestId('post-editor-clear-start-time')).toBeInTheDocument()
        expect(screen.getByTestId('post-editor-clear-end-time')).toBeInTheDocument()
      })

      it('removes the voting window when confirmed', async () => {
        renderTimedPost('proposal', {}, votingStarted)
        const user = userEvent.setup()

        await user.click(await screen.findByTestId('post-editor-clear-start-time'))
        await user.click(await screen.findByTestId('post-editor-confirm-remove-voting-time'))

        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
        expect(screen.getByText('Select Start')).toBeInTheDocument()
        expect(screen.getByText('Select End')).toBeInTheDocument()
        expect(screen.queryByTestId('post-editor-clear-start-time')).not.toBeInTheDocument()
      })

      it('says voting stays open with no deadline before removing the end of a started vote', async () => {
        renderTimedPost('proposal', {}, votingStarted)
        const user = userEvent.setup()

        await user.click(await screen.findByTestId('post-editor-clear-end-time'))

        const dialog = await screen.findByRole('dialog')
        expect(dialog).toHaveTextContent('Remove the voting end time?')
        expect(dialog).toHaveTextContent('Voting will stay open with no deadline, and the proposal will never be marked as complete.')
        await user.click(screen.getByTestId('post-editor-confirm-remove-voting-time'))

        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
        expect(screen.getByText('Select End')).toBeInTheDocument()
        expect(screen.queryByText('Select Start')).not.toBeInTheDocument()
      })

      it('says voting will not open on its own before removing the end of a vote that has not started', async () => {
        renderTimedPost('proposal')
        const user = userEvent.setup()

        await user.click(await screen.findByTestId('post-editor-clear-end-time'))

        expect(await screen.findByRole('dialog')).toHaveTextContent('Without an end time, voting will not open on its own at the start time, and there will be no deadline.')
      })
    })

    describe('remove buttons sit inside their date/time fields', () => {
      const matchMediaImpl = window.matchMedia.getMockImplementation()
      const mockPointer = (coarse) => window.matchMedia.mockImplementation(query => ({
        matches: query === '(pointer: coarse)' ? coarse : query === '(any-pointer: fine)' ? !coarse : false,
        media: query,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn()
      }))
      afterEach(() => window.matchMedia.mockImplementation(matchMediaImpl))

      it('inside the popover trigger, and removing a time does not open the picker', async () => {
        mockPointer(false)
        renderTimedPost('request')
        const user = userEvent.setup()

        const clearEnd = await screen.findByTestId('post-editor-clear-end-time')
        const triggers = screen.getByTestId('post-editor-timeframe').querySelectorAll('[aria-haspopup="dialog"]')
        expect(triggers).toHaveLength(2)
        expect(triggers[0].parentElement).toContainElement(screen.getByTestId('post-editor-clear-start-time'))
        expect(triggers[1].parentElement).toContainElement(clearEnd)

        await user.click(clearEnd)
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        expect(screen.getByText('Select End')).toBeInTheDocument()
      })

      it('inside the native time inputs, with no extra grid column', async () => {
        mockPointer(true)
        renderTimedPost('request')

        const clearStart = await screen.findByTestId('post-editor-clear-start-time')
        const timeInputs = screen.getAllByTestId('native-time-input')
        expect(timeInputs[0].parentElement).toContainElement(clearStart)
        expect(timeInputs[1].parentElement).toContainElement(screen.getByTestId('post-editor-clear-end-time'))
        expect(screen.getByTestId('post-editor-timeframe').querySelector('.grid')).toHaveClass('grid-cols-[auto_minmax(0,1fr)]')
      })
    })

    it('does not offer to remove the times of an event, which requires them', async () => {
      renderTimedPost('event')
      await screen.findByText('Timeframe')
      expect(screen.queryByTestId('post-editor-clear-start-time')).not.toBeInTheDocument()
      expect(screen.queryByTestId('post-editor-clear-end-time')).not.toBeInTheDocument()
    })
  })

  describe('letting group admins edit (#1727)', () => {
    const manageContentIn = groupId => ({
      groupRoles: { items: [{ id: 'r1', groupId, responsibilities: { items: [{ id: 'resp1', title: 'Manage Content' }] } }] }
    })
    const renderForEdit = ({ postAttrs = {}, meAttrs = manageContentIn('1'), extraGroups = [], ref } = {}) => {
      jest.spyOn(require('react-router-dom'), 'useParams').mockReturnValue({ groupSlug: 'test-group', postId: '1' })
      return renderComponent({ editing: true, ref }, {
        postType: 'discussion',
        meAttrs,
        extraGroups,
        people: [{ id: '1', name: 'Me' }, { id: '2', name: 'Creator' }],
        postAttrs: { groups: ['1'], creator: '1', ...postAttrs }
      })
    }

    beforeEach(() => {
      updatePost.mockClear()
    })

    it('lets a creator who manages content in the group turn it on', async () => {
      const ref = React.createRef()
      renderForEdit({ ref })
      const user = userEvent.setup()

      const toggle = await screen.findByTestId('post-editor-group-admins-can-edit')
      expect(toggle).toHaveAttribute('aria-pressed', 'false')
      await user.click(toggle)
      expect(toggle).toHaveAttribute('aria-pressed', 'true')

      await act(async () => { ref.current.submit() })
      await waitFor(() => expect(updatePost).toHaveBeenCalled())
      expect(updatePost.mock.calls[0][0]).toMatchObject({ id: '1', groupAdminsCanEdit: true })
    })

    it('treats a group and its spaces as one group', async () => {
      renderForEdit({
        extraGroups: [{ id: '2', name: 'A Space', slug: 'a-space', type: 'space', parentId: '1' }],
        postAttrs: { groups: ['1', '2'] }
      })
      expect(await screen.findByTestId('post-editor-group-admins-can-edit')).toBeInTheDocument()
    })

    it('is not offered without Manage Content in the group', async () => {
      renderForEdit({ meAttrs: {} })
      await screen.findByText('Title')
      expect(screen.queryByTestId('post-editor-group-admins-can-edit')).not.toBeInTheDocument()
    })

    it('is not offered while the post is in more than one group, and leaves the setting unchanged', async () => {
      const ref = React.createRef()
      renderForEdit({
        ref,
        meAttrs: manageContentIn('1'),
        extraGroups: [{ id: '3', name: 'Other Group', slug: 'other-group' }],
        postAttrs: { groups: ['1', '3'], groupAdminsCanEdit: true }
      })
      await screen.findByText('Title')
      expect(screen.queryByTestId('post-editor-group-admins-can-edit')).not.toBeInTheDocument()

      await act(async () => { ref.current.submit() })
      await waitFor(() => expect(updatePost).toHaveBeenCalled())
      expect(updatePost.mock.calls[0][0].groupAdminsCanEdit).toBeUndefined()
    })

    it('is not offered to another admin editing the post', async () => {
      const ref = React.createRef()
      renderForEdit({ ref, postAttrs: { creator: '2', groupAdminsCanEdit: true } })
      await screen.findByText('Title')
      expect(screen.queryByTestId('post-editor-group-admins-can-edit')).not.toBeInTheDocument()

      await act(async () => { ref.current.submit() })
      await waitFor(() => expect(updatePost).toHaveBeenCalled())
      expect(updatePost.mock.calls[0][0].groupAdminsCanEdit).toBeUndefined()
    })
  })

  describe('the Make Public switch', () => {
    // A post can be public only in a group in The Commons (a space is in the Commons when its
    // parent group is), and never in a hidden group or space, or a space of a hidden group
    const commonsState = postGroups => {
      const ormSession = orm.mutableSession(orm.getEmptyState())
      ormSession.Me.create({ id: '1' })
      ormSession.Person.create({ id: '1', name: 'Me' })
      const groups = [
        { id: '1', name: 'Test Group', slug: 'test-group', allowInPublic: true, visibility: 1 },
        { id: '2', name: 'Commons Space', slug: 'commons-space', type: 'space', parentId: '1', visibility: 1 },
        { id: '3', name: 'Closed Group', slug: 'closed-group', allowInPublic: false, visibility: 1 },
        { id: '4', name: 'Closed Space', slug: 'closed-space', type: 'space', parentId: '3', visibility: 1 },
        { id: '5', name: 'Hidden Space', slug: 'hidden-space', type: 'space', parentId: '1', visibility: 0 },
        { id: '6', name: 'Hidden Commons Group', slug: 'hidden-commons', allowInPublic: true, visibility: 0 },
        { id: '7', name: 'Space Of Hidden', slug: 'space-of-hidden', type: 'space', parentId: '6', visibility: 1 }
      ]
      groups.forEach(group => {
        ormSession.Group.create(group)
        ormSession.Membership.create({ id: `m${group.id}`, person: '1', group: group.id })
      })
      ormSession.Post.create({ id: '1', title: 'Shared task', type: 'task', groups: postGroups, creator: '1', isPublic: true })
      return AllTheProviders({ orm: ormSession.state })
    }
    const renderPublic = postGroups => {
      jest.spyOn(require('react-router-dom'), 'useParams').mockReturnValue({ groupSlug: 'test-group', postId: '1' })
      return render(<PostEditor {...baseProps} editing />, { wrapper: commonsState(postGroups) })
    }
    const toggleText = async () => (await screen.findByTestId('public-toggle-text')).textContent
    const isDisabled = () => screen.getByTestId('public-toggle').getAttribute('aria-disabled') === 'true'
    const commonsText = 'Public Post - This post will be publicly visible and shareable. This post will be visible in The Commons.'
    const notInCommonsText = 'Make Public - Only posts in a group in The Commons, or in one of its spaces, can be public.'
    const hiddenText = "Make Public - Posts in hidden groups or spaces can't be public."

    it('is on in a group in The Commons', async () => {
      renderPublic(['1'])
      expect(await toggleText()).toBe(commonsText)
      expect(isDisabled()).toBe(false)
    })

    it('is on in a space, because a space is in The Commons when its parent group is', async () => {
      renderPublic(['2'])
      expect(await toggleText()).toBe(commonsText)
      expect(isDisabled()).toBe(false)
    })

    it('is off and disabled outside The Commons, saying why', async () => {
      renderPublic(['4'])
      expect(await toggleText()).toBe(notInCommonsText)
      expect(isDisabled()).toBe(true)
    })

    it('is off and disabled in a hidden space, even under a group in The Commons', async () => {
      renderPublic(['5'])
      expect(await toggleText()).toBe(hiddenText)
      expect(isDisabled()).toBe(true)
    })

    it('is off and disabled in a space of a hidden group', async () => {
      renderPublic(['7'])
      expect(await toggleText()).toBe(hiddenText)
    })

    it('is off and disabled when a hidden group is one of several', async () => {
      renderPublic(['1', '6'])
      expect(await toggleText()).toBe(hiddenText)
      expect(isDisabled()).toBe(true)
    })
  })

  describe('editing a chat post', () => {
    it('only shows the body and attachment controls', async () => {
      jest.spyOn(require('react-router-dom'), 'useParams').mockReturnValue({ groupSlug: 'test-group', postId: '1' })
      renderComponent({ editing: true }, { postType: 'chat', title: '' })

      await waitFor(() => {
        expect(screen.getByTestId('add-image-icon')).toBeInTheDocument()
        expect(screen.getByTestId('add-file-icon')).toBeInTheDocument()
      })
      expect(screen.queryByText('Title')).not.toBeInTheDocument()
      expect(screen.queryByText('To')).not.toBeInTheDocument()
      expect(screen.queryByText('Timeframe')).not.toBeInTheDocument()
      expect(screen.queryByText('Timezone')).not.toBeInTheDocument()
      expect(screen.queryByText(/Make Public/)).not.toBeInTheDocument()
      expect(screen.queryByTestId('announcement-icon')).not.toBeInTheDocument()
      expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
      expect(screen.getByText('Editing Chat')).toBeInTheDocument()
    })

    // The chat room loads posts without their groups; the route's group stands in so the edit can be saved
    it('uses the route group when the stored chat post has no groups', async () => {
      jest.spyOn(require('react-router-dom'), 'useParams').mockReturnValue({ groupSlug: 'test-group', postId: '1' })
      renderComponent({ editing: true }, { postType: 'chat', title: '', groups: [], details: '<p>hello chat</p>' })

      const submit = await screen.findByTestId('post-editor-submit')
      await waitFor(() => expect(screen.getByText('Editing Chat')).toBeInTheDocument())
      expect(submit).not.toHaveAttribute('data-tooltip-html', expect.stringContaining('At least one group required'))
    })
  })
})

describe('ActionsBar', () => {
  const baseProps = {
    id: '1',
    addAttachment: jest.fn(),
    showImages: false,
    showFiles: false,
    valid: true,
    loading: false,
    submitButtonLabel: 'Post',
    save: jest.fn(),
    doSave: jest.fn(),
    setAnnouncementSelected: jest.fn(),
    setIsDirty: jest.fn(),
    announcementSelected: false,
    toggleAnnouncementModal: jest.fn(),
    showAnnouncementModal: false,
    groupCount: 1,
    canMakeAnnouncement: true,
    myAdminGroups: [],
    groups: [],
    invalidMessage: 'Invalid post'
  }

  it('renders correctly', async () => {
    render(<ActionsBar {...baseProps} />)
    await waitFor(() => {
      expect(screen.getByTestId('add-image-icon')).toBeInTheDocument()
      expect(screen.getByTestId('add-file-icon')).toBeInTheDocument()
    })
  })

  it('disables post button when invalid', async () => {
    render(<ActionsBar {...baseProps} valid={false} />)
    await waitFor(() => {
      const buttons = screen.getAllByRole('button')
      const submitButton = buttons.find(button => button.querySelector('svg'))
      expect(submitButton).toHaveClass('disabled')
    })
  })

  it('explains inline why an invalid post cannot be sent, instead of sending it', () => {
    const doSave = jest.fn()
    const onInvalidSubmit = jest.fn()
    render(
      <ActionsBar
        {...baseProps}
        valid={false}
        invalidMessage='Title is required<br />At least one group required'
        doSave={doSave}
        onInvalidSubmit={onInvalidSubmit}
      />
    )
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    const submitButton = screen.getByRole('button', { name: 'Post' })
    expect(submitButton).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(submitButton)

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Title is required')
    expect(alert).toHaveTextContent('At least one group required')
    expect(onInvalidSubmit).toHaveBeenCalled()
    expect(doSave).not.toHaveBeenCalled()
  })

  it('sends a valid post', () => {
    const doSave = jest.fn()
    render(<ActionsBar {...baseProps} doSave={doSave} />)
    fireEvent.click(screen.getByRole('button', { name: 'Post' }))
    expect(doSave).toHaveBeenCalled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('hides the keyboard shortcut hint on touch devices', () => {
    const isMobile = require('ismobilejs')
    const wasMobile = isMobile.any
    isMobile.any = true
    try {
      render(<ActionsBar {...baseProps} />)
      expect(screen.queryByText(/Enter to post/)).not.toBeInTheDocument()
    } finally {
      isMobile.any = wasMobile
    }
    render(<ActionsBar {...baseProps} />)
    expect(screen.getByText(/Enter to post/)).toBeInTheDocument()
  })

  it('shows announcement icon when user can make announcements', async () => {
    render(<ActionsBar {...baseProps} canMakeAnnouncement />)
    await waitFor(() => {
      expect(screen.getByTestId('announcement-icon')).toBeInTheDocument()
    })
  })

  it('renders every action as a 24x24 Lucide icon and highlights selected ones', async () => {
    render(<ActionsBar {...baseProps} canMakeAnnouncement announcementSelected showImages />)
    await waitFor(() => {
      for (const id of ['add-image-icon', 'add-file-icon', 'announcement-icon']) {
        const icon = screen.getByTestId(id)
        expect(icon.tagName.toLowerCase()).toBe('svg')
        expect(icon).toHaveClass('lucide', 'w-6', 'h-6')
      }
      expect(screen.getByTestId('add-image-icon')).toHaveClass('text-[#0DC39F]', 'cursor-default')
      expect(screen.getByTestId('announcement-icon')).toHaveClass('text-[#0DC39F]', 'cursor-default')
      expect(screen.getByTestId('add-file-icon')).not.toHaveClass('cursor-default')
    })
  })

  it('does not show announcement icon when user cannot make announcements', async () => {
    render(<ActionsBar {...baseProps} canMakeAnnouncement={false} />)
    await waitFor(() => {
      expect(screen.queryByTestId('announcement-icon')).not.toBeInTheDocument()
    })
  })
})
