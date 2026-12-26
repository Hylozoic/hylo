# Hylo developer playground

Standalone local app for trying Sign in with Hylo and personal API keys. It does not use the Hylo monorepo. Move this folder wherever you want, then:

```bash
npm install
npm run dev
```

Open http://localhost:4000.

`HYLO_ORIGIN` in `.env` is the server that hosts `/noo/oauth` and `/noo/graphql`. Copy `.env.example` to `.env` and point it at your backend (local default is `http://localhost:3001`).

## OAuth app

In the Hylo developer portal, register an app with this redirect URL:

`http://localhost:4000/api/oauth/callback`

Save the client id and secret in the playground. The secret stays in the local server session. Sign in uses the Authorization Code flow with PKCE (`openid profile email offline_access`).

## API key

Paste a `hylo_pat_` key into the API key form. GraphQL calls then send that key as a bearer token. Switch between the OAuth session and the key with the buttons on each card. A read-only key rejects mutations. Both credentials reject account changes such as setting a password.
