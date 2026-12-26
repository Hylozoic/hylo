export const SLUG_MAX_LENGTH = 40

export const slugValidatorRegex = /^[0-9a-z-]{2,40}$/

// Shape the backend's groupExists check accepts (Group.isStoredSlugValid). Space
// slugs are stored as `{parentSlug}-{localSlug}`, so they can be up to 81 characters.
export const storedSlugValidatorRegex = /^[0-9a-z-]{2,81}$/

// Derives a group handle from a group name. Punctuation is dropped
// rather than glued to its neighbours, and runs of hyphens are collapsed so
// "Bay & Delta  Watershed!" becomes "bay-delta-watershed".
export function nameToSlug (name) {
  return (name || '')
    .toLowerCase()
    .replace(/[^a-z0-9 -]/g, ' ')
    .trim()
    .replace(/[\s-]+/g, '-')
    .slice(0, SLUG_MAX_LENGTH)
    .replace(/^-+|-+$/g, '')
}
