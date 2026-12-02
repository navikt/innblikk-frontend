import { format as formatSql } from 'sql-formatter'
import { UMAMI_DATASET } from '../../bigquery/datasets.js'
import { logger } from '../../logger.js'

/**
 * Maximum bytes a single query is allowed to scan (500 GB).
 * BigQuery will abort the job before executing if it would exceed this.
 * Must be passed as a string to the BigQuery client.
 */
export const MAX_BYTES_BILLED = String(500 * 1024 ** 3)

/**
 * Ensures the BigQuery client is initialized.
 * Sends a 500 response and returns false if not.
 */
export function requireBigQuery(bigquery, res) {
  if (!bigquery) {
    res.status(500).json({ error: 'BigQuery client not initialized' })
    return false
  }
  return true
}

/**
 * Extracts the authenticated user's NAV ident from the request.
 */
export function getNavIdent(req) {
  return req.user?.navIdent || 'UNKNOWN'
}

/**
 * Fetches the list of registered websites (id, name, domain, ...) from BigQuery.
 * Shared by `websiteRoutes.js` (`GET /api/bigquery/websites`) and the copilot chat
 * route, which needs the domain → website_id mapping to resolve questions like
 * "how many visitors did nav.no have yesterday" to the right `website_id`.
 */
export async function getWebsitesList(bigquery, GCP_PROJECT_ID, navIdent, addAuditLogging) {
  // public_website is append-only: each create/update in reops-clean-to-enriched appends
  // a new row per website_id, so dedupe to the latest updated_at per website_id. Plain
  // GROUP BY + ANY_VALUE(domain) was non-deterministic and could return a stale domain.
  //
  // The dedupe MUST happen before the tombstone filter: soft delete appends a final row
  // with deleted_at set, so filtering deleted_at before picking the latest version would
  // resurrect the pre-delete version of a deleted website.
  const query = `
    SELECT
        website_id as id,
        name,
        domain,
        share_id as shareId,
        team_id as teamId,
        created_at as createdAt,
        updated_at as updatedAt
    FROM \`${GCP_PROJECT_ID}.${UMAMI_DATASET}.public_website\`
    WHERE name IS NOT NULL
    QUALIFY ROW_NUMBER() OVER (PARTITION BY website_id ORDER BY updated_at DESC, deleted_at DESC NULLS LAST) = 1
      AND deleted_at IS NULL
    ORDER BY name
  `

  const [job] = await bigquery.createQueryJob(
    addAuditLogging(
      {
        query,
        location: 'europe-north1',
        maximumBytesBilled: MAX_BYTES_BILLED,
      },
      navIdent,
      'Nettsidevelger',
    ),
  )

  const [rows] = await job.getQueryResults()

  return rows.map((row) => {
    const unwrap = (v) => (v && typeof v === 'object' && v.value ? v.value : v)
    return { ...row, createdAt: unwrap(row.createdAt), updatedAt: unwrap(row.updatedAt) }
  })
}

/**
 * Runs a BigQuery dry-run to estimate query cost.
 * Returns a queryStats object, or null if the dry run fails.
 */
export async function getDryRunStats(
  bigquery,
  { query, location = 'europe-north1', params, navIdent, analysisType },
  addAuditLogging,
) {
  try {
    const jobConfig = {
      query,
      location,
      dryRun: true,
    }
    if (params) jobConfig.params = params

    const [dryRunJob] = await bigquery.createQueryJob(addAuditLogging(jobConfig, navIdent, analysisType))

    const stats = dryRunJob.metadata.statistics
    const bytesProcessed = parseInt(stats.totalBytesProcessed)
    const gbProcessed = (bytesProcessed / 1024 ** 3).toFixed(2)
    const estimatedCostUSD = ((bytesProcessed / 1024 ** 4) * 6.25).toFixed(3)

    return {
      totalBytesProcessed: bytesProcessed,
      totalBytesProcessedGB: gbProcessed,
      estimatedCostUSD,
    }
  } catch (err) {
    logger.info({ error: err.message, label: analysisType || 'DryRun' }, 'Dry run failed')
    return null
  }
}

