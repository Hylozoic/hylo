import { importThemeInChildProcess } from '../groupThemeImport'
import { recordAiUsage } from '../metering'

/**
 * The background job behind importGroupThemeFromUrl (see lib/aiJobs.js):
 * reads the site's look and asks the model for a theme, in a child process,
 * and records the tokens it used against the group's allowance. Its result is
 * the suggestion the mutation used to return: { roles, radius, borderWidth,
 * fontHeading, fontBody, summary, sourceUrl, usage }.
 */
export async function runThemeImport ({ url }, { jobId, userId, groupId }, deps = {}) {
  let result
  try {
    result = await (deps.importTheme || importThemeInChildProcess)(url)
  } catch (err) {
    throw new Error(`Could not read a theme from that site: ${err.message}`)
  }
  await recordAiUsage({ groupId, userId, feature: 'group_theme_import', usage: result?.usage, reference: `ai-job:${jobId}` })
  return result
}

export default function groupThemeImport (input, context) {
  return runThemeImport(input, context)
}
