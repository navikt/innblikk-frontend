import { describe, expect, it } from 'vitest'
import type { DashboardFilterDto } from '../../../shared/types/backend'
import {
  createFilterId,
  getBrokenTargets,
  getDashboardQueryVariables,
  getLinkedVariables,
  resolveDashboardFilterValues,
  suggestTargets,
  writeDashboardFilterValues,
} from './dashboardFilters'

const enhet: DashboardFilterDto = {
  id: 'enhet',
  label: 'Enhet',
  kind: 'variable',
  default: ['mobile'],
  targets: [{ queryId: 1, variable: 'device' }],
}
const side: DashboardFilterDto = { id: 'side', label: 'Side', kind: 'variable', targets: [] }

describe('resolveDashboardFilterValues', () => {
  it('prefers the URL, falls back to the default and keeps an explicitly cleared value', () => {
    expect(resolveDashboardFilterValues([enhet, side], new URLSearchParams())).toEqual({ enhet: 'mobile', side: '' })
    expect(resolveDashboardFilterValues([enhet], new URLSearchParams('f_enhet=desktop'))).toEqual({ enhet: 'desktop' })
    expect(resolveDashboardFilterValues([enhet], new URLSearchParams('f_enhet='))).toEqual({ enhet: '' })
  })
})

describe('writeDashboardFilterValues', () => {
  it('only stores values that differ from the default and keeps other params', () => {
    const params = new URLSearchParams('periode=last_30_days&f_old=x')
    expect(writeDashboardFilterValues(params, [enhet, side], { enhet: 'mobile', side: '/a' }).toString()).toBe(
      'periode=last_30_days&f_side=%2Fa',
    )
    expect(writeDashboardFilterValues(params, [enhet], { enhet: '' }).get('f_enhet')).toBe('')
  })
})

describe('getLinkedVariables', () => {
  it('maps the targets for one query to values and labels', () => {
    expect(getLinkedVariables([enhet, side], { enhet: 'desktop' }, 1)).toEqual({
      device: { value: 'desktop', filterLabel: 'Enhet' },
    })
    expect(getLinkedVariables([enhet], { enhet: 'desktop' }, 2)).toEqual({})
    expect(getLinkedVariables([{ ...enhet, kind: 'period' }], { enhet: 'x' }, 1)).toEqual({})
  })
})

const queries = [
  {
    queryId: 1,
    queryName: 'A',
    graphId: 10,
    graphName: 'Graf A',
    categoryName: 'Fane',
    sql: 'SELECT 1 FROM t WHERE device = {{device}}',
  },
  {
    queryId: 2,
    queryName: 'B',
    graphId: 11,
    graphName: 'Graf B',
    categoryName: 'Fane',
    sql: '-- @filter dev {"column":"e.device"}\nSELECT 1 FROM t e WHERE {{dev}} [[AND x = {{enhet}}]]',
  },
]

describe('suggestTargets', () => {
  it('suggests variables with the same name, label or column, excluding linked ones', () => {
    const candidates = getDashboardQueryVariables(queries)
    const suggested = suggestTargets(enhet, candidates).map((item) => `${item.queryId}:${item.variable}`)
    expect(suggested).toEqual(['2:dev', '2:enhet'])
  })
})

describe('getBrokenTargets', () => {
  it('finds targets whose variable is gone from the query', () => {
    const candidates = getDashboardQueryVariables(queries)
    expect(
      getBrokenTargets({ ...enhet, targets: [...enhet.targets, { queryId: 1, variable: 'gone' }] }, candidates),
    ).toEqual([{ queryId: 1, variable: 'gone' }])
  })
})

describe('createFilterId', () => {
  it('slugifies the label and avoids taken ids', () => {
    expect(createFilterId('Søk på side!', [])).toBe('sok_pa_side')
    expect(createFilterId('Enhet', ['enhet', 'enhet_2'])).toBe('enhet_3')
    expect(createFilterId('!!!', [])).toBe('filter')
  })
})
