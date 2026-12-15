import { fireEvent, render, screen } from '@testing-library/react'
import SqlVariablesPanel from './SqlVariablesPanel'
import { getCustomSqlFilters } from '../../sql/utils/customSqlFilters'

const projectId = 'p'
const query = 'SELECT * FROM `p.umami_views.event` WHERE {{event_name}} [[AND x = {{n}}]] AND y = {z}'

describe('SqlVariablesPanel', () => {
  it('guides field filters to a column and offers type settings', () => {
    const onConfigChange = vi.fn()
    const onFix = vi.fn()
    const onApplyFix = vi.fn()
    render(
      <SqlVariablesPanel
        projectId={projectId}
        query={query}
        filters={getCustomSqlFilters(query)}
        onConfigChange={onConfigChange}
        onApplyFix={onApplyFix}
        onFixSingleBraces={onFix}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Bruk event_name' }))
    expect(onConfigChange).toHaveBeenCalledWith('event_name', { column: 'event_name' })
    fireEvent.change(screen.getAllByLabelText('Type')[1], { target: { value: 'number' } })
    expect(onConfigChange).toHaveBeenCalledWith('n', { type: 'number' })
    fireEvent.click(screen.getByRole('button', { name: /Bytt til/ }))
    expect(onApplyFix).toHaveBeenCalledWith(expect.stringContaining('AND y = {{z}}'))
    expect(screen.queryByRole('button', { name: /Bytt alle/ })).not.toBeInTheDocument()
    expect(onFix).not.toHaveBeenCalled()
  })

  it('renders nothing without variables or issues', () => {
    const { container } = render(
      <SqlVariablesPanel
        projectId={projectId}
        query="SELECT 1"
        filters={[]}
        onConfigChange={vi.fn()}
        onApplyFix={vi.fn()}
        onFixSingleBraces={null}
      />,
    )
    expect(container).toBeEmptyDOMElement()
  })
})
