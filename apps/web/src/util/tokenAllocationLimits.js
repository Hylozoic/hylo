/** Tokens allowed on one submission. An unset minimum is 0 and an unset maximum is 1. */
export default function tokenAllocationLimits (round) {
  const min = round?.minTokenAllocation
  const max = round?.maxTokenAllocation
  return {
    minTokenAllocation: min == null || min === '' ? 0 : Number(min),
    maxTokenAllocation: max == null || max === '' ? 1 : Number(max)
  }
}