/**
 * SQL snippet for normalizing URL paths (strips query/fragment, collapses slashes, trims trailing slash).
 * @param {string} [column='url_path'] — The column name to normalise.
 */
export function normalizeUrlSql(column = 'url_path') {
  return `
    CASE
      WHEN RTRIM(REGEXP_REPLACE(REGEXP_REPLACE(${column}, r'[?#].*', ''), r'//+', '/'), '/') = ''
      THEN '/'
      ELSE RTRIM(REGEXP_REPLACE(REGEXP_REPLACE(${column}, r'[?#].*', ''), r'//+', '/'), '/')
    END`
}

/**
 * SQL snippet for normalizing URL query strings.
 * @param {string} [column='url_query'] — The column name to normalise.
 */
export function normalizeUrlQuerySql(column = 'url_query') {
  return `
    COALESCE(REGEXP_REPLACE(REGEXP_REPLACE(${column}, r'^[?]', ''), r'#.*$', ''), '')`
}

/**
 * Reads a sidegruppe's match rules off `req.query`/`req.body` (repeated
 * `sidegroup<Field>` params, e.g. `sidegroupInclude`, `sidegroupExact`).
 * Returns null if none are present.
 */
export function parseSidegroupFilterFromRequest(source) {
  const toArray = (v) => (v === undefined ? [] : Array.isArray(v) ? v : [v])
  const include = toArray(source.sidegroupInclude)
  const exclude = toArray(source.sidegroupExclude)
  const exact = toArray(source.sidegroupExact)
  const startWith = toArray(source.sidegroupStartWith)
  const endWith = toArray(source.sidegroupEndWith)
  if (!include.length && !exclude.length && !exact.length && !startWith.length && !endWith.length) return null
  return { include, exclude, exact, startWith, endWith }
}

/**
 * Builds a parameterized boolean SQL expression matching `columnExpr` against a
 * sidegruppe's include/exact/startWith/endWith rules (OR-ed together), minus its
 * exclude rules. Mutates `params` with the query parameters it introduces.
 */
export function buildSidegroupClause(sidegroupFilter, columnExpr, params, paramPrefix = 'sg') {
  const positiveClauses = []
  const addContainsClause = (key, pattern) => {
    params[key] = pattern
    positiveClauses.push(`STRPOS(LOWER(${columnExpr}), LOWER(@${key})) > 0`)
  }

  sidegroupFilter.include.forEach((pattern, i) => addContainsClause(`${paramPrefix}Include${i}`, pattern))
  sidegroupFilter.startWith.forEach((pattern, i) => {
    const key = `${paramPrefix}StartWith${i}`
    params[key] = pattern
    positiveClauses.push(`STARTS_WITH(LOWER(${columnExpr}), LOWER(@${key}))`)
  })
  sidegroupFilter.endWith.forEach((pattern, i) => {
    const key = `${paramPrefix}EndWith${i}`
    params[key] = pattern
    positiveClauses.push(`ENDS_WITH(LOWER(${columnExpr}), LOWER(@${key}))`)
  })
  sidegroupFilter.exact.forEach((pattern, i) => {
    const key = `${paramPrefix}Exact${i}`
    params[key] = pattern
    positiveClauses.push(`LOWER(${columnExpr}) = LOWER(@${key})`)
  })

  const excludeClauses = sidegroupFilter.exclude.map((pattern, i) => {
    const key = `${paramPrefix}Exclude${i}`
    params[key] = pattern
    return `STRPOS(LOWER(${columnExpr}), LOWER(@${key})) = 0`
  })

  const positive = positiveClauses.length > 0 ? `(${positiveClauses.join(' OR ')})` : 'TRUE'
  return `(${[positive, ...excludeClauses].join(' AND ')})`
}

