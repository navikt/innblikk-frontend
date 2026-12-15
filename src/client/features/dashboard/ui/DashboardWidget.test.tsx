import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DashboardWidget } from './DashboardWidget'
import { executeBigQuery } from '../api/bigquery'
import type { SavedChart } from '../../../shared/types/savedChart'
import { getDateRangeFromPeriod } from '../../../shared/lib/utils'
import * as chartTransfer from '../utils/chartTransfer'
import { openTransferredChart } from '../api/openTransferredChart'

vi.mock('../api/bigquery', () => ({ executeBigQuery: vi.fn() }))
vi.mock('../api/openTransferredChart', () => ({ openTransferredChart: vi.fn().mockResolvedValue(undefined) }))
vi.mock('../../../shared/api/websiteApi', () => ({ fetchWebsites: vi.fn().mockResolvedValue([]) }))
vi.mock('../../analysis/ui/AnalysisActionModal.tsx', () => ({ default: () => null }))
vi.mock('../../../shared/ui/TransferToMetabaseDialog.tsx', () => ({
  default: ({ open }: { open: boolean }) => (open ? <div role="dialog" aria-label="Overfør til Metabase" /> : null),
}))
vi.mock('./widget/DashboardWidgetLineChart.tsx', () => ({ default: () => null }))
vi.mock('./widget/DashboardWidgetBarChart.tsx', () => ({ default: () => null }))
vi.mock('./widget/DashboardWidgetPieChart.tsx', () => ({ default: () => null }))
vi.mock('./widget/DashboardWidgetSiteimprove.tsx', () => ({ default: () => null }))

const filters = {
  urlFilters: [],
  dateRange: 'last_7_days',
  pathOperator: 'equals',
  metricType: 'visitors' as const,
}
const baseSql =
  "SELECT event_name, COUNT(*) AS count FROM `project.umami_views.event` e WHERE e.website_id = '{{website_id}}' [[AND {{created_at}}]]"
const directive = '-- @filter event {"label":"Hendelse","options":["paid","signup"]}\n'
const chart: SavedChart = {
  id: 'one',
  title: 'Hendelser',
  type: 'table',
  sql: `${directive}${baseSql} AND event_name = {{event}} GROUP BY event_name`,
}

it('renders BigQuery dates and Oslo timestamps in dashboard tables', () => {
  const rows = [{ maaned: { value: '2026-08-01T00:00:00.000Z' } }, { maaned: { value: '2026-09-01' } }]
  render(
    <DashboardWidget
      chart={{ ...chart, sql: baseSql }}
      websiteId="website-1"
      filters={filters}
      prefetchedData={rows}
    />,
  )
  const table = within(screen.getByRole('table'))
  expect(table.getByRole('cell', { name: '01.08.2026, 02:00:00' })).toBeVisible()
  expect(table.getByRole('cell', { name: '01.09.2026' })).toBeVisible()
})

it('offers export to the opposite environment and hides export on unsupported origins', async () => {
  const user = userEvent.setup()
  const source = vi.spyOn(chartTransfer, 'getTransferTarget').mockReturnValue('prod')
  const props = {
    chart: { ...chart, sql: baseSql },
    websiteId: 'website-1',
    filters,
    prefetchedData: [{ event_name: 'result', count: 3 }],
  }
  try {
    const { rerender } = render(<DashboardWidget {...props} />)
    await user.click(screen.getByRole('button', { name: 'Flere valg for graf Hendelser' }))
    const addToProduction = screen.getByRole('menuitem', { name: 'Legg til i Innblikk prod' })
    expect(addToProduction).toBeVisible()
    const menuItems = screen.getAllByRole('menuitem')
    expect(menuItems[menuItems.indexOf(addToProduction) - 1]).toHaveTextContent('Legg til i Metabase')
    source.mockReturnValue('dev')
    rerender(<DashboardWidget {...props} />)
    expect(screen.getByRole('menuitem', { name: 'Legg til i Innblikk dev' })).toBeVisible()
    source.mockReturnValue(null)
    rerender(<DashboardWidget {...props} />)
    expect(screen.queryByRole('menuitem', { name: 'Legg til i Innblikk prod' })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Legg til i Innblikk dev' })).not.toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Legg til i Metabase' })).toBeVisible()
  } finally {
    source.mockRestore()
  }
})

