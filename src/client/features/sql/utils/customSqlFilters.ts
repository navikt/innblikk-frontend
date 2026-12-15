import {
  classifyTemplateVariable,
  getTemplateIssueDetails,
  getTemplateVariableNames,
  variablePattern,
} from './metabaseTemplate'
import type { TemplateIssue, TemplateVariableKind } from './metabaseTemplate'

const SQL_TOKENS =
  /--[^\r\n]*|#[^\r\n]*|\/\*[\s\S]*?\*\/|'(?:''|\\[\s\S]|[^'\\])*'|"(?:""|\\[\s\S]|[^"\\])*"|`(?:\\[\s\S]|[^`\\])*`/g

export const withoutSqlComments = (sql: string): string =>
  sql.replace(SQL_TOKENS, (token) => (/^(?:--|#|\/\*)/.test(token) ? ' '.repeat(token.length) : token))

export const SQL_FILTER_TYPES = ['text', 'number', 'date', 'select'] as const
export type SqlFilterType = (typeof SQL_FILTER_TYPES)[number]
export type SqlFilterPreset = 'period' | 'url_path' | 'website'

export interface SqlFilterConfig {
  label?: string
  options?: string[]
  source?: 'event_name'
  type?: SqlFilterType
  column?: string
  multiple?: boolean
  linked?: boolean
}

const CONFIG_KEYS = ['label', 'options', 'source', 'type', 'column', 'multiple', 'linked']
const COLUMN = /^(?:`[^`]+`|[a-zA-Z_][\w-]*)(?:\.(?:`[^`]+`|[a-zA-Z_][\w-]*))*$/

/** Umami columns that Innblikk suggests when a field filter has the same name. */
const KNOWN_COLUMNS = [
  'created_at',
  'url_path',
  'website_id',
  'event_name',
  'event_type',
  'referrer_domain',
  'browser',
  'os',
  'device',
  'country',
  'session_id',
  'visit_id',
]

interface Directive {
  name: string
  config: SqlFilterConfig
  error?: string
}

const parseConfig = (text: string): SqlFilterConfig => {
  const config: unknown = JSON.parse(text)
  if (
    !config ||
    typeof config !== 'object' ||
    Array.isArray(config) ||
    ('label' in config && (typeof config.label !== 'string' || !config.label.trim())) ||
    ('options' in config &&
      (!Array.isArray(config.options) || !config.options.every((option) => typeof option === 'string' && option))) ||
    ('source' in config && config.source !== 'event_name') ||
    ('type' in config && !SQL_FILTER_TYPES.some((type) => type === config.type)) ||
    ('column' in config && (typeof config.column !== 'string' || !COLUMN.test(config.column))) ||
    ('multiple' in config && typeof config.multiple !== 'boolean') ||
    ('linked' in config && typeof config.linked !== 'boolean') ||
    Object.keys(config).some((key) => !CONFIG_KEYS.includes(key))
  ) {
    throw new Error(
      'Bruk label (tekst), options (liste med tekst), source: "event_name", type (text, number, date eller select), column (tabell.kolonne), multiple (true/false) og/eller linked (true/false).',
    )
  }
  return config
}

const getDirectives = (sql: string): Directive[] =>
  [...sql.matchAll(SQL_TOKENS)]
    .map((match) => /^--\s*@filter\s+([a-zA-Z_]\w*)\s+(.+)$/.exec(match[0]))
    .filter((match): match is RegExpExecArray => Boolean(match))
    .map(([, name, text]) => {
      try {
        return { name, config: parseConfig(text) }
      } catch (error) {
        return {
          name,
          config: {},
          error: `Ugyldig @filter for ${name}: ${error instanceof Error ? error.message : 'Ugyldig JSON.'}`,
        }
      }
    })

const getDirectiveMap = (sql: string) => {
  const map = new Map<string, Directive & { duplicate: boolean }>()
  for (const directive of getDirectives(sql)) {
    const existing = map.get(directive.name)
    map.set(directive.name, existing ? { ...existing, duplicate: true } : { ...directive, duplicate: false })
  }
  return map
}

export const getFilterPreset = (column?: string): SqlFilterPreset | undefined => {
  const name = column?.split('.').pop()?.replace(/`/g, '').toLowerCase()
  if (name === 'created_at') return 'period'
  if (name === 'url_path') return 'url_path'
  if (name === 'website_id') return 'website'
  return undefined
}

const isPresetFieldFilter = (sql: string, name: string, config?: SqlFilterConfig) =>
  config?.linked === true &&
  Boolean(getFilterPreset(config.column)) &&
  classifyTemplateVariable(sql, name) === 'field-filter'

export interface LinkedFieldFilter {
  name: string
  label: string
  column: string
  preset: SqlFilterPreset
}

/** Field filters the user has linked to the page's period, website or URL path. */
export const getLinkedFieldFilters = (sql: string): LinkedFieldFilter[] =>
  [...getDirectiveMap(sql)].flatMap(([name, { config }]) => {
    const preset = getFilterPreset(config.column)
    return preset && config.column && isPresetFieldFilter(sql, name, config)
      ? [{ name, label: config.label ?? name.replace(/_/g, ' '), column: config.column, preset }]
      : []
  })

export const getCustomSqlVariableNames = (
  sql: string,
  knownVariables = ['website_id', 'nettside', 'created_at', 'url_sti', 'url_path'],
): string[] => {
  const directives = getDirectiveMap(sql)
  return getTemplateVariableNames(sql).filter((name) => {
    const directive = directives.get(name)
    if (isPresetFieldFilter(sql, name, directive?.config)) return false
    if (!knownVariables.includes(name.toLowerCase())) return true
    if (directive) return true
    // Legacy: created_at is the period filter unless it is clearly used as a plain value.
    return (
      name.toLowerCase() === 'created_at' && ['comparison', 'multi-value'].includes(classifyTemplateVariable(sql, name))
    )
  })
}

export interface CustomSqlFilter {
  name: string
  label: string
  optional: boolean
  options?: string[]
  source?: 'event_name'
  type?: SqlFilterType
  column?: string
  multiple?: boolean
  kind?: TemplateVariableKind
  error?: string
}

const kindError = (name: string, label: string, kind: TemplateVariableKind) => {
  if (kind === 'time-grouping') {
    return `«${label}» ser ut som en Metabase-tidsgruppering. Det støttes ikke ennå – bytt {{${name}}} med for eksempel DATE_TRUNC(created_at, WEEK).`
  }
  if (kind === 'table') {
    return `«${label}» er en Metabase-tabellvariabel. Det støttes ikke ennå – skriv tabellnavnet direkte i spørringen.`
  }
  if (kind === 'field-filter') {
    const suggestion = KNOWN_COLUMNS.includes(name.toLowerCase()) ? name.toLowerCase() : 'tabell.kolonne'
    return `«${label}» er et Metabase-feltfilter (WHERE {{${name}}}). Angi hvilken kolonne det gjelder: -- @filter ${name} {"column":"${suggestion}"}`
  }
  return undefined
}

export const getCustomSqlFilters = (sql: string, names = getCustomSqlVariableNames(sql)): CustomSqlFilter[] => {
  const code = withoutSqlComments(sql)
  const requiredCode = code.replace(/\[\[[\s\S]*?\]\]/g, '')
  const directives = getDirectiveMap(sql)
  return names.map((name) => {
    const placeholder = variablePattern(name)
    const kind = classifyTemplateVariable(sql, name)
    const filter: CustomSqlFilter = {
      name,
      label: name.replace(/_/g, ' '),
      optional: !placeholder.test(requiredCode),
      source: new RegExp(`\\bevent_name\\s*=\\s*['"]?\\s*${placeholder.source}`, 'i').test(code)
        ? 'event_name'
        : undefined,
    }
    if (kind !== 'comparison' && kind !== 'unknown') filter.kind = kind
    const directive = directives.get(name)
    if (directive?.error) return { ...filter, error: directive.error }
    const config = directive?.config ?? {}
    if (config.label) filter.label = config.label
    if (config.options) filter.options = config.options
    if (config.source) filter.source = config.source
    if (config.type) filter.type = config.type
    if (config.column) filter.column = config.column
    if (config.multiple !== undefined) filter.multiple = config.multiple
    if (kind === 'multi-value' && config.multiple === undefined) filter.multiple = true
    if (config.type === 'select' && !config.options?.length) {
      filter.error = `«${filter.label}» er en nedtrekksliste uten valg. Legg til valg i listen under «Sett opp variabler».`
    } else if (directive?.duplicate) {
      filter.error = `Det finnes flere @filter-kommentarer for ${name}. Behold bare én.`
    } else if (!(kind === 'field-filter' && config.column)) {
      const error = kindError(name, filter.label, kind)
      if (error) filter.error = error
    }
    return filter
  })
}

/** Problems that stop the query from running: unsupported Metabase syntax and broken @filter comments. */
export const getSqlTemplateIssues = (sql: string): string[] => [
  ...new Set(getSqlTemplateIssueDetails(sql).map((issue) => issue.message)),
]

/** Same as getSqlTemplateIssues, with a one-click fix where one is unambiguous. */
export const getSqlTemplateIssueDetails = (sql: string): TemplateIssue[] => {
  const names = new Set(getTemplateVariableNames(sql))
  const orphans = [...getDirectiveMap(sql).keys()]
    .filter((name) => !names.has(name))
    .map((name) => ({
      message: `@filter-kommentaren for «${name}» brukes ikke – spørringen har ingen {{${name}}}.`,
      fix: {
        label: 'Fjern kommentaren',
        sql: sql.replace(new RegExp(`^[ \\t]*--\\s*@filter\\s+${name}\\s+.*(?:\\r?\\n|$)`, 'gm'), ''),
      },
    }))
  return [...getTemplateIssueDetails(sql), ...orphans]
}

export const getCustomSqlFilterInputMessage = (
  filters: CustomSqlFilter[],
  values: Record<string, string>,
  sql?: string,
): string | null => {
  const problems = [...(sql ? getSqlTemplateIssues(sql) : []), ...filters.flatMap((filter) => filter.error ?? [])]
  if (problems.length) return problems.join(' ')
  const missing = filters.filter((filter) => !filter.optional && !values[filter.name]?.trim())
  if (!missing.length) return null
  const labels = missing.map((filter) => `«${filter.label}»`).join(', ')
  return `Velg eller fyll ut ${labels} for å vise resultatene.`
}

export const parseCustomSqlFilterValues = (value: string | null): Record<string, string> => {
  if (!value) return {}
  try {
    const parsed: unknown = JSON.parse(value)
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      Array.isArray(parsed) ||
      !Object.values(parsed).every((item) => typeof item === 'string')
    ) {
      throw new Error('Ugyldige filterverdier')
    }
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
    )
  } catch {
    console.warn('Ugyldige variabelverdier i SQL-lenken. Fyll ut variablene på nytt.')
    return {}
  }
}

