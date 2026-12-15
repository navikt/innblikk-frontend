const COMMENT_OR_STRING =
  /--[^\r\n]*|(?<!\{\{\s*)#[^\r\n]*|\/\*[\s\S]*?\*\/|'(?:''|\\[\s\S]|[^'\\])*'|"(?:""|\\[\s\S]|[^"\\])*"|`(?:\\[\s\S]|[^`\\])*`/g

const isComment = (token: string) => /^(?:--|#|\/\*)/.test(token)

const blank = (token: string) => token.replace(/[^\r\n]/g, ' ')

/** SQL with comments blanked out (same length), keeping string literals. */
export const templateCode = (sql: string): string =>
  sql.replace(COMMENT_OR_STRING, (token) => (isComment(token) ? blank(token) : token))

/** SQL with comments and string/identifier literals blanked out (same length). */
const bareCode = (sql: string): string => sql.replace(COMMENT_OR_STRING, blank)

/** Applies `transform` to every part of the SQL that is not a comment. */
const mapCode = (sql: string, transform: (code: string) => string): string => {
  let result = ''
  let last = 0
  for (const match of sql.matchAll(COMMENT_OR_STRING)) {
    if (!isComment(match[0])) continue
    result += transform(sql.slice(last, match.index)) + match[0]
    last = match.index + match[0].length
  }
  return result + transform(sql.slice(last))
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Innblikk's own placeholders are substituted raw, so they may sit inside string literals. */
const QUOTED_LEGACY_VARIABLES = new Set(['website_id', 'nettside', 'url_sti', 'url_path', 'created_at'])

export const variablePattern = (name: string, flags = 'i') =>
  new RegExp(`\\{\\{\\s*${escapeRegExp(name)}\\s*\\}\\}`, flags)

/** Names of all `{{name}}` variables outside comments, in order of first appearance. */
export const getTemplateVariableNames = (sql: string): string[] => [
  ...new Set([...templateCode(sql).matchAll(/\{\{\s*([a-zA-Z_]\w*)\s*\}\}/g)].map((match) => match[1])),
]

/**
 * Canonical spacing for Metabase syntax so that every later step sees one form:
 * `{{ name }}` → `{{name}}`, `[[ AND …` → `[[AND …`. Legacy period filters written as
 * `WHERE {{created_at}}` or `AND {{created_at}}` become `[[AND {{created_at}}]]`.
 */
export const normalizeTemplateSyntax = (sql: string): string =>
  mapCode(sql, (code) =>
    code
      .replace(/\{\{\s*([a-zA-Z_]\w*)\s*\}\}/g, '{{$1}}')
      .replace(/\[\[\s*(AND|OR)\s+/gi, (_match, keyword: string) => `[[${keyword.toUpperCase()} `)
      .replace(/\bWHERE\s+\{\{created_at\}\}(?!\s*\]\])/gi, 'WHERE TRUE [[AND {{created_at}}]]')
      .replace(/(?<!\[\[)\bAND\s+\{\{created_at\}\}(?!\s*\]\])/gi, '[[AND {{created_at}}]]'),
  )

export type TemplateVariableKind = 'field-filter' | 'multi-value' | 'comparison' | 'time-grouping' | 'table' | 'unknown'

const COMPARISON = String.raw`(?:=|<>|!=|<=|>=|<|>|\bLIKE|\bBETWEEN|\bAND)`

/** Suggests what kind of Metabase variable `name` is, based only on where it appears. */
export const classifyTemplateVariable = (sql: string, name: string): TemplateVariableKind => {
  const code = templateCode(sql)
  const variable = variablePattern(name).source
  const test = (pattern: string) => new RegExp(pattern, 'i').test(code)
  if (test(String.raw`\b(?:FROM|JOIN)\s+${variable}`)) return 'table'
  if (test(String.raw`\bIN\s*\(\s*${variable}\s*\)`)) return 'multi-value'
  if (
    test(
      String.raw`(?:\bWHERE|\bAND|\bOR|\bON|\[\[\s*(?:AND|OR|WHERE)?)\s*${variable}\s*(?!\s*(?:=|<|>|!|\bLIKE\b|\bIN\b|\bIS\b|\bBETWEEN\b|\bNOT\b|--))`,
    ) &&
    !test(String.raw`${COMPARISON}\s*\[\[\s*${variable}`) &&
    !test(String.raw`\bBETWEEN\s+\S+\s+AND\s+${variable}`)
  )
    return 'field-filter'
  if (
    test(String.raw`${COMPARISON}\s*['"]?\s*(?:\[\[\s*)?${variable}`) ||
    test(String.raw`${variable}\s*${COMPARISON}`)
  )
    return 'comparison'
  if (test(String.raw`\bGROUP\s+BY\b[\s\S]*${variable}`)) return 'time-grouping'
  return 'unknown'
}

export interface TemplateIssue {
  message: string
  /** One-click repair of this occurrence, when there is an unambiguous one. */
  fix?: { label: string; sql: string }
}

/** Problems with Metabase-only syntax that Innblikk cannot run. Messages are in Norwegian. */
export const getTemplateIssues = (sql: string): string[] => [
  ...new Set(getTemplateIssueDetails(sql).map((issue) => issue.message)),
]

export const getTemplateIssueDetails = (sql: string): TemplateIssue[] => {
  const code = templateCode(sql)
  const details: TemplateIssue[] = []
  const issues = { push: (message: string, fix?: TemplateIssue['fix']) => details.push({ message, fix }) }
  const replaceAt = (index: number, length: number, text: string) =>
    `${sql.slice(0, index)}${text}${sql.slice(index + length)}`
  for (const match of code.matchAll(/\{\{\s*snippet\s*:\s*([^}]*)\}\}/gi)) {
    issues.push(
      `Spørringen bruker Metabase-snippeten «${match[1].trim()}». Innblikk har ikke tilgang til snippets – lim inn SQL-en fra snippeten i stedet.`,
    )
  }
  for (const match of code.matchAll(/\{\{\s*#(\d+)[^}]*\}\}/g)) {
    issues.push(
      `Spørringen viser til et lagret Metabase-spørsmål eller -modell (#${match[1]}). Lim inn SQL-en fra spørsmålet i stedet, for eksempel som en WITH-blokk.`,
    )
  }
  for (const match of code.matchAll(COMMENT_OR_STRING)) {
    const literal = match[0]
    const inner = /^'([\s\S]*)'$/.exec(literal)?.[1]
    const variable = inner && /^([\s\S]*?)\{\{\s*([a-zA-Z_]\w*)\s*\}\}([\s\S]*)$/.exec(inner)
    if (!variable) continue
    const [, before, name, after] = variable
    if (QUOTED_LEGACY_VARIABLES.has(name.toLowerCase())) continue
    if (!before && !after) {
      issues.push(`Fjern anførselstegnene rundt ${literal}. Innblikk legger dem til selv, som i Metabase.`, {
        label: `Bytt til {{${name}}}`,
        sql: replaceAt(match.index, literal.length, `{{${name}}}`),
      })
      continue
    }
    const parts = [before && `'${before}'`, `{{${name}}}`, after && `'${after}'`].filter(Boolean).join(', ')
    issues.push(
      `${literal} setter verdien inn med egne anførselstegn, så resultatet blir ugyldig. Bygg teksten med CONCAT(${parts}) i stedet.`,
      { label: 'Bruk CONCAT', sql: replaceAt(match.index, literal.length, `CONCAT(${parts})`) },
    )
  }
  const bare = bareCode(sql)
  for (const match of bare.matchAll(/(?<!\{)\{\s*([a-zA-Z_]\w*)\s*\}(?!\})/g)) {
    issues.push(`«${match[0]}» er ikke gyldig Metabase-syntaks. Mente du «{{${match[1]}}}»?`, {
      label: `Bytt til {{${match[1]}}}`,
      sql: replaceAt(match.index, match[0].length, `{{${match[1]}}}`),
    })
  }
  let depth = 0
  let nested = false
  for (const match of bare.matchAll(/\[\[|\]\]/g)) {
    depth += match[0] === '[[' ? 1 : -1
    if (depth > 1) nested = true
    if (depth < 0) break
  }
  if (nested) issues.push('Valgfrie blokker ([[ … ]]) kan ikke ligge inni hverandre.')
  else if (depth !== 0) issues.push('En valgfri blokk mangler [[ eller ]].')
  for (const match of bare.matchAll(/\[\[\s*(AND|OR)\b[\s\S]*?\]\]/gi)) {
    const before = bare.slice(0, match.index)
    const clauses = [...before.matchAll(/\b(WHERE|HAVING|ON|QUALIFY|SELECT|FROM|GROUP\s+BY|ORDER\s+BY|LIMIT)\b/gi)]
    const clause = clauses[clauses.length - 1]?.[1].toUpperCase().replace(/\s+/g, ' ')
    if (clause && !['WHERE', 'HAVING', 'ON', 'QUALIFY'].includes(clause)) {
      const block = sql.slice(match.index, match.index + match[0].length).trim()
      issues.push(
        `«${block}» står etter ${clause}, men ${match[1].toUpperCase()} kan bare brukes etter WHERE, ON eller HAVING. Flytt blokken ned under WHERE-linjen.`,
        moveBlockBelowWhere(sql, match.index, match[0].length),
      )
    }
  }
  return details
}

/** Moves an `[[AND …]]` block that sits before WHERE to the end of the WHERE clause. */
const moveBlockBelowWhere = (sql: string, index: number, length: number): TemplateIssue['fix'] => {
  const block = sql.slice(index, index + length).trim()
  const rest = `${sql.slice(0, index).trimEnd()}\n${sql.slice(index + length).trimStart()}`
  const bare = bareCode(rest)
  const where = /\bWHERE\b/i.exec(bare)
  if (!where) return undefined
  const next = /\b(?:GROUP\s+BY|HAVING|QUALIFY|WINDOW|ORDER\s+BY|LIMIT)\b|;/i.exec(bare.slice(where.index))
  const end = next ? where.index + next.index : bare.trimEnd().length
  const before = rest.slice(0, end).trimEnd()
  const after = rest.slice(end)
  return { label: 'Flytt under WHERE', sql: `${before}\n  ${block}${after ? `\n${after.trimStart()}` : '\n'}` }
}

/** Rewrites single-brace `{name}` placeholders to Metabase's `{{name}}`. */
export const fixSingleBraceVariables = (sql: string): string => {
  const bare = bareCode(sql)
  let result = ''
  let last = 0
  for (const match of bare.matchAll(/(?<!\{)\{\s*([a-zA-Z_]\w*)\s*\}(?!\})/g)) {
    result += `${sql.slice(last, match.index)}{{${match[1]}}}`
    last = match.index + match[0].length
  }
  return result + sql.slice(last)
}