it('keeps both add actions available without data and opens the existing Metabase dialog', async () => {
  const user = userEvent.setup()
  const source = vi.spyOn(chartTransfer, 'getTransferTarget').mockReturnValue('prod')
  try {
    render(
      <DashboardWidget
        chart={{ ...chart, sql: baseSql }}
        websiteId="website-1"
        filters={filters}
        prefetchedData={[]}
        replaceExploreActionWithSqlEditor
        onEditChart={vi.fn()}
      />,
    )
    await user.click(screen.getByRole('button', { name: 'Flere valg for graf Hendelser' }))
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Rediger graf',
      'Legg til i Metabase',
      'Legg til i Innblikk prod',
      'Åpne i SQL-editor',
    ])
    await user.click(screen.getByRole('menuitem', { name: 'Legg til i Metabase' }))
    expect(screen.getByRole('dialog', { name: 'Overfør til Metabase' })).toBeInTheDocument()
  } finally {
    source.mockRestore()
  }
})

it.each(['prod', 'dev'] as const)(
  'opens the destination %s import in a new tab without a source modal',
  async (target) => {
    const user = userEvent.setup()
    const source = vi.spyOn(chartTransfer, 'getTransferTarget').mockReturnValue(target)
    try {
      render(
        <DashboardWidget
          chart={{ ...chart, sql: baseSql }}
          websiteId="website-1"
          filters={filters}
          prefetchedData={[{ event_name: 'result', count: 3 }]}
        />,
      )
      vi.mocked(openTransferredChart).mockClear()
      await user.click(screen.getByRole('button', { name: 'Flere valg for graf Hendelser' }))
      await user.click(screen.getByRole('menuitem', { name: `Legg til i Innblikk ${target}` }))
      expect(openTransferredChart).toHaveBeenCalledExactlyOnceWith({ ...chart, sql: baseSql }, 'website-1', target)
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(document.querySelector('iframe')).toBeNull()
    } finally {
      source.mockRestore()
    }
  },
)

