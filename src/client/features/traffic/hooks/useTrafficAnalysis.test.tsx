import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { BrowserRouter, Link, Route, Routes, useLocation, useSearchParams } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SeriesResponse } from '../model/types'

vi.hoisted(() => {
  window.__RUNTIME_CONFIG__ = { GCP_PROJECT_ID: 'test-project' }
})

const { fetchTrafficSeriesMock, buildSeriesUrlMock, useSidegroupsMock } = vi.hoisted(() => ({
  fetchTrafficSeriesMock: vi.fn<(url: string, signal?: AbortSignal) => Promise<SeriesResponse>>(() =>
    Promise.resolve({ data: [] }),
  ),
  buildSeriesUrlMock: vi.fn(
    (
      _websiteId: string,
      _start: Date,
      _end: Date,
      _operator: string,
      _metric: string,
      _interval: string,
      _path: string,
      _countBy: unknown,
      sidegroup?: { id: string } | null,
    ) => `/test-series${sidegroup ? `?sidegroupId=${sidegroup.id}` : ''}`,
  ),
  useSidegroupsMock: vi.fn((websiteId?: string) => ({
    sidegroups: websiteId ? [{ id: '42', name: 'Jobber', websiteId, include: ['/jobs'] }] : [],
    loading: false,
    error: false,
  })),
}))

vi.mock('../../../shared/hooks/useSiteimproveSupport.ts', () => ({
  useCookieSupport: () => false,
  useCookieStartDate: () => null,
}))

vi.mock('../../sidegroups/hooks/useSidegroupsForWebsite.ts', () => ({
  useSidegroupsForWebsite: useSidegroupsMock,
}))

vi.mock('../api/trafficApi', () => ({
  buildSeriesUrl: buildSeriesUrlMock,
  fetchTrafficSeries: fetchTrafficSeriesMock,
  fetchPreviousTrafficSeries: vi.fn(() => Promise.resolve({ data: [] })),
  fetchTrafficBreakdown: vi.fn(() => Promise.resolve({ data: [] })),
  fetchPageMetrics: vi.fn(() => Promise.resolve({ data: [] })),
  fetchExternalReferrers: vi.fn(() => Promise.resolve({ data: [] })),
}))

import { useTrafficAnalysis } from './useTrafficAnalysis.ts'
import { preserveSharedAnalysisParams } from '../../../shared/lib/analysisNavigation.ts'
import WebsitePicker from '../../analysis/ui/WebsitePicker.tsx'
import { saveToLocalStorage, SELECTED_WEBSITE_CACHE_KEY } from '../../analysis/storage/websiteCache.ts'
import { saveMetricTypePreference, savePeriodPreference } from '../../../shared/lib/utils'

const website = { id: 'site-1', name: 'Nav', domain: 'nav.no', teamId: 'team-1', createdAt: '2023-01-01T00:00:00Z' }
const sidegroup = { id: '42', name: 'Jobber', websiteId: 'site-1', include: ['/jobs'] }

function mockWebsiteList(websites = [website]) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      if (url !== '/api/bigquery/websites') throw new Error(`Unexpected request: ${url}`)
      return Promise.resolve({ json: () => Promise.resolve({ data: websites }) })
    }),
  )
}

const wrapper = ({ children }: { children: ReactNode }) => <BrowserRouter>{children}</BrowserRouter>

function TrafficNavigationProbe() {
  const { setUrlPaths, setPathOperator, setSelectedWebsite } = useTrafficAnalysis()
  const { search } = useLocation()
  return (
    <>
      <button onClick={() => setSelectedWebsite(website)}>Select website</button>
      <button onClick={() => setUrlPaths(['/designsystemet', '/komponenter'])}>Change paths</button>
      <button onClick={() => setUrlPaths([])}>Clear paths</button>
      <button onClick={() => setPathOperator('startsWith')}>Change operator</button>
      <Link to={preserveSharedAnalysisParams('/klikkoversikt', search)}>Klikkoversikt</Link>
    </>
  )
}

