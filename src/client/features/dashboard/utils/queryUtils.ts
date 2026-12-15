import { format } from 'date-fns'
import { getDateRangeFromPeriod } from '../../../shared/lib/utils.ts'
import { getGcpProjectId, getUmamiViewsDataset } from '../../../shared/lib/runtimeConfig'
import { buildSidegroupSqlCondition } from '../../../shared/lib/sidegroupSql.ts'
import type { Sidegroup } from '../../sidegroups/model/types.ts'
import { applyWebsiteDomain, applyWebsiteIdOnly, replaceDateFilterPlaceholders } from '../../sql/utils/sqlProcessing'
import {
  applyFieldFilterPresets,
  applyOptionalCustomFilters,
  getCustomSqlVariableNames,
  replaceCustomSqlVariables,
} from '../../sql/utils/customSqlFilters'
import { normalizeTemplateSyntax } from '../../sql/utils/metabaseTemplate'

interface FilterState {
  urlFilters: string[]
  dateRange: string
  pathOperator: string
  metricType: 'visitors' | 'pageviews' | 'proportion' | 'visits'
  customStartDate?: Date
  customEndDate?: Date
  sidegroup?: Sidegroup | null
  customVariableValues?: Record<string, string>
  websiteDomain?: string
}

export const supportsMetricTypeSelection = (sql: string): boolean => /\bUnike_besokende\b/i.test(sql)

const replaceMetricAlias = (sql: string, targetAlias: string): string => {
  const quotedTargetAlias = `\`${targetAlias}\``
  return sql
    .replace(/`Unike_besokende`/gi, quotedTargetAlias)
    .replace(/\bUnike_besokende\b/gi, targetAlias.includes(' ') ? quotedTargetAlias : targetAlias)
}

