export const FETCH_AI_JOB = 'FETCH_AI_JOB'

// The fields of an AiJob, for the mutations that start one to select too
export const AI_JOB_FIELDS = `
  id
  error
  errorCode
  kind
  result
  status
`

/**
 * Asks how a Hylo Pro AI job is going (see util/aiJob.js): the response
 * (payload.data.aiJob) is { id, kind, status, result, error, errorCode }, or
 * null once the job has expired.
 */
export default function fetchAiJob (id) {
  return {
    type: FETCH_AI_JOB,
    graphql: {
      query: `query FetchAiJob ($id: ID!) {
        aiJob(id: $id) {${AI_JOB_FIELDS}}
      }`,
      variables: { id }
    },
    meta: { id }
  }
}
