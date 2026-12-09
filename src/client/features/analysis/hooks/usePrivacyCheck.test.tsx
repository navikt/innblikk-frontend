import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchPrivacyCheck } from '../api/privacy.ts'
import { usePrivacyCheck } from './usePrivacyCheck.ts'

vi.mock('../api/privacy.ts', () => ({ fetchPrivacyCheck: vi.fn() }))

const website = { id: 'site-1', name: 'Test Site', domain: 'test.nav.no', teamId: 'team-1', createdAt: '2026-01-01' }
const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>

describe('privacy check cost confirmation', () => {
  beforeEach(() => {
    vi.mocked(fetchPrivacyCheck).mockReset()
    window.history.replaceState({}, '', '/personvern')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 9, 12))
  })

  afterEach(() => vi.useRealTimers())

  it.each([
    ['month', new Date(2026, 11, 1, 12), '/personvern'],
    ['week', new Date(2026, 11, 7, 12), '/personvern?period=this_week'],
  ])('does not send a reversed range on the first day of the %s', async (_period, date, url) => {
    vi.setSystemTime(date)
    const { result } = renderHook(usePrivacyCheck, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <MemoryRouter initialEntries={[url]}>{children}</MemoryRouter>
      ),
    })

    await act(async () => result.current.fetchData())

    expect(fetchPrivacyCheck).not.toHaveBeenCalled()
    expect(result.current.error).toBe('Vennligst velg en gyldig periode.')
    expect(result.current.loading).toBe(false)
    expect(result.current.data).toBeNull()
  })

  it.each([
    ['last_90_days', undefined],
    ['current_year', undefined],
    ['last_90_days', website],
    ['current_year', website],
  ])('requires confirmation above 50 GB for %s with website %s', async (period, selectedWebsite) => {
    vi.mocked(fetchPrivacyCheck)
      .mockResolvedValueOnce({ dryRun: true, queryStats: { totalBytesProcessedGB: '50.01' } })
      .mockResolvedValueOnce({ data: [] })
    const { result } = renderHook(usePrivacyCheck, { wrapper })
    act(() => {
      result.current.setPeriod(period)
      if (selectedWebsite) result.current.setSelectedWebsite(selectedWebsite)
    })

    await act(async () => result.current.fetchData())

    expect(fetchPrivacyCheck).toHaveBeenCalledTimes(1)
    const estimate = vi.mocked(fetchPrivacyCheck).mock.calls[0][0]
    expect(estimate).toMatchObject({ websiteId: selectedWebsite?.id, dryRun: true })
    expect(result.current.showDryRunWarning).toBe(true)
    expect(result.current.dryRunStats?.totalBytesProcessedGB).toBe('50.01')
    expect(result.current.data).toBeNull()
    expect(result.current.loading).toBe(false)

    await act(async () => result.current.fetchData(true))

    expect(fetchPrivacyCheck).toHaveBeenCalledTimes(2)
    expect(fetchPrivacyCheck).toHaveBeenLastCalledWith({ ...estimate, dryRun: false })
    expect(result.current.showDryRunWarning).toBe(false)
    expect(result.current.data).toEqual([])
  })

  it.each([49.99, 50])('automatically executes an estimated %s GB query without confirmation', async (gb) => {
    vi.mocked(fetchPrivacyCheck)
      .mockResolvedValueOnce({ dryRun: true, queryStats: { totalBytesProcessedGB: gb } })
      .mockResolvedValueOnce({ data: [] })
    const { result } = renderHook(usePrivacyCheck, { wrapper })
    act(() => result.current.setPeriod('last_30_days'))

    await act(async () => result.current.fetchData())

    expect(fetchPrivacyCheck).toHaveBeenCalledTimes(2)
    const estimate = vi.mocked(fetchPrivacyCheck).mock.calls[0][0]
    expect(estimate.dryRun).toBe(true)
    expect(fetchPrivacyCheck).toHaveBeenLastCalledWith({ ...estimate, dryRun: false })
    expect(result.current.showDryRunWarning).toBe(false)
    expect(result.current.data).toEqual([])
    expect(result.current.loading).toBe(false)
  })
})
