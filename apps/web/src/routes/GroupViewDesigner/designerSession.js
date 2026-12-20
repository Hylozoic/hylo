import { useSyncExternalStore } from 'react'

/**
 * The state of one "Design your own view" session, shared by the chat column
 * (which replaces the group menu) and the canvas in the main column. The two
 * are mounted in different parts of the layout, so the session lives here
 * instead of in either component.
 *
 * A session is kept per group and view ('new' for a page not saved yet). It is
 * also stored on the server, shared by the group's stewards (see
 * useStoredDesignerSession), so the chat with Axl and an unsaved page survive a
 * reload, can be picked up on another device, and any steward can carry them on.
 */

const sessions = new Map()
const listeners = new Set()

export const EMPTY_USAGE_TOTAL = { count: 0, tokens: 0, costUsd: 0, costKnown: true }

function emptySession () {
  return {
    // [{ role: 'user', text, userId } | { role: 'assistant', text }]; userId is the steward who asked
    messages: [],
    // The stewards who asked something, by id: { [id]: { id, name, avatarUrl } }
    authors: {},
    // The page as building blocks, or null before the first design
    design: null,
    name: '',
    // True once the steward has typed a name themselves; the AI's suggested name is then left alone
    nameEdited: false,
    // Images the steward has added for this page, [{ url, name }]; the AI can only place these
    images: [],
    // PDFs the steward has attached for the AI to read, [{ url, name }]; they are not shown on the page
    documents: [],
    // Posts from the group the steward picked to build the page around, [{ id, title, type }]
    posts: [],
    // Whether the design differs from what is saved
    dirty: false,
    sending: false,
    saving: false,
    // True while a design turn or suggestions are taking longer than usual
    slow: false,
    // "Suggest views": null until asked for, then { reply, items: [{ name, why, prompt }] }
    suggestions: null,
    suggesting: false,
    error: null,
    lastUsage: null,
    usageTotal: EMPTY_USAGE_TOTAL,
    // True once the stored session, and an existing view's saved design and name, have been loaded in
    loaded: false,
    loading: false,
    // What was last stored on the server (see storedDesignerSession), to only store changes
    storedSnapshot: null,
    // The stored session's version this tab last saw, sent back with each change (null: none stored yet)
    version: null,
    // True after another steward's change made this tab load the session again
    changedByOther: false
  }
}

export function designerSessionKey (groupId, viewId) {
  return `${groupId}:${viewId}`
}

export function getDesignerSession (key) {
  if (!sessions.has(key)) sessions.set(key, emptySession())
  return sessions.get(key)
}

export function updateDesignerSession (key, patch) {
  const current = getDesignerSession(key)
  const changes = typeof patch === 'function' ? patch(current) : patch
  sessions.set(key, { ...current, ...changes })
  listeners.forEach(listener => listener())
}

export function resetDesignerSession (key) {
  sessions.delete(key)
  listeners.forEach(listener => listener())
}

