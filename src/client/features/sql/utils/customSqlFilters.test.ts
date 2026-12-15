import {
  applyOptionalCustomFilters,
  getCustomSqlFilterInputMessage,
  getCustomSqlFilters,
  getCustomSqlVariableNames,
  getLinkedFieldFilters,
  getMissingFilterDirectives,
  getRemovedFilterDirectives,
  getSqlTemplateIssueDetails,
  getSqlTemplateIssues,
  restoreFilterDirectives,
  parseCustomSqlFilterValues,
  replaceCustomSqlVariables,
  upsertSqlFilterDirective,
} from './customSqlFilters'
import { applyUrlFiltersToSql } from './sqlProcessing'

describe('custom SQL filters', () => {
  it('detects distinct custom fields, ignoring standard filters and SQL comments', () => {
    expect(
      getCustomSqlVariableNames(
        '-- {{ignored}}\n{{website_id}} {{nettside}} {{created_at}} {{url_sti}} {{url_path}} {{event}} {{event}} {{minimum}}',
      ),
    ).toEqual(['event', 'minimum'])
  })

  it('guides users using configured labels, without treating blank optional fields as missing', () => {
    const definitions = getCustomSqlFilters(
      '-- @filter event {"label":"Hendelse"}\nWHERE event_name = {{event}} [[AND count > {{minimum}}]]',
    )
    expect(getCustomSqlFilterInputMessage(definitions, {})).toBe(
      'Velg eller fyll ut «Hendelse» for å vise resultatene.',
    )
    expect(getCustomSqlFilterInputMessage(definitions, { event: 'paid' })).toBeNull()
    expect(getCustomSqlFilterInputMessage(definitions, { event: '   ' })).toContain('«Hendelse»')
  })

  it('restores serialized custom values and reports malformed links without accepting non-string values', () => {
    expect(parseCustomSqlFilterValues('{"event":"paid","minimum":"5"}')).toEqual({ event: 'paid', minimum: '5' })
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (const value of ['invalid', 'null', '[]', '{"event":5}']) {
      expect(parseCustomSqlFilterValues(value)).toEqual({})
    }
    expect(warning).toHaveBeenCalledTimes(4)
    warning.mockRestore()
  })

  it('uses SQL comment labels independently of placeholder names and infers event suggestions', () => {
    const sql = '-- @filter event {"label":"Hendelse"}\nWHERE 1=1 [[AND e.event_name = {{event}}]]'
    expect(getCustomSqlFilters(sql, ['event'])).toEqual([
      { name: 'event', label: 'Hendelse', optional: true, source: 'event_name' },
    ])
  })

  it('supports static suggestions for arbitrary custom filters', () => {
    expect(
      getCustomSqlFilters('-- @filter device {"label":"Enhet","options":["mobile","desktop"]}\n{{device}}', ['device']),
    ).toEqual([{ name: 'device', label: 'Enhet', optional: false, options: ['mobile', 'desktop'] }])
  })

  it.each(['not JSON', '{"label":42}', '{"options":[1]}', '{"source":"unknown"}', '{"unknown":true}'])(
    'reports invalid configuration: %s',
    (config) => {
      expect(getCustomSqlFilters(`-- @filter event ${config}\n{{event}}`, ['event'])[0].error).toContain(
        'Ugyldig @filter for event:',
      )
    },
  )

  it('does not interpret directives inside SQL strings', () => {
    expect(getCustomSqlFilters(`SELECT '-- @filter event {"label":"Wrong"}', {{event}}`, ['event'])[0].label).toBe(
      'event',
    )
  })

  it('retains the required status when a variable is also used outside an optional block', () => {
    expect(getCustomSqlFilters('WHERE x = {{x}} [[AND y = {{x}}]]', ['x'])[0].optional).toBe(false)
  })

  it.each(['', '   '])('omits a blank optional filter (%j), keeping website and period', (value) => {
    const sql = "WHERE website_id = '{{website_id}}' [[AND {{created_at}}]] [[AND event_name = {{event}}]]"
    expect(applyOptionalCustomFilters(sql, ['event'], { event: value })).toBe(
      "WHERE website_id = '{{website_id}}' [[AND {{created_at}}]] ",
    )
  })

  it('unwraps populated optional blocks, omits blocks missing any value, and preserves required fields', () => {
    expect(
      applyOptionalCustomFilters(
        'WHERE x = {{required}} [[AND x BETWEEN {{min}} AND {{max}}]] [[AND y = {{value}}]]',
        ['required', 'min', 'max', 'value'],
        { min: '1', value: 'yes' },
      ),
    ).toBe('WHERE x = {{required}}  AND y = {{value}}')
  })

  it('does not change optional syntax in comments or string literals', () => {
    const sql = "SELECT '[[{{event}}]]' -- [[AND x = {{event}}]]\n/* [[{{event}}]] */"
    expect(applyOptionalCustomFilters(sql, ['event'], {})).toBe(sql)
  })

  it('substitutes custom strings and numbers after resolving optional filters', () => {
    const context = {
      websiteIdState: 'site',
      selectedWebsite: null,
      urlPathFromUrl: null,
      urlPath: '',
      pathOperatorFromUrl: null,
      dateRange: { from: undefined, to: undefined },
      customVariables: ['event', 'minimum'],
      customVariableValues: { event: "it's paid", minimum: '5' },
    }
    expect(applyUrlFiltersToSql('WHERE 1=1 [[AND event_name = {{event}}]] [[AND count > {{minimum}}]]', context)).toBe(
      "WHERE 1=1 AND event_name = 'it''s paid' AND count > 5",
    )
    expect(
      applyUrlFiltersToSql('WHERE 1=1 [[AND event_name = {{event}}]]', {
        ...context,
        customVariableValues: {},
      }),
    ).toBe('WHERE 1=1 ')
  })
})

