import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, useNavigate, useSearchParams } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { useAnalysisFilters } from './useAnalysisFilters'

describe('useAnalysisFilters', () => {
  beforeEach(() => localStorage.clear())

  it('preserves absolute paths with dots and normalizes full URLs', () => {
    const params = new URLSearchParams()
    params.append('urlPath', '/v1.0/help')
    params.append('urlPath', '/files/report.pdf')
    params.append('urlPath', 'https://www.nav.no/v2.0/help')
    const wrapper = ({ children }: { children: ReactNode }) => (
      <MemoryRouter initialEntries={[`/trafikkanalyse?${params}`]}>{children}</MemoryRouter>
    )
    const { result } = renderHook(useAnalysisFilters, { wrapper })
    expect(result.current.urlPaths).toEqual(['/v1.0/help', '/files/report.pdf', '/v2.0/help'])
  })

  it('preserves grouped filter updates and unrelated parameters without waiting for a request', () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <MemoryRouter initialEntries={['/trafikkanalyse?websiteId=site-1']}>{children}</MemoryRouter>
    )
    const { result } = renderHook(() => ({ filters: useAnalysisFilters(), params: useSearchParams()[0] }), { wrapper })
    act(() => {
      result.current.filters.setUrlPaths(['/jobs', '/health'])
      result.current.filters.setPathOperator('starts-with')
      result.current.filters.setPeriod('custom')
      result.current.filters.setCustomStartDate(new Date(2026, 9, 1))
      result.current.filters.setCustomEndDate(new Date(2026, 9, 15))
      result.current.filters.setMetricType('pageviews')
    })
    expect(result.current.params.getAll('urlPath')).toEqual(['/jobs', '/health'])
    expect(Object.fromEntries(result.current.params)).toMatchObject({
      websiteId: 'site-1',
      pathOperator: 'starts-with',
      period: 'custom',
      from: '2026-10-01',
      to: '2026-10-15',
      metricType: 'pageviews',
    })
  })

  it('reads filters from the URL on back and forward navigation', async () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <MemoryRouter
        initialEntries={[
          '/trafikkanalyse?urlPath=%2Fjobs&period=last_7_days',
          '/trafikkanalyse?urlPath=%2Fhealth&pathOperator=starts-with&period=custom&from=2026-10-01&to=2026-10-15',
        ]}
      >
        {children}
      </MemoryRouter>
    )
    const { result } = renderHook(() => ({ filters: useAnalysisFilters(), navigate: useNavigate() }), { wrapper })
    await act(async () => result.current.navigate(-1))
    expect(result.current.filters.urlPaths).toEqual(['/jobs'])
    expect(result.current.filters.period).toBe('last_7_days')
    expect(result.current.filters.customStartDate).toBeUndefined()
    await act(async () => result.current.navigate(1))
    expect(result.current.filters.urlPaths).toEqual(['/health'])
    expect(result.current.filters.pathOperator).toBe('starts-with')
    expect(result.current.filters.period).toBe('custom')
    expect(result.current.filters.customStartDate).toEqual(new Date(2026, 9, 1))
  })
})
