import newThreadErrorMessage, { CANNOT_MESSAGE_PARTICIPANTS } from './newThreadErrorMessage'

const t = (key, opts = {}) => key.replace(/{{(\w+)}}/g, (_, name) => opts[name])
const participants = [
  { id: '1', name: 'Ada' },
  { id: '2', name: 'Bo' },
  { id: '3', name: 'Cy' }
]

function rejection (participantIds) {
  const error = new Error("You can't start a conversation with some of these people")
  error.extensions = { code: CANNOT_MESSAGE_PARTICIPANTS, participantIds }
  return error
}

describe('newThreadErrorMessage', () => {
  it('names the recipients the server rejected', () => {
    expect(newThreadErrorMessage(rejection(['2', '3']), participants, t, 'en'))
      .toBe("You can't start a conversation with Bo and Cy. You can message people in your groups, and people you've messaged or who have messaged you.")
  })

  it('matches numeric ids', () => {
    expect(newThreadErrorMessage(rejection([1]), participants, t, 'en'))
      .toMatch(/^You can't start a conversation with Ada\./)
  })

  it('falls back to a general explanation when no rejected recipient is known', () => {
    expect(newThreadErrorMessage(rejection(['99']), participants, t, 'en'))
      .toMatch(/^You can't start a conversation with some of these people\./)
  })

  it('shows a retry message for other errors', () => {
    expect(newThreadErrorMessage(new Error('Network down'), participants, t, 'en'))
      .toBe('Your message could not be sent. Please try again.')
  })
})
