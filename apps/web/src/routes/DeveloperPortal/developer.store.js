const API_KEY_FIELDS = 'id name lastFour scope createdAt lastUsedAt expiresAt'
const APP_FIELDS = 'id name logoUrl homepageUrl privacyPolicyUrl redirectUris createdAt clientSecret'
const AUTHORIZED_FIELDS = 'id name logoUrl scopes grantedAt'

/**
 * Loads the current user's API keys. The token itself is never included.
 */
export function fetchApiKeys () {
  return {
    type: 'FETCH_API_KEYS',
    graphql: {
      query: `query FetchApiKeys { myApiKeys { ${API_KEY_FIELDS} } }`
    }
  }
}

/**
 * Creates an API key. The response includes the token once.
 */
export function createApiKey ({ name, scope, expiresInDays, password }) {
  return {
    type: 'CREATE_API_KEY',
    graphql: {
      query: `mutation CreateApiKey ($name: String!, $scope: String!, $expiresInDays: Int!, $password: String!) {
        createApiKey(name: $name, scope: $scope, expiresInDays: $expiresInDays, password: $password) {
          token
          apiKey { ${API_KEY_FIELDS} }
        }
      }`,
      variables: { name, scope, expiresInDays, password }
    }
  }
}

/**
 * Revokes one of the current user's API keys.
 */
export function revokeApiKey (id) {
  return {
    type: 'REVOKE_API_KEY',
    graphql: {
      query: `mutation RevokeApiKey ($id: ID!) {
        revokeApiKey(id: $id) { id }
      }`,
      variables: { id }
    }
  }
}

/**
 * Loads OAuth apps the current user has registered.
 */
export function fetchDeveloperApps () {
  return {
    type: 'FETCH_DEVELOPER_APPS',
    graphql: {
      query: `query FetchDeveloperApps { myDeveloperApps { ${APP_FIELDS} } }`
    }
  }
}

/**
 * Registers an OAuth app. The client secret is on the response once.
 */
export function createDeveloperApp (input) {
  return {
    type: 'CREATE_DEVELOPER_APP',
    graphql: {
      query: `mutation CreateDeveloperApp ($name: String!, $redirectUris: [String]!, $homepageUrl: String, $logoUrl: String, $privacyPolicyUrl: String) {
        createDeveloperApp(name: $name, redirectUris: $redirectUris, homepageUrl: $homepageUrl, logoUrl: $logoUrl, privacyPolicyUrl: $privacyPolicyUrl) {
          ${APP_FIELDS}
        }
      }`,
      variables: input
    }
  }
}

/**
 * Updates an OAuth app the current user owns.
 */
export function updateDeveloperApp (input) {
  return {
    type: 'UPDATE_DEVELOPER_APP',
    graphql: {
      query: `mutation UpdateDeveloperApp ($id: ID!, $name: String, $redirectUris: [String], $homepageUrl: String, $logoUrl: String, $privacyPolicyUrl: String) {
        updateDeveloperApp(id: $id, name: $name, redirectUris: $redirectUris, homepageUrl: $homepageUrl, logoUrl: $logoUrl, privacyPolicyUrl: $privacyPolicyUrl) {
          ${APP_FIELDS}
        }
      }`,
      variables: input
    }
  }
}

/**
 * Replaces an OAuth app's client secret. The new secret is returned once.
 */
export function rotateDeveloperAppSecret (id) {
  return {
    type: 'ROTATE_DEVELOPER_APP_SECRET',
    graphql: {
      query: `mutation RotateDeveloperAppSecret ($id: ID!) {
        rotateDeveloperAppSecret(id: $id) { ${APP_FIELDS} }
      }`,
      variables: { id }
    }
  }
}

/**
 * Deletes an OAuth app the current user registered.
 */
export function deleteDeveloperApp (id) {
  return {
    type: 'DELETE_DEVELOPER_APP',
    graphql: {
      query: `mutation DeleteDeveloperApp ($id: ID!) {
        deleteDeveloperApp(id: $id) { success }
      }`,
      variables: { id }
    }
  }
}

/**
 * Loads OAuth apps the current user has allowed to act as them.
 */
export function fetchAuthorizedApps () {
  return {
    type: 'FETCH_AUTHORIZED_APPS',
    graphql: {
      query: `query FetchAuthorizedApps { myAuthorizedApps { ${AUTHORIZED_FIELDS} } }`
    }
  }
}

/**
 * Revokes the current user's grant to an OAuth app.
 */
export function revokeAuthorizedApp (clientId) {
  return {
    type: 'REVOKE_AUTHORIZED_APP',
    graphql: {
      query: `mutation RevokeAuthorizedApp ($clientId: ID!) {
        revokeAuthorizedApp(clientId: $clientId) { success }
      }`,
      variables: { clientId }
    }
  }
}

/**
 * Reads the first GraphQL error message off a failed dispatch result.
 */
export function messageFromResult (result) {
  return result?.payload?.errors?.[0]?.message || result?.payload?.message || result?.error?.message
}
