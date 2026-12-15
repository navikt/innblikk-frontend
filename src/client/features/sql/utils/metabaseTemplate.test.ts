import {
  getTemplateIssueDetails,
  classifyTemplateVariable,
  fixSingleBraceVariables,
  getTemplateIssues,
  getTemplateVariableNames,
  normalizeTemplateSyntax,
} from './metabaseTemplate'

describe('Metabase template syntax', () => {
  it('finds variables with any spacing and ignores comments and Metabase references', () => {
    expect(
      getTemplateVariableNames('-- {{hidden}}\nSELECT {{ a }}, {{b}} /* {{c}} */ FROM {{snippet: x}} {{#5-y}} {{a}}'),
    ).toEqual(['a', 'b'])
  })

  it.each([
    ['WHERE {{x}}', 'field-filter'],
    ['WHERE TRUE [[AND {{x}}]]', 'field-filter'],
    ['WHERE TRUE [[ AND {{ x }} ]] GROUP BY 1', 'field-filter'],
    ['WHERE a = {{x}}', 'comparison'],
    ["WHERE a = '{{x}}'", 'comparison'],
    ["WHERE a = [[ {{x}} --]] '/'", 'comparison'],
    ['WHERE a BETWEEN {{x}} AND 5', 'comparison'],
    ['WHERE a BETWEEN 1 AND {{x}}', 'comparison'],
    ['WHERE a IN ({{x}})', 'multi-value'],
    ['SELECT {{x}} AS d, COUNT(*) FROM t GROUP BY {{x}}', 'time-grouping'],
    ['SELECT * FROM {{x}} AS t', 'table'],
    ['SELECT {{x}}', 'unknown'],
  ])('classifies %s as %s', (sql, kind) => {
    expect(classifyTemplateVariable(sql, 'x')).toBe(kind)
  })

  it('normalizes spacing and legacy period filters, leaving comments untouched', () => {
    expect(normalizeTemplateSyntax('WHERE {{ created_at }} -- {{ keep }}\nAND x = {{ y }}')).toBe(
      'WHERE TRUE [[AND {{created_at}}]] -- {{ keep }}\nAND x = {{y}}',
    )
    expect(normalizeTemplateSyntax('WHERE a = 1 AND {{created_at}}')).toBe('WHERE a = 1 [[AND {{created_at}}]]')
    expect(normalizeTemplateSyntax('WHERE a = 1 [[ and {{created_at}} ]]')).toBe('WHERE a = 1 [[AND {{created_at}} ]]')
  })

  it('explains snippets, saved questions, single braces and nested blocks', () => {
    const issues = getTemplateIssues(
      'SELECT {thing} FROM {{snippet: Orders}} JOIN {{#12-model}} WHERE TRUE [[AND [[x]]]]',
    )
    expect(issues).toHaveLength(4)
    expect(issues[0]).toContain('«Orders»')
    expect(issues[1]).toContain('#12')
    expect(issues[2]).toContain('{{thing}}')
    expect(issues[3]).toContain('inni hverandre')
  })

  it('explains AND/OR blocks placed before WHERE', () => {
    const issues = getTemplateIssues('SELECT * FROM `p.d.event`\n  [[ AND {{things}} ]]\nWHERE a = 1 [[AND {{b}}]]')
    expect(issues).toHaveLength(1)
    expect(issues[0]).toContain('«[[ AND {{things}} ]]» står etter FROM')
    expect(
      getTemplateIssues('SELECT * FROM a JOIN b ON a.x = b.x [[AND {{c}}]] GROUP BY 1 HAVING TRUE [[OR {{d}}]]'),
    ).toEqual([])
  })

  it('ignores braces in strings and comments', () => {
    expect(getTemplateIssues(`SELECT '{a}', JSON_VALUE(x, '$.{b}') -- {c}\nWHERE {{d}}`)).toEqual([])
  })

  it('offers one-click fixes that rewrite only the reported spot', () => {
    const fixes = (sql: string) => getTemplateIssueDetails(sql).map((issue) => issue.fix)
    expect(fixes("WHERE a = {x} AND b LIKE '%{{y}}%' AND c = '{{z}}'")).toEqual([
      { label: 'Bruk CONCAT', sql: "WHERE a = {x} AND b LIKE CONCAT('%', {{y}}, '%') AND c = '{{z}}'" },
      { label: 'Bytt til {{z}}', sql: "WHERE a = {x} AND b LIKE '%{{y}}%' AND c = {{z}}" },
      { label: 'Bytt til {{x}}', sql: "WHERE a = {{x}} AND b LIKE '%{{y}}%' AND c = '{{z}}'" },
    ])
    expect(fixes('SELECT *\nFROM t\n[[AND {{a}}]]\nWHERE x = 1\nORDER BY 1')).toEqual([
      { label: 'Flytt under WHERE', sql: 'SELECT *\nFROM t\nWHERE x = 1\n  [[AND {{a}}]]\nORDER BY 1' },
    ])
  })

  it('suggests CONCAT for variables inside string literals', () => {
    expect(getTemplateIssues("WHERE a = 'x' [[AND session_id LIKE '%{{other}}%']]")).toEqual([
      "'%{{other}}%' setter verdien inn med egne anførselstegn, så resultatet blir ugyldig. Bygg teksten med CONCAT('%', {{other}}, '%') i stedet.",
    ])
    expect(
      getTemplateIssues(
        "WHERE website_id = '{{website_id}}' AND a = '{{x}}' AND p LIKE '%{{url_sti}}%' AND b = '-- {{y}}'",
      ),
    ).toEqual([
      "Fjern anførselstegnene rundt '{{x}}'. Innblikk legger dem til selv, som i Metabase.",
      "'-- {{y}}' setter verdien inn med egne anførselstegn, så resultatet blir ugyldig. Bygg teksten med CONCAT('-- ', {{y}}) i stedet.",
    ])
  })

  it('fixes single-brace variables only in code', () => {
    expect(fixSingleBraceVariables("WHERE a = {x} AND b = '{y}' AND c = {{z}}")).toBe(
      "WHERE a = {{x}} AND b = '{y}' AND c = {{z}}",
    )
  })
})
