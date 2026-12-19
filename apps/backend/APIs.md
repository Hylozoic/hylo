# Hylo API

Create your own credentials at [https://hylo.com/developer](https://hylo.com/developer).

There are two ways to call the API:

- **Personal API keys** for scripts and servers. A key acts as you and can make the same GraphQL calls you can. Choose read-only or read and write when you create it.
- **OAuth apps** for Sign in with Hylo. Register the app yourself, then use the Authorization Code flow with PKCE. Each person approves access on Hylo, and can revoke it later from their account settings.

The GraphQL endpoint is `https://hylo.com/noo/graphql`. Send the token in the `Authorization` header. Do not put it in the query string.

```
POST https://hylo.com/noo/graphql
Authorization: Bearer YOUR_TOKEN
Content-Type: application/json

{ "query": "{ me { id name } }" }
```

The schema is in [api/graphql/schema.graphql](api/graphql/schema.graphql).

## Personal API keys

Keys start with `hylo_pat_`. Hylo stores only a hash of the key and shows the full value once, when you create it. A key expires after 30, 90, or 365 days. You can name keys and revoke them at any time.

A read-only key can run queries. A read and write key can also run mutations, except ones that change the account itself: password, email, API keys, OAuth apps, and deactivating or deleting the account. Those require being signed in.

```
curl https://hylo.com/noo/graphql \
  -H "Authorization: Bearer hylo_pat_YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{"query":"{ me { id name } }"}'
```

Each key is limited to 300 requests per minute.

## OAuth apps

When you register an app you get a client id and a client secret. The secret is shown once. You can rotate it later. Redirect URLs must be https, except for localhost during development. PKCE is required.

Authorization URL: `https://hylo.com/noo/oauth/auth`

Token URL: `https://hylo.com/noo/oauth/token`

1. Send the person to the authorization URL:
   - `client_id`
   - `redirect_uri` — must match one you registered
   - `response_type=code`
   - `scope` — `openid` is required. Also available: `profile`, `email`, `address`, `phone`, `offline_access` (for a refresh token)
   - `state` — a random string you check on the way back
   - `code_challenge` and `code_challenge_method=S256`
2. Hylo redirects to your `redirect_uri` with `code` and `state`.
3. Exchange the code at the token URL (`grant_type=authorization_code`) with `client_id`, `client_secret`, `redirect_uri`, `code`, and `code_verifier`.
4. Call GraphQL with the `access_token` as a Bearer token. The call runs as the person who approved the app.

People can see and revoke apps from their account settings. Revoking an app invalidates its tokens.
