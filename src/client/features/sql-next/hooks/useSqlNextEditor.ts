import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import * as sqlFormatter from 'sql-formatter'
import { getDateRangeFromPeriod } from '../../../shared/lib/utils.ts'
import {
  applyUrlFiltersToSql,
  applyWebsiteIdOnly,
  ensureWebsitePlaceholder,
  extractWebsiteId,
  sanitizePlaceholders,
  restorePlaceholders,
  updateUrlParams,
} from '../../sql/utils/sqlProcessing'
import { prepareLineChartData, prepareBarChartData, preparePieChartData } from '../../sql/utils/chartHelpers'
import { fetchWebsites, estimateQueryCost, executeQueryApi } from '../../sql/api/sqlApi'
import type { Website, QueryResult, QueryStats } from '../model/types'
import { getInitialSqlQuery, isInitialSqlQuery } from '../model/schemaAndSnippets'
import { getSqlCode } from '../model/sqlCode'
import { getFromLocalStorage, saveToLocalStorage, SELECTED_WEBSITE_CACHE_KEY } from '../../../shared/lib/localStorage'
import { DEFAULT_WEBSITE_ID, normalizeDomain } from '../../../shared/lib/domain'
import { getGcpProjectId, rawUmamiTableRegExp, rewriteRawUmamiTablesToViews } from '../../../shared/lib/runtimeConfig'
import {
  getCustomSqlFilterInputMessage,
  getCustomSqlFilters,
  getCustomSqlVariableNames,
  getLinkedFieldFilters,
  getMissingFilterDirectives,
  getRemovedFilterDirectives,
  restoreFilterDirectives,
  parseCustomSqlFilterValues,
  upsertSqlFilterDirective,
  withoutSqlComments,
} from '../../sql/utils/customSqlFilters'
import type { SqlFilterConfig } from '../../sql/utils/customSqlFilters'
import { fixSingleBraceVariables } from '../../sql/utils/metabaseTemplate'

export const PREVIEW_ROWS = 1000
export const MORE_ROWS = 10000

const sqlPrefillCache = new Map<string, string>()
const SQL_DRAFT_KEY = 'innblikk-sql-editor-draft'
const TYPING_SETTLE_MS = 400

const getDraftSource = () => {
  const params = new URLSearchParams(window.location.search)
  if (params.get('sql')) return `sql:${params.get('sql')}`
  if (params.get('sqlStorageKey')) return `storage:${params.get('sqlStorageKey')}`
  return null
}

const getExplicitLimitMatch = (sql: string) => getSqlCode(sql).match(/\bLIMIT\s+(\d+)(?:\s+OFFSET\s+\d+)?\s*;?\s*$/i)

const extractExplicitLimit = (sql: string): number | null => {
  const match = getExplicitLimitMatch(sql)
  return match ? Number(match[1]) : null
}

const getInitialQuery = (): string => {
  if (typeof window === 'undefined') return getInitialSqlQuery(getGcpProjectId())
  const urlParams = new URLSearchParams(window.location.search)
  let sqlParam = urlParams.get('sql')
  const sqlStorageKey = urlParams.get('sqlStorageKey')

  if (!sqlParam && sqlStorageKey) {
    try {
      const cachedSql = sqlPrefillCache.get(sqlStorageKey)
      const storedSql =
        cachedSql || window.localStorage.getItem(sqlStorageKey) || window.sessionStorage.getItem(sqlStorageKey)
      if (storedSql) {
        sqlParam = storedSql
        sqlPrefillCache.set(sqlStorageKey, storedSql)
        window.localStorage.removeItem(sqlStorageKey)
        window.sessionStorage.removeItem(sqlStorageKey)
      }
    } catch {
      // Ignore storage errors
    }
  }

  try {
    const storedDraft = window.sessionStorage.getItem(SQL_DRAFT_KEY)
    const draft: unknown = storedDraft ? JSON.parse(storedDraft) : null
    const source = getDraftSource()
    if (
      draft &&
      typeof draft === 'object' &&
      'query' in draft &&
      typeof draft.query === 'string' &&
      (!source || ('source' in draft && draft.source === source))
    )
      return draft.query
  } catch {
    return sqlParam || getInitialSqlQuery(getGcpProjectId())
  }
  return sqlParam || getInitialSqlQuery(getGcpProjectId())
}

