import gql from 'graphql-tag'

/** What a signed-out visitor may know about a post they can't see (the backend decides). */
export default function fetchPostTeaser (postId) {
  return {
    type: 'FETCH_POST_TEASER',
    graphql: {
      query: gql`
        query FetchPostTeaser ($id: ID) {
          postTeaser (id: $id) {
            exists
            group {
              name
              slug
              avatarUrl
            }
          }
        }
      `,
      variables: { id: postId }
    }
  }
}
