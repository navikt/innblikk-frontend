import { format } from 'sql-formatter'
import { restorePlaceholders, sanitizePlaceholders } from './sqlProcessing'

const formatTemplate = (sql: string) => {
  const { sanitized, placeholders } = sanitizePlaceholders(sql)
  return restorePlaceholders(format(sanitized), placeholders)
}

describe('formatting SQL with Metabase syntax', () => {
  const sql =
    "select * from t e where website_id = '{{website_id}}' [[AND {{created_at}}]] [[ and e.url_path = {{ things }} ]] and x = [[ {{y}} --]] 'z' and d in ({{ds}})"

  it('puts optional conditions on their own lines and tidies spacing', () => {
    expect(formatTemplate(sql)).toBe(
      [
        'select',
        '  *',
        'from',
        '  t e',
        'where',
        "  website_id = '{{website_id}}'",
        '  [[AND {{created_at}}]]',
        '  [[AND e.url_path = {{things}}]]',
        "  and x = [[ {{y}} --]] 'z'",
        '  and d in ({{ds}})',
      ].join('\n'),
    )
  })

  it('is stable when formatted twice', () => {
    const once = formatTemplate(sql)
    expect(formatTemplate(once)).toBe(once)
  })
})
