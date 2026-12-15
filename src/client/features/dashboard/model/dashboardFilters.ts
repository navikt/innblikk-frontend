import type { DashboardFilterDto } from '../../../shared/types/backend'
import { getCustomSqlFilters, type CustomSqlFilter } from '../../sql/utils/customSqlFilters'

export const DASHBOARD_FILTER_PARAM_PREFIX = 'f_'

export const dashboardFilterParam = (filter: Pick<DashboardFilterDto, 'id'>) =>
  `${DASHBOARD_FILTER_PARAM_PREFIX}${filter.id}`

/** Only user-defined variable filters are shown and linked; built-in kinds already have their own controls. */
export const getVariableFilters = (filters: DashboardFilterDto[] | null | undefined) =>
  (filters ?? []).filter((filter) => filter.kind === 'variable')

const joinValues = (values: string[] | null | undefined) => (values ?? []).join(', ')

/** URL value wins, then the saved default. An empty URL param means "explicitly cleared". */
export const resolveDashboardFilterValues = (
  filters: DashboardFilterDto[],
  searchParams: URLSearchParams,
): Record<string, string> =>
  Object.fromEntries(
    filters.map((filter) => {
      const fromUrl = searchParams.get(dashboardFilterParam(filter))
      return [filter.id, fromUrl ?? joinValues(filter.default)]
    }),
  )

/** Writes values that differ from the default to the URL and removes the rest. */
export const writeDashboardFilterValues = (
  searchParams: URLSearchParams,
  filters: DashboardFilterDto[],
  values: Record<string, string>,
): URLSearchParams => {
  const next = new URLSearchParams(searchParams)
  for (const key of [...next.keys()]) {
    if (key.startsWith(DASHBOARD_FILTER_PARAM_PREFIX)) next.delete(key)
  }
  for (const filter of filters) {
    const value = values[filter.id] ?? ''
    if (value !== joinValues(filter.default)) next.set(dashboardFilterParam(filter), value)
  }
  return next
}

export interface LinkedVariable {
  value: string
  filterLabel: string
}

/** Variables in one query that are controlled by a dashboard filter, keyed by variable name. */
export const getLinkedVariables = (
  filters: DashboardFilterDto[],
  values: Record<string, string>,
  queryId: number | undefined,
): Record<string, LinkedVariable> => {
  if (!queryId) return {}
  const linked: Record<string, LinkedVariable> = {}
  for (const filter of getVariableFilters(filters)) {
    for (const target of filter.targets) {
      if (target.queryId === queryId) {
        linked[target.variable] = { value: values[filter.id] ?? '', filterLabel: filter.label }
      }
    }
  }
  return linked
}

/** Builds the input description for a dashboard filter so it can reuse the SQL variable field. */
export const toCustomSqlFilter = (filter: DashboardFilterDto): CustomSqlFilter => ({
  name: filter.id,
  label: filter.label,
  optional: true,
  type: filter.type ?? undefined,
  multiple: filter.multiple ?? undefined,
  options: filter.options?.length ? filter.options : undefined,
})

export interface DashboardQueryVariable {
  queryId: number
  queryName: string
  graphId: number
  graphName: string
  categoryName: string
  variable: string
  label: string
  column?: string
}

export interface DashboardQuerySource {
  queryId: number
  queryName: string
  graphId: number
  graphName: string
  categoryName: string
  sql: string
}

/** Every template variable across the dashboard's queries, as candidates for linking. */
export const getDashboardQueryVariables = (queries: DashboardQuerySource[]): DashboardQueryVariable[] =>
  queries.flatMap((query) =>
    getCustomSqlFilters(query.sql).map((variable) => ({
      queryId: query.queryId,
      queryName: query.queryName,
      graphId: query.graphId,
      graphName: query.graphName,
      categoryName: query.categoryName,
      variable: variable.name,
      label: variable.label,
      column: variable.column,
    })),
  )

const normalize = (value: string) =>
  value
    .toLowerCase()
    .replace(/ø/g, 'o')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')

/** Same name, label or column as the filter (or as an already linked variable) → suggested. */
export const suggestTargets = (
  filter: Pick<DashboardFilterDto, 'id' | 'label' | 'targets'>,
  candidates: DashboardQueryVariable[],
): DashboardQueryVariable[] => {
  const linkedNames = new Set(filter.targets.map((target) => normalize(target.variable)))
  const linkedColumns = new Set(
    candidates
      .filter((candidate) =>
        filter.targets.some((target) => target.queryId === candidate.queryId && target.variable === candidate.variable),
      )
      .map((candidate) => candidate.column && normalize(candidate.column.split('.').pop() ?? ''))
      .filter(Boolean),
  )
  const keys = new Set([normalize(filter.id), normalize(filter.label), ...linkedNames].filter(Boolean))
  return candidates.filter((candidate) => {
    if (filter.targets.some((t) => t.queryId === candidate.queryId && t.variable === candidate.variable)) return false
    const column = candidate.column ? normalize(candidate.column.split('.').pop() ?? '') : ''
    return (
      keys.has(normalize(candidate.variable)) ||
      keys.has(normalize(candidate.label)) ||
      (column !== '' && (keys.has(column) || linkedColumns.has(column)))
    )
  })
}

/** Targets whose query is gone from the dashboard or no longer contains the variable. */
export const getBrokenTargets = (filter: DashboardFilterDto, candidates: DashboardQueryVariable[]) =>
  filter.targets.filter(
    (target) =>
      !candidates.some((candidate) => candidate.queryId === target.queryId && candidate.variable === target.variable),
  )

/** Stable, URL-safe id derived from the label; unique among `taken`. */
export const createFilterId = (label: string, taken: string[]) => {
  const base = normalize(label).slice(0, 48) || 'filter'
  let id = base
  for (let index = 2; taken.includes(id); index += 1) id = `${base}_${index}`
  return id
}
