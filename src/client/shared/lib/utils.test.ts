import { afterEach, describe, expect, it, vi } from 'vitest'
import { getDateRangeFromPeriod } from './utils.ts'

describe('getDateRangeFromPeriod', () => {
  afterEach(() => vi.useRealTimers())

  it('uses the seven completed days before today for last_7_days', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 8, 28, 12, 0, 0))

    const range = getDateRangeFromPeriod('last_7_days')

    expect(range?.startDate).toEqual(new Date(2026, 8, 21, 0, 0, 0, 0))
    expect(range?.endDate).toEqual(new Date(2026, 8, 27, 23, 59, 59, 999))
  })

  it('uses the 28 completed days before today for last_28_days', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 8, 28, 12, 0, 0))

    const range = getDateRangeFromPeriod('last_28_days')

    expect(range?.startDate).toEqual(new Date(2026, 7, 31, 0, 0, 0, 0))
    expect(range?.endDate).toEqual(new Date(2026, 8, 27, 23, 59, 59, 999))
  })

  it('ends current calendar presets yesterday', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 8, 30, 12, 0, 0))

    const week = getDateRangeFromPeriod('this_week')
    const month = getDateRangeFromPeriod('current_month')

    expect(week?.startDate).toEqual(new Date(2026, 8, 28, 0, 0, 0, 0))
    expect(week?.endDate).toEqual(new Date(2026, 8, 29, 23, 59, 59, 999))
    expect(month?.startDate).toEqual(new Date(2026, 8, 1, 0, 0, 0, 0))
    expect(month?.endDate).toEqual(new Date(2026, 8, 29, 23, 59, 59, 999))
  })

  it.each([
    ['last_30_days', new Date(2026, 11, 9, 12), new Date(2026, 10, 9), new Date(2026, 11, 8, 23, 59, 59, 999)],
    ['last_90_days', new Date(2027, 0, 1, 12), new Date(2026, 9, 3), new Date(2026, 11, 31, 23, 59, 59, 999)],
    ['last_30_days', new Date(2026, 2, 30, 12), new Date(2026, 1, 28), new Date(2026, 2, 29, 23, 59, 59, 999)],
    ['last_30_days', new Date(2026, 9, 26, 12), new Date(2026, 8, 26), new Date(2026, 9, 25, 23, 59, 59, 999)],
  ])('calculates %s using completed calendar days at %s', (period, now, startDate, endDate) => {
    vi.useFakeTimers()
    vi.setSystemTime(now)
    expect(getDateRangeFromPeriod(period)).toEqual({ startDate, endDate })
  })

  it('ends year-to-date yesterday and has no completed range on January 1', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 9, 12))
    expect(getDateRangeFromPeriod('current_year')).toEqual({
      startDate: new Date(2026, 0, 1),
      endDate: new Date(2026, 11, 8, 23, 59, 59, 999),
    })
    vi.setSystemTime(new Date(2027, 0, 1, 12))
    expect(getDateRangeFromPeriod('current_year')).toBeNull()
  })

  it('still includes the current partial day for today', () => {
    vi.useFakeTimers()
    const now = new Date(2026, 8, 28, 12, 34, 56)
    vi.setSystemTime(now)

    const range = getDateRangeFromPeriod('today')

    expect(range?.startDate).toEqual(new Date(2026, 8, 28, 0, 0, 0, 0))
    expect(range?.endDate).toEqual(now)
  })

  it('preserves an explicitly selected custom range including today', () => {
    vi.useFakeTimers()
    const now = new Date(2026, 8, 28, 12, 34, 56)
    vi.setSystemTime(now)

    const range = getDateRangeFromPeriod('custom', new Date(2026, 8, 25), new Date(2026, 8, 28))

    expect(range?.startDate).toEqual(new Date(2026, 8, 25, 0, 0, 0, 0))
    expect(range?.endDate).toEqual(now)
  })
})
