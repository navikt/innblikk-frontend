import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import UrlPathFilter from './UrlPathFilter.tsx'
import { fetchColumnValues } from '../../cohortmanager/api/columnValuesApi.ts'
import { columnValuesSuggestions } from '../../cohortmanager/hooks/useColumnValueSuggestions.ts'
import { useAnalysisFilters } from '../../../shared/hooks/useAnalysisFilters'

vi.mock('../../cohortmanager/api/columnValuesApi.ts', () => ({ fetchColumnValues: vi.fn() }))
const { findMatchingWebsite } = vi.hoisted(() => ({ findMatchingWebsite: vi.fn() }))
vi.mock('../../../shared/hooks/useWebsiteMatching.ts', () => ({
  useWebsiteMatching: () => ({ findMatchingWebsite }),
}))

const props = {
  urlPaths: [],
  onUrlPathsChange: vi.fn(),
  pathOperator: 'equals',
  onPathOperatorChange: vi.fn(),
  selectedWebsiteId: 'website-one',
}

function FilterNavigationProbe() {
  const { urlPaths, setUrlPaths, pathOperator, setPathOperator } = useAnalysisFilters()
  return (
    <>
      <UrlPathFilter
        urlPaths={urlPaths}
        onUrlPathsChange={setUrlPaths}
        pathOperator={pathOperator}
        onPathOperatorChange={setPathOperator}
        showSuggestions={false}
      />
      <Link to="/klikkoversikt">Klikkoversikt</Link>
    </>
  )
}

function renderNavigationProbe() {
  return render(
    <MemoryRouter initialEntries={['/trafikkanalyse']}>
      <Routes>
        <Route path="/trafikkanalyse" element={<FilterNavigationProbe />} />
        <Route path="/klikkoversikt" element={<h1>Klikkoversikt</h1>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('UrlPathFilter autocomplete', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    findMatchingWebsite.mockResolvedValue(null)
    columnValuesSuggestions.clearColumnValuesCache()
    vi.mocked(fetchColumnValues).mockResolvedValue({ values: ['/', '/arbeid', '/helse'], scannedDays: 30 })
  })

  afterEach(() => vi.useRealTimers())

  it('preserves versioned path segments when pasting a full URL', async () => {
    const user = userEvent.setup()
    renderNavigationProbe()
    await user.click(screen.getByRole('combobox', { name: 'URL' }))
    await user.paste('https://www.nav.no/v1.0/help')
    expect(await screen.findByRole('button', { name: '/v1.0/help slett' })).toBeVisible()
  })

  it('ignores a pending pasted URL when navigating away', async () => {
    let resolveMatch!: (value: null) => void
    const pending = new Promise<null>((resolve) => {
      resolveMatch = resolve
    })
    findMatchingWebsite.mockReturnValueOnce(pending)
    const user = userEvent.setup()
    renderNavigationProbe()
    await user.click(screen.getByRole('combobox', { name: 'URL' }))
    await user.paste('https://www.nav.no/new-path')
    expect(findMatchingWebsite).toHaveBeenCalledWith('https://www.nav.no/new-path')
    await user.click(screen.getByRole('link', { name: 'Klikkoversikt' }))
    await act(async () => {
      resolveMatch(null)
      await pending
    })
    expect(screen.getByRole('heading', { name: 'Klikkoversikt' })).toBeVisible()
  })

  it('does not navigate back when leaving an unconfirmed path in the input', async () => {
    const user = userEvent.setup()
    renderNavigationProbe()
    await user.type(screen.getByRole('combobox', { name: 'URL' }), '/new-path')
    vi.useFakeTimers()
    fireEvent.blur(screen.getByRole('combobox', { name: 'URL' }))
    fireEvent.click(screen.getByRole('link', { name: 'Klikkoversikt' }))
    await act(async () => vi.advanceTimersByTimeAsync(200))
    expect(screen.getByRole('heading', { name: 'Klikkoversikt' })).toBeVisible()
  })

  it('ignores a pending website match when navigating away after blur', async () => {
    let resolveMatch!: (value: null) => void
    const pending = new Promise<null>((resolve) => {
      resolveMatch = resolve
    })
    findMatchingWebsite.mockReturnValueOnce(pending)
    const user = userEvent.setup()
    renderNavigationProbe()
    await user.type(screen.getByRole('combobox', { name: 'URL' }), 'https://nav.no/new-path')
    vi.useFakeTimers()
    fireEvent.blur(screen.getByRole('combobox', { name: 'URL' }))
    await act(async () => vi.advanceTimersByTimeAsync(150))
    expect(findMatchingWebsite).toHaveBeenCalledWith('https://nav.no/new-path')
    fireEvent.click(screen.getByRole('link', { name: 'Klikkoversikt' }))
    await act(async () => {
      resolveMatch(null)
      await pending
    })
    expect(screen.getByRole('heading', { name: 'Klikkoversikt' })).toBeVisible()
  })

  it('suggests recorded paths and commits a clicked suggestion instead of the typed prefix', async () => {
    const user = userEvent.setup()
    render(<UrlPathFilter {...props} />, { wrapper: MemoryRouter })

    await waitFor(() => expect(fetchColumnValues).toHaveBeenCalledWith('website-one', 'url_path', undefined, undefined))
    await user.type(screen.getByRole('combobox', { name: 'URL' }), '/arb')
    await user.click(await screen.findByRole('option', { name: /^\/arbeid$/ }))

    expect(props.onUrlPathsChange).toHaveBeenCalledWith(['/arbeid'])
    expect(props.onUrlPathsChange).not.toHaveBeenCalledWith(['/arb'])
  })

  it('keeps manual entry available when suggestions fail', async () => {
    vi.mocked(fetchColumnValues).mockRejectedValue(new Error('Unavailable'))
    const user = userEvent.setup()
    render(<UrlPathFilter {...props} />, { wrapper: MemoryRouter })

    await user.type(screen.getByRole('combobox', { name: 'URL' }), '/new-path')
    await user.keyboard('{Enter}')

    expect(props.onUrlPathsChange).toHaveBeenCalledWith(['/new-path'])
  })

  it('does not fetch when suggestions are disabled or no website is selected', () => {
    const { rerender } = render(<UrlPathFilter {...props} showSuggestions={false} />, { wrapper: MemoryRouter })
    rerender(<UrlPathFilter {...props} selectedWebsiteId={undefined} />)

    expect(fetchColumnValues).not.toHaveBeenCalled()
  })
})
