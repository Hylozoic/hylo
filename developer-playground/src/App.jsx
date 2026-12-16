import { useEffect, useState } from 'react'
import { getStatus, getUserinfo, postJson, runGraphql } from './api'
import {
  BLOCKED_MUTATION,
  CREATE_POST_MUTATION,
  GROUPS_QUERY,
  POST_QUERY,
  PROFILE_QUERY
} from './queries'

const DEFAULT_QUERY = '{ me { id name } }'

/**
 * Local playground for Sign in with Hylo and personal API keys.
 */
export default function App () {
  const [status, setStatus] = useState(null)
  const [banner, setBanner] = useState('')
  const [busy, setBusy] = useState('')
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [groups, setGroups] = useState([])
  const [groupId, setGroupId] = useState('')
  const [title, setTitle] = useState('Playground post')
  const [details, setDetails] = useState('Created from the Hylo developer playground.')
  const [postId, setPostId] = useState('')
  const [customQuery, setCustomQuery] = useState(DEFAULT_QUERY)
  const [customVariables, setCustomVariables] = useState('')
  const [result, setResult] = useState(null)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const oauthError = params.get('error')
    if (oauthError) {
      setBanner(oauthError)
      window.history.replaceState({}, '', '/')
    }
    getStatus()
      .then(next => {
        setStatus(next)
        if (next.oauth?.clientId) setClientId(next.oauth.clientId)
      })
      .catch(error => setBanner(error.message))
  }, [])

  const graphqlReady = status?.mode === 'apiKey'
    ? status.apiKey.set
    : status?.mode === 'oauth' && status.oauth.signedIn
  const appDirty = clientId.trim() !== (status?.oauth?.clientId || '') || clientSecret.trim() !== ''
  const canSignIn = Boolean(status?.oauth?.configured && !appDirty)

  /**
   * Replaces the session view after a settings call.
   */
  function applyStatus (next) {
    setStatus(next)
    setBanner('')
  }

  /**
   * Runs a labeled GraphQL operation and stores groups or the new post id when present.
   */
  async function runLabeled (label, query, variables) {
    setBusy(label)
    setBanner('')
    try {
      const next = await runGraphql(query, variables)
      setResult({ label, ...next })
      const foundGroups = groupsFrom(next.body)
      if (foundGroups) {
        setGroups(foundGroups)
        setGroupId(current => current || foundGroups[0]?.id || '')
      }
      const createdId = next.body?.data?.createPost?.id
      if (createdId) setPostId(createdId)
      if (next.body?.errors?.length) setBanner(next.body.errors.map(error => error.message).join('\n'))
      else if (next.body?.error) setBanner(next.body.error)
    } catch (error) {
      setBanner(error.message)
    } finally {
      setBusy('')
    }
  }

  /**
   * Saves the OAuth client. A blank secret keeps the one already stored on the server.
   */
  async function handleSaveApp (event) {
    event.preventDefault()
    setBusy('save-app')
    try {
      const next = await postJson('/api/oauth/app', { clientId, clientSecret })
      applyStatus(next)
      setClientSecret('')
    } catch (error) {
      setBanner(error.message)
    } finally {
      setBusy('')
    }
  }

  /**
   * Stores the API key on the server and selects it for GraphQL calls.
   */
  async function handleSaveKey (event) {
    event.preventDefault()
    setBusy('save-key')
    try {
      const next = await postJson('/api/api-key', { apiKey })
      applyStatus(next)
      setApiKey('')
    } catch (error) {
      setBanner(error.message)
    } finally {
      setBusy('')
    }
  }

  /**
   * Switches which saved credential GraphQL calls use.
   */
  async function handleMode (mode) {
    setBusy(mode)
    try {
      applyStatus(await postJson('/api/mode', { mode }))
    } catch (error) {
      setBanner(error.message)
    } finally {
      setBusy('')
    }
  }

  /**
   * Asks Hylo for a new access token.
   */
  async function handleRefresh () {
    setBusy('refresh')
    try {
      applyStatus(await postJson('/api/oauth/refresh'))
    } catch (error) {
      setBanner(error.message)
      setStatus(await getStatus().catch(() => status))
    } finally {
      setBusy('')
    }
  }

  /**
   * Drops the OAuth tokens and leaves the saved client in place.
   */
  async function handleSignOut () {
    setBusy('sign-out')
    try {
      applyStatus(await postJson('/api/oauth/sign-out'))
    } catch (error) {
      setBanner(error.message)
    } finally {
      setBusy('')
    }
  }

  /**
   * Forgets the API key stored in the server session.
   */
  async function handleClearKey () {
    setBusy('clear-key')
    try {
      applyStatus(await postJson('/api/api-key/clear'))
    } catch (error) {
      setBanner(error.message)
    } finally {
      setBusy('')
    }
  }

  /**
   * Copies the redirect URL that must be registered on the OAuth app.
   */
  async function handleCopyRedirect () {
    try {
      await navigator.clipboard.writeText(status?.redirectUri || '')
      setBanner('Redirect URL copied')
    } catch (error) {
      setBanner('Could not copy the redirect URL')
    }
  }

  /**
   * Creates a post in the selected group, then the result panel shows it.
   */
  function handleCreatePost () {
    runLabeled('Create post', CREATE_POST_MUTATION, {
      title,
      details,
      groupIds: [groupId]
    })
  }

  /**
   * Loads the post whose id is in the form.
   */
  function handleLoadPost () {
    runLabeled('Post', POST_QUERY, { id: postId })
  }

  /**
   * Runs the custom query box. Variables are optional JSON.
   */
  function handleCustomQuery () {
    let variables
    const raw = customVariables.trim()
    if (raw) {
      try {
        variables = JSON.parse(raw)
      } catch (error) {
        setBanner('Variables must be JSON')
        return
      }
    }
    runLabeled('Custom query', customQuery, variables)
  }

  /**
   * Loads the OIDC userinfo document for the signed-in OAuth session.
   */
  async function handleUserinfo () {
    setBusy('userinfo')
    setBanner('')
    try {
      const next = await getUserinfo()
      setResult({ label: 'Userinfo', ...next })
      if (next.body?.error) setBanner(typeof next.body.error === 'string' ? next.body.error : 'Userinfo failed')
    } catch (error) {
      setBanner(error.message)
    } finally {
      setBusy('')
    }
  }

  const person = result?.body?.data?.me
  const profile = person && (person.name || person.email || person.bio || person.avatarUrl) ? person : null
  const post = result?.body?.data?.createPost || result?.body?.data?.post

  return (
    <main>
      <header className='page-header'>
        <div>
          <h1>Hylo developer playground</h1>
          <p>Sign in with Hylo, or call GraphQL with a personal API key. The client secret, tokens, and key stay on this local server.</p>
        </div>
        <StatusLine status={status} />
      </header>

      {banner ? <p className='banner' role='status'>{banner}</p> : null}

      <div className='layout'>
        <div className='stack'>
          <section className='card'>
            <h2>OAuth app</h2>
            <p className='hint'>Register this redirect URL on the app, then save the client id and secret here.</p>
            <div className='redirect-row'>
              <code>{status?.redirectUri || 'http://localhost:4000/api/oauth/callback'}</code>
              <button type='button' onClick={handleCopyRedirect}>Copy</button>
            </div>
            <form onSubmit={handleSaveApp} className='stack'>
              <label>
                Client id
                <input value={clientId} onChange={event => setClientId(event.target.value)} autoComplete='off' spellCheck='false' />
              </label>
              <label>
                Client secret
                <input
                  type='password'
                  value={clientSecret}
                  onChange={event => setClientSecret(event.target.value)}
                  autoComplete='off'
                  placeholder={status?.oauth?.configured ? 'Saved on the server. Enter a new one to replace it.' : ''}
                />
              </label>
              <div className='row'>
                <button type='submit' disabled={busy === 'save-app'}>Save app</button>
                <button type='button' disabled={!canSignIn} onClick={() => { window.location.assign('/api/oauth/start') }}>Sign in with Hylo</button>
                {status?.oauth?.signedIn ? <button type='button' onClick={handleSignOut}>Sign out</button> : null}
              </div>
            </form>
            {status?.oauth?.signedIn ? (
              <p className='hint'>
                Signed in{status.oauth.scope ? ` · ${status.oauth.scope}` : ''}
                {status.oauth.expiresAt ? ` · access token until ${formatTime(status.oauth.expiresAt)}` : ''}
                {status.oauth.hasRefreshToken ? ' · refresh token saved' : ''}
              </p>
            ) : null}
            <div className='row'>
              <button type='button' onClick={handleRefresh} disabled={!status?.oauth?.hasRefreshToken || busy === 'refresh'}>Refresh token</button>
              <button type='button' onClick={() => handleMode('oauth')} disabled={!status?.oauth?.signedIn || status?.mode === 'oauth'}>Use OAuth for GraphQL</button>
            </div>
          </section>

          <section className='card'>
            <h2>API key</h2>
            <p className='hint'>A personal key acts as you. It is not an OAuth login. Paste a hylo_pat_ key. It is stored only in this server session.</p>
            <form onSubmit={handleSaveKey} className='stack'>
              <label>
                API key
                <input
                  type='text'
                  name='hylo-api-key'
                  value={apiKey}
                  onChange={event => setApiKey(event.target.value)}
                  autoComplete='off'
                  spellCheck='false'
                  placeholder={status?.apiKey?.set ? `Saved · …${status.apiKey.lastFour}` : 'hylo_pat_…'}
                />
              </label>
              <div className='row'>
                <button type='submit' disabled={busy === 'save-key'}>Save key</button>
                <button type='button' onClick={handleClearKey} disabled={!status?.apiKey?.set}>Clear key</button>
                <button type='button' onClick={() => handleMode('apiKey')} disabled={!status?.apiKey?.set || status?.mode === 'apiKey'}>Use key for GraphQL</button>
              </div>
            </form>
          </section>

          <section className='card'>
            <h2>GraphQL</h2>
            <p className='hint'>{`Calls go to ${status?.hyloOrigin || 'Hylo'}/noo/graphql with the active credential.`}</p>
            <div className='row'>
              <button type='button' disabled={!graphqlReady || !!busy} onClick={() => runLabeled('Profile', PROFILE_QUERY)}>Profile</button>
              <button type='button' disabled={!graphqlReady || !!busy} onClick={() => runLabeled('My groups', GROUPS_QUERY)}>My groups</button>
              <button type='button' disabled={!status?.oauth?.signedIn || !!busy} onClick={handleUserinfo}>Userinfo</button>
              <button type='button' disabled={!graphqlReady || !!busy} onClick={() => runLabeled('Blocked action', BLOCKED_MUTATION)}>Blocked action</button>
            </div>
            <p className='hint'>Blocked action calls updateMe with a password. Tokens are rejected before the account changes. A read-only key rejects every mutation, including Create post.</p>
            <label>
              Group
              <select value={groupId} onChange={event => setGroupId(event.target.value)}>
                <option value=''>Load groups first</option>
                {groups.map(group => (
                  <option key={group.id} value={group.id}>{group.name} ({group.slug})</option>
                ))}
              </select>
            </label>
            <label>
              Post title
              <input value={title} onChange={event => setTitle(event.target.value)} />
            </label>
            <label>
              Post details
              <textarea rows={3} value={details} onChange={event => setDetails(event.target.value)} />
            </label>
            <div className='row'>
              <button type='button' disabled={!graphqlReady || !groupId || !title.trim() || !!busy} onClick={handleCreatePost}>Create post</button>
            </div>
            <label>
              Post id
              <input value={postId} onChange={event => setPostId(event.target.value)} spellCheck='false' />
            </label>
            <div className='row'>
              <button type='button' disabled={!graphqlReady || !postId.trim() || !!busy} onClick={handleLoadPost}>Load post</button>
            </div>
            <label>
              Custom query
              <textarea rows={5} value={customQuery} onChange={event => setCustomQuery(event.target.value)} spellCheck='false' />
            </label>
            <label>
              Variables JSON
              <textarea rows={3} value={customVariables} onChange={event => setCustomVariables(event.target.value)} spellCheck='false' placeholder='{ "id": "1" }' />
            </label>
            <div className='row'>
              <button type='button' disabled={!graphqlReady || !customQuery.trim() || !!busy} onClick={handleCustomQuery}>Run query</button>
            </div>
          </section>
        </div>

        <section className='card result'>
          <h2>{result ? result.label : 'Result'}{result ? ` · HTTP ${result.status}` : ''}</h2>
          {profile ? <ProfileView person={profile} /> : null}
          {post ? <PostView post={post} /> : null}
          <pre>{result ? JSON.stringify(result.body, null, 2) : 'Run an action to see the response.'}</pre>
        </section>
      </div>
    </main>
  )
}

