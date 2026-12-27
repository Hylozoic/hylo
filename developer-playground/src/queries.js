export const PROFILE_QUERY = `query Profile {
  me {
    id
    name
    email
    avatarUrl
    bio
    location
    tagline
    memberships(first: 20) {
      id
      group { id name slug }
    }
  }
}`

export const GROUPS_QUERY = `query MyGroups {
  me {
    groups(first: 50, sortBy: "name", order: "ASC") {
      id
      name
      slug
    }
  }
}`

export const CREATE_POST_MUTATION = `mutation CreatePost($title: String, $details: String, $groupIds: [ID]) {
  createPost(data: { title: $title, details: $details, groupIds: $groupIds }) {
    id
    title
    details
    createdAt
    type
    creator { id name }
  }
}`

export const POST_QUERY = `query Post($id: ID) {
  post(id: $id) {
    id
    title
    details
    createdAt
    type
    creator { id name }
  }
}`

export const BLOCKED_MUTATION = `mutation BlockedAccountChange {
  updateMe(changes: { password: "playground-should-be-rejected" }) {
    id
  }
}`
