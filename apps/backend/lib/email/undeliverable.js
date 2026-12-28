/* global bookshelf */

// users.settings key set when the person's address bounces: { at, reason }.
// Only delivery events write it, so it is not in UserSettingsInput.
export const EMAIL_UNDELIVERABLE_SETTING = 'email_undeliverable'

export async function markUndeliverable (address, reason) {
  const mark = { [EMAIL_UNDELIVERABLE_SETTING]: { at: new Date().toISOString(), reason } }
  return bookshelf.knex('users')
    .whereRaw('lower(email) = lower(?)', [address])
    .update({ settings: bookshelf.knex.raw("coalesce(settings, '{}'::jsonb) || ?::jsonb", [JSON.stringify(mark)]) })
}

export async function clearUndeliverable (userId) {
  return bookshelf.knex('users')
    .where({ id: userId })
    .whereNotNull('settings')
    .update({ settings: bookshelf.knex.raw('settings - ?::text', [EMAIL_UNDELIVERABLE_SETTING]) })
}
