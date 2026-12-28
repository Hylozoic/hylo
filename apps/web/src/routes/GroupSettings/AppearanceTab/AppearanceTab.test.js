import React from 'react'
import { render, screen, fireEvent, waitFor } from 'util/testing/reactTestingLibraryExtended'
import { isHyloProEnabled } from 'config/featureFlags'
import { UPDATE_GROUP_THEME } from 'store/actions/updateGroupTheme'
import { IMPORT_GROUP_THEME_FROM_URL } from 'store/actions/importGroupThemeFromUrl'
import { FETCH_AI_JOB } from 'store/actions/fetchAiJob'
import { withFakeSocket } from 'util/testing/fakeSocket'
import { themes, defaultTheme } from '../../../themes'
import { getMutedTextColor, hexToHslTriple, hslTripleToHex, presetToDraft, prepareThemeForSave, setRoleColor } from 'util/groupThemeEditor'
import { act } from 'react-dom/test-utils'
import { MUTED_TEXT_HIGHLIGHT_MS } from './GroupThemeEditor'
import { PREVIEW_STYLE_ID } from './useGroupThemePreview'
import getMe from 'store/selectors/getMe'
import AppearanceTab from './AppearanceTab'

const mockDispatch = jest.fn()

jest.mock('react-redux', () => ({
  ...jest.requireActual('react-redux'),
  useDispatch: () => mockDispatch
}))

jest.mock('config/featureFlags', () => ({
  ...jest.requireActual('config/featureFlags'),
  __esModule: true,
  isHyloProEnabled: jest.fn()
}))

jest.mock('hooks/useAppearance', () => () => ({ effectiveColorScheme: 'light' }))

jest.mock('store/selectors/getMe', () => ({ __esModule: true, default: jest.fn() }))

const savedTheme = { light: { background: '150 22% 86%' }, radius: 'xl' }

function renderTab (theme = null, { hasGroupThemes = true, proState } = {}) {
  const group = { id: '42', slug: 'my-group', proFeatures: { groupThemes: hasGroupThemes }, proState, settings: { layout: 'two-column', theme } }
  return render(<AppearanceTab group={group} updateGroupSettings={jest.fn()} />)
}

const previewStyle = () => document.getElementById(PREVIEW_STYLE_ID)
const saveButton = () => screen.getByRole('button', { name: 'Save theme' })

