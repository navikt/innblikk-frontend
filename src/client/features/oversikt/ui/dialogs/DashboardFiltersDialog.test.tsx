import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import DashboardFiltersDialog from './DashboardFiltersDialog'
import { fetchCategories, fetchGraphs, fetchQueries, updateDashboard } from '../../api/oversiktApi'
import type { DashboardDto } from '../../../../shared/types/backend'

vi.mock('../../api/oversiktApi', () => ({
  fetchCategories: vi.fn(),
  fetchGraphs: vi.fn(),
  fetchQueries: vi.fn(),
  updateDashboard: vi.fn(),
}))

const dashboard: DashboardDto = {
  id: 5,
  projectId: 1,
  name: 'Dashboard',
  description: 'Beskrivelse',
  filters: [
    { id: 'periode', label: 'Periode', kind: 'period', targets: [] },
    {
      id: 'enhet',
      label: 'Enhet',
      kind: 'variable',
      targets: [
        { queryId: 1, variable: 'enhet', graphId: 10 },
        { queryId: 1, variable: 'fjernet', graphId: 10 },
      ],
    },
  ],
}

beforeEach(() => {
  vi.mocked(fetchCategories).mockResolvedValue([{ id: 3, dashboardId: 5, name: 'Fane' }])
  vi.mocked(fetchGraphs).mockResolvedValue([
    { id: 10, categoryId: 3, name: 'Besøk' },
    { id: 11, categoryId: 3, name: 'Hendelser' },
  ])
  vi.mocked(fetchQueries).mockImplementation((_project, _dashboard, _category, graphId) =>
    Promise.resolve(
      graphId === 10
        ? [{ id: 1, graphId: 10, name: 'Q1', sqlText: 'SELECT 1 FROM t WHERE device = {{enhet}}' }]
        : [{ id: 2, graphId: 11, name: 'Q2', sqlText: 'SELECT 1 FROM t WHERE device = {{enhet}} AND x = {{annen}}' }],
    ),
  )
  vi.mocked(updateDashboard)
    .mockReset()
    .mockImplementation((_project, _id, params) => Promise.resolve({ ...dashboard, ...params }))
})

it('links suggested variables, removes broken links and saves while keeping built-in filters', async () => {
  const user = userEvent.setup()
  const onSaved = vi.fn()
  render(<DashboardFiltersDialog open onClose={vi.fn()} projectId={1} dashboard={dashboard} onSaved={onSaved} />)

  const section = within(await screen.findByRole('region', { name: 'Enhet' }))
  expect(section.getByText(/1 forslag/)).toBeVisible()
  expect(section.getByText(/fjernet/)).toBeVisible()

  await user.click(section.getByRole('button', { name: 'Koble til forslagene' }))
  await user.click(section.getByRole('button', { name: 'Fjern' }))
  await user.click(screen.getByRole('button', { name: 'Lagre' }))

  await waitFor(() => expect(onSaved).toHaveBeenCalled())
  expect(updateDashboard).toHaveBeenCalledWith(1, 5, {
    name: 'Dashboard',
    description: 'Beskrivelse',
    filters: [
      dashboard.filters![0],
      expect.objectContaining({
        id: 'enhet',
        targets: [
          { queryId: 1, variable: 'enhet' },
          { queryId: 2, variable: 'enhet' },
        ],
      }),
    ],
  })
})

it('adds dropdown choices once each', async () => {
  const user = userEvent.setup()
  render(
    <DashboardFiltersDialog
      open
      onClose={vi.fn()}
      projectId={1}
      dashboard={{ ...dashboard, filters: [] }}
      onSaved={vi.fn()}
    />,
  )
  await user.click(await screen.findByRole('button', { name: 'Legg til filter' }))
  await user.selectOptions(screen.getByRole('combobox', { name: 'Type' }), 'select')
  const choices = screen.getByRole('combobox', { name: /Valg/ })
  await user.type(choices, 'mobile{Enter}')
  await user.type(choices, 'desktop{Enter}')
  await user.click(choices)
  expect(within(screen.getByRole('listbox')).getAllByRole('option', { name: /mobile/ })).toHaveLength(1)
  await user.click(screen.getByRole('button', { name: 'Lagre' }))

  await waitFor(() =>
    expect(updateDashboard).toHaveBeenCalledWith(
      1,
      5,
      expect.objectContaining({ filters: [expect.objectContaining({ options: ['mobile', 'desktop'] })] }),
    ),
  )
})

it('creates a new filter with an id derived from its name', async () => {
  const user = userEvent.setup()
  render(
    <DashboardFiltersDialog
      open
      onClose={vi.fn()}
      projectId={1}
      dashboard={{ ...dashboard, filters: [] }}
      onSaved={vi.fn()}
    />,
  )
  await user.click(await screen.findByRole('button', { name: 'Legg til filter' }))
  const name = screen.getByRole('textbox', { name: 'Navn' })
  await user.clear(name)
  await user.type(name, 'Annen verdi')
  await user.click(screen.getByRole('checkbox', { name: /annen/ }))
  await user.click(screen.getByRole('button', { name: 'Lagre' }))

  await waitFor(() =>
    expect(updateDashboard).toHaveBeenCalledWith(
      1,
      5,
      expect.objectContaining({
        filters: [
          expect.objectContaining({
            id: 'annen_verdi',
            label: 'Annen verdi',
            targets: [{ queryId: 2, variable: 'annen' }],
          }),
        ],
      }),
    ),
  )
})