const quote = (value: string) => `'${value.replace(/'/g, "''")}'`

const toSqlLiteral = (value: string, type?: SqlFilterType): string => {
  switch (type) {
    case 'text':
      return quote(value)
    case 'number':
      return /^-?\d+(?:\.\d+)?$/.test(value) ? value : quote(value)
    case 'date':
      return /^\d{4}-\d{2}-\d{2}$/.test(value) ? `DATE '${value}'` : quote(value)
    case 'select':
      return quote(value)
    default:
      // No declared type: keep the old behaviour so existing queries render the same.
      return /^-?\d+\.?\d*$/.test(value) ? value : quote(value)
  }
}

export const splitMultipleValues = (value: string): string[] =>
  value
    .split(/[,\n]/)
    .map((item) => item.trim())
    .filter(Boolean)

export const replaceCustomSqlVariables = (sql: string, names: string[], values: Record<string, string>): string => {
  const directives = getDirectiveMap(sql)
  let processedSql = sql
  for (const name of names) {
    const value = values[name]
    if (value === undefined || value.trim() === '') continue
    const config = directives.get(name)?.config ?? {}
    const kind = classifyTemplateVariable(processedSql, name)
    const items =
      config.multiple || (kind === 'multi-value' && config.multiple === undefined)
        ? splitMultipleValues(value)
        : [value]
    const literals = items.map((item) => toSqlLiteral(item, config.type))
    const replacement =
      kind === 'field-filter' && config.column
        ? literals.length === 1
          ? `${config.column} = ${literals[0]}`
          : `${config.column} IN (${literals.join(', ')})`
        : literals.join(', ')
    processedSql = processedSql.replace(variablePattern(name, 'gi'), () => replacement)
  }
  return processedSql
}

