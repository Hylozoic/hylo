import { formatList } from 'components/PostEditor/postSaveErrorMessage'

/** Backend error code: some recipients can't be messaged by the sender (extensions: { participantIds }). */
export const CANNOT_MESSAGE_PARTICIPANTS = 'CANNOT_MESSAGE_PARTICIPANTS'

/**
 * Text to show when starting a new message thread fails. When the server rejects
 * recipients, names the ones it rejected (from the people the sender picked); any
 * other failure gets a generic retry message.
 * @param {Error|Object} error - Rejected action payload (GraphQL error fields copied on)
 * @param {Array<{id: string, name: string}>} participants - The recipients the sender picked
 * @param {Function} t - i18next t
 * @param {string} [language] - Current i18n language, for list formatting
 * @returns {string}
 */
export default function newThreadErrorMessage (error, participants, t, language) {
  const { code, participantIds } = error?.extensions || {}
  if (code === CANNOT_MESSAGE_PARTICIPANTS) {
    const rejectedIds = (participantIds || []).map(String)
    const names = (participants || [])
      .filter(person => rejectedIds.includes(String(person.id)))
      .map(person => person.name)
      .filter(Boolean)
    if (names.length > 0) {
      return t("You can't start a conversation with {{names}}. You can message people in your groups, and people you've messaged or who have messaged you.", { names: formatList(names, language) })
    }
    return t("You can't start a conversation with some of these people. You can message people in your groups, and people you've messaged or who have messaged you.")
  }
  return t('Your message could not be sent. Please try again.')
}
