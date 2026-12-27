import tokenAllocationLimits from './tokenAllocationLimits'

describe('tokenAllocationLimits', () => {
  it('uses 0 and 1 when a round has no limits', () => {
    expect(tokenAllocationLimits({})).toEqual({ minTokenAllocation: 0, maxTokenAllocation: 1 })
    expect(tokenAllocationLimits({ minTokenAllocation: null, maxTokenAllocation: null })).toEqual({
      minTokenAllocation: 0,
      maxTokenAllocation: 1
    })
  })

  it('keeps limits that are already set, including a minimum of 0', () => {
    expect(tokenAllocationLimits({ minTokenAllocation: 0, maxTokenAllocation: 40 })).toEqual({
      minTokenAllocation: 0,
      maxTokenAllocation: 40
    })
  })
})
