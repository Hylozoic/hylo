import { displayNameForView } from '@hylo/presenters/GroupViewPresenter'

const t = key => ({
  'view-funding-round-submissions': 'Submissions',
  'view-track-actions': 'Actions'
}[key] || key)

describe('displayNameForView unit terms', () => {
  it('uses the funding round unit term instead of the default Submissions label', () => {
    const view = { type: 'funding-round-submissions', name: 'view-funding-round-submissions' }
    const spaceGroup = { fundingRound: { submissionDescriptorPlural: 'Projects' } }
    expect(displayNameForView(view, t, { spaceGroup })).toBe('Projects')
  })

  it('uses the unit term when the submissions view has no stored name', () => {
    const view = { type: 'funding-round-submissions' }
    const spaceGroup = { fundingRound: { submissionDescriptorPlural: 'Projects' } }
    expect(displayNameForView(view, t, { spaceGroup })).toBe('Projects')
  })

  it('falls back to Submissions when the space has no unit term', () => {
    const view = { type: 'funding-round-submissions', name: 'view-funding-round-submissions' }
    expect(displayNameForView(view, t)).toBe('Submissions')
  })

  it('uses the track unit term instead of the default Actions label', () => {
    const view = { type: 'track-actions', name: 'view-track-actions' }
    const spaceGroup = { track: { actionDescriptorPlural: 'Steps' } }
    expect(displayNameForView(view, t, { spaceGroup })).toBe('Steps')
  })
})