/**
 * Shows which credential the next GraphQL call will use.
 */
function StatusLine ({ status }) {
  if (!status) return <p className='status'>Loading session…</p>
  if (status.mode === 'oauth' && status.oauth.signedIn) {
    return <p className='status'>Active: OAuth access token</p>
  }
  if (status.mode === 'apiKey' && status.apiKey.set) {
    return <p className='status'>Active: API key …{status.apiKey.lastFour}</p>
  }
  return <p className='status'>No credential selected</p>
}

/**
 * Renders the profile fields returned by the me query.
 */
function ProfileView ({ person }) {
  const memberships = Array.isArray(person.memberships) ? person.memberships : []
  return (
    <div className='readable'>
      <div className='profile-head'>
        {person.avatarUrl ? <img src={person.avatarUrl} alt='' /> : null}
        <div>
          <h3>{person.name || 'Profile'}</h3>
          <p>{person.email}</p>
          {person.tagline ? <p>{person.tagline}</p> : null}
          {person.location ? <p>{person.location}</p> : null}
        </div>
      </div>
      {person.bio ? <p>{person.bio}</p> : null}
      {memberships.length ? (
        <ul>
          {memberships.map(membership => (
            <li key={membership.id}>{membership.group?.name || membership.group?.id}</li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

/**
 * Renders a post returned by create or load.
 */
function PostView ({ post }) {
  return (
    <article className='readable'>
      <h3>{post.title || 'Post'}</h3>
      {post.details ? <p>{post.details}</p> : null}
      <p className='hint'>
        {post.creator?.name ? `${post.creator.name} · ` : ''}
        {post.createdAt ? formatTime(post.createdAt) : ''}
        {post.id ? ` · ${post.id}` : ''}
      </p>
    </article>
  )
}

/**
 * Pulls a group list out of a profile or groups response.
 */
function groupsFrom (body) {
  const me = body?.data?.me
  if (!me) return null
  if (Array.isArray(me.groups)) return me.groups.filter(group => group?.id)
  if (Array.isArray(me.memberships)) {
    return me.memberships.map(membership => membership.group).filter(group => group?.id)
  }
  return null
}

/**
 * Formats an ISO date or epoch milliseconds for the session panel.
 */
function formatTime (value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return date.toLocaleString()
}
