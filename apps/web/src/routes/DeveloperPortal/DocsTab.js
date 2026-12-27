import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

/**
 * API origin for this site. A key created here is only valid on this server.
 */
function apiOrigin () {
  if (typeof window === 'undefined') return 'https://hylo.com'
  return window.location.origin
}

const endpoint = `${apiOrigin()}/noo/graphql`
const authorizationUrl = `${apiOrigin()}/noo/oauth/auth`
const tokenUrl = `${apiOrigin()}/noo/oauth/token`
const schemaUrl = 'https://github.com/Hylozoic/hylo/blob/dev/apps/backend/api/graphql/schema.graphql'
const example = `curl ${endpoint} \\
  -H "Authorization: Bearer hylo_pat_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"query":"{ me { id name } }"}'`
const groupQuery = `{
  "query": "query ($id: ID, $slug: String) { group(id: $id, slug: $slug) { id name slug members { items { id name hasRegistered } } } }",
  "variables": {
    "slug": "GROUP_SLUG"
  }
}`
const postMutation = `{
  "query": "mutation ($data: PostInput) { createPost(data: $data) { id title } }",
  "variables": {
    "data": {
      "type": "discussion",
      "title": "Hello from the API",
      "details": "Posted with a personal API key.",
      "groupIds": ["GROUP_ID"]
    }
  }
}`

/**
 * Shows a snippet with a button that copies it.
 */
function CopyBlock ({ text, label }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const multiline = text.includes('\n')

  const handleCopy = async () => {
    await navigator.clipboard.writeText(text)
    setCopied(true)
  }

  return (
    <div className='flex items-start gap-2 bg-midground rounded-md p-3'>
      {multiline
        ? <pre className='m-0 flex-1 whitespace-pre-wrap break-all text-xs text-foreground'>{text}</pre>
        : <code className='flex-1 break-all bg-transparent text-sm text-foreground'>{text}</code>}
      <button
        type='button'
        className='shrink-0 text-xs text-foreground underline'
        aria-label={copied ? t('Copied') : `${t('Copy')} ${label}`}
        onClick={handleCopy}
      >
        {copied ? t('Copied') : t('Copy')}
      </button>
    </div>
  )
}

/**
 * Short quickstart for personal API keys and Sign in with Hylo.
 */
export default function DocsTab () {
  const { t } = useTranslation()

  return (
    <div className='space-y-6 text-sm' data-testid='developer-docs'>
      <section className='space-y-2'>
        <h2 className='text-base font-medium'>{t('Quickstart')}</h2>
        <p className='text-foreground/70'>
          {t('Send your API key as a Bearer token. Do not put it in the URL.')}
        </p>
        <p>{t('GraphQL endpoint')}</p>
        <CopyBlock text={endpoint} label={t('GraphQL endpoint')} />
        <CopyBlock text={example} label={t('Quickstart')} />
      </section>
      <section className='space-y-2'>
        <h2 className='text-base font-medium'>{t('Personal API keys')}</h2>
        <p className='text-foreground/70'>
          {t('A personal API key is for scripts and servers. A read and write key can change data. A read only key cannot.')}
        </p>
        <p className='text-foreground/70'>
          {t('Send a POST request with a JSON body that has query and variables. A read only key can run queries. A read and write key can also run mutations.')}
        </p>
        <h3 className='text-sm font-medium'>{t('Query a group')}</h3>
        <p className='text-foreground/70'>
          {t('Pass a slug or an id. If you pass both, only the slug is used.')}
        </p>
        <CopyBlock text={groupQuery} label={t('Query a group')} />
        <h3 className='text-sm font-medium'>{t('Create a post')}</h3>
        <p className='text-foreground/70'>
          {t('Create a discussion in a group you can post to.')}
        </p>
        <CopyBlock text={postMutation} label={t('Create a post')} />
        <p className='text-foreground/70'>
          {t('The full GraphQL schema is in')}{' '}
          <a href={schemaUrl} target='_blank' rel='noreferrer' className='text-foreground underline hover:text-foreground focus:text-foreground'>schema.graphql</a>.
        </p>
      </section>
      <section className='space-y-2'>
        <h2 className='text-base font-medium'>{t('Sign in with Hylo')}</h2>
        <p className='text-foreground/70'>
          {t('Register an OAuth app, then send people through the Authorization Code flow with PKCE. Hylo asks them to approve your app. The API then runs as that person.')}
        </p>
        <ol className='list-decimal space-y-3 pl-5 text-foreground/70'>
          <li>{t('Create an app under OAuth apps and save the client id and client secret. The secret is shown once. Redirect URLs must be https, or http on localhost.')}</li>
          <li>
            {t('Send the person to the authorization URL. Include client_id, redirect_uri, response_type=code, scope, state, code_challenge, and code_challenge_method=S256. scope must include openid. You can also request profile, email, address, phone, and offline_access.')}
            <p className='text-foreground mt-2'>{t('Authorization URL')}</p>
            <CopyBlock text={authorizationUrl} label={t('Authorization URL')} />
          </li>
          <li>{t('Hylo redirects to your redirect_uri with code and state. Check that state matches what you sent.')}</li>
          <li>
            {t('Exchange the code at the token URL. Send grant_type=authorization_code, client_id, client_secret, redirect_uri, code, and code_verifier. code_verifier is the random string you hashed for code_challenge.')}
            <p className='text-foreground mt-2'>{t('Token URL')}</p>
            <CopyBlock text={tokenUrl} label={t('Token URL')} />
          </li>
          <li>{t('Call the GraphQL endpoint with the access_token as a Bearer token.')}</li>
        </ol>
        <p className='text-foreground/70'>
          {t('People can revoke an app from')}{' '}
          <Link to='/my/authorized-apps' className='text-foreground underline'>{t('Authorized apps')}</Link>.
        </p>
      </section>
    </div>
  )
}
