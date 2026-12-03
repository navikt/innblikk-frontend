export type DataMode = 'real' | 'proxy' | 'generated'

export type RuntimeConfig = {
  GCP_PROJECT_ID?: string
  BACKEND_WS_HOST?: string
  DATA_MODE?: DataMode
  UMAMI_DATASET?: string
  UMAMI_VIEWS_DATASET?: string
}

// Non-sensitive defaults. GCP_PROJECT_ID is a BigQuery project identifier
// (not a credential). The default is the PROD project — it's the baked-in
// fallback for the deployed app if runtime injection ever goes missing
// (prod querying prod is always safe; prod querying dev would be a bug).
// The server always injects its own GCP_PROJECT_ID via window.__RUNTIME_CONFIG__
// (dev locally, see env.js), so this default effectively never fires outside tests.
// Dataset defaults match dev/prod; the test environment injects umami_test / umami_views_test.
const DEFAULT_RUNTIME_CONFIG: Required<
  Pick<RuntimeConfig, 'GCP_PROJECT_ID' | 'UMAMI_DATASET' | 'UMAMI_VIEWS_DATASET'>
> = {
  GCP_PROJECT_ID: 'team-researchops-prod-01d6',
  UMAMI_DATASET: 'umami',
  UMAMI_VIEWS_DATASET: 'umami_views',
}

declare global {
  interface Window {
    __RUNTIME_CONFIG__?: RuntimeConfig
  }
}

const readWindowConfig = (): RuntimeConfig => {
  if (typeof window === 'undefined') return {}
  return window.__RUNTIME_CONFIG__ ?? {}
}

export const getRuntimeConfig = (): RuntimeConfig => ({
  ...DEFAULT_RUNTIME_CONFIG,
  ...readWindowConfig(),
})

const getRuntimeValue = (key: keyof RuntimeConfig): string => {
  const value = getRuntimeConfig()[key]
  // Values are never empty in practice (default + overrides are non-empty),
  // but guard anyway rather than returning `undefined` as a string.
  return value || ''
}

export const getGcpProjectId = (): string => getRuntimeValue('GCP_PROJECT_ID')
export const getUmamiDataset = (): string => getRuntimeValue('UMAMI_DATASET')
export const getUmamiViewsDataset = (): string => getRuntimeValue('UMAMI_VIEWS_DATASET')

// 'real' default: deployed/prod instances always run with credentials, and runtimeConfig
// injection is the only source of DATA_MODE — no injection means old/prod serving path.
export const getDataMode = (): DataMode => getRuntimeConfig().DATA_MODE ?? 'real'

export const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export const rawUmamiTableRegExp = (table: string, flags = ''): RegExp =>
  new RegExp(`${escapeRegExp(getUmamiDataset())}\\.${table}`, flags)

// Matches the tables that get automatic website/period filters. Group 1 is the dataset.table name,
// group 2 the view table (event_data/event/session), unset for public_website.
export const umamiFilterableTablesPattern = (): string =>
  `(${escapeRegExp(getUmamiViewsDataset())}\\.(event_data|event|session)|${escapeRegExp(getUmamiDataset())}\\.public_website)`

// Rewrites raw Umami tables (e.g. umami.public_website_event) to their umami_views equivalents.
export const rewriteRawUmamiTablesToViews = (sql: string): string => {
  const views = getUmamiViewsDataset()
  return sql
    .replace(rawUmamiTableRegExp('public_website_event', 'gi'), `${views}.event`)
    .replace(rawUmamiTableRegExp('public_session', 'gi'), `${views}.session`)
}

export {}