describe('AppearanceTab group theme editor', () => {
  beforeEach(() => {
    isHyloProEnabled.mockReturnValue(true)
    getMe.mockReturnValue(undefined)
    mockDispatch.mockReset()
    mockDispatch.mockResolvedValue({ type: UPDATE_GROUP_THEME, payload: {} })
    window.confirm = jest.fn(() => true)
  })

  it('is shown below the layout picker when the group has the groupThemes Pro feature', () => {
    isHyloProEnabled.mockReturnValue(false)
    renderTab()
    expect(screen.getByTestId('group-theme-editor')).toBeInTheDocument()
    expect(saveButton()).toBeDisabled()
  })

  it('is hidden without groupThemes or a saved theme where Hylo Pro cannot be bought', () => {
    isHyloProEnabled.mockReturnValue(false)
    renderTab(null, { hasGroupThemes: false })
    expect(screen.getByText('Two Column')).toBeInTheDocument()
    expect(screen.queryByTestId('group-theme-editor')).not.toBeInTheDocument()
  })

  it('is shown to a group whose Pro lapsed with a theme saved, so it can remove it', () => {
    isHyloProEnabled.mockReturnValue(false)
    renderTab(savedTheme, { hasGroupThemes: false })
    expect(screen.getByTestId('group-theme-pro-notice')).toHaveTextContent("This group's theme stays as it is")
  })

  it('loads a preset into the draft, previews it on the page and saves it', async () => {
    renderTab()
    fireEvent.click(screen.getByTestId('group-theme-preset-snow'))

    const roleInput = screen.getByLabelText(/Background/)
    expect(roleInput.value).not.toEqual('')
    expect(previewStyle()).not.toBeNull()
    expect(previewStyle().textContent).toContain(`--background: ${themes.snow.light.background} !important`)

    expect(saveButton()).toBeEnabled()
    fireEvent.click(saveButton())

    const expected = prepareThemeForSave(presetToDraft('snow')).theme
    await waitFor(() => expect(mockDispatch).toHaveBeenCalled())
    const action = mockDispatch.mock.calls[0][0]
    expect(action.type).toEqual(UPDATE_GROUP_THEME)
    expect(action.graphql.variables).toEqual({ groupId: '42', theme: expected })
    expect(await screen.findByText('Theme saved')).toBeInTheDocument()
  })

  it('previews and saves a border width, keeping it when a preset is chosen', async () => {
    renderTab()
    fireEvent.click(screen.getByTestId('group-theme-border-width-thick'))
    expect(previewStyle().textContent).toContain('--border-width: 3px !important')

    fireEvent.click(screen.getByTestId('group-theme-preset-snow'))
    fireEvent.click(saveButton())

    await waitFor(() => expect(mockDispatch).toHaveBeenCalled())
    expect(mockDispatch.mock.calls[0][0].graphql.variables.theme.borderWidth).toEqual('thick')
  })

  it('shows the page in the scheme being edited and restores it afterwards', () => {
    document.documentElement.classList.add('light')
    const { unmount } = renderTab(savedTheme)
    expect(previewStyle()).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Dark' }))
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(previewStyle().textContent).toContain(`--foreground: ${themes[defaultTheme].dark.foreground} !important`)

    fireEvent.click(screen.getByRole('button', { name: 'Light' }))
    expect(document.documentElement.classList.contains('light')).toBe(true)
    expect(previewStyle()).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Dark' }))
    unmount()
    expect(document.documentElement.classList.contains('light')).toBe(true)
    expect(document.documentElement.classList.contains('dark')).toBe(false)
  })

  it('previews and saves heading and body fonts', async () => {
    renderTab()
    await screen.findAllByRole('option', { name: 'Lora' })
    fireEvent.change(screen.getByLabelText('Heading font'), { target: { value: 'Lora' } })
    fireEvent.change(screen.getByLabelText('Body font'), { target: { value: 'Inter' } })
    expect(previewStyle().textContent).toContain("--font-display: 'Lora' !important")
    expect(previewStyle().textContent).toContain("--font-body: 'Inter' !important")
    expect(document.getElementById('google-font-Lora')).not.toBeNull()

    fireEvent.click(saveButton())
    await waitFor(() => expect(mockDispatch).toHaveBeenCalled())
    expect(mockDispatch.mock.calls[0][0].graphql.variables.theme).toEqual({ fontHeading: 'Lora', fontBody: 'Inter' })
  })

  it('switches the preview between a post, a chat and an event', () => {
    renderTab()
    expect(screen.getByText('Community garden workday')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('group-theme-preview-sample-chat'))
    expect(screen.getByText('Good morning everyone!')).toBeInTheDocument()
    expect(screen.queryByText('Community garden workday')).toBeNull()

    fireEvent.click(screen.getByTestId('group-theme-preview-sample-event'))
    expect(screen.getByText('Spring potluck')).toBeInTheDocument()
  })

  describe('importing from a website', () => {
    const imported = {
      roles: {
        light: { background: '#f4f0e8', card: '#ffffff', text: '#2a2723', primary: '#087736', accent: '#087736', selected: '#d7eadb' },
        dark: { background: '#0f2a22', card: '#163a2f', text: '#f1ebde', primary: '#2e9e5b', accent: '#4cc07a', selected: '#235a45' }
      },
      radius: 'xl',
      borderWidth: 'thin',
      fontHeading: null,
      fontBody: null,
      summary: 'Warm cream and forest green.',
      sourceUrl: 'https://example.org/',
      usage: {
        model: 'claude-opus-5-5',
        inputTokens: 6685,
        outputTokens: 233,
        estimatedCostUsd: 0.0314,
        pricePerMillionTokens: { input: 4, output: 20 }
      }
    }
    const importButton = () => screen.getByRole('button', { name: 'Import look' })
    const typeUrl = value => fireEvent.change(screen.getByLabelText('Start from a website'), { target: { value } })

    const getFakeSocket = withFakeSocket()

    // The mutation starts a background job; asking for the job then gives `finished`
    const answerWithJob = finished => mockDispatch.mockImplementation(async action => {
      if (action.type === IMPORT_GROUP_THEME_FROM_URL) return { type: action.type, payload: { data: { importGroupThemeFromUrl: { id: 'job-1', status: 'pending' } } } }
      if (action.type === FETCH_AI_JOB) return { type: action.type, payload: { data: { aiJob: { id: 'job-1', ...finished } } } }
      return { type: action.type, payload: {} }
    })

    it('fills the draft from the suggestion without saving, and shows tokens and cost', async () => {
      // Still running when the page first asks; the server then pushes the finished job
      answerWithJob({ status: 'running' })
      renderTab()
      expect(importButton()).toBeDisabled()
      expect(screen.getByTestId('group-theme-import-usage')).toHaveTextContent('Each import costs about $0.03')

      typeUrl('example.org')
      fireEvent.click(importButton())

      expect(await screen.findByRole('button', { name: 'Reading the site...' })).toBeDisabled()
      await waitFor(() => expect(mockDispatch.mock.calls.map(([call]) => call.type)).toContain(FETCH_AI_JOB))
      act(() => getFakeSocket().emit('aiJobUpdated', { id: 'job-1', kind: 'groupThemeImport', status: 'done', result: imported, error: null, errorCode: null }))
      await screen.findByText(/This import:/)
      const action = mockDispatch.mock.calls[0][0]
      expect(action.type).toEqual(IMPORT_GROUP_THEME_FROM_URL)
      expect(action.graphql.variables).toEqual({ groupId: '42', url: 'https://example.org/' })
      expect(mockDispatch.mock.calls.map(([call]) => call.type)).toEqual([IMPORT_GROUP_THEME_FROM_URL, FETCH_AI_JOB])
      expect(mockDispatch.mock.calls[1][0].graphql.variables).toEqual({ id: 'job-1' })

      expect(screen.getByLabelText(/Background/).value).toEqual('#f4f0e8')
      expect(previewStyle().textContent).toContain('--border-width: 1px !important')
      expect(saveButton()).toBeEnabled()

      const usage = screen.getByTestId('group-theme-import-usage').textContent
      expect(usage).toContain('6,685 input and 233 output tokens')
      expect(usage).toContain('about $0.031')
      expect(usage).toContain('Imports this visit: 1, using 6,918 tokens')
      expect(usage).toContain('claude-opus-5-5')
      expect(screen.getByTestId('group-theme-import-summary').textContent).toContain('Warm cream and forest green.')
    })

    it('shows the server error and leaves the draft alone', async () => {
      mockDispatch.mockResolvedValue({ type: IMPORT_GROUP_THEME_FROM_URL, error: true, payload: new Error('This group has imported a lot of themes in the last hour.') })
      renderTab()
      typeUrl('https://example.org')
      fireEvent.click(importButton())

      expect(await screen.findByRole('alert')).toHaveTextContent('Could not import a theme: This group has imported a lot of themes in the last hour.')
      expect(previewStyle()).toBeNull()
      expect(screen.queryByText(/This import:/)).toBeNull()
    })

    it('shows why the background import failed, and leaves the draft alone', async () => {
      answerWithJob({ status: 'failed', error: 'Could not read a theme from that site: The page could not be loaded (HTTP 404)', errorCode: 'AI_JOB_FAILED' })
      renderTab()
      typeUrl('https://example.org')
      fireEvent.click(importButton())

      expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent('Could not import a theme: Could not read a theme from that site: The page could not be loaded (HTTP 404)')
      expect(previewStyle()).toBeNull()
      expect(importButton()).toBeEnabled()
    })
  })

  describe('without the groupThemes Pro feature', () => {
    it('lets a steward try a theme but not save or import one', () => {
      renderTab(null, { hasGroupThemes: false })
      expect(screen.getByTestId('group-theme-pro-notice')).toHaveTextContent('Group themes are part of Hylo Pro')

      fireEvent.click(screen.getByTestId('group-theme-preset-snow'))
      expect(previewStyle()).not.toBeNull()
      expect(saveButton()).toBeDisabled()

      fireEvent.change(screen.getByLabelText('Start from a website'), { target: { value: 'example.org' } })
      expect(screen.getByRole('button', { name: 'Import look' })).toBeDisabled()
      expect(mockDispatch).not.toHaveBeenCalled()
    })

    it('still lets a group reset a theme it saved while it had Pro', async () => {
      renderTab(savedTheme, { hasGroupThemes: false })
      expect(screen.getByTestId('group-theme-pro-notice')).toHaveTextContent("This group's theme stays as it is")
      fireEvent.click(screen.getByRole('button', { name: 'Reset to default' }))
      await waitFor(() => expect(mockDispatch).toHaveBeenCalled())
      expect(mockDispatch.mock.calls[0][0].graphql.variables).toEqual({ groupId: '42', theme: null })
    })

    it('treats a lapsed group as without the feature, even with a stale proFeatures', async () => {
      renderTab(savedTheme, { hasGroupThemes: true, proState: 'lapsed' })
      expect(screen.getByTestId('group-theme-pro-notice')).toHaveTextContent("This group's theme stays as it is")
      fireEvent.click(screen.getByTestId('group-theme-preset-snow'))
      expect(saveButton()).toBeDisabled()
      fireEvent.click(screen.getByRole('button', { name: 'Reset to default' }))
      await waitFor(() => expect(mockDispatch).toHaveBeenCalled())
      expect(mockDispatch.mock.calls[0][0].graphql.variables).toEqual({ groupId: '42', theme: null })
    })

    it('says the theme is hidden, not deleted, after a refund, and still lets it be reset', async () => {
      renderTab(savedTheme, { hasGroupThemes: false, proState: 'refunded' })
      expect(screen.getByTestId('group-theme-pro-notice')).toHaveTextContent("This group's Hylo Pro was refunded, so its theme is hidden. It isn't deleted")
      fireEvent.click(screen.getByRole('button', { name: 'Reset to default' }))
      await waitFor(() => expect(mockDispatch).toHaveBeenCalled())
      expect(mockDispatch.mock.calls[0][0].graphql.variables).toEqual({ groupId: '42', theme: null })
    })

    it('keeps the feature for a group whose subscription is set to cancel', () => {
      renderTab(savedTheme, { hasGroupThemes: true, proState: 'cancelled' })
      expect(screen.queryByTestId('group-theme-pro-notice')).toBeNull()
      fireEvent.click(screen.getByTestId('group-theme-preset-snow'))
      expect(saveButton()).toBeEnabled()
    })

    it('lets Hylo staff save and import a theme even where Hylo Pro cannot be bought', async () => {
      isHyloProEnabled.mockReturnValue(false)
      getMe.mockReturnValue({ id: '1', isAdmin: true })
      renderTab(null, { hasGroupThemes: false })
      expect(screen.queryByTestId('group-theme-pro-notice')).toBeNull()
      expect(screen.getByTestId('group-theme-staff-notice')).toHaveTextContent('As Hylo staff you can save and import a theme here')

      fireEvent.change(screen.getByLabelText('Start from a website'), { target: { value: 'example.org' } })
      expect(screen.getByRole('button', { name: 'Import look' })).toBeEnabled()

      fireEvent.click(screen.getByTestId('group-theme-preset-snow'))
      expect(saveButton()).toBeEnabled()
      fireEvent.click(saveButton())
      await waitFor(() => expect(mockDispatch).toHaveBeenCalled())
      expect(mockDispatch.mock.calls[0][0].type).toEqual(UPDATE_GROUP_THEME)
    })

    it('shows no notice when the group has Pro', () => {
      renderTab()
      expect(screen.queryByTestId('group-theme-pro-notice')).toBeNull()
    })
  })

  it('edits a role through the color input', () => {
    renderTab()
    fireEvent.change(screen.getByLabelText(/Background/), { target: { value: '#ff0000' } })
    expect(previewStyle().textContent).toContain('--background: 0 100% 50% !important')
  })

  describe('derived muted text color', () => {
    const mutedText = () => screen.getByTestId('group-theme-derived-muted-text')
    const mutedHex = () => screen.getByTestId('group-theme-derived-muted-text-hex').textContent
    const mutedChange = () => screen.getByTestId('group-theme-derived-muted-text-change')
    const swatchHighlighted = () => screen.getByTestId('group-theme-derived-muted-text-swatch').dataset.highlighted

    afterEach(() => jest.useRealTimers())

    it('shows the muted text color under the text role, as a swatch and not an input', () => {
      renderTab()
      expect(screen.getByTestId('group-theme-role-text')).toContainElement(mutedText())
      expect(mutedHex()).toEqual(hslTripleToHex(themes[defaultTheme].light['foreground-muted']))
      expect(mutedText().querySelector('input')).toBeNull()
      expect(mutedText()).toHaveTextContent('Worked out from your text and background colors')
      expect(mutedChange()).toHaveTextContent('')
      expect(swatchHighlighted()).toEqual('false')
    })

    it('updates live when the text color changes, and says why', () => {
      jest.useFakeTimers()
      renderTab()
      const before = mutedHex()
      fireEvent.change(screen.getByLabelText(/Main text color/), { target: { value: '#1a3d8f' } })

      const expected = getMutedTextColor(setRoleColor({}, 'light', 'text', hexToHslTriple('#1a3d8f')), 'light')
      expect(mutedHex()).not.toEqual(before)
      expect(mutedHex()).toEqual(hslTripleToHex(expected))
      expect(previewStyle().textContent).toContain(`--foreground-muted: ${expected} !important`)
      expect(mutedChange()).toHaveTextContent('Updated with your text color, so muted text stays readable')
      expect(mutedChange()).toHaveAttribute('role', 'status')
      expect(swatchHighlighted()).toEqual('true')

      act(() => { jest.advanceTimersByTime(MUTED_TEXT_HIGHLIGHT_MS) })
      expect(swatchHighlighted()).toEqual('false')
      expect(mutedChange()).toHaveTextContent('Updated with your text color')
    })

    it('names the background when that is the color that moved it', () => {
      renderTab()
      fireEvent.change(screen.getByLabelText(/Background/), { target: { value: '#f0e6d2' } })
      expect(mutedChange()).toHaveTextContent('Updated with your background color, so muted text stays readable')
    })

    it('is not marked as changed by edits that do not touch it', () => {
      renderTab()
      fireEvent.change(screen.getByLabelText(/Accent/), { target: { value: '#ff0000' } })
      expect(mutedChange()).toHaveTextContent('')

      fireEvent.change(screen.getByLabelText(/Main text color/), { target: { value: '#1a3d8f' } })
      expect(mutedChange()).not.toHaveTextContent('')
      // Picking a preset replaces every color, so the note about the last edit goes
      fireEvent.click(screen.getByTestId('group-theme-preset-snow'))
      expect(mutedChange()).toHaveTextContent('')
      expect(mutedHex()).toEqual(hslTripleToHex(getMutedTextColor(presetToDraft('snow'), 'light')))
    })
  })

  it('blocks saving on contrast failures until the steward overrides', async () => {
    renderTab()
    fireEvent.change(screen.getByLabelText(/Background/), { target: { value: '#222222' } })

    expect(screen.getByTestId('group-theme-role-background')).toHaveTextContent('Low contrast')
    expect(saveButton()).toBeDisabled()

    fireEvent.click(screen.getByLabelText('Save anyway, despite the contrast warnings'))
    expect(saveButton()).toBeEnabled()
    fireEvent.click(saveButton())
    await waitFor(() => expect(mockDispatch).toHaveBeenCalled())
  })

  it('warns when the text and selected colours are the same', () => {
    renderTab()
    fireEvent.change(screen.getByLabelText(/^Text/), { target: { value: '#336699' } })
    fireEvent.change(screen.getByLabelText(/^Selected/), { target: { value: '#336699' } })
    expect(screen.getByTestId('group-theme-role-selected')).toHaveTextContent('Low contrast: foreground on selected is 1:1 (needs 3:1)')
    expect(saveButton()).toBeDisabled()
  })

  it('shows Group layout below Group theme, with the same kind of heading', () => {
    renderTab()
    const theme = screen.getByRole('heading', { name: 'Group theme' })
    const layout = screen.getByRole('heading', { name: 'Group layout' })
    expect(layout.tagName).toBe(theme.tagName)
    expect(layout.className).toBe(theme.className)
    expect(theme.compareDocumentPosition(layout) & window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('reports contrast failures in the scheme not being edited', () => {
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: 'Dark' }))
    fireEvent.change(screen.getByLabelText(/Card/), { target: { value: '#f5f5f5' } })
    expect(screen.getByTestId('group-theme-role-card')).toHaveTextContent('Low contrast')

    fireEvent.click(screen.getByRole('button', { name: 'Light' }))
    expect(screen.getByText(/Contrast warnings in Dark: \d/)).toBeInTheDocument()
  })

  it('reverts to the last saved theme without saving', () => {
    renderTab(savedTheme)
    expect(previewStyle()).toBeNull()

    fireEvent.click(screen.getByTestId('group-theme-preset-forest'))
    expect(previewStyle()).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Revert to last saved' }))
    expect(previewStyle()).toBeNull()
    expect(mockDispatch).not.toHaveBeenCalled()
  })

  it('resets to default by clearing the theme', async () => {
    renderTab(savedTheme)
    fireEvent.click(screen.getByRole('button', { name: 'Reset to default' }))

    expect(window.confirm).toHaveBeenCalled()
    await waitFor(() => expect(mockDispatch).toHaveBeenCalled())
    expect(mockDispatch.mock.calls[0][0].graphql.variables).toEqual({ groupId: '42', theme: null })
  })

  it('does not reset when the steward cancels', () => {
    window.confirm = jest.fn(() => false)
    renderTab(savedTheme)
    fireEvent.click(screen.getByRole('button', { name: 'Reset to default' }))
    expect(mockDispatch).not.toHaveBeenCalled()
  })

  it('shows server errors', async () => {
    mockDispatch.mockRejectedValue(new Error('Invalid theme'))
    renderTab()
    fireEvent.click(screen.getByTestId('group-theme-preset-ocean'))
    fireEvent.click(saveButton())
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid theme')
  })

  it('removes the page preview when it unmounts', () => {
    const { unmount } = renderTab()
    fireEvent.click(screen.getByTestId('group-theme-preset-forest'))
    expect(previewStyle()).not.toBeNull()
    unmount()
    expect(previewStyle()).toBeNull()
    expect(document.body.getAttribute('style') || '').not.toContain('--')
  })
})