export const useSqlNextEditor = () => {
  const [searchParams, setSearchParams] = useSearchParams()

  const urlPathFromUrl = searchParams.get('urlPath')
  const domainFromUrl = searchParams.get('domain')
  const pathOperatorFromUrl = searchParams.get('pathOperator')
  const dateRangeFromUrl = searchParams.get('dateRange')
  const customStartFromUrl = searchParams.get('customStartDate')
  const customEndFromUrl = searchParams.get('customEndDate')

  const [customVariableValues, setCustomVariableValues] = useState<Record<string, string>>(() =>
    parseCustomSqlFilterValues(searchParams.get('filterValues')),
  )
  const [hasAttemptedFetch, setHasAttemptedFetch] = useState<boolean>(false)
  const [restoredWebsite] = useState<Website | null>(() => {
    const params = new URLSearchParams(window.location.search)
    if (
      params.has('websiteId') ||
      params.has('websiteIds') ||
      params.has('domain') ||
      extractWebsiteId(getInitialQuery())
    )
      return null
    return getFromLocalStorage<Website>(SELECTED_WEBSITE_CACHE_KEY)
  })
  const [availableWebsites, setAvailableWebsites] = useState<Website[]>(restoredWebsite ? [restoredWebsite] : [])

  const [dateRange, setDateRange] = useState<{ from: Date | undefined; to: Date | undefined }>(() => {
    const range = getDateRangeFromPeriod(
      dateRangeFromUrl || 'last_7_days',
      customStartFromUrl ? new Date(customStartFromUrl) : undefined,
      customEndFromUrl ? new Date(customEndFromUrl) : undefined,
    )
    return range ? { from: range.startDate, to: range.endDate } : { from: undefined, to: undefined }
  })
  const [period, setPeriod] = useState<string>(() => dateRangeFromUrl || 'last_7_days')
  const [urlPath, setUrlPath] = useState(() => (urlPathFromUrl ? urlPathFromUrl.split(',')[0] : '/'))
  const [websiteIdState, setWebsiteIdState] = useState<string>(() => {
    if (typeof window === 'undefined') return ''
    return new URLSearchParams(window.location.search).get('websiteId') || restoredWebsite?.id || ''
  })
  const [selectedWebsite, setSelectedWebsite] = useState<Website | null>(restoredWebsite)
  const [websiteIdsState, setWebsiteIdsState] = useState<string[]>(() => {
    if (typeof window === 'undefined') return []
    const ids = new URLSearchParams(window.location.search).get('websiteIds')
    return ids ? [...new Set(ids.split(',').filter(Boolean))] : websiteIdState ? [websiteIdState] : []
  })

  const [query, setQuery] = useState<string>(getInitialQuery)
  // Bumped for every change that didn't come from typing, so the editor knows to take the new text.
  const [externalRevision, setExternalRevision] = useState(0)
  const replaceQuery = (next: string | ((previous: string) => string)) => {
    setQuery(next)
    setExternalRevision((revision) => revision + 1)
  }
  // While the user types, derived UI (filter fields, hints) keeps the last settled query so the
  // page doesn't reflow on every keystroke. Programmatic changes settle immediately.
  const [typingSnapshot, setTypingSnapshot] = useState<string | null>(null)
  const settleTimerRef = useRef<number | undefined>(undefined)
  const settledQuery = typingSnapshot ?? query
  // `-- @filter` lines the user deleted while typing; offered back until restored or dismissed.
  const [removedDirectives, setRemovedDirectives] = useState<string[]>([])
  const missingDirectives = useMemo(
    () => getMissingFilterDirectives(query, removedDirectives),
    [query, removedDirectives],
  )
  useEffect(() => () => window.clearTimeout(settleTimerRef.current), [])
  useEffect(() => {
    try {
      if (!query.trim() || isInitialSqlQuery(query, getGcpProjectId())) window.sessionStorage.removeItem(SQL_DRAFT_KEY)
      else window.sessionStorage.setItem(SQL_DRAFT_KEY, JSON.stringify({ source: getDraftSource(), query }))
    } catch {
      return
    }
  }, [query])
  const [validateError, setValidateError] = useState<string | null>(null)
  const [validationRequested, setValidationRequested] = useState(false)
  const [result, setResult] = useState<QueryResult | null>(null)
  const [estimate, setEstimate] = useState<QueryStats | null>(null)
  const [dryRunError, setDryRunError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [estimating, setEstimating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [shareSuccess, setShareSuccess] = useState(false)
  const [lastProcessedSql, setLastProcessedSql] = useState<string>('')
  const [copiedMetabase, setCopiedMetabase] = useState(false)
  const [showConfirmModal, setShowConfirmModal] = useState(false)
  const [pendingQueryEstimate, setPendingQueryEstimate] = useState<QueryStats | null>(null)
  const [pendingQuery, setPendingQuery] = useState<{ sql: string; source: string } | null>(null)
  const [rowCap, setRowCap] = useState(PREVIEW_ROWS)

  const dryRunRequestIdRef = useRef(0)
  const lastValidQueryRef = useRef<string | null>(null)

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' })
  }, [])

  // Derived flags from the settled query
  const {
    hasMetabaseDateFilter,
    hasUrlPathFilter,
    hasWebsiteIdPlaceholder,
    hasNettsidePlaceholder,
    hasPeriodPlaceholder,
    hasTemplateFields,
    hasHardcodedWebsiteId,
    customVariables,
    oldTableWarning,
    explicitLimit,
    isSelectStarOnBigTable,
    isMissingPartitionFilter,
  } = useMemo(() => {
    if (!settledQuery.trim()) {
      return {
        hasMetabaseDateFilter: false,
        hasUrlPathFilter: false,
        hasWebsiteIdPlaceholder: false,
        hasNettsidePlaceholder: false,
        hasPeriodPlaceholder: false,
        hasTemplateFields: false,
        hasHardcodedWebsiteId: false,
        customVariables: [] as string[],
        oldTableWarning: false,
        explicitLimit: null as number | null,
        isSelectStarOnBigTable: false,
        isMissingPartitionFilter: false,
      }
    }

    const datePattern = /\[\[\s*AND\s*\{\{created_at\}\}\s*\]\]/i
    const explicitCreatedAt = /\bcreated_at\b/i
    const metabaseDate = datePattern.test(settledQuery) || explicitCreatedAt.test(settledQuery)

    const queriesPartitionedTable = /umami_views\.(event|session|event_data)/i.test(settledQuery)
    const selectStar = /SELECT\s+\*/i.test(settledQuery) && queriesPartitionedTable
    const missingPartition = queriesPartitionedTable && !metabaseDate

    const urlPathPattern = /\[\[\s*\{\{url_sti\}\}\s*--\s*\]\]\s*'\/'/i
    const andUrlPathPattern = /\[\[\s*AND\s*\{\{url_sti\}\}\s*\]\]/i
    const urlPathPattern2 = /\[\[\s*\{\{url_path\}\}\s*--\s*\]\]\s*'\/'/i
    const andUrlPathPattern2 = /\[\[\s*AND\s*\{\{url_path\}\}\s*\]\]/i
    const directUrlPathPattern = /\{\{\s*url_(?:sti|path)\s*\}\}/i
    const urlPathInSpecialPattern =
      urlPathPattern.test(settledQuery) ||
      andUrlPathPattern.test(settledQuery) ||
      urlPathPattern2.test(settledQuery) ||
      andUrlPathPattern2.test(settledQuery) ||
      directUrlPathPattern.test(settledQuery)

    const websiteIdPattern = /\{\{\s*website_id\s*\}\}/i
    const nettsidePattern = /\{\{\s*nettside\s*\}\}/i
    const hardcodedWebsiteIdPattern = /website_id\s*=\s*['"][0-9a-f-]{36}['"]/i

    const alwaysKnownVariables = ['website_id', 'nettside', 'created_at']
    const knownVariables = urlPathInSpecialPattern
      ? [...alwaysKnownVariables, 'url_sti', 'url_path']
      : alwaysKnownVariables

    const allVariablesRegex = /\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/gi
    const matches = [...withoutSqlComments(settledQuery).matchAll(allVariablesRegex)]
    const detectedVars = getCustomSqlVariableNames(settledQuery, knownVariables)
    const linkedPresets = new Set(getLinkedFieldFilters(settledQuery).map((filter) => filter.preset))

    const hasOldEventTable = rawUmamiTableRegExp('public_website_event').test(settledQuery)
    const hasOldSessionTable = rawUmamiTableRegExp('public_session').test(settledQuery)

    return {
      hasMetabaseDateFilter: metabaseDate,
      hasUrlPathFilter: urlPathInSpecialPattern || linkedPresets.has('url_path'),
      hasWebsiteIdPlaceholder: websiteIdPattern.test(settledQuery),
      hasNettsidePlaceholder: nettsidePattern.test(settledQuery),
      hasPeriodPlaceholder: /\{\{\s*created_at\s*\}\}/i.test(settledQuery) || linkedPresets.has('period'),
      hasTemplateFields: matches.length > 0,
      hasHardcodedWebsiteId: hardcodedWebsiteIdPattern.test(settledQuery),
      customVariables: detectedVars,
      oldTableWarning: hasOldEventTable || hasOldSessionTable,
      explicitLimit: extractExplicitLimit(settledQuery),
      isSelectStarOnBigTable: selectStar,
      isMissingPartitionFilter: missingPartition,
    }
  }, [settledQuery])

  const isResultLimited = explicitLimit !== null && Boolean(result?.data && result.data.length >= explicitLimit)
  const isHighCost = Boolean(estimate && Number(estimate.totalBytesProcessedGB ?? 0) >= 50)
  const groupByField =
    /SELECT list expression references (?:column )?([a-z_]\w*(?:\.[a-z_]\w*)*) which is neither grouped nor aggregated/i.exec(
      error ?? dryRunError ?? '',
    )?.[1] ?? null

  const isSelectEmpty = /^\s*SELECT\b\s+(?=FROM\b)/i.test(getSqlCode(query))
  const incompleteQueryMessage = isSelectEmpty
    ? 'Velg hvilke felt du vil hente.'
    : /(?:\b(?:SELECT|FROM|WHERE|AND|OR|ON|JOIN|BY|LIMIT|OFFSET)|[=<>!+*/,-])\s*;?\s*$/i.test(getSqlCode(query))
      ? 'Spørringen er ikke ferdig.'
      : null

  const effectiveSelectedWebsite = useMemo(() => {
    if (selectedWebsite) return selectedWebsite
    if (hasHardcodedWebsiteId && availableWebsites.length > 0) {
      const detectedId = extractWebsiteId(query)
      if (detectedId) {
        return availableWebsites.find((w) => w.id === detectedId) ?? null
      }
    }
    if (domainFromUrl && !websiteIdState && websiteIdsState.length === 0) {
      const matches = availableWebsites.filter(
        (website) => normalizeDomain(website.domain) === normalizeDomain(domainFromUrl),
      )
      const preferredId = getGcpProjectId().includes('-dev-') ? DEFAULT_WEBSITE_ID.dev : DEFAULT_WEBSITE_ID.prod
      return matches.find((website) => website.id === preferredId) ?? matches[0] ?? null
    }
    return null
  }, [selectedWebsite, hasHardcodedWebsiteId, availableWebsites, query, domainFromUrl, websiteIdState, websiteIdsState])

  const effectiveWebsiteId =
    websiteIdsState[0] || websiteIdState || effectiveSelectedWebsite?.id || extractWebsiteId(query) || ''
  const effectiveWebsiteIds = websiteIdsState.length ? websiteIdsState : effectiveWebsiteId ? [effectiveWebsiteId] : []
  const customFilters = useMemo(
    () => getCustomSqlFilters(settledQuery, customVariables),
    [settledQuery, customVariables],
  )
  const filterInputMessage = getCustomSqlFilterInputMessage(customFilters, customVariableValues, settledQuery)

  const getFilterContext = useCallback(
    () => ({
      websiteIdState: effectiveWebsiteId,
      websiteIds: websiteIdsState.length ? websiteIdsState : effectiveWebsiteId ? [effectiveWebsiteId] : [],
      selectedWebsite: effectiveSelectedWebsite,
      urlPathFromUrl,
      urlPath,
      pathOperatorFromUrl,
      dateRange,
      customVariables,
      customVariableValues,
    }),
    [
      effectiveWebsiteId,
      websiteIdsState,
      effectiveSelectedWebsite,
      urlPathFromUrl,
      urlPath,
      pathOperatorFromUrl,
      dateRange,
      customVariables,
      customVariableValues,
    ],
  )

  const prepareQuery = useCallback(
    (sql: string) => {
      const processed = applyUrlFiltersToSql(sql, getFilterContext())
      const withoutComments = processed.replace(
        /--[^\r\n]*|#[^\r\n]*|\/\*[\s\S]*?\*\/|'(?:''|\\[\s\S]|[^'\\])*'|"(?:""|\\[\s\S]|[^"\\])*"|`(?:\\[\s\S]|[^`\\])*`/g,
        (token) => (/^(?:--|#|\/\*)/.test(token) ? ' ' : token),
      )
      if (/\{\{\s*website_id\s*\}\}/i.test(withoutComments)) throw new Error('Velg en nettside først.')
      if (/\{\{\s*[a-zA-Z_][a-zA-Z0-9_]*\s*\}\}/.test(withoutComments)) {
        throw new Error('Spørringen har et malfelt som ikke er fylt ut. Fyll det inn over editoren.')
      }
      return processed
    },
    [getFilterContext],
  )

  // Load websites
  useEffect(() => {
    fetchWebsites()
      .then(setAvailableWebsites)
      .catch((err: unknown) => {
        console.error('Error fetching websites:', err)
      })
  }, [])

  /** Puts back `-- @filter` lines deleted while typing, so formatting or running keeps the settings. */
  const takeQueryWithDirectives = () => {
    const missing = getMissingFilterDirectives(query, removedDirectives)
    if (!missing.length) return query
    const restored = restoreFilterDirectives(query, missing)
    handleQueryChange(restored)
    setRemovedDirectives([])
    return restored
  }

  const formatSQL = () => {
    const sql = takeQueryWithDirectives()
    try {
      const { sanitized, placeholders } = sanitizePlaceholders(sql)
      const formatted = sqlFormatter.format(sanitized)
      replaceQuery(restorePlaceholders(formatted, placeholders))
      setValidateError(null)
    } catch {
      setValidateError('Kunne ikke formatere SQL. Sjekk om den er gyldig.')
    }
  }

  const validateSQL = async () => {
    const sql = takeQueryWithDirectives()
    setError(null)
    setValidationRequested(true)
    setValidateError(null)
    setEstimate(null)
    setDryRunError(null)
    if (!sql.trim() || incompleteQueryMessage || filterInputMessage) return
    const reqId = ++dryRunRequestIdRef.current
    setEstimating(true)
    try {
      const processedSql = prepareQuery(sql)
      setLastProcessedSql(processedSql)
      const data = await estimateQueryCost(processedSql)
      if (dryRunRequestIdRef.current === reqId) {
        setEstimate(data)
        lastValidQueryRef.current = sql
      }
    } catch (err: unknown) {
      if (dryRunRequestIdRef.current === reqId) {
        setDryRunError(err instanceof Error ? err.message : 'Kunne ikke sjekke spørringen')
      }
    } finally {
      if (dryRunRequestIdRef.current === reqId) setEstimating(false)
    }
  }

  const runPreparedQuery = async (processedSql: string, sourceQuery: string, maxRows = PREVIEW_ROWS) => {
    setLoading(true)
    setError(null)
    setDryRunError(null)
    setResult(null)
    setHasAttemptedFetch(true)
    setRowCap(maxRows)
    updateUrlParams({ sql: sourceQuery })

    try {
      setLastProcessedSql(processedSql)
      const data = await executeQueryApi(processedSql, { maxRows })
      setResult(data)
      if (data.queryStats) {
        setEstimate(data.queryStats)
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Noe gikk galt under kjøring av spørringen'
      setError(message)
    } finally {
      setLoading(false)
    }
  }

  const executeQuery = async () => {
    const sql = takeQueryWithDirectives()
    setValidationRequested(true)
    if (filterInputMessage) {
      setError(null)
      setDryRunError(null)
      return
    }
    if (incompleteQueryMessage) return

    setLoading(true)
    setError(null)
    setDryRunError(null)
    dryRunRequestIdRef.current += 1
    setEstimating(false)

    try {
      const processedSql = prepareQuery(sql)
      setLastProcessedSql(processedSql)

      const estimateData = await estimateQueryCost(processedSql)
      setEstimate(estimateData)
      lastValidQueryRef.current = sql

      const gb = Number(estimateData.totalBytesProcessedGB ?? 0)
      if (gb >= 50) {
        setPendingQueryEstimate(estimateData)
        setPendingQuery({ sql: processedSql, source: sql })
        setShowConfirmModal(true)
        setLoading(false)
        return
      }

      await runPreparedQuery(processedSql, sql)
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Noe gikk galt under kjøring av spørringen'
      setError(message)
      setHasAttemptedFetch(true)
      setLoading(false)
    }
  }

  const loadMoreRows = async () => {
    if (!lastProcessedSql || loading) return
    await runPreparedQuery(lastProcessedSql, query, MORE_ROWS)
  }

  const handleConfirmQuery = async () => {
    setShowConfirmModal(false)
    const prepared = pendingQuery
    setPendingQuery(null)
    setPendingQueryEstimate(null)
    if (prepared) await runPreparedQuery(prepared.sql, prepared.source)
  }

  const handleCancelQuery = () => {
    setShowConfirmModal(false)
    setPendingQuery(null)
    setPendingQueryEstimate(null)
  }

  const shareQuery = () => {
    const params = new URLSearchParams({ sql: query, dateRange: period })
    if (Object.keys(customVariableValues).length) params.set('filterValues', JSON.stringify(customVariableValues))
    if (effectiveWebsiteIds.length > 1) params.set('websiteIds', effectiveWebsiteIds.join(','))
    else if (effectiveWebsiteId) params.set('websiteId', effectiveWebsiteId)
    if (period === 'custom') {
      if (dateRange.from) params.set('customStartDate', dateRange.from.toISOString())
      if (dateRange.to) params.set('customEndDate', dateRange.to.toISOString())
    }
    const shareUrl = `${window.location.origin}/sql?${params}`
    void navigator.clipboard.writeText(shareUrl)
    setShareSuccess(true)
    setTimeout(() => setShareSuccess(false), 3000)
  }

  const handleQueryChange = (val: string) => {
    window.clearTimeout(settleTimerRef.current)
    setTypingSnapshot(null)
    setExternalRevision((revision) => revision + 1)
    resetQueryState(val)
  }

  const handleEditorChange = (val: string) => {
    const removed = getRemovedFilterDirectives(query, val)
    if (removed.length) setRemovedDirectives((previous) => [...new Set([...previous, ...removed])])
    setTypingSnapshot((snapshot) => snapshot ?? query)
    window.clearTimeout(settleTimerRef.current)
    settleTimerRef.current = window.setTimeout(() => setTypingSnapshot(null), TYPING_SETTLE_MS)
    resetQueryState(val)
  }

  const resetQueryState = (val: string) => {
    dryRunRequestIdRef.current += 1
    setValidationRequested(false)
    setEstimate(null)
    setDryRunError(null)
    setError(null)
    setEstimating(false)
    setValidateError(null)
    setQuery(val)
    if (!val.trim() || isInitialSqlQuery(val, getGcpProjectId())) {
      updateUrlParams({ sql: null, sqlStorageKey: null })
    }
  }

  const restoreRemovedDirectives = () => {
    handleQueryChange(restoreFilterDirectives(query, getMissingFilterDirectives(query, removedDirectives)))
    setRemovedDirectives([])
  }
  const dismissRemovedDirectives = () => setRemovedDirectives([])

  const handleCustomVariableChange = (name: string, value: string) => {
    setCustomVariableValues((previous) => ({ ...previous, [name]: value }))
  }

  const handleCustomFilterConfigChange = (name: string, patch: SqlFilterConfig) => {
    handleQueryChange(upsertSqlFilterDirective(query, name, patch))
  }

  const singleBraceFix = fixSingleBraceVariables(query)
  const handleFixSingleBraces = singleBraceFix === query ? null : () => handleQueryChange(singleBraceFix)

  const handleWebsiteChange = (website: Website | null) => {
    setSelectedWebsite(website)
    setWebsiteIdState(website?.id || '')
    setWebsiteIdsState(website ? [website.id] : [])
    handleQueryChange(query)
  }

  const handleWebsiteIdsChange = (ids: string[]) => {
    const uniqueIds = [...new Set(ids)]
    setWebsiteIdsState(uniqueIds)
    setWebsiteIdState(uniqueIds[0] ?? '')
    const website = availableWebsites.find((website) => website.id === uniqueIds[0]) ?? null
    setSelectedWebsite(website)
    if (website) saveToLocalStorage(SELECTED_WEBSITE_CACHE_KEY, website)
    else if (uniqueIds.length === 0) localStorage.removeItem(SELECTED_WEBSITE_CACHE_KEY)
    handleQueryChange(query)
    const params = new URLSearchParams(window.location.search)
    params.delete('websiteId')
    params.delete('websiteIds')
    params.delete('domain')
    if (uniqueIds.length === 1) params.set('websiteId', uniqueIds[0])
    else if (uniqueIds.length > 1) params.set('websiteIds', uniqueIds.join(','))
    setSearchParams(params, { replace: true, preventScrollReset: true })
  }

  const handleUpgradeTables = () => {
    const newQuery = rewriteRawUmamiTablesToViews(query)
    replaceQuery(newQuery)
  }

  const handleAddDateFilter = () => {
    if (/\[\[\s*AND\s*\{\{created_at\}\}\s*\]\]/i.test(query)) return
    const code = getSqlCode(query)
    const followingClause = /\b(?:GROUP\s+BY|HAVING|QUALIFY|ORDER\s+BY|LIMIT)\b/i.exec(code)
    const insertionOffset =
      followingClause?.index ?? (code.trimEnd().endsWith(';') ? code.trimEnd().length - 1 : query.length)
    const before = query.slice(0, insertionOffset).trimEnd()
    const after = query.slice(insertionOffset)
    const websiteFilter = /\bWHERE\b/i.test(getSqlCode(before)) ? '' : "\nWHERE website_id = '{{website_id}}'"
    replaceQuery(`${before}${websiteFilter}\n[[AND {{created_at}}]]\n${after}`)
    setError(null)
    setDryRunError(null)
  }

  const handleAddGroupBy = () => {
    if (!groupByField) return
    const code = getSqlCode(query)
    const followingClause = /\b(?:HAVING|QUALIFY|WINDOW|ORDER\s+BY|LIMIT)\b/i.exec(code)
    const insertionOffset =
      followingClause?.index ?? (code.trimEnd().endsWith(';') ? code.trimEnd().length - 1 : query.length)
    const before = query.slice(0, insertionOffset).trimEnd()
    const after = query.slice(insertionOffset)
    const grouping = /\bGROUP\s+BY\b/i.exec(getSqlCode(before))
    const nextQuery = grouping
      ? `${before}, ${groupByField}\n${after}`
      : `${before}\nGROUP BY ${groupByField}\n${after}`
    handleQueryChange(nextQuery)
  }

  const handleAddWebsiteFilter = () => {
    replaceQuery((prev) => {
      const nextQuery = ensureWebsitePlaceholder(prev)
      return nextQuery === prev ? prev : `${nextQuery.trimEnd()}\n`
    })
  }

  const getExportQuery = useCallback(() => {
    const context = getFilterContext()
    return Promise.resolve(applyWebsiteIdOnly(query, context.websiteIdState, context.websiteIds))
  }, [query, getFilterContext])

  const handleCopyMetabase = async () => {
    try {
      await navigator.clipboard.writeText(await getExportQuery())
      setCopiedMetabase(true)
      setTimeout(() => setCopiedMetabase(false), 2000)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Kunne ikke kopiere SQL til Metabase.')
    }
  }

  const handlePeriodChange = (newPeriod: string) => {
    setPeriod(newPeriod)
    const range = getDateRangeFromPeriod(newPeriod)
    if (range) {
      setDateRange({ from: range.startDate, to: range.endDate })
    }
    updateUrlParams({
      dateRange: newPeriod,
      customStartDate: null,
      customEndDate: null,
    })
  }

  const handleStartDateChange = (date: Date | undefined) => {
    setDateRange((prev) => {
      const newState = { ...prev, from: date }
      setPeriod('custom')
      updateUrlParams({
        dateRange: 'custom',
        customStartDate: date ? date.toISOString() : null,
        customEndDate: newState.to ? newState.to.toISOString() : null,
      })
      return newState
    })
  }

  const handleEndDateChange = (date: Date | undefined) => {
    setDateRange((prev) => {
      const newState = { ...prev, to: date }
      setPeriod('custom')
      updateUrlParams({
        dateRange: 'custom',
        customStartDate: newState.from ? newState.from.toISOString() : null,
        customEndDate: date ? date.toISOString() : null,
      })
      return newState
    })
  }

  const getLineChartData = (includeAverage: boolean = false) => {
    if (!result?.data) return null
    return prepareLineChartData(result.data, includeAverage)
  }

  const getBarChartData = () => {
    if (!result?.data) return null
    return prepareBarChartData(result.data)
  }

  const getPieChartData = () => {
    if (!result?.data) return null
    return preparePieChartData(result.data)
  }

  return {
    query,
    result,
    estimate,
    dryRunError,
    loading,
    estimating,
    error,
    validateError,
    incompleteQueryMessage: validationRequested ? incompleteQueryMessage : null,
    isSelectEmpty: validationRequested && isSelectEmpty,
    shareSuccess,
    lastProcessedSql,
    copiedMetabase,
    hasAttemptedFetch,
    oldTableWarning,
    websiteId: effectiveWebsiteId,
    websiteIds: effectiveWebsiteIds,
    availableWebsites,
    period,
    dateRange,
    urlPath,
    selectedWebsite: effectiveSelectedWebsite,
    customVariables,
    customFilters,
    filterInputMessage,
    customVariableValues,
    hasMetabaseDateFilter,
    hasUrlPathFilter,
    hasWebsiteIdPlaceholder,
    hasNettsidePlaceholder,
    hasPeriodPlaceholder,
    hasTemplateFields,
    hasHardcodedWebsiteId,
    explicitLimit,
    isResultLimited,
    isSelectStarOnBigTable,
    isMissingPartitionFilter,
    isHighCost,
    groupByField,
    showConfirmModal,
    pendingQueryEstimate,
    rowCap,
    canLoadMoreRows: Boolean(result?.truncated) && rowCap < MORE_ROWS,
    loadMoreRows,

    setUrlPath,
    setCustomVariableValues,
    handleCustomVariableChange,
    handleCustomFilterConfigChange,
    handleFixSingleBraces,
    handleQueryChange,
    handleEditorChange,
    settledQuery,
    externalRevision,
    missingDirectives,
    restoreRemovedDirectives,
    dismissRemovedDirectives,
    handleWebsiteChange,
    handleWebsiteIdsChange,
    handleUpgradeTables,
    handleAddDateFilter,
    handleAddGroupBy,
    handleAddWebsiteFilter,
    handleCopyMetabase,
    getExportQuery,
    handlePeriodChange,
    handleStartDateChange,
    handleEndDateChange,
    handleConfirmQuery,
    handleCancelQuery,
    executeQuery,
    validateSQL,
    formatSQL,
    shareQuery,

    prepareLineChartData: getLineChartData,
    prepareBarChartData: getBarChartData,
    preparePieChartData: getPieChartData,
  }
}