export const applyOptionalCustomFilters = (sql: string, names: string[], values: Record<string, string>): string =>
  sql.replace(
    /--[^\r\n]*|#[^\r\n]*|\/\*[\s\S]*?\*\/|'(?:''|\\[\s\S]|[^'\\])*'|"(?:""|\\[\s\S]|[^"\\])*"|`(?:\\[\s\S]|[^`\\])*`|\[\[[\s\S]*?\]\]/g,
    (token) => {
      if (!token.startsWith('[[')) return token
      const variables = [...withoutSqlComments(token).matchAll(/\{\{\s*([a-zA-Z_]\w*)\s*\}\}/g)].map(
        (match) => match[1],
      )
      if (!variables.length || !variables.every((name) => names.includes(name))) return token
      return variables.some((name) => !values[name]?.trim()) ? '' : token.slice(2, -2)
    },
  )

export interface FieldFilterPresetContext {
  fromSql: string
  toSql: string
  websiteIds: string[]
  urlPaths: string[]
  pathOperator: 'equals' | 'starts-with'
}

const presetPredicate = (column: string, preset: SqlFilterPreset, context: FieldFilterPresetContext) => {
  if (preset === 'period') return `${column} BETWEEN ${context.fromSql} AND ${context.toSql}`
  if (preset === 'website') {
    const ids = [...new Set(context.websiteIds.filter(Boolean))].map(quote)
    if (!ids.length) return null
    return ids.length === 1 ? `${column} = ${ids[0]}` : `${column} IN (${ids.join(', ')})`
  }
  if (!context.urlPaths.length) return null
  const conditions = context.urlPaths.map((path) =>
    context.pathOperator === 'starts-with'
      ? `${column} LIKE ${quote(`${path}%`)}`
      : `(${column} = ${quote(path)} OR ${column} LIKE ${quote(`${path}?%`)})`,
  )
  return conditions.length === 1 ? conditions[0] : `(${conditions.join(' OR ')})`
}