const context = {
  websiteIdState: 'site',
  selectedWebsite: null,
  urlPathFromUrl: null,
  urlPath: '',
  pathOperatorFromUrl: null,
  dateRange: { from: new Date('2026-01-01T12:00:00Z'), to: new Date('2026-01-31T12:00:00Z') },
  customVariables: [] as string[],
  customVariableValues: {} as Record<string, string>,
}

describe('typed and Metabase-style SQL filters', () => {
  it.each([
    ['text', '007', "a = '007'"],
    ['number', '007', 'a = 007'],
    ['date', '2026-02-03', "a = DATE '2026-02-03'"],
    ['select', '42', "a = '42'"],
  ])('renders a %s value (%s) by declared type', (type, value, expected) => {
    const sql = `-- @filter x {"type":"${type}"}\nWHERE a = {{x}}`
    expect(replaceCustomSqlVariables(sql, ['x'], { x: value })).toContain(expected)
  })

  it('renders multi-value lists for IN and when multiple is set', () => {
    expect(replaceCustomSqlVariables('WHERE a IN ({{x}})', ['x'], { x: 'a, b' })).toBe("WHERE a IN ('a', 'b')")
    expect(
      replaceCustomSqlVariables('-- @filter x {"multiple":false}\nWHERE a IN ({{x}})', ['x'], { x: 'a, b' }),
    ).toContain("IN ('a, b')")
  })

  it('renders a generic field filter against its configured column', () => {
    const sql = '-- @filter enhet {"column":"s.device","multiple":true}\nWHERE TRUE [[AND {{enhet}}]]'
    expect(
      applyUrlFiltersToSql(sql, { ...context, customVariables: ['enhet'], customVariableValues: { enhet: 'mobile' } }),
    ).toContain("AND s.device = 'mobile'")
    expect(
      applyUrlFiltersToSql(sql, { ...context, customVariables: ['enhet'], customVariableValues: { enhet: 'a,b' } }),
    ).toContain("AND s.device IN ('a', 'b')")
    expect(applyUrlFiltersToSql(sql, { ...context, customVariables: ['enhet'] })).not.toContain('enhet}}')
  })

  it('requires a column for field filters and suggests known columns', () => {
    const [filter] = getCustomSqlFilters('WHERE {{event_name}}')
    expect(filter.kind).toBe('field-filter')
    expect(filter.error).toContain('{"column":"event_name"}')
    expect(getCustomSqlFilterInputMessage([filter], { event_name: 'x' })).toContain('feltfilter')
  })

  it('flags unsupported time grouping and table variables', () => {
    expect(getCustomSqlFilters('SELECT {{g}}, COUNT(*) FROM t GROUP BY {{g}}')[0].error).toContain('tidsgruppering')
    expect(getCustomSqlFilters('SELECT * FROM {{t}}')[0].error).toContain('tabellvariabel')
  })

  it('maps period, website and URL path field filters to the page filters by column, not by name', () => {
    const sql = [
      '-- @filter dato {"column":"e.created_at","linked":true}',
      '-- @filter side {"column":"e.website_id","linked":true}',
      '-- @filter sti {"column":"e.url_path","linked":true}',
      'SELECT 1 FROM t e WHERE {{side}} [[AND {{dato}}]] [[AND {{sti}}]]',
    ].join('\n')
    expect(getCustomSqlVariableNames(sql)).toEqual([])
    const processed = applyUrlFiltersToSql(sql, { ...context, urlPath: '/a' })
    expect(processed).toContain("WHERE e.website_id = 'site'")
    expect(processed).toMatch(/AND e\.created_at BETWEEN TIMESTAMP/)
    expect(processed).toContain("AND (e.url_path = '/a' OR e.url_path LIKE '/a?%')")
    expect(applyUrlFiltersToSql(sql, context)).not.toMatch(/AND \(?e\.url_path/)
  })

  it('keeps legacy created_at handling, and treats created_at as a normal field when used as a value', () => {
    expect(applyUrlFiltersToSql('SELECT 1 FROM t WHERE {{ created_at }}', context)).toMatch(
      /WHERE TRUE AND .*created_at BETWEEN TIMESTAMP/,
    )
    expect(getCustomSqlVariableNames('WHERE d > {{created_at}}')).toEqual(['created_at'])
  })

  it('blocks Metabase references, orphan and duplicate directives', () => {
    expect(getCustomSqlFilterInputMessage([], {}, 'SELECT * FROM {{#5}}')).toContain('#5')
    expect(getSqlTemplateIssues('-- @filter gone {"label":"x"}\nSELECT 1')[0]).toContain('«gone»')
    const sql = '-- @filter x {"label":"a"}\n-- @filter x {"label":"b"}\nWHERE a = {{x}}'
    expect(getCustomSqlFilters(sql)[0].error).toContain('flere @filter')
  })

  it('writes directives as a preamble and merges with existing config', () => {
    const sql = 'SELECT 1\n-- @filter x {"label":"X"}\nWHERE a = {{x}} AND b = {{y}}'
    const once = upsertSqlFilterDirective(sql, 'x', { type: 'number' })
    expect(once).toBe('-- @filter x {"label":"X","type":"number"}\nSELECT 1\nWHERE a = {{x}} AND b = {{y}}')
    expect(upsertSqlFilterDirective(once, 'y', { type: 'text' })).toBe(
      '-- @filter x {"label":"X","type":"number"}\n-- @filter y {"type":"text"}\nSELECT 1\nWHERE a = {{x}} AND b = {{y}}',
    )
    expect(upsertSqlFilterDirective(once, 'x', { label: undefined, type: undefined })).toBe(
      'SELECT 1\nWHERE a = {{x}} AND b = {{y}}',
    )
  })
})

describe('select filters', () => {
  it('requires options and renders the chosen option as text', () => {
    expect(getCustomSqlFilters('-- @filter x {"type":"select"}\nWHERE a = {{x}}')[0].error).toContain('uten valg')
    const sql = '-- @filter x {"type":"select","options":["mobile","desktop"]}\nWHERE a = {{x}}'
    expect(getCustomSqlFilters(sql)[0]).toMatchObject({ type: 'select', options: ['mobile', 'desktop'] })
    expect(getCustomSqlFilters(sql)[0].error).toBeUndefined()
    expect(replaceCustomSqlVariables(sql, ['x'], { x: 'mobile' })).toContain("a = 'mobile'")
  })
})

describe('linking field filters to page filters', () => {
  it('keeps a url_path/created_at field filter as a normal variable until linked', () => {
    const sql = '-- @filter things {"type":"text","column":"url_path"}\nSELECT 1 FROM t WHERE TRUE [[AND {{things}}]]'
    expect(getCustomSqlVariableNames(sql)).toEqual(['things'])
    expect(getLinkedFieldFilters(sql)).toEqual([])
    expect(replaceCustomSqlVariables(sql, ['things'], { things: '/a' })).toContain("AND url_path = '/a'")
    const linked = upsertSqlFilterDirective(sql, 'things', { linked: true })
    expect(getCustomSqlVariableNames(linked)).toEqual([])
    expect(getLinkedFieldFilters(linked)).toEqual([
      { name: 'things', label: 'things', column: 'url_path', preset: 'url_path' },
    ])
  })
})

describe('removed @filter lines', () => {
  const withDirective = '-- @filter a {"label":"A"}\n-- @filter b {"type":"number"}\nSELECT {{a}}, {{b}}'

  it('reports deleted lines while the variable is still used, and puts them back', () => {
    const edited = '-- @filter b {"type":"number"}\nSELECT {{a}}, {{b}}'
    const removed = getRemovedFilterDirectives(withDirective, edited)
    expect(removed).toEqual(['-- @filter a {"label":"A"}'])
    expect(restoreFilterDirectives(edited, removed)).toBe(`-- @filter a {"label":"A"}\n${edited}`)
    expect(getMissingFilterDirectives(`${removed[0]}\n${edited}`, removed)).toEqual([])
  })

  it('ignores lines for variables that are gone too', () => {
    expect(getRemovedFilterDirectives(withDirective, '-- @filter b {"type":"number"}\nSELECT {{b}}')).toEqual([])
  })

  it('offers to drop a comment whose variable is gone', () => {
    expect(getSqlTemplateIssueDetails('-- @filter a {"label":"A"}\nSELECT 1')).toEqual([
      expect.objectContaining({ fix: { label: 'Fjern kommentaren', sql: 'SELECT 1' } }),
    ])
  })
})

describe('default labels', () => {
  it('drops a label that only repeats the variable name, and the line when nothing else is left', () => {
    const sql = '-- @filter my_variable {"label":"Søk"}\nSELECT {{my_variable}}'
    expect(upsertSqlFilterDirective(sql, 'my_variable', { label: 'my_variable' })).toBe('SELECT {{my_variable}}')
    expect(upsertSqlFilterDirective(sql, 'my_variable', { label: 'my variable' })).toBe('SELECT {{my_variable}}')
    expect(
      upsertSqlFilterDirective('-- @filter a {"label":"X","type":"number"}\nSELECT {{a}}', 'a', { label: 'a' }),
    ).toBe('-- @filter a {"type":"number"}\nSELECT {{a}}')
  })
})
