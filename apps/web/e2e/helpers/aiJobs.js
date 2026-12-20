/**
 * For specs that stub a Hylo Pro AI mutation. Those mutations return a
 * background job. The server normally pushes the finished job over the
 * socket, which a stubbed job never gets, so the page finds it by asking with
 * the FetchAiJob query, which it does once right away (see src/util/aiJob.js).
 * In a page.route handler:
 *
 *   if (isAiJobQuery(route)) return answerAiJobQuery(route)
 *   if (body.includes('DesignGroupViewTurn')) return fulfillWithAiJob(route, 'designGroupViewTurn', turn)
 *
 * fulfillWithAiJob answers the mutation with a pending job; when the page asks
 * for it, it is done with `result` (or failed, with { error } as the third
 * argument's failure), as if it had finished before the page started
 * listening. Otherwise the page would only ask again after its 10 second
 * fallback wait.
 */

const jobs = new Map()
let next = 0

export function isAiJobQuery (route) {
  return (route.request().postData() || '').includes('FetchAiJob')
}

const job = (id, entry, status) => ({
  id,
  kind: entry.kind,
  status,
  result: status === 'done' ? entry.result : null,
  error: status === 'failed' ? entry.error : null,
  errorCode: status === 'failed' ? 'AI_JOB_FAILED' : null
})

const json = (route, data) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) })

/** Answers a stubbed AI mutation (`field` is its name in data) with a pending job that will finish with `result`. */
export function fulfillWithAiJob (route, field, result, { kind = field, error = null } = {}) {
  next += 1
  const id = `e2e-ai-job-${process.pid}-${next}`
  jobs.set(id, { kind, result, error })
  return json(route, { [field]: job(id, jobs.get(id), 'pending') })
}

/** Answers the page asking for a job fulfillWithAiJob started. */
export function answerAiJobQuery (route) {
  const { variables } = JSON.parse(route.request().postData() || '{}')
  const entry = jobs.get(variables?.id)
  if (!entry) return json(route, { aiJob: null })
  return json(route, { aiJob: job(variables.id, entry, entry.error ? 'failed' : 'done') })
}
