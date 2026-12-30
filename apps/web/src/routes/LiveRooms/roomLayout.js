/**
 * How a video room is laid out, and what each person chose for themselves.
 * Nothing here is sent anywhere: a person's layout and microphone choice are
 * remembered by their own browser.
 */

// auto: spotlight while a screen is shared or on a narrow screen, a grid otherwise
// spotlight: the main view large, everyone else in a strip below it
// sidebar: the main view beside a column of everyone else
// grid: everyone the same size, a shared screen above them
export const ROOM_LAYOUTS = ['auto', 'spotlight', 'sidebar', 'grid']

const LAYOUT_KEY = 'hylo-live-room-layout'
const MIC_KEY = 'hylo-live-room-mic'

function read (key) {
  try { return window.localStorage.getItem(key) } catch (err) { return null }
}

function write (key, value) {
  try { window.localStorage.setItem(key, value) } catch (err) {}
}

/** The layout this person last picked, 'auto' until they pick one. */
export function savedRoomLayout () {
  const saved = read(LAYOUT_KEY)
  return ROOM_LAYOUTS.includes(saved) ? saved : 'auto'
}

export function saveRoomLayout (layout) {
  if (ROOM_LAYOUTS.includes(layout)) write(LAYOUT_KEY, layout)
}

/** Whether this person's microphone was on when they last left it, for rooms that let them choose. */
export function savedMicOn () {
  return read(MIC_KEY) === 'on'
}

export function saveMicOn (on) {
  write(MIC_KEY, on ? 'on' : 'off')
}

/**
 * Whether someone comes into a room with their microphone on: the group's choice
 * ('muted', 'unmuted', or 'choice', which is their own last choice), and only if they
 * may speak straight away (a listener on a stage has to be let up first).
 */
export function micOnWhenJoining (micOnJoin, role) {
  if (role === 'listener') return false
  if (micOnJoin === 'unmuted') return true
  if (micOnJoin === 'choice') return savedMicOn()
  return false
}

/** The layout to draw now, from the one picked: 'auto' becomes spotlight or grid. */
export function resolveRoomLayout (layout, { sharing, narrow }) {
  if (layout === 'auto' || !ROOM_LAYOUTS.includes(layout)) return sharing || narrow ? 'spotlight' : 'grid'
  // A column beside the main view does not fit on a phone
  if (layout === 'sidebar' && narrow) return 'spotlight'
  return layout
}

/**
 * Who the main view shows when nobody is sharing a screen: the person this viewer
 * picked, else whoever is speaking, else whoever spoke last, else the first other
 * person, else this viewer. `people` is everyone, this viewer first.
 */
export function pickMainPerson (people, { pinnedId, speakerId, lastSpeakerId } = {}) {
  const [self, ...others] = people
  const find = id => id && people.find(person => person.id === id)
  return find(pinnedId) || find(speakerId) || find(lastSpeakerId) || others[0] || self || null
}