/**
 * Builds timezone-safe bucket expressions for time-series queries
 * (event-series, traffic-series). Shared by eventRoutes.js and trafficRoutes.js
 * so the bucketing logic — and any fix to it — lives in exactly one place.
 *
 * DATE buckets are robust for day/week/month across DST transitions.
 *
 * Day/week/month buckets only ever have day precision, so they must stay as
 * BigQuery DATE and never be cast to TIMESTAMP. Casting DATE -> TIMESTAMP(tz)
 * fabricates a time-of-day that never existed upstream, and shifts the date
 * across the UTC boundary (e.g. Oslo midnight -> previous day 22:00/23:00 UTC).
 *
 * @param {string} interval — 'day' (default) | 'hour' | 'week' | 'month'
 * @param {string} timezone — IANA timezone, e.g. 'Europe/Oslo'
 * @param {string} [column='created_at'] — fully qualified column name, e.g. 'w.created_at'
 */
export function buildTimeSeriesBucketSql(interval, timezone, column = 'created_at') {
  let bucketSeriesSql = `
              SELECT bucket_time AS time
              FROM UNNEST(
                  GENERATE_DATE_ARRAY(
                      DATE(TIMESTAMP(@startDate), '${timezone}'),
                      DATE(TIMESTAMP(@endDate), '${timezone}'),
                      INTERVAL 1 DAY
                  )
              ) AS bucket_time
          `
  let eventBucketExpression = `DATE(${column}, '${timezone}')`
  let outputBucketAsTimestamp = `buckets.time`

  if (interval === 'hour') {
    bucketSeriesSql = `
              SELECT bucket_time AS time
              FROM UNNEST(
                  GENERATE_TIMESTAMP_ARRAY(
                      TIMESTAMP_TRUNC(TIMESTAMP(@startDate), HOUR, '${timezone}'),
                      TIMESTAMP_TRUNC(TIMESTAMP(@endDate), HOUR, '${timezone}'),
                      INTERVAL 1 HOUR
                  )
              ) AS bucket_time
          `
    eventBucketExpression = `TIMESTAMP_TRUNC(${column}, HOUR, '${timezone}')`
    outputBucketAsTimestamp = `buckets.time`
  } else if (interval === 'week') {
    bucketSeriesSql = `
              SELECT bucket_time AS time
              FROM UNNEST(
                  GENERATE_DATE_ARRAY(
                      DATE_TRUNC(DATE(TIMESTAMP(@startDate), '${timezone}'), WEEK(MONDAY)),
                      DATE_TRUNC(DATE(TIMESTAMP(@endDate), '${timezone}'), WEEK(MONDAY)),
                      INTERVAL 1 WEEK
                  )
              ) AS bucket_time
          `
    eventBucketExpression = `DATE_TRUNC(DATE(${column}, '${timezone}'), WEEK(MONDAY))`
  } else if (interval === 'month') {
    bucketSeriesSql = `
              SELECT bucket_time AS time
              FROM UNNEST(
                  GENERATE_DATE_ARRAY(
                      DATE_TRUNC(DATE(TIMESTAMP(@startDate), '${timezone}'), MONTH),
                      DATE_TRUNC(DATE(TIMESTAMP(@endDate), '${timezone}'), MONTH),
                      INTERVAL 1 MONTH
                  )
              ) AS bucket_time
          `
    eventBucketExpression = `DATE_TRUNC(DATE(${column}, '${timezone}'), MONTH)`
  }

  return { bucketSeriesSql, eventBucketExpression, outputBucketAsTimestamp }
}

export function prepareGeneratedSql(sql, params) {
  // Sort by descending key length so longer names are replaced before shorter
  // prefixes (e.g. @urlPathSlash before @urlPath).
  const sortedKeys = Object.keys(params).sort((a, b) => b.length - a.length)

  let substituted = sql
  for (const key of sortedKeys) {
    const value = params[key]
    const literal =
      typeof value === 'number' || typeof value === 'boolean'
        ? String(value)
        : `'${String(value).replace(/'/g, "\\'")}'`
    substituted = substituted.replaceAll(`@${key}`, literal)
  }

  try {
    return formatSql(substituted, { language: 'bigquery', tabWidth: 2, keywordCase: 'upper' })
  } catch {
    return substituted
  }
}
