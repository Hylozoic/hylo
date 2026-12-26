import React from 'react'
import { render, screen, fireEvent, waitFor } from 'util/testing/reactTestingLibraryExtended'
import PeopleSelector from './PeopleSelector'

beforeAll(() => {
  window.Element.prototype.scrollTo = jest.fn()
})

const defaultProps = {
  setPeopleSearch: jest.fn(),
  fetchPeople: jest.fn(),
  fetchContacts: jest.fn(),
  fetchDefaultList: jest.fn(),
  selectPerson: jest.fn(),
  removePerson: jest.fn(),
  changeQuerystringParam: jest.fn(),
  selectedPeople: [],
  onCloseLocation: '',
  peopleSelectorOpen: true,
  people: [{ id: '1', name: 'Person 1' }, { id: '2', name: 'Person 2' }]
}

describe('PeopleSelector', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('renders the component', () => {
    render(<PeopleSelector {...defaultProps} />)
    expect(screen.getByPlaceholderText('Send a new message to...')).toBeInTheDocument()
  })

  describe('setPeopleSearch', () => {
    it('does not update if user input contains invalid characters', async () => {
      jest.useFakeTimers()
      render(<PeopleSelector {...defaultProps} />)
      const input = screen.getByPlaceholderText('Send a new message to...')
      fireEvent.change(input, { target: { value: 'Poor Yorick9238183$@#$$@!' } })
      jest.runAllTimers()
      await waitFor(() => expect(defaultProps.setPeopleSearch).not.toHaveBeenCalled())
      expect(input).toHaveValue('Poor Yorick')
      jest.useRealTimers()
    })

    it('updates if user input contains valid characters', async () => {
      jest.useFakeTimers()
      render(<PeopleSelector {...defaultProps} />)
      const input = screen.getByPlaceholderText('Send a new message to...')
      fireEvent.change(input, { target: { value: 'Poor Yorick' } })
      jest.runAllTimers()
      await waitFor(() => expect(defaultProps.setPeopleSearch).toHaveBeenCalledWith('Poor Yorick'))
      jest.useRealTimers()
    })
  })

  describe('searching as the person types', () => {
    it('sends at most one search per second, ending with the full text', () => {
      jest.useFakeTimers()
      const fetchPeople = jest.fn()
      const setPeopleSearch = jest.fn()
      render(<PeopleSelector {...defaultProps} fetchPeople={fetchPeople} setPeopleSearch={setPeopleSearch} />)
      const input = screen.getByPlaceholderText('Send a new message to...')
      for (const text of ['A', 'An', 'Ann', 'Anna', 'Annab']) {
        fireEvent.change(input, { target: { value: text } })
        jest.advanceTimersByTime(50)
      }
      // The first keystroke searches straight away; the rest wait for the throttle
      expect(fetchPeople.mock.calls).toEqual([['A']])
      jest.advanceTimersByTime(1000)
      expect(fetchPeople.mock.calls).toEqual([['A'], ['Annab']])
      // One store update once typing pauses, not one per keystroke
      expect(setPeopleSearch.mock.calls).toEqual([['Annab']])
      jest.useRealTimers()
    })
  })

  describe('selectPerson', () => {
    it('calls selectPerson with the correct id when clicking a person', async () => {
      render(<PeopleSelector {...defaultProps} />)
      fireEvent.click(screen.getByText('Person 1'))
      await waitFor(() => expect(defaultProps.selectPerson).toHaveBeenCalledWith({ id: '1', name: 'Person 1' }))
    })

    it('resets values after adding a participant', async () => {
      render(<PeopleSelector {...defaultProps} />)
      const input = screen.getByPlaceholderText('Send a new message to...')
      fireEvent.change(input, { target: { value: 'flargle' } })
      fireEvent.click(screen.getByText('Person 1'))
      await waitFor(() => {
        expect(input).toHaveValue('')
        expect(defaultProps.setPeopleSearch).toHaveBeenCalledWith(null)
      })
    })
  })
})
