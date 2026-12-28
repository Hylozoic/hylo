// Sorts a copy: the submissions can be the round's own array in the store
export function sortSubmissions (posts, sortByTokens) {
  return [...posts].sort((a, b) => {
    if (sortByTokens) {
      return (b.totalTokensAllocated || 0) - (a.totalTokensAllocated || 0) || b.id - a.id
    }
    return b.id - a.id
  })
}
