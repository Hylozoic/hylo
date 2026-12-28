import { test } from '@playwright/test'

/** GraphQL as the page's user, sent outside the page so a busy page can't hold it up. */
export async function graphql (page, query, variables) {
  const res = await page.request.post('/noo/graphql', { data: { query, variables } })
  const json = await res.json()
  if (json.errors) throw new Error(JSON.stringify(json.errors))
  return json.data
}

/** A public group of the test's own, administered by the page's user, so other specs' posts stay out of it. */
export async function newGroup (page, name) {
  const slug = `e2e-${name}-${test.info().project.name}-${Date.now()}-${test.info().parallelIndex}`
  const groupName = `E2E ${slug}`
  const { createGroup } = await graphql(page, 'mutation ($data: GroupInput) { createGroup(data: $data) { id } }', {
    data: { name: groupName, slug, visibility: 1, accessibility: 1 }
  })
  return { id: createGroup.id, slug, name: groupName }
}