it('reports a blocked new tab in the source chart without opening a modal', async () => {
  const user = userEvent.setup()
  vi.mocked(openTransferredChart).mockRejectedValueOnce(new Error('Nettleseren blokkerte den nye fanen.'))
  render(
    <DashboardWidget chart={{ ...chart, sql: baseSql }} websiteId="website-1" filters={filters} prefetchedData={[]} />,
  )
  await user.click(screen.getByRole('button', { name: 'Flere valg for graf Hendelser' }))
  await user.click(screen.getByRole('menuitem', { name: 'Legg til i Innblikk prod' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Nettleseren blokkerte den nye fanen.')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

it('offers Metabase while a chart is waiting for data to load', async () => {
  const user = userEvent.setup()
  render(
    <DashboardWidget chart={{ ...chart, sql: baseSql }} websiteId="website-1" filters={filters} shouldWaitForBatch />,
  )
  await user.click(screen.getByRole('button', { name: 'Flere valg for graf Hendelser' }))
  expect(screen.getByRole('menuitem', { name: 'Legg til i Metabase' })).toBeVisible()
  expect(screen.queryByRole('menuitem', { name: 'Last ned CSV' })).not.toBeInTheDocument()
})

it('does not offer Metabase for a chart without SQL', async () => {
  const user = userEvent.setup()
  render(
    <DashboardWidget
      chart={{ ...chart, sql: '' }}
      websiteId="website-1"
      filters={filters}
      prefetchedData={[{ count: 3 }]}
      onEditChart={vi.fn()}
    />,
  )
  await user.click(screen.getByRole('button', { name: 'Flere valg for graf Hendelser' }))
  expect(screen.queryByRole('menuitem', { name: 'Legg til i Metabase' })).not.toBeInTheDocument()
})

describe('dashboard custom SQL filters', () => {
  beforeEach(() => {
    vi.mocked(executeBigQuery)
      .mockReset()
      .mockResolvedValue({ data: [{ event_name: 'result', count: 3 }] })
  })

  describe('dashboard funnel presentation', () => {
    const rows = [
      { step: 0, url: 'Gjør et søk', count: 100 },
      { step: 1, url: 'Søker med superrask søknad', count: 20 },
    ]

    beforeEach(() => vi.mocked(executeBigQuery).mockReset())

    it('renders existing ordered funnel charts visually and keeps the original table without refetching', async () => {
      const user = userEvent.setup()
      render(
        <DashboardWidget
          chart={{ ...chart, sql: baseSql }}
          websiteId="website-1"
          filters={filters}
          prefetchedData={rows}
        />,
      )
      expect(screen.getByRole('tab', { name: 'Trakt' })).toHaveAttribute('aria-selected', 'true')
      const funnel = screen.getByRole('tabpanel', { name: 'Trakt' })
      expect(within(funnel).getByText('Gjør et søk')).toBeVisible()
      expect(within(funnel).getByText('Søker med superrask søknad')).toBeVisible()
      expect(within(funnel).getByText('20%')).toBeVisible()
      expect(screen.queryByRole('table')).not.toBeInTheDocument()

      await user.click(screen.getByRole('tab', { name: 'Tabell' }))
      const table = screen.getByRole('table')
      expect(within(table).getByText('Gjør et søk')).toBeVisible()
      expect(within(table).getByText('100')).toBeVisible()
      expect(within(table).getByRole('columnheader', { name: 'step' })).toBeVisible()
      expect(executeBigQuery).not.toHaveBeenCalled()
    })

    it('keeps generic name/value tables as tables but offers an optional visual presentation', async () => {
      const user = userEvent.setup()
      render(
        <DashboardWidget
          chart={{ ...chart, sql: baseSql }}
          websiteId="website-1"
          filters={filters}
          prefetchedData={rows.map((row) => ({ name: row.url, value: row.count }))}
        />,
      )
      expect(screen.getByRole('tab', { name: 'Tabell' })).toHaveAttribute('aria-selected', 'true')
      await user.click(screen.getByRole('tab', { name: 'Trakt' }))
      expect(within(screen.getByRole('tabpanel', { name: 'Trakt' })).getByText('20%')).toBeVisible()
      expect(executeBigQuery).not.toHaveBeenCalled()
    })

    it('honors explicit funnel metadata for name/value results', () => {
      render(
        <DashboardWidget
          chart={{ ...chart, sql: `/* @chart funnel */\n${baseSql}` }}
          websiteId="website-1"
          filters={filters}
          prefetchedData={rows.map((row) => ({ name: row.url, value: row.count }))}
        />,
      )
      expect(screen.getByRole('tab', { name: 'Trakt' })).toHaveAttribute('aria-selected', 'true')
    })

    it('renders saved horizontal funnels without fetching new data', () => {
      render(
        <DashboardWidget
          chart={{ ...chart, sql: `WITH /* @chart funnel horizontal */ events AS (SELECT 1) SELECT * FROM events` }}
          websiteId="website-1"
          filters={filters}
          prefetchedData={rows}
        />,
      )
      expect(screen.getByRole('tab', { name: 'Trakt' })).toHaveAttribute('aria-selected', 'true')
      expect(screen.getByText('Steg 1')).toBeVisible()
      expect(screen.getByText('gikk videre')).toBeVisible()
      expect(executeBigQuery).not.toHaveBeenCalled()
    })

    it('reports incompatible marked data and still allows inspecting the table', async () => {
      const user = userEvent.setup()
      render(
        <DashboardWidget
          chart={{ ...chart, sql: `/* @chart funnel */\n${baseSql}` }}
          websiteId="website-1"
          filters={filters}
          prefetchedData={[{ event_name: 'start', count: 1 }]}
        />,
      )
      expect(screen.getByRole('alert')).toHaveTextContent('Traktvisning krever minst to steg')
      await user.click(screen.getByRole('tab', { name: 'Tabell' }))
      expect(within(screen.getByRole('table')).getByText('start')).toBeVisible()
    })

    it('handles all-zero funnels without displaying 100% progression', () => {
      render(
        <DashboardWidget
          chart={{ ...chart, sql: baseSql }}
          websiteId="website-1"
          filters={filters}
          prefetchedData={rows.map((row) => ({ ...row, count: 0 }))}
        />,
      )
      const funnel = screen.getByRole('tabpanel', { name: 'Trakt' })
      expect(within(funnel).queryByText('100%')).not.toBeInTheDocument()
      expect(funnel).toHaveTextContent('Ingen på forrige steg')
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('guides users to fill required filters, fetches the selection, and returns to info when cleared', async () => {
    const user = userEvent.setup()
    render(<DashboardWidget chart={chart} websiteId="website-1" filters={filters} />)
    const message = screen.getByText(/Velg eller fyll ut «Hendelse»/)
    expect(message.closest('[data-variant]')).toHaveAttribute('data-variant', 'info')
    expect(executeBigQuery).not.toHaveBeenCalled()
    const input = screen.getByRole('combobox', { name: 'Hendelse' })
    expect(input).not.toHaveAttribute('aria-describedby')
    await user.click(input)
    await user.click(screen.getByRole('option', { name: 'paid' }))
    expect(await screen.findByText('result')).toBeInTheDocument()
    expect(executeBigQuery).toHaveBeenCalledOnce()
    expect(executeBigQuery).toHaveBeenCalledWith(expect.stringContaining("AND event_name = 'paid'"), 'Dashboard')
    expect(vi.mocked(executeBigQuery).mock.calls[0][0]).not.toMatch(/\{\{|\[\[/)
    await user.click(input)
    await user.keyboard('{Backspace}')
    expect(screen.getByText(/Velg eller fyll ut «Hendelse»/)).toBeInTheDocument()
    expect(screen.queryByText('result')).not.toBeInTheDocument()
    expect(executeBigQuery).toHaveBeenCalledOnce()
    expect(screen.queryByRole('button', { name: 'Tøm' })).not.toBeInTheDocument()
  })

  it('runs blank optional filters without their condition, and reapplies them when selected', async () => {
    const user = userEvent.setup()
    const optionalChart = { ...chart, sql: `${directive}${baseSql} [[AND event_name = {{event}}]] GROUP BY event_name` }
    render(<DashboardWidget chart={optionalChart} websiteId="website-1" filters={filters} />)
    await screen.findByText('result')
    expect(vi.mocked(executeBigQuery).mock.calls[0][0]).not.toMatch(/event_name\s*=/)
    await user.click(screen.getByRole('combobox', { name: 'Hendelse' }))
    await user.click(screen.getByRole('option', { name: 'signup' }))
    await waitFor(() => expect(executeBigQuery).toHaveBeenCalledTimes(2))
    expect(vi.mocked(executeBigQuery).mock.calls[1][0]).toContain("event_name = 'signup'")
    expect(screen.queryByText(/Velg eller fyll ut/)).not.toBeInTheDocument()
  })

  it('keeps equally named filters isolated to their own card', async () => {
    const user = userEvent.setup()
    render(
      <>
        <section aria-label="First card">
          <DashboardWidget chart={chart} websiteId="website-1" filters={filters} />
        </section>
        <section aria-label="Second card">
          <DashboardWidget chart={{ ...chart, id: 'two' }} websiteId="website-2" filters={filters} />
        </section>
      </>,
    )
    const first = within(screen.getByRole('region', { name: 'First card' }))
    const second = within(screen.getByRole('region', { name: 'Second card' }))
    await user.click(first.getByRole('combobox', { name: 'Hendelse' }))
    await user.click(first.getByRole('option', { name: 'paid' }))
    await first.findByText('result')
    expect(second.getByText(/Velg eller fyll ut «Hendelse»/)).toBeInTheDocument()
    expect(executeBigQuery).toHaveBeenCalledOnce()
    expect(vi.mocked(executeBigQuery).mock.calls[0][0]).toContain("website_id = 'website-1'")
  })

  it('loads event suggestions for the card website and active period, including manual values', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(() =>
        Promise.resolve(new Response(JSON.stringify({ events: [{ name: 'suggested-event' }] }))),
      )
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    const dynamicChart = { ...chart, sql: `${baseSql} AND e.event_name = {{Hendelse}} GROUP BY event_name` }
    const { rerender } = render(<DashboardWidget chart={dynamicChart} websiteId="website-1" filters={filters} />)
    const input = screen.getByRole('combobox', { name: 'Hendelse' })
    await user.click(input)
    await user.click(await screen.findByRole('option', { name: 'suggested-event' }))
    await screen.findByText('result')
    const range = getDateRangeFromPeriod(filters.dateRange)!
    expect(fetchMock.mock.calls[0][0]).toBe(
      `/api/bigquery/websites/website-1/events?startAt=${range.startDate.getTime()}&endAt=${range.endDate.getTime()}`,
    )
    rerender(
      <DashboardWidget
        chart={dynamicChart}
        websiteId="website-2"
        filters={{ ...filters, dateRange: 'last_28_days' }}
      />,
    )
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(fetchMock.mock.calls[1][0]).toEqual(expect.stringContaining('/websites/website-2/events?'))
    await user.click(input)
    await user.keyboard('{Backspace}')
    await user.type(input, 'custom-event{Enter}')
    await waitFor(() =>
      expect(executeBigQuery).toHaveBeenLastCalledWith(
        expect.stringContaining("event_name = 'custom-event'"),
        'Dashboard',
      ),
    )
  })

  it('ignores a late response from a previous selection', async () => {
    let resolveOld: (result: unknown) => void = () => {
      throw new Error('Request not started')
    }
    vi.mocked(executeBigQuery)
      .mockImplementationOnce(() => new Promise((resolve) => (resolveOld = resolve)))
      .mockResolvedValueOnce({ data: [{ event_name: 'current', count: 5 }] })
    const user = userEvent.setup()
    render(<DashboardWidget chart={chart} websiteId="website-1" filters={filters} />)
    const input = screen.getByRole('combobox', { name: 'Hendelse' })
    await user.click(input)
    await user.click(screen.getByRole('option', { name: 'paid' }))
    await waitFor(() => expect(executeBigQuery).toHaveBeenCalledOnce())
    await user.click(input)
    await user.keyboard('{Backspace}')
    await user.click(input)
    await user.click(screen.getByRole('option', { name: 'signup' }))
    await screen.findByText('current')
    await act(async () => {
      resolveOld({ data: [{ event_name: 'stale', count: 1 }] })
      await Promise.resolve()
    })
    expect(screen.queryByText('stale')).not.toBeInTheDocument()
    expect(screen.getByText('current')).toBeInTheDocument()
  })

  it('does not replace real query errors with missing-input guidance', async () => {
    vi.mocked(executeBigQuery).mockRejectedValueOnce(new Error('Invalid column'))
    render(<DashboardWidget chart={{ ...chart, sql: baseSql }} websiteId="website-1" filters={filters} />)
    const message = await screen.findByText('Invalid column')
    expect(message.closest('[data-variant]')).toHaveAttribute('data-variant', 'error')
    expect(screen.queryByRole('combobox', { name: 'Hendelse' })).not.toBeInTheDocument()
  })

  it('does not use prefetched unfiltered results for a custom-filtered chart', () => {
    render(
      <DashboardWidget
        chart={chart}
        websiteId="website-1"
        filters={filters}
        prefetchedData={[{ event_name: 'unfiltered', count: 99 }]}
      />,
    )
    expect(screen.getByText(/Velg eller fyll ut «Hendelse»/)).toBeInTheDocument()
    expect(screen.queryByText('unfiltered')).not.toBeInTheDocument()
    expect(executeBigQuery).not.toHaveBeenCalled()
  })

  it('hides variables linked to a dashboard filter and uses its value', async () => {
    render(
      <DashboardWidget
        chart={chart}
        websiteId="website-1"
        filters={filters}
        linkedVariables={{ event: { value: 'paid', filterLabel: 'Hendelse på dashboard' } }}
      />,
    )
    expect(screen.queryByRole('combobox', { name: 'Hendelse' })).not.toBeInTheDocument()
    expect(screen.getByText('Hendelse på dashboard')).toBeVisible()
    await waitFor(() =>
      expect(executeBigQuery).toHaveBeenCalledWith(expect.stringContaining("event_name = 'paid'"), 'Dashboard'),
    )
  })
})
