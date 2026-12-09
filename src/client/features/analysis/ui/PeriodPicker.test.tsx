import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { MemoryRouter, useSearchParams } from 'react-router-dom'
import { useAnalysisFilters } from '../../../shared/hooks/useAnalysisFilters.ts'
import PeriodPicker from './PeriodPicker.tsx'

const callbacks = () => ({
  onPeriodChange: vi.fn(),
  onStartDateChange: vi.fn(),
  onEndDateChange: vi.fn(),
})

describe('PeriodPicker', () => {
  afterEach(() => vi.useRealTimers())

  it('only commits on apply and discards canceled edits', async () => {
    const user = userEvent.setup()
    const changes = callbacks()
    render(
      <PeriodPicker period="custom" startDate={new Date(2026, 9, 1)} endDate={new Date(2026, 9, 9)} {...changes} />,
    )
    const trigger = screen.getByRole('button', { name: /Periode:/ })
    await user.click(trigger)
    await user.clear(screen.getByLabelText('Fra'))
    await user.type(screen.getByLabelText('Fra'), '02.10.2026')
    expect(changes.onPeriodChange).not.toHaveBeenCalled()
    expect(changes.onStartDateChange).not.toHaveBeenCalled()
    expect(changes.onEndDateChange).not.toHaveBeenCalled()

    await user.keyboard('{Escape}')
    expect(trigger).toHaveFocus()
    await user.click(trigger)
    expect(screen.getByLabelText('Fra')).toHaveValue('01.10.2026')

    await user.clear(screen.getByLabelText('Fra'))
    await user.type(screen.getByLabelText('Fra'), '03.10.2026')
    await user.click(screen.getByRole('button', { name: 'Velg periode' }))
    expect(changes.onStartDateChange).toHaveBeenCalledExactlyOnceWith(new Date(2026, 9, 3))
    expect(changes.onEndDateChange).toHaveBeenCalledExactlyOnceWith(new Date(2026, 9, 9))
    expect(changes.onPeriodChange).toHaveBeenCalledExactlyOnceWith('custom')
    expect(trigger).toHaveFocus()
  })

  it.each([
    ['Hittil i dag', 'today'],
    ['Siste 7 dager', 'last_7_days'],
    ['Siste 30 dager', 'last_30_days'],
    ['Siste 3 måneder', 'last_90_days'],
    ['Hittil i år', 'current_year'],
  ])('applies %s as a relative period', async (label, period) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 9, 12))
    const user = userEvent.setup()
    const changes = callbacks()
    render(<PeriodPicker period="last_7_days" startDate={undefined} endDate={undefined} {...changes} />)
    const trigger = screen.getByRole('button', { name: 'Periode: Siste 7 dager' })
    await user.click(trigger)
    await user.click(screen.getByRole('button', { name: label }))
    expect(changes.onPeriodChange).toHaveBeenCalledExactlyOnceWith(period)
    expect(changes.onStartDateChange).not.toHaveBeenCalled()
    expect(changes.onEndDateChange).not.toHaveBeenCalled()
    expect(trigger).toHaveFocus()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('leaves custom dates empty when a quick selection is active, even with stale custom dates', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 9, 12))
    const user = userEvent.setup()
    render(
      <PeriodPicker
        period="last_7_days"
        startDate={new Date(2026, 9, 1)}
        endDate={new Date(2026, 9, 9)}
        {...callbacks()}
      />,
    )
    await user.click(screen.getByRole('button', { name: /Periode:/ }))
    expect(screen.getByLabelText('Fra')).toHaveValue('')
    expect(screen.getByLabelText('Til')).toHaveValue('')
    expect(screen.getByRole('button', { name: 'Velg periode' })).toBeEnabled()
    expect(screen.getByLabelText('Fra')).not.toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText('Til')).not.toHaveAttribute('aria-invalid', 'true')
  })

  it('marks only the active preset and moves the marker when the period changes', async () => {
    const user = userEvent.setup()
    const props = { startDate: undefined, endDate: undefined, ...callbacks() }
    const { rerender } = render(<PeriodPicker period="last_7_days" {...props} />)
    await user.click(screen.getByRole('button', { name: /Periode:/ }))
    expect(screen.getByRole('button', { pressed: true })).toHaveAccessibleName('Siste 7 dager')
    rerender(<PeriodPicker period="last_30_days" {...props} />)
    expect(screen.getByRole('button', { pressed: true })).toHaveAccessibleName('Siste 30 dager')
    expect(screen.getByRole('button', { name: 'Siste 7 dager' })).toHaveAttribute('aria-pressed', 'false')
    rerender(<PeriodPicker period="custom" {...props} />)
    expect(screen.queryByRole('button', { pressed: true })).not.toBeInTheDocument()
  })

  it('blocks invalid, empty and reversed dates, but allows a single day', async () => {
    const user = userEvent.setup()
    const changes = callbacks()
    render(
      <PeriodPicker period="custom" startDate={new Date(2026, 9, 1)} endDate={new Date(2026, 9, 9)} {...changes} />,
    )
    await user.click(screen.getByRole('button', { name: /Periode:/ }))
    const from = screen.getByLabelText('Fra')
    const to = screen.getByLabelText('Til')
    const apply = screen.getByRole('button', { name: 'Velg periode' })
    await user.clear(from)
    expect(apply).toBeEnabled()
    expect(screen.queryByText('Velg en fra-dato.')).not.toBeInTheDocument()
    await user.click(apply)
    await waitFor(() => expect(from).toHaveFocus())
    expect(from).toHaveAttribute('aria-invalid', 'true')
    expect(from).toHaveAccessibleDescription('Velg en fra-dato.')
    await user.type(from, '31.02.2026')
    await user.click(apply)
    await waitFor(() => expect(from).toHaveFocus())
    expect(from).toHaveAccessibleDescription('Oppgi en gyldig fra-dato.')
    await user.clear(from)
    await user.type(from, '10.10.2026')
    await user.click(apply)
    await waitFor(() => expect(to).toHaveFocus())
    expect(to).toHaveAccessibleDescription('Til-dato må være samme dag som eller etter fra-dato.')
    expect(changes.onPeriodChange).not.toHaveBeenCalled()
    await user.clear(to)
    await user.type(to, '10.10.2026')
    expect(apply).toBeEnabled()
    await user.click(apply)
    expect(changes.onStartDateChange).toHaveBeenCalledExactlyOnceWith(new Date(2026, 9, 10))
    expect(changes.onEndDateChange).toHaveBeenCalledExactlyOnceWith(new Date(2026, 9, 10))
  })

  it('validates empty fields on keyboard activation and clears errors when corrected', async () => {
    const user = userEvent.setup()
    const changes = callbacks()
    render(<PeriodPicker period="last_7_days" startDate={undefined} endDate={undefined} {...changes} />)
    await user.click(screen.getByRole('button', { name: /Periode:/ }))
    const from = screen.getByLabelText('Fra')
    const to = screen.getByLabelText('Til')
    const apply = screen.getByRole('button', { name: 'Velg periode' })
    await user.click(to)
    await user.tab()
    await user.tab()
    expect(apply).toHaveFocus()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(from).toHaveFocus())
    expect(from).toHaveAccessibleDescription('Velg en fra-dato.')
    expect(to).toHaveAccessibleDescription('Velg en til-dato.')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(changes.onPeriodChange).not.toHaveBeenCalled()

    await user.type(from, '06.12.2026')
    expect(from).not.toHaveAttribute('aria-invalid', 'true')
    await user.click(apply)
    await waitFor(() => expect(to).toHaveFocus())
    await user.type(to, '31.02.2026')
    await user.click(apply)
    await waitFor(() => expect(to).toHaveFocus())
    expect(to).toHaveAccessibleDescription('Oppgi en gyldig til-dato.')
    await user.clear(to)
    await user.type(to, '06.12.2026')
    expect(to).not.toHaveAttribute('aria-invalid', 'true')
    await user.click(apply)
    expect(changes.onPeriodChange).toHaveBeenCalledExactlyOnceWith('custom')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('preserves monthly restrictions and custom labels', async () => {
    const user = userEvent.setup()
    render(
      <PeriodPicker
        period="last_month"
        startDate={undefined}
        endDate={undefined}
        showShortPeriods={false}
        currentMonthLabel="Inneværende måned"
        lastMonthLabel="Siste kalendermåned"
        {...callbacks()}
      />,
    )
    await user.click(screen.getByRole('button', { name: 'Periode: Siste kalendermåned' }))
    const dialog = screen.getByRole('dialog', { name: 'Velg periode' })
    expect(within(dialog).getByRole('button', { name: 'Inneværende måned' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Siste kalendermåned' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Siste 7 dager' })).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Hittil i år' })).not.toBeInTheDocument()
    expect(within(dialog).getByLabelText('Fra')).toBeInTheDocument()
  })

  it('disables year-to-date on January 1 when no completed days exist', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2027, 0, 1, 12))
    const user = userEvent.setup()
    render(<PeriodPicker period="last_7_days" startDate={undefined} endDate={undefined} {...callbacks()} />)
    await user.click(screen.getByRole('button', { name: /Periode:/ }))
    expect(screen.getByRole('button', { name: 'Hittil i år' })).toBeDisabled()
  })

  it.each([
    ['today', false],
    ['custom', false],
    ['last_7_days', false],
    ['last_90_days', true],
  ])('explains quick selections consistently for %s', async (period, explains90Days) => {
    const user = userEvent.setup()
    render(<PeriodPicker period={period} startDate={undefined} endDate={undefined} {...callbacks()} />)
    await user.click(screen.getByRole('button', { name: /Periode:/ }))
    expect(screen.getByText(/Kun «Hittil i dag» viser tall fra i dag/)).toBeInTheDocument()
    expect(Boolean(screen.queryByText(/3 måneder tilsvarer 90 dager/))).toBe(explains90Days)
  })

  it('closes with Escape without committing or submitting an enclosing filter form', async () => {
    const user = userEvent.setup()
    const changes = callbacks()
    const onSubmit = vi.fn()
    render(
      <div
        onKeyDown={(event) => {
          if (event.key === 'Enter') onSubmit()
        }}
      >
        <PeriodPicker period="last_7_days" startDate={undefined} endDate={undefined} {...changes} />
      </div>,
    )
    const trigger = screen.getByRole('button', { name: /Periode:/ })
    trigger.focus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hittil i dag' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(trigger).toHaveFocus()
    expect(changes.onPeriodChange).not.toHaveBeenCalled()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('updates custom dates and period in the URL together without losing unrelated filters', async () => {
    const user = userEvent.setup()
    function Harness() {
      const filters = useAnalysisFilters()
      const [params] = useSearchParams()
      return (
        <>
          <PeriodPicker
            period={filters.period}
            startDate={filters.customStartDate}
            endDate={filters.customEndDate}
            onPeriodChange={filters.setPeriod}
            onStartDateChange={filters.setCustomStartDate}
            onEndDateChange={filters.setCustomEndDate}
          />
          <output>{params.toString()}</output>
        </>
      )
    }
    render(
      <MemoryRouter
        initialEntries={['/trafikkanalyse?websiteId=site-1&urlPath=%2Fjobs&period=last_28_days&comparePrevious=1']}
      >
        <Harness />
      </MemoryRouter>,
    )
    await user.click(screen.getByRole('button', { name: 'Periode: Siste 28 dager' }))
    await user.clear(screen.getByLabelText('Fra'))
    await user.type(screen.getByLabelText('Fra'), '06.12.2026')
    await user.clear(screen.getByLabelText('Til'))
    await user.type(screen.getByLabelText('Til'), '06.12.2026')
    await user.click(screen.getByRole('button', { name: 'Velg periode' }))
    expect(screen.getByRole('status')).toHaveTextContent(
      'websiteId=site-1&urlPath=%2Fjobs&period=custom&comparePrevious=1&from=2026-12-06&to=2026-12-06',
    )
    await user.click(screen.getByRole('button', { name: 'Periode: 06.12.2026 – 06.12.2026' }))
    await user.click(screen.getByRole('button', { name: 'Siste 30 dager' }))
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'websiteId=site-1&urlPath=%2Fjobs&period=last_30_days&comparePrevious=1',
      ),
    )
    expect(screen.getByRole('status')).not.toHaveTextContent('from=')
  })

  it('keeps focus on an outside control when the picker is dismissed by tabbing away', async () => {
    const user = userEvent.setup()
    function Harness() {
      const [period, setPeriod] = useState('last_7_days')
      return (
        <>
          <PeriodPicker
            period={period}
            startDate={undefined}
            endDate={undefined}
            {...callbacks()}
            onPeriodChange={setPeriod}
          />
          <button>Utenfor</button>
        </>
      )
    }
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: /Periode:/ }))
    await user.click(screen.getByRole('button', { name: 'Utenfor' }))
    expect(screen.getByRole('button', { name: 'Utenfor' })).toHaveFocus()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