function DestinationProbe() {
  const [params] = useSearchParams()
  return <output data-testid="destination-paths">{JSON.stringify(params.getAll('urlPath'))}</output>
}

function WebsiteRestoreProbe() {
  const { selectedWebsite, setSelectedWebsite } = useTrafficAnalysis()
  const { search } = useLocation()
  return (
    <>
      <WebsitePicker selectedWebsite={selectedWebsite} onWebsiteChange={setSelectedWebsite} disableAutoEvents />
      <output data-testid="selected-website">{selectedWebsite?.id}</output>
      <Link to={preserveSharedAnalysisParams('/klikkoversikt', search)}>Klikkoversikt</Link>
    </>
  )
}

describe('useTrafficAnalysis', () => {
  beforeEach(() => {
    localStorage.clear()
    fetchTrafficSeriesMock.mockClear()
    buildSeriesUrlMock.mockClear()
    useSidegroupsMock.mockImplementation((websiteId?: string) => ({
      sidegroups: websiteId ? [{ id: '42', name: 'Jobber', websiteId, include: ['/jobs'] }] : [],
      loading: false,
      error: false,
    }))
    window.history.replaceState({}, '', '/trafikkanalyse')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  describe('URL filters and navigation', () => {
    it('includes effective preferences in the share link without changing the current URL', async () => {
      savePeriodPreference('last_28_days')
      saveMetricTypePreference('pageviews')
      userEvent.setup()
      const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined)
      window.history.replaceState({}, '', '/trafikkanalyse?websiteId=site-1&urlPath=%2Fjobs')
      const currentUrl = window.location.href
      const { result } = renderHook(() => useTrafficAnalysis(), { wrapper })
      await act(async () => result.current.copyShareLink())
      expect(writeText).toHaveBeenCalledWith(`${currentUrl}&period=last_28_days&metricType=pageviews`)
      expect(window.location.href).toBe(currentUrl)
    })

    it('keeps the URL path when restoring a saved website', async () => {
      saveToLocalStorage(SELECTED_WEBSITE_CACHE_KEY, website)
      mockWebsiteList()
      window.history.replaceState({}, '', '/trafikkanalyse?urlPath=%2Fjobs')
      render(
        <BrowserRouter>
          <WebsiteRestoreProbe />
        </BrowserRouter>,
      )
      await waitFor(() => expect(screen.getByTestId('selected-website')).toHaveTextContent('site-1'))
      expect(new URLSearchParams(window.location.search).get('websiteId')).toBe('site-1')
      expect(new URLSearchParams(window.location.search).get('urlPath')).toBe('/jobs')
      expect(screen.getByRole('link', { name: 'Klikkoversikt' })).toHaveAttribute(
        'href',
        expect.stringContaining('websiteId=site-1'),
      )
    })

    it('does not redirect browser back when the previous analysis has another website', async () => {
      const previousUrl = '/klikkoversikt?websiteId=site-2&urlPath=%2Fprevious&sidegroupId=99'
      const otherWebsite = { ...website, id: 'site-2', domain: 'other.nav.no' }
      mockWebsiteList([website, otherWebsite])
      window.history.replaceState({}, '', previousUrl)
      window.history.pushState({}, '', '/trafikkanalyse?websiteId=site-1&urlPath=%2Fjobs')
      render(
        <BrowserRouter>
          <Routes>
            <Route path="/trafikkanalyse" element={<WebsiteRestoreProbe />} />
            <Route path="/klikkoversikt" element={<DestinationProbe />} />
          </Routes>
        </BrowserRouter>,
      )
      await waitFor(() => expect(screen.getByTestId('selected-website')).toHaveTextContent('site-1'))
      await waitFor(() => expect(fetchTrafficSeriesMock).toHaveBeenCalledTimes(1))
      await act(async () => {
        window.history.back()
        await new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }))
      })
      expect(`${window.location.pathname}${window.location.search}`).toBe(previousUrl)
      expect(screen.getByTestId('destination-paths')).toHaveTextContent('["/previous"]')
    })

    it('carries changed URL paths into another analysis page instead of the old homepage filter', async () => {
      window.history.replaceState({}, '', '/trafikkanalyse?websiteId=site-1&urlPath=%2F')
      render(
        <BrowserRouter>
          <Routes>
            <Route path="/trafikkanalyse" element={<TrafficNavigationProbe />} />
            <Route path="/klikkoversikt" element={<DestinationProbe />} />
          </Routes>
        </BrowserRouter>,
      )
      fireEvent.click(screen.getByRole('button', { name: 'Select website' }))
      await waitFor(() => expect(fetchTrafficSeriesMock).toHaveBeenCalledTimes(1))
      fireEvent.click(screen.getByRole('button', { name: 'Change paths' }))
      await waitFor(() =>
        expect(screen.getByRole('link', { name: 'Klikkoversikt' })).toHaveAttribute(
          'href',
          expect.stringContaining('urlPath=%2Fdesignsystemet&urlPath=%2Fkomponenter'),
        ),
      )
      fireEvent.click(screen.getByRole('link', { name: 'Klikkoversikt' }))
      expect(screen.getByTestId('destination-paths')).toHaveTextContent('["/designsystemet","/komponenter"]')
      expect(new URLSearchParams(window.location.search).get('websiteId')).toBe('site-1')
    })

    it('removes cleared URL paths from analysis navigation', async () => {
      window.history.replaceState({}, '', '/trafikkanalyse?websiteId=site-1&urlPath=%2Fdesignsystemet')
      render(
        <BrowserRouter>
          <Routes>
            <Route path="/trafikkanalyse" element={<TrafficNavigationProbe />} />
            <Route path="/klikkoversikt" element={<DestinationProbe />} />
          </Routes>
        </BrowserRouter>,
      )
      fireEvent.click(screen.getByRole('button', { name: 'Select website' }))
      await waitFor(() => expect(fetchTrafficSeriesMock).toHaveBeenCalledTimes(1))
      fireEvent.click(screen.getByRole('button', { name: 'Clear paths' }))
      await waitFor(() =>
        expect(screen.getByRole('link', { name: 'Klikkoversikt' })).not.toHaveAttribute(
          'href',
          expect.stringContaining('urlPath='),
        ),
      )
      fireEvent.click(screen.getByRole('link', { name: 'Klikkoversikt' }))
      expect(screen.getByTestId('destination-paths')).toHaveTextContent('[]')
    })

    it('preserves new paths and cancels the pending request when navigating away', async () => {
      let resolveRequest!: (value: { data: never[] }) => void
      const pending = new Promise<{ data: never[] }>((resolve) => {
        resolveRequest = resolve
      })
      fetchTrafficSeriesMock.mockReturnValueOnce(pending)
      window.history.replaceState({}, '', '/trafikkanalyse?websiteId=site-1&urlPath=%2F')
      render(
        <BrowserRouter>
          <Routes>
            <Route path="/trafikkanalyse" element={<TrafficNavigationProbe />} />
            <Route path="/klikkoversikt" element={<DestinationProbe />} />
          </Routes>
        </BrowserRouter>,
      )
      fireEvent.click(screen.getByRole('button', { name: 'Select website' }))
      await waitFor(() => expect(fetchTrafficSeriesMock).toHaveBeenCalledTimes(1))
      const signal = fetchTrafficSeriesMock.mock.lastCall?.[1]
      fireEvent.click(screen.getByRole('button', { name: 'Change paths' }))
      fireEvent.click(screen.getByRole('button', { name: 'Change operator' }))
      fireEvent.click(screen.getByRole('link', { name: 'Klikkoversikt' }))
      expect(screen.getByTestId('destination-paths')).toHaveTextContent('["/designsystemet","/komponenter"]')
      expect(new URLSearchParams(window.location.search).get('pathOperator')).toBe('startsWith')
      const destinationUrl = window.location.href
      expect(signal?.aborted).toBe(true)
      await act(async () => {
        resolveRequest({ data: [] })
        await pending
      })
      expect(window.location.href).toBe(destinationUrl)
      expect(screen.getByTestId('destination-paths')).toHaveTextContent('["/designsystemet","/komponenter"]')
      expect(fetchTrafficSeriesMock).toHaveBeenCalledTimes(1)
    })
  })

  describe('automatic reports and sidegroups', () => {
    it('cancels the previous request and ignores its result when a new request starts', async () => {
      let resolveRequest!: (value: SeriesResponse) => void
      const pending = new Promise<SeriesResponse>((resolve) => {
        resolveRequest = resolve
      })
      fetchTrafficSeriesMock.mockReturnValueOnce(pending)
      const { result } = renderHook(() => useTrafficAnalysis(), { wrapper })
      act(() => result.current.setSelectedWebsite(website))
      await waitFor(() => expect(fetchTrafficSeriesMock).toHaveBeenCalledTimes(1))
      const previousSignal = fetchTrafficSeriesMock.mock.lastCall?.[1]
      fetchTrafficSeriesMock.mockResolvedValueOnce({ data: [{ time: '2026-10-01', count: 10 }] })
      await act(async () => result.current.fetchSeriesData())
      expect(previousSignal?.aborted).toBe(true)
      await act(async () => {
        resolveRequest({ data: [{ time: '2026-10-01', count: 99 }] })
        await pending
      })
      expect(result.current.seriesData).toEqual([{ time: '2026-10-01', count: 10 }])
      expect(result.current.loading).toBe(false)
      expect(result.current.error).toBeNull()
    })

    it('automatically refreshes after filter and website changes', async () => {
      const { result } = renderHook(() => useTrafficAnalysis(), { wrapper })
      act(() => result.current.setSelectedWebsite(website))
      await waitFor(() => expect(result.current.loading).toBe(false))
      await waitFor(() => expect(fetchTrafficSeriesMock).toHaveBeenCalledTimes(1))

      act(() => {
        result.current.setUrlPaths(['/jobs'])
        result.current.setPeriod('last_28_days')
        result.current.setMetricType('visitors')
      })
      await waitFor(() => expect(fetchTrafficSeriesMock).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(result.current.submittedMetricType).toBe('visitors'))
      expect(window.location.search).toContain('urlPath=%2Fjobs')

      act(() => result.current.setSelectedWebsite({ ...website, id: 'site-2' }))
      await waitFor(() => expect(fetchTrafficSeriesMock).toHaveBeenCalledTimes(3))
      expect(buildSeriesUrlMock.mock.lastCall?.[0]).toBe('site-2')
    })

    it('keeps the report until custom dates form a complete valid range', async () => {
      const { result } = renderHook(() => useTrafficAnalysis(), { wrapper })
      act(() => result.current.setSelectedWebsite(website))
      await waitFor(() => expect(fetchTrafficSeriesMock).toHaveBeenCalledTimes(1))
      await waitFor(() => expect(result.current.loading).toBe(false))
      const previousRange = result.current.submittedDateRange
      const previousPeriod = result.current.submittedPeriod

      vi.useFakeTimers()
      try {
        act(() => result.current.setPeriod('custom'))
        const incompleteRanges: [Date | undefined, Date | undefined][] = [
          [undefined, undefined],
          [new Date(2026, 9, 7), undefined],
          [undefined, new Date(2026, 9, 13)],
          [new Date(2026, 9, 7), new Date(2026, 9, 6)],
          [new Date('invalid'), new Date(2026, 9, 13)],
        ]
        for (const [startDate, endDate] of incompleteRanges) {
          act(() => {
            result.current.setCustomStartDate(startDate)
            result.current.setCustomEndDate(endDate)
          })
          await act(async () => {
            await vi.advanceTimersByTimeAsync(400)
          })
          expect(fetchTrafficSeriesMock).toHaveBeenCalledTimes(1)
          expect(result.current.loading).toBe(false)
          expect(result.current.error).toBeNull()
          expect(result.current.submittedDateRange).toBe(previousRange)
          expect(result.current.submittedPeriod).toBe(previousPeriod)
        }

        act(() => result.current.setCustomStartDate(new Date(2026, 9, 7)))
        await act(async () => {
          await vi.advanceTimersByTimeAsync(400)
        })
        expect(fetchTrafficSeriesMock).toHaveBeenCalledTimes(2)
        expect(result.current.submittedPeriod).toBe('custom')
        expect(result.current.error).toBeNull()
      } finally {
        vi.useRealTimers()
      }
    })

    it('waits for a sidegroup selection before automatically refreshing', async () => {
      const { result } = renderHook(() => useTrafficAnalysis(), { wrapper })
      act(() => result.current.setSelectedWebsite(website))
      await waitFor(() => expect(fetchTrafficSeriesMock).toHaveBeenCalledTimes(1))
      await waitFor(() => expect(result.current.loading).toBe(false))

      vi.useFakeTimers()
      try {
        act(() => result.current.setPathOperator('sidegroup'))
        await act(async () => {
          await vi.advanceTimersByTimeAsync(400)
        })
        expect(fetchTrafficSeriesMock).toHaveBeenCalledTimes(1)
        expect(result.current.loading).toBe(false)

        act(() => result.current.setSidegroup(sidegroup))
        await act(async () => {
          await vi.advanceTimersByTimeAsync(400)
        })
        expect(fetchTrafficSeriesMock).toHaveBeenCalledTimes(2)
        expect(buildSeriesUrlMock.mock.lastCall?.[8]).toEqual(sidegroup)
      } finally {
        vi.useRealTimers()
      }
    })

    it('restores a sidegroup from the URL before the first traffic request', async () => {
      window.history.replaceState({}, '', '/trafikkanalyse?sidegroupId=42')
      const { result } = renderHook(() => useTrafficAnalysis(), { wrapper })

      act(() => result.current.setSelectedWebsite(website))

      await waitFor(() => expect(fetchTrafficSeriesMock).toHaveBeenCalled())
      expect(result.current.pathOperator).toBe('sidegroup')
      expect(buildSeriesUrlMock).toHaveBeenCalledWith(
        website.id,
        expect.any(Date),
        expect.any(Date),
        expect.any(String),
        expect.any(String),
        expect.any(String),
        expect.any(String),
        expect.anything(),
        sidegroup,
      )
      expect(window.location.search).toContain('sidegroupId=42')
      expect(result.current.pathOperator).toBe('sidegroup')
    })

    it('does not fetch whole-site data when the shared sidegroup cannot be resolved', async () => {
      useSidegroupsMock.mockImplementation(() => ({ sidegroups: [], loading: false, error: true }))
      window.history.replaceState({}, '', '/trafikkanalyse?sidegroupId=42')
      const { result } = renderHook(() => useTrafficAnalysis(), { wrapper })

      act(() => result.current.setSelectedWebsite(website))

      await waitFor(() => expect(result.current.error).toContain('Kunne ikke laste sidegruppen'))
      expect(fetchTrafficSeriesMock).not.toHaveBeenCalled()
      expect(window.location.search).toContain('sidegroupId=42')
    })

    it('stores the sidegroup immediately and clears it when switching to a path filter', async () => {
      const { result } = renderHook(() => useTrafficAnalysis(), { wrapper })

      act(() => result.current.setSelectedWebsite(website))
      await waitFor(() => expect(fetchTrafficSeriesMock).toHaveBeenCalled())

      act(() => result.current.setSidegroup(sidegroup))
      expect(window.location.search).toContain('sidegroupId=42')

      act(() => result.current.setPathOperator('equals'))
      expect(result.current.sidegroup).toBeNull()
      expect(new URLSearchParams(window.location.search).has('sidegroupId')).toBe(false)
    })
  })
})