const removeEmptyUrlAssignments = (sql: string): string => {
  const tokens = [
    ...sql.matchAll(
      /--[^\r\n]*|#[^\r\n]*|\/\*[\s\S]*?\*\/|'(?:''|\\[\s\S]|[^'\\])*'|"(?:""|\\[\s\S]|[^"\\])*"|`(?:\\[\s\S]|[^`\\])*`|\[\[[\s\S]*?\]\](?:\s*'(?:''|\\[\s\S]|[^'\\])*')?|\{\{[^}]+\}\}|[a-z_][\w$]*|[^\s]/gi,
    ),
  ]
  const identifier = /^(?:`[^`]+`|[a-z_][\w$]*)$/i
  const reserved = /^(?:WHERE|AND|OR|NOT|ON|HAVING|WHEN|THEN|ELSE|SELECT|FROM|BY|IN|AS|QUALIFY)$/i
  const urlPlaceholder =
    /^(?:['"]?\{\{\s*url_(?:sti|path)\s*\}\}['"]?|\[\[\s*\{\{\s*url_(?:sti|path)\s*\}\}\s*--\s*\]\](?:\s*'(?:''|\\[\s\S]|[^'\\])*')?)$/i
  let result = sql
  for (let index = tokens.length - 2; index > 0; index -= 1) {
    if (tokens[index][0] !== '=' || !urlPlaceholder.test(tokens[index + 1][0])) continue
    let start = index - 1
    if (tokens[start][0] === ')') {
      let depth = 1
      while (start > 0 && depth > 0) {
        start -= 1
        if (tokens[start][0] === ')') depth += 1
        if (tokens[start][0] === '(') depth -= 1
      }
      if (depth !== 0) continue
      const functionName = tokens[start - 1]?.[0]
      if (functionName && identifier.test(functionName) && !reserved.test(functionName)) start -= 1
    } else if (!identifier.test(tokens[start][0]) || reserved.test(tokens[start][0])) {
      continue
    }
    while (start > 1 && tokens[start - 1][0] === '.' && identifier.test(tokens[start - 2][0])) start -= 2
    const end = tokens[index + 1].index + tokens[index + 1][0].length
    result = `${result.slice(0, tokens[start].index)}1=1${result.slice(end)}`
  }
  return result
}

export const processDashboardSql = (rawSql: string, websiteId: string, filters: FilterState): string => {
  // 0. Define timezone (default to Europe/Oslo)
  const timezone = 'Europe/Oslo'

  const range =
    getDateRangeFromPeriod(filters.dateRange, filters.customStartDate, filters.customEndDate) ??
    getDateRangeFromPeriod('last_28_days')!
  const { startDate, endDate } = range

  const fromSql = `TIMESTAMP('${format(startDate, 'yyyy-MM-dd')}', '${timezone}')`
  const toSql = `TIMESTAMP('${format(endDate, 'yyyy-MM-dd')}T23:59:59', '${timezone}')`

  const sql = applyFieldFilterPresets(normalizeTemplateSyntax(rawSql), {
    fromSql,
    toSql,
    websiteIds: [websiteId],
    urlPaths: filters.sidegroup ? [] : filters.urlFilters,
    pathOperator: filters.pathOperator === 'starts-with' ? 'starts-with' : 'equals',
  })
  const customVariables = getCustomSqlVariableNames(sql)
  const customValues = filters.customVariableValues ?? {}
  let processedSql = applyOptionalCustomFilters(sql, customVariables, customValues)

  // 1. Substitute website_id
  processedSql = applyWebsiteDomain(applyWebsiteIdOnly(processedSql, websiteId), filters.websiteDomain)

  // 2. Substitute URL Path
  const directUrlVarPattern = /\{\{\s*url_(?:sti|path)\s*\}\}/gi
  if (filters.sidegroup) {
    const sidegroup = filters.sidegroup
    const optionalAndUrlPattern = /\[\[\s*AND\s*\{\{\s*url_(?:sti|path)\s*\}\}\s*\]\]/gi
    processedSql = processedSql.replace(
      optionalAndUrlPattern,
      () => `AND ${buildSidegroupSqlCondition(sidegroup, 'url_path')}`,
    )
    // Optional-clause form: column = [[ {{url_sti}} --]] 'value'
    const optionalClauseColumnRegex =
      /([^\s()]+(?:\([^()]*\))?)\s*=\s*\[\[\s*\{\{url_(?:sti|path)\}\}\s*--\s*\]\]\s*('[^']+')/gi
    processedSql = processedSql.replace(optionalClauseColumnRegex, (_match, column: string) =>
      buildSidegroupSqlCondition(sidegroup, column),
    )
    // Direct form: column = {{url_sti}} / {{url_path}}
    const directAssignmentColumnRegex =
      /([^\s()]+(?:\([^()]*\))?)\s*=\s*(?:['"])?\s*\{\{\s*url_(?:sti|path)\s*\}\}\s*(?:['"])?/gi
    processedSql = processedSql.replace(directAssignmentColumnRegex, (_match, column: string) =>
      buildSidegroupSqlCondition(sidegroup, column),
    )
  } else if (filters.urlFilters.length > 0) {
    const operator = filters.pathOperator || 'equals'

    if (operator === 'starts-with') {
      if (filters.urlFilters.length === 1) {
        // Single value: simple LIKE
        const assignmentRegex = /=\s*\[\[\s*\{\{url_(?:sti|path)\}\}\s*--\s*\]\]\s*('[^']+')/gi
        processedSql = processedSql.replace(assignmentRegex, `LIKE '${filters.urlFilters[0]}%'`)
      } else {
        // Multiple values: OR conditions
        const multiLikeRegex = /(\S+)\s*=\s*\[\[\s*\{\{url_(?:sti|path)\}\}\s*--\s*\]\]\s*('[^']+')/gi
        processedSql = processedSql.replace(multiLikeRegex, (_match, column) => {
          const likeConditions = filters.urlFilters.map((p) => `${column} LIKE '${p}%'`).join(' OR ')
          return `(${likeConditions})`
        })
      }
    } else {
      // equals operator
      const assignmentRegex = /=\s*\[\[\s*\{\{url_(?:sti|path)\}\}\s*--\s*\]\]\s*('[^']+')/gi
      if (filters.urlFilters.length === 1) {
        processedSql = processedSql.replace(assignmentRegex, `= '${filters.urlFilters[0]}'`)
      } else {
        // Multiple values: IN clause
        const quotedPaths = filters.urlFilters.map((p) => `'${p}'`).join(', ')
        processedSql = processedSql.replace(assignmentRegex, `IN (${quotedPaths})`)
      }
    }

    // Direct URL placeholder substitution: column = {{url_sti}} / {{url_path}}
    const directAssignmentRegex = /(\S+)\s*=\s*(?:['"])?\s*\{\{\s*url_(?:sti|path)\s*\}\}\s*(?:['"])?/gi
    if (operator === 'starts-with') {
      if (filters.urlFilters.length === 1) {
        processedSql = processedSql.replace(directAssignmentRegex, `$1 LIKE '${filters.urlFilters[0]}%'`)
      } else {
        processedSql = processedSql.replace(directAssignmentRegex, (_match, column) => {
          const likeConditions = filters.urlFilters.map((p) => `${column} LIKE '${p}%'`).join(' OR ')
          return `(${likeConditions})`
        })
      }
    } else if (filters.urlFilters.length === 1) {
      processedSql = processedSql.replace(directAssignmentRegex, `$1 = '${filters.urlFilters[0]}'`)
    } else {
      const quotedPaths = filters.urlFilters.map((p) => `'${p}'`).join(', ')
      processedSql = processedSql.replace(directAssignmentRegex, `$1 IN (${quotedPaths})`)
    }

    // Fallback replacement if placeholder appears outside a direct assignment.
    processedSql = processedSql.replace(directUrlVarPattern, `'${filters.urlFilters[0]}'`)
  } else {
    // No URL filter selected: treat as whole website (remove URL filter clauses).
    const optionalClausePattern = /\s+AND\s+[\w`.-]*url_path\s*=\s*\[\[\s*\{\{url_(?:sti|path)\}\}\s*--\s*\]\]\s*'\/'/gi
    const directClausePattern =
      /\s+AND\s+[\w`.-]*url_path\s*=\s*(?:['"])?\s*\{\{\s*url_(?:sti|path)\s*\}\}\s*(?:['"])?/gi
    const placeholderLinePattern = /^\s*AND\s+[^\n]*url_path[^\n]*\{\{\s*url_(?:sti|path)\s*\}\}[^\n]*$/gim
    const optionalPlaceholderLinePattern =
      /^\s*AND\s+[^\n]*url_path[^\n]*\[\[\s*\{\{url_(?:sti|path)\}\}\s*--\s*\]\][^\n]*$/gim
    processedSql = processedSql.replace(optionalClausePattern, '')
    processedSql = processedSql.replace(directClausePattern, '')
    processedSql = processedSql.replace(placeholderLinePattern, '')
    processedSql = processedSql.replace(optionalPlaceholderLinePattern, '')
    processedSql = processedSql.replace(/\bWHERE\s+\[\[\s*AND\s*\{\{\s*url_(?:sti|path)\s*\}\}\s*\]\]/gi, 'WHERE 1=1')
    processedSql = processedSql.replace(/\[\[\s*AND\s*\{\{\s*url_(?:sti|path)\s*\}\}\s*\]\]/gi, '')
    // Fallback if placeholder assignment is inline (not line-based)
    processedSql = removeEmptyUrlAssignments(processedSql)
    processedSql = processedSql.replace(/\[\[\s*\{\{url_(?:sti|path)\}\}\s*--\s*\]\]/gi, '')
    // Do not force '/' when URL is blank; keep whole-site behavior.
    processedSql = processedSql.replace(directUrlVarPattern, '')
  }

  // 3. Substitute Date / Created At
  const projectId = getGcpProjectId()
  const SQL_KEYWORDS = new Set([
    'WHERE',
    'GROUP',
    'ORDER',
    'LIMIT',
    'HAVING',
    'JOIN',
    'LEFT',
    'RIGHT',
    'INNER',
    'OUTER',
    'FULL',
    'CROSS',
    'ON',
    'AND',
    'OR',
    'UNION',
    'WINDOW',
    'QUALIFY',
  ])
  const aliasCandidate = processedSql.match(
    /FROM\s+`[^`]+\.umami_views\.event`\s+(?:AS\s+)?([A-Za-z_][A-Za-z0-9_]*)/i,
  )?.[1]
  const eventTableAlias = aliasCandidate && !SQL_KEYWORDS.has(aliasCandidate.toUpperCase()) ? aliasCandidate : undefined
  const eventDateColumn = eventTableAlias
    ? `${eventTableAlias}.created_at`
    : `\`${projectId}.${getUmamiViewsDataset()}.event\`.created_at`
  processedSql = replaceDateFilterPlaceholders(processedSql, fromSql, toSql, eventDateColumn)

  // 4. Handle metric type substitutions
  if (filters.metricType === 'pageviews') {
    processedSql = processedSql.replace(
      /COUNT\s*\(\s*DISTINCT\s+(?:[a-zA-Z_.]+\.)?session_id\s*\)\s+as\s+Unike_besokende/gi,
      'COUNT(*) as Sidevisninger',
    )
    processedSql = replaceMetricAlias(processedSql, 'Sidevisninger')
  } else if (filters.metricType === 'proportion') {
    const totalSiteVisitorsSubquery = `(SELECT COUNT(DISTINCT session_id) FROM \`${projectId}.${getUmamiViewsDataset()}.event\` WHERE website_id = '${websiteId}' AND event_type = 1 AND created_at BETWEEN ${fromSql} AND ${toSql})`
    processedSql = processedSql.replace(
      /COUNT\s*\(\s*DISTINCT\s+(?:([a-zA-Z_.]+)\.)?session_id\s*\)\s+as\s+Unike_besokende/gi,
      (_match, tablePrefix) => {
        const sessionRef = tablePrefix ? `${tablePrefix}.session_id` : 'session_id'
        return `ROUND(COALESCE(SAFE_DIVIDE(COUNT(DISTINCT ${sessionRef}) * 100.0, ${totalSiteVisitorsSubquery}), 0), 6) as Andel`
      },
    )
    processedSql = replaceMetricAlias(processedSql, 'Andel')
  } else if (filters.metricType === 'visits') {
    processedSql = processedSql.replace(
      /COUNT\s*\(\s*DISTINCT\s+(?:[a-zA-Z_.]+\.)?session_id\s*\)\s+as\s+Unike_besokende/gi,
      'COUNT(DISTINCT visit_id) as `Antall økter`',
    )
    processedSql = replaceMetricAlias(processedSql, 'Antall økter')
  }

  return replaceCustomSqlVariables(processedSql, customVariables, customValues)
}
