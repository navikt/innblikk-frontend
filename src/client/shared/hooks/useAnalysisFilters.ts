import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { format, isValid, parseISO } from 'date-fns'
import {
  getStoredMetricType,
  getStoredPeriod,
  normalizeUrlToPath,
  saveMetricTypePreference,
  savePeriodPreference,
} from '../lib/utils'

export function useAnalysisFilters() {
  const [searchParams, setSearchParams] = useSearchParams()
  const pendingParams = useRef(searchParams)
  useLayoutEffect(() => {
    pendingParams.current = searchParams
  }, [searchParams])
  const [defaultPeriod] = useState(() => getStoredPeriod(null))
  const [defaultMetricType] = useState(() => getStoredMetricType(null))
  const urlPaths = useMemo(
    () =>
      searchParams
        .getAll('urlPath')
        .map((path) => (path.startsWith('/') ? path : normalizeUrlToPath(path)))
        .filter(Boolean),
    [searchParams],
  )
  const pathOperator = searchParams.has('sidegroupId') ? 'sidegroup' : searchParams.get('pathOperator') || 'equals'
  const period = searchParams.get('period') || defaultPeriod
  const metricType = searchParams.get('metricType') || defaultMetricType
  const from = searchParams.get('from')
  const to = searchParams.get('to')
  const customStartDate = useMemo(() => (from ? parseISO(from) : undefined), [from])
  const customEndDate = useMemo(() => (to ? parseISO(to) : undefined), [to])

  const updateParams = (update: (params: URLSearchParams) => void) => {
    const next = new URLSearchParams(pendingParams.current)
    update(next)
    pendingParams.current = next
    setSearchParams(next, { replace: true, preventScrollReset: true })
  }

  const setDate = (key: 'from' | 'to', date: Date | undefined) => {
    updateParams((params) => {
      if (date) params.set(key, isValid(date) ? format(date, 'yyyy-MM-dd') : 'invalid')
      else params.delete(key)
    })
  }

  return {
    urlPaths,
    setUrlPaths: (paths: string[]) =>
      updateParams((params) => {
        params.delete('urlPath')
        paths.forEach((path) => params.append('urlPath', path))
      }),
    pathOperator,
    setPathOperator: (operator: string) =>
      updateParams((params) => {
        params.set('pathOperator', operator)
        if (operator !== 'sidegroup') params.delete('sidegroupId')
      }),
    sidegroupId: searchParams.get('sidegroupId'),
    setSidegroupId: (id: string | null) =>
      updateParams((params) => {
        if (id) {
          params.set('sidegroupId', id)
          params.set('pathOperator', 'sidegroup')
          params.delete('urlPath')
        } else {
          params.delete('sidegroupId')
        }
      }),
    period,
    setPeriod: (value: string) => {
      savePeriodPreference(value)
      updateParams((params) => {
        params.set('period', value)
        if (value !== 'custom') {
          params.delete('from')
          params.delete('to')
        }
      })
    },
    customStartDate,
    customEndDate,
    setCustomStartDate: (date: Date | undefined) => setDate('from', date),
    setCustomEndDate: (date: Date | undefined) => setDate('to', date),
    metricType,
    setMetricType: (value: string) => {
      saveMetricTypePreference(value)
      updateParams((params) => params.set('metricType', value))
    },
    comparePrevious: searchParams.get('comparePrevious'),
    setComparePrevious: (enabled: boolean) =>
      updateParams((params) => {
        if (enabled) params.set('comparePrevious', '1')
        else params.delete('comparePrevious')
      }),
  }
}
