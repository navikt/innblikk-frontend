import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { calculatePrivacyDateRange } from './privacy.ts'

describe('calculatePrivacyDateRange', () => {
  const now = new Date(2026, 11, 9, 12, 34, 56)

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(now)
  })

  afterEach(() => vi.useRealTimers())

  it.each([
    ['last_7_days', new Date(2026, 11, 2)],
    ['last_30_days', new Date(2026, 10, 9)],
    ['last_90_days', new Date(2026, 8, 10)],
    ['current_year', new Date(2026, 0, 1)],
    ['current_month', new Date(2026, 11, 1)],
  ])('searches the selected %s period without including today', (period, startDate) => {
    expect(calculatePrivacyDateRange(period)).toEqual({
      startDate,
      endDate: new Date(2026, 11, 8, 23, 59, 59, 999),
    })
  })

  it('includes the entire last day of the previous month for existing shared links', () => {
    expect(calculatePrivacyDateRange('last_month')).toEqual({
      startDate: new Date(2026, 10, 1),
      endDate: new Date(2026, 10, 30, 23, 59, 59, 999),
    })
  })

  it('includes current data for today and explicit custom dates ending today', () => {
    expect(calculatePrivacyDateRange('today')).toEqual({
      startDate: new Date(2026, 11, 9),
      endDate: now,
    })
    expect(calculatePrivacyDateRange('custom', new Date(2026, 11, 6), new Date(2026, 11, 9))).toEqual({
      startDate: new Date(2026, 11, 6),
      endDate: now,
    })
  })

  it('rejects incomplete custom periods and year-to-date without completed days', () => {
    expect(calculatePrivacyDateRange('custom', new Date(2026, 11, 6))).toBeNull()
    vi.setSystemTime(new Date(2027, 0, 1, 12))
    expect(calculatePrivacyDateRange('current_year')).toBeNull()
  })

  it.each([
    ['current_month', new Date(2026, 11, 1, 12)],
    ['this_week', new Date(2026, 11, 7, 12)],
  ])('rejects %s when there are no completed days', (period, date) => {
    vi.setSystemTime(date)
    expect(calculatePrivacyDateRange(period)).toBeNull()
  })
})
