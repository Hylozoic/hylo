import { createRequire } from 'module'
import path from 'path'

const EMOJI_DATA = createRequire(path.resolve(import.meta.dirname, '../../../backend/package.json')).resolve('@emoji-mart/data')

/**
 * The emoji picker fetches its emoji data from jsdelivr and stays empty if that fails, so serve
 * the backend's copy (same package) instead. Call before the page opens a picker.
 */
export async function serveEmojiData (page) {
  await page.route('https://cdn.jsdelivr.net/npm/@emoji-mart/data**', route => route.fulfill({ path: EMOJI_DATA }))
}
