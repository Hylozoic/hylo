import React from 'react'
import { toast } from 'sonner'
import { graphql, HttpResponse } from 'msw'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { render, screen, fireEvent, waitFor } from 'util/testing/reactTestingLibraryExtended'
import FlagContent from './FlagContent'
import { flagReportMessage } from './flagReportMessage'

jest.mock('sonner', () => ({
  toast: { success: jest.fn(), error: jest.fn() }
}))

describe('FlagContent', () => {
  const mockOnClose = jest.fn()

  const defaultProps = {
    type: 'post',
    onClose: mockOnClose,
    linkData: { id: 33, type: 'post' }
  }

  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = jest.fn()
    window.HTMLElement.prototype.hasPointerCapture = jest.fn()
    window.HTMLElement.prototype.releasePointerCapture = jest.fn()
  })

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('renders the component with correct title', () => {
    render(<FlagContent {...defaultProps} />)
    expect(screen.getByText('Explanation for Flagging')).toBeInTheDocument()
    expect(screen.getByText('Select a reason')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /submit/i })).toBeInTheDocument()
  })

  it('calls onClose when cancel button is clicked', async () => {
    render(<FlagContent {...defaultProps} />)
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
    await waitFor(() => {
      expect(mockOnClose).toHaveBeenCalled()
    })
  })

  it('disables submit until a reason is selected', () => {
    render(<FlagContent {...defaultProps} />)
    expect(screen.getByRole('button', { name: /submit/i })).toBeDisabled()
  })

  it('needs an explanation for "Other", and says so on the first submit', () => {
    render(<FlagContent {...defaultProps} />)
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' })
    fireEvent.click(screen.getByRole('option', { name: 'Other' }))
    fireEvent.click(screen.getByRole('button', { name: /submit/i }))

    expect(toast.success).not.toHaveBeenCalled()
    expect(mockOnClose).not.toHaveBeenCalled()
    const explanation = screen.getByRole('textbox')
    expect(explanation.placeholder).toContain('(explanation required)')
    expect(explanation).toHaveClass('border-red-500')

    fireEvent.change(explanation, { target: { value: 'It copies my post' } })
    fireEvent.click(screen.getByRole('button', { name: /submit/i }))
    expect(toast.success).toHaveBeenCalled()
  })

  it('names the post groups in the confirmation toast', () => {
    const t = (key, params) => key.replace('{{groups}}', params?.groups || '')
    expect(flagReportMessage(t, 'en', ['Garden Club'])).toBe('Your report has been sent to moderators of the Garden Club')
    expect(flagReportMessage(t, 'en', ['Garden Club', 'River Collective'])).toBe('Your report has been sent to moderators of the Garden Club and River Collective')
    expect(flagReportMessage(t, 'en', [])).toBe('Your report has been sent to moderators')
  })

  it('shows a toast naming the post groups when submitted', () => {
    render(<FlagContent {...defaultProps} groupNames={['Garden Club', 'River Collective']} />)
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' })
    fireEvent.click(screen.getByRole('option', { name: 'Spam' }))
    fireEvent.click(screen.getByRole('button', { name: /submit/i }))

    expect(toast.success).toHaveBeenCalledWith('Your report has been sent to moderators of the Garden Club and River Collective')
    expect(mockOnClose).toHaveBeenCalled()
  })

  it('opens the reason list above the flagging overlay', () => {
    render(<FlagContent {...defaultProps} />)
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' })

    expect(screen.getByRole('option', { name: 'Spam' })).toBeInTheDocument()
    expect(screen.getByRole('listbox').className).toEqual(expect.stringContaining('z-[1200]'))
  })

  it('has no staff wording, safety reason or length limit in a report to moderators', () => {
    render(<FlagContent {...defaultProps} />)
    expect(screen.queryByTestId('staff-report-explainer')).not.toBeInTheDocument()
    expect(screen.getByRole('textbox')).not.toHaveAttribute('maxlength')
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' })
    expect(screen.queryByRole('option', { name: 'Safety concern' })).not.toBeInTheDocument()
  })

  describe('in staff mode', () => {
    let calls
    const staffProps = { mode: 'staff', staffReport: { reportedUserId: '7' }, staffNote: 'Extra note.', onClose: mockOnClose }

    function mockReport ({ fails } = {}) {
      calls = []
      mockGraphqlServer.use(graphql.operation(({ query, variables }) => {
        if (!query.includes('reportToStaff')) return undefined
        calls.push(variables.data)
        return fails
          ? HttpResponse.json({ data: { reportToStaff: null }, errors: [{ message: 'nope' }] })
          : HttpResponse.json({ data: { reportToStaff: { success: true } } })
      }))
    }

    function pick (reason) {
      fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' })
      fireEvent.click(screen.getByRole('option', { name: reason }))
    }

    it('says who sees the report and offers no anonymous option', () => {
      render(<FlagContent {...staffProps} />)
      expect(screen.getByText('Report to Hylo')).toBeInTheDocument()
      const explainer = screen.getByTestId('staff-report-explainer')
      expect(explainer).toHaveTextContent("It isn't anonymous")
      expect(explainer).toHaveTextContent('Extra note.')
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
      expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    })

    it("offers the server's staff categories", () => {
      render(<FlagContent {...staffProps} />)
      fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' })
      expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual([
        'Inappropriate Content', 'Spam', 'Offensive', 'Abusive', 'Illegal', 'Safety concern', 'Other'
      ])
    })

    it('needs an explanation for "Other"', async () => {
      mockReport()
      render(<FlagContent {...staffProps} />)
      pick('Other')
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
      expect(screen.getByRole('alert')).toHaveTextContent('Please explain what happened')
      expect(mockOnClose).not.toHaveBeenCalled()

      const explanation = screen.getByRole('textbox', { name: 'What happened?' })
      expect(explanation).toHaveAttribute('maxlength', '5000')
      fireEvent.change(explanation, { target: { value: ' It was bad ' } })
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
      await waitFor(() => expect(mockOnClose).toHaveBeenCalled())
      expect(calls).toEqual([{ reportedUserId: '7', category: 'other', text: 'It was bad' }])
      expect(toast.success).toHaveBeenCalledWith('Thanks. Your report went to the Hylo team.')
    })

    it('stays open with the explanation when sending fails', async () => {
      mockReport({ fails: true })
      render(<FlagContent {...staffProps} />)
      pick('Safety concern')
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'I feel unsafe' } })
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Your report could not be sent. Please try again.'))
      expect(toast.success).not.toHaveBeenCalled()
      expect(mockOnClose).not.toHaveBeenCalled()
      expect(screen.getByRole('textbox')).toHaveValue('I feel unsafe')
      expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled()
    })
  })
})
