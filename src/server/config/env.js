import dotenv from 'dotenv'

// Load .env file BEFORE accessing any process.env values
dotenv.config()

const normalizeBaseUrl = (value) => {
  if (!value) return value
  if (/^https?:\/\//i.test(value)) return value
  return `http://${value}`
}

export const BIGQUERY_TIMEZONE = 'Europe/Oslo'
// Use the ansatt-facing ingress (not .intern.dev.nav.no) so contributors on
// ansatt-only network access (no naisdevice) can run the frontend locally
// against the real dev backend without any extra network setup.
const defaultDevBackendBaseUrl =
  process.env.NODE_ENV === 'production' ? undefined : 'https://innblikk-backend.ansatt.dev.nav.no'

// MOCK_BACKEND=true: an in-memory stand-in for innblikk-backend is started by server.js and used
// instead of the dev backend (no BACKEND_TOKEN or network access needed). See server/mock/mockBackend.js.
export const MOCK_BACKEND = process.env.MOCK_BACKEND === 'true' && process.env.NODE_ENV !== 'production'
export const MOCK_BACKEND_PORT = Number(process.env.MOCK_BACKEND_PORT) || 8087

export const BACKEND_BASE_URL = MOCK_BACKEND
  ? `http://127.0.0.1:${MOCK_BACKEND_PORT}`
  : normalizeBaseUrl(process.env.BACKEND_BASE_URL || defaultDevBackendBaseUrl)

// Same rationale as BACKEND_BASE_URL/GCP_PROJECT_ID above for GCP_PROJECT_ID: default to the
// real dev value locally so a contributor can `pnpm run server` with zero config.
//
// SITEIMPROVE_BASE_URL has no such default: the value points at reops-proxy's Siteimprove
// sub-routes, and hitting its ansatt ingress (reops-proxy.ansatt.dev.nav.no/siteimprove) from
// a path-A laptop would need the shared dev token — which that proxy doesn't require for
// Siteimprove today. Left unset locally — the siteimprove proxy route degrades gracefully
// per-request instead (see siteimproveRoutes.js), same as any other unreachable upstream.
const isProduction = process.env.NODE_ENV === 'production'
const defaultDevGcpProjectId = isProduction ? undefined : 'team-researchops-dev-4396'

export const SITEIMPROVE_BASE_URL = normalizeBaseUrl(process.env.SITEIMPROVE_BASE_URL)
export const GCP_PROJECT_ID = process.env.GCP_PROJECT_ID || defaultDevGcpProjectId
export const BACKEND_WS_HOST = process.env.BACKEND_WS_HOST || undefined

// BigQuery datasets. Dev/prod use the defaults; the test environment shares the dev project
// but reads from its own datasets (umami_test / umami_views_test).
export const UMAMI_DATASET = process.env.UMAMI_DATASET || 'umami'
export const UMAMI_VIEWS_DATASET = process.env.UMAMI_VIEWS_DATASET || 'umami_views'

// Where a path-A local server (BigQuery generated-data mode, no GCP creds) sends the few
// read-only reference-data lookups that must return REAL dev data (currently just the
// registered website list — see websiteRoutes.js). reops-proxy is a dedicated guarded
// passthrough app, gated only by the shared dev-only static token (BACKEND_TOKEN locally —
// same secret as innblikk-backend's DEV_LOCAL_AUTH_TOKEN). Must use the `ekstern.dev.nav.no`
// ingress: `ansatt.dev.nav.no` is SSO-gated platform-wide (302 to login for any request
// without a browser SSO session), so server-to-server calls can never pass it. Only used
// when the generated-data client is active, so prod/deployed instances never take this path.
const defaultBigQueryProxyBaseUrl = isProduction ? undefined : 'https://reops-proxy.ekstern.dev.nav.no'
export const BIGQUERY_PROXY_BASE_URL = normalizeBaseUrl(
  process.env.BIGQUERY_PROXY_BASE_URL || defaultBigQueryProxyBaseUrl,
)

// Gemini Enterprise Agent Platform (formerly "Vertex AI") — used by the experimental /copilot chat.
// Swap the model later via env var.
//
// Location: europe-west4 (Netherlands) — deliberate choice, confirmed intentional Aug 2026.
// BigQuery data (the actual analytics/traffic data) stays in europe-north1 (Finland) per every
// BigQuery call in this app (see e.g. helpers.js) — only the Gemini model calls (SQL generation
// reasoning, not the underlying analytics data itself) route through Netherlands instead.
// Accepted tradeoff, not an oversight: Copilot doesn't send PII through Gemini (website
// names/domains/aggregate SQL only), and both regions are EU.
//
// Only the Gemini 2.5 family is actually usable via the public Vertex AI API for this project
// (team-researchops-prod-01d6) as of Aug 2026, confirmed via direct REST calls to
// europe-west4-aiplatform.googleapis.com and europe-north1-aiplatform.googleapis.com:
//   - gemini-2.5-flash-lite: works
//   - gemini-2.5-flash: works
//   - gemini-2.0-flash-lite, gemini-3.1-flash-lite, gemini-3-flash-preview, gemini-3.5-flash,
//     gemini-3.6-flash, gemini-3.5-flash-lite: all 404 ("Publisher model ... not found or your
//     project does not have access to it")
// This is NOT the vertexai.allowedModels org policy (effective policy = Allow All, confirmed via
// Console) and NOT a region issue (identical 404 both regions, and the gcp.restrictEndpointUsage
// org policy blocks the global/eu multi-region endpoints anyway, so only regional endpoints are
// usable at all). Being able to "test" a model in the Model Garden Studio playground does NOT
// mean it's available here either — Studio calls Google's internal console backend
// (cloudconsole-pa.clients6.google.com / AiplatformEntityService), a separate code path from the
// public API with its own access rules, decoupled from what's actually granted to this project.
// Bottom line: 3.x-gen models need a Google-side entitlement grant (support ticket/account team),
// not something fixable via Console org policy or API enablement. Using gemini-2.5-flash as the
// default: same access tier as flash-lite but noticeably better reasoning/tool-calling for the
// agent loop, still cheap in absolute terms ($0.30/$2.50 per 1M input/output tokens vs
// $0.10/$0.40 for flash-lite).
export const GEMINI_LOCATION = process.env.GEMINI_LOCATION || 'europe-west4'
export const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash'

// Website management (reops-clean-to-enriched /api/manage/websites). Intentionally NO local
// defaults: the management BFF is fail-closed, so an unset target locally just makes the
// routes answer 503 (unavailable) — never fall back to a static token or guessed URL.
// NAIS sets these per environment (dev -> dev cluster service, prod -> prod cluster service).
export const WEBSITE_MANAGEMENT_BASE_URL = normalizeBaseUrl(process.env.WEBSITE_MANAGEMENT_BASE_URL)
export const WEBSITE_MANAGEMENT_OBO_SCOPE = process.env.WEBSITE_MANAGEMENT_OBO_SCOPE || undefined

// Self-service website management for non-ReOps users is not live: enabled only locally and in
// the dev cluster. Prod keeps the management API ReOps-only. Override with
// WEBSITE_SELF_SERVICE_ENABLED=true|false.
const selfServiceOverride = process.env.WEBSITE_SELF_SERVICE_ENABLED
export const WEBSITE_SELF_SERVICE_ENABLED =
  selfServiceOverride === 'true' ||
  (selfServiceOverride !== 'false' &&
    (process.env.NODE_ENV !== 'production' || (process.env.NAIS_CLUSTER_NAME ?? '').startsWith('dev')))

if (!BACKEND_BASE_URL) {
  throw new Error('Missing env var: BACKEND_BASE_URL')
}
if (!GCP_PROJECT_ID) {
  throw new Error('Missing env var: GCP_PROJECT_ID')
}
// SITEIMPROVE_BASE_URL is intentionally NOT required at boot — see comment above.
// Missing it locally just makes the siteimprove proxy route fail gracefully per-request.