function subscribe (listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useDesignerSession (key) {
  return useSyncExternalStore(subscribe, () => getDesignerSession(key))
}

/**
 * Adds one turn's usage to a running total { count, tokens, costUsd, costKnown }.
 */
export function addDesignUsage (total, usage) {
  const known = usage?.estimatedCostUsd !== null && usage?.estimatedCostUsd !== undefined
  return {
    count: total.count + 1,
    tokens: total.tokens + (usage?.inputTokens || 0) + (usage?.outputTokens || 0),
    costUsd: total.costUsd + (known ? usage.estimatedCostUsd : 0),
    costKnown: total.costKnown && known
  }
}

/**
 * The image list with one more image, named by its position ("Image 3") so a
 * steward can refer to it in the chat. An address already listed is not added twice.
 */
export function addDesignImage (images, url) {
  if (!url || images.some(image => image.url === url)) return images
  return [...images, { url, name: `Image ${images.length + 1}` }]
}

/**
 * The images to offer when a saved design is opened again: the ones it uses.
 */
export function imagesFromUrls (urls) {
  return (urls || []).reduce((images, url) => addDesignImage(images, url), [])
}

/**
 * The name to show after a design turn: the steward's own name if they have
 * typed one or one is already there, otherwise the name the AI suggested.
 */
export function nameAfterTurn (session, suggestedName) {
  if (session.nameEdited || session.name.trim()) return session.name
  return typeof suggestedName === 'string' ? suggestedName.trim().slice(0, 60) : session.name
}

export const MAX_DESIGN_DOCUMENTS = 3

/**
 * The name to show for an uploaded file: the last part of its address.
 */
export function fileNameFromUrl (url) {
  try {
    const last = new URL(url).pathname.split('/').filter(Boolean).pop() || ''
    return decodeURIComponent(last)
  } catch (e) {
    return ''
  }
}

export const isPdfUrl = url => /\.pdf$/i.test(fileNameFromUrl(url))

/**
 * The document list with one more PDF. An address already listed is not added
 * twice, and anything that is not a PDF, or past the limit, is left out.
 */
export function addDesignDocument (documents, url) {
  if (!url || !isPdfUrl(url) || documents.length >= MAX_DESIGN_DOCUMENTS || documents.some(document => document.url === url)) return documents
  return [...documents, { url, name: fileNameFromUrl(url).slice(0, 100) }]
}

export const MAX_PICKED_POSTS = 6

/**
 * The picked-post list with one more post. A post already listed is not added twice.
 */
export function addDesignPost (posts, post) {
  if (!post?.id || posts.length >= MAX_PICKED_POSTS || posts.some(picked => String(picked.id) === String(post.id))) return posts
  return [...posts, { id: String(post.id), title: post.title || '', type: post.type || '' }]
}

// The model is sent at most this many of the newest messages (the server's MAX_DESIGN_MESSAGES);
// the page itself carries everything decided earlier
export const MAX_MESSAGES_FOR_MODEL = 40

/**
 * The newest messages of a stored conversation, to send with a design turn.
 */
export function messagesForModel (messages) {
  return messages.slice(-MAX_MESSAGES_FOR_MODEL)
}

/**
 * What is stored on the server for a session: { messages, draft }. The draft is the page as it
 * stands with what the steward has added for it; it is dropped once the page is saved.
 */
export function storedDesignerSession (session) {
  return {
    messages: session.messages,
    draft: {
      design: session.design,
      name: session.name,
      nameEdited: session.nameEdited,
      dirty: session.dirty,
      images: session.images,
      documents: session.documents,
      posts: session.posts,
      suggestions: session.suggestions,
      usageTotal: session.usageTotal
    }
  }
}

/**
 * The stewards who asked something, by id, from the server's list [{ id, name, avatarUrl }].
 */
export function authorsById (authors) {
  return (Array.isArray(authors) ? authors : []).reduce((byId, author) => author?.id ? { ...byId, [String(author.id)]: author } : byId, {})
}

/**
 * The session to start from when the designer opens: `saved` is an existing view's saved page,
 * { design, name, images } (empty for a new page), and `stored` what the server kept,
 * { messages, draft, version, authors } or null. A stored page only replaces the saved one if it was changed
 * (dirty), and a stored name only if the steward typed it.
 */
export function restoreDesignerSession (saved, stored) {
  const draft = stored?.draft || null
  const changed = !!draft?.dirty
  return {
    messages: Array.isArray(stored?.messages) ? stored.messages : [],
    authors: authorsById(stored?.authors),
    version: stored?.version || null,
    design: changed ? draft.design || null : saved.design || null,
    name: draft?.nameEdited ? draft.name || '' : saved.name || draft?.name || '',
    nameEdited: !!draft?.nameEdited,
    dirty: changed,
    images: changed ? draft.images || [] : saved.images || draft?.images || [],
    documents: draft?.documents || [],
    posts: draft?.posts || [],
    suggestions: draft?.suggestions || null,
    usageTotal: draft?.usageTotal || EMPTY_USAGE_TOTAL
  }
}