/**
 * Renders field filters mapped to an Umami column Innblikk controls (period, website, URL path).
 * An optional block whose filter has no value is dropped; a required one becomes TRUE.
 */
export const applyFieldFilterPresets = (sql: string, context: FieldFilterPresetContext): string => {
  const predicates = new Map<string, string | null>()
  for (const [name, directive] of getDirectiveMap(sql)) {
    const preset = getFilterPreset(directive.config.column)
    if (preset && directive.config.column && isPresetFieldFilter(sql, name, directive.config)) {
      predicates.set(name, presetPredicate(directive.config.column, preset, context))
    }
  }
  if (!predicates.size) return sql
  const substitute = (text: string) =>
    text.replace(/\{\{\s*([a-zA-Z_]\w*)\s*\}\}/g, (match, name: string) =>
      predicates.has(name) ? (predicates.get(name) ?? 'TRUE') : match,
    )
  return sql.replace(
    /--[^\r\n]*|#[^\r\n]*|\/\*[\s\S]*?\*\/|'(?:''|\\[\s\S]|[^'\\])*'|"(?:""|\\[\s\S]|[^"\\])*"|`(?:\\[\s\S]|[^`\\])*`|\[\[[\s\S]*?\]\]|\{\{\s*[a-zA-Z_]\w*\s*\}\}/g,
    (token) => {
      if (token.startsWith('{{')) return substitute(token)
      if (!token.startsWith('[[')) return token
      const variables = [...withoutSqlComments(token).matchAll(/\{\{\s*([a-zA-Z_]\w*)\s*\}\}/g)].map(
        (match) => match[1],
      )
      if (!variables.length || !variables.every((name) => predicates.has(name))) return token
      return variables.some((name) => predicates.get(name) === null) ? '' : substitute(token.slice(2, -2))
    },
  )
}

/** Writes or updates the `-- @filter` comment for `name`, keeping all directives together at the top. */
export const upsertSqlFilterDirective = (sql: string, name: string, patch: SqlFilterConfig): string => {
  const current = getDirectiveMap(sql).get(name)
  const config: SqlFilterConfig = { ...(current?.error ? {} : current?.config), ...patch }
  // A label equal to the variable name (or the default made from it) adds nothing; leave it out.
  if (config.label && [name, name.replace(/_/g, ' ')].includes(config.label.trim())) delete config.label
  for (const key of Object.keys(config) as Array<keyof SqlFilterConfig>) {
    if (config[key] === undefined || config[key] === '') delete config[key]
  }
  const pattern = new RegExp(`^[ \\t]*--\\s*@filter\\s+${name}\\s+.*(?:\\r?\\n|$)`, 'gm')
  const rest = sql.replace(pattern, '')
  const preamble = /^(?:[ \t]*--\s*@filter\s+[^\r\n]*(?:\r?\n|$))*/.exec(rest)?.[0] ?? ''
  const line = Object.keys(config).length ? `-- @filter ${name} ${JSON.stringify(config)}\n` : ''
  const separator = preamble && !preamble.endsWith('\n') ? '\n' : ''
  return `${preamble}${separator}${line}${rest.slice(preamble.length)}`
}

const directiveLines = (sql: string) =>
  [...sql.matchAll(SQL_TOKENS)]
    .map((match) => ({ line: match[0].trim(), name: /^--\s*@filter\s+([a-zA-Z_]\w*)\s/.exec(match[0])?.[1] }))
    .filter((item): item is { line: string; name: string } => Boolean(item.name))

/** `-- @filter` lines from `lines` whose settings are gone from `sql` while the variable is still used. */
export const getMissingFilterDirectives = (sql: string, lines: string[]): string[] => {
  const present = new Set(directiveLines(sql).map((item) => item.name))
  const code = withoutSqlComments(sql)
  return directiveLines(lines.join('\n'))
    .filter((item) => !present.has(item.name) && variablePattern(item.name).test(code))
    .map((item) => item.line)
}

/** Lines removed between `previous` and `next` that still matter, see getMissingFilterDirectives. */
export const getRemovedFilterDirectives = (previous: string, next: string): string[] =>
  getMissingFilterDirectives(
    next,
    directiveLines(previous).map((item) => item.line),
  )

export const restoreFilterDirectives = (sql: string, lines: string[]): string =>
  lines.length ? `${lines.join('\n')}\n${sql}` : sql
