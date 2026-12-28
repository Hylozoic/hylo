import yoga, { GRAPHQL_ENDPOINT } from '../api/graphql'
import bodyParser from 'body-parser'
import kue from 'kue'
import kueUI from 'kue-ui'
import isAdmin from '../api/policies/isAdmin'
import accessTokenAuth from '../api/policies/accessTokenAuth'
import rejectBlockedSession from '../api/policies/rejectBlockedSession'
import checkClientCredentials from '../api/policies/checkClientCredentials'
import cors from 'cors'
import { graphqlCorsOrigin } from './corsAllowedOrigins'
import oidc from '../api/services/OpenIDConnect'

export default function (app) {
  app.enable('trust proxy')

  // XXX: has to come before bodyParser?
  app.use('/noo/oauth', oidc.callback())

  app.use(rejectBlockedSession)

  // Capture raw body for Stripe webhook before JSON parsing
  app.use('/noo/stripe/webhook', bodyParser.raw({ type: 'application/json' }))

  // SendGrid signs the raw body of its delivery events
  app.use('/noo/hook/email-events', bodyParser.raw({ type: () => true, limit: '5mb' }))

  app.use(bodyParser.urlencoded({ extended: true }))
  // Pasted group boundaries are GeoJSON. A handful of town polygons already exceeds the 100kb default.
  app.use(bodyParser.json({ limit: '5mb' }))

  kueUI.setup({
    apiURL: '/noo/admin/kue/api',
    baseURL: '/noo/admin/kue'
  })

  app.use('/noo/admin/kue', isAdmin)
  app.use('/noo/admin/kue/api', kue.app)
  app.use('/noo/admin/kue', kueUI.app)

  app.use(GRAPHQL_ENDPOINT, cors({
    origin: graphqlCorsOrigin,
    methods: 'GET, POST, PUT, DELETE, OPTIONS, HEAD',
    credentials: true
  }))

  app.use(GRAPHQL_ENDPOINT, accessTokenAuth) // TODO: remove once all our URLs use JWTs
  app.use(GRAPHQL_ENDPOINT, checkClientCredentials) // To auth API calls
  app.use(GRAPHQL_ENDPOINT, yoga)
}
