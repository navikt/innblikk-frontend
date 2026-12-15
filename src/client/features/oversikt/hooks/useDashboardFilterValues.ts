import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { DashboardFilterDto } from '../../../shared/types/backend'
import {
  getVariableFilters,
  resolveDashboardFilterValues,
  writeDashboardFilterValues,
} from '../../dashboard/model/dashboardFilters'

/** Dashboard filter values live in the URL (`f_<id>`), falling back to the saved defaults. */
export const useDashboardFilterValues = (filters: DashboardFilterDto[] | null | undefined) => {
  const [searchParams, setSearchParams] = useSearchParams()
  const variableFilters = useMemo(() => getVariableFilters(filters), [filters])
  const values = useMemo(
    () => resolveDashboardFilterValues(variableFilters, searchParams),
    [variableFilters, searchParams],
  )

  const setValue = useCallback(
    (id: string, value: string) => {
      setSearchParams(
        (previous) =>
          writeDashboardFilterValues(previous, variableFilters, {
            ...resolveDashboardFilterValues(variableFilters, previous),
            [id]: value,
          }),
        { replace: true },
      )
    },
    [setSearchParams, variableFilters],
  )

  return { variableFilters, values, setValue }
}
