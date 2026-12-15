import { Alert, BodyShort, Button, Heading, Select, Switch, Tag, TextField, UNSAFE_Combobox } from '@navikt/ds-react'
import { getBigQueryTables } from '../model/schemaAndSnippets'
import TemplateIssueList from './TemplateIssueList'
import {
  SQL_FILTER_TYPES,
  getFilterPreset,
  getLinkedFieldFilters,
  getSqlTemplateIssueDetails,
} from '../../sql/utils/customSqlFilters'
import type { CustomSqlFilter, SqlFilterConfig } from '../../sql/utils/customSqlFilters'

interface Props {
  projectId: string
  query: string
  filters: CustomSqlFilter[]
  onConfigChange: (name: string, patch: SqlFilterConfig) => void
  onFixSingleBraces: (() => void) | null
  onApplyFix: (sql: string) => void
}

const KIND_LABELS: Partial<Record<NonNullable<CustomSqlFilter['kind']>, string>> = {
  'field-filter': 'Feltfilter',
  'multi-value': 'Flere verdier',
  'time-grouping': 'Tidsgruppering (støttes ikke)',
  table: 'Tabellvariabel (støttes ikke)',
}

const TYPE_LABELS: Record<(typeof SQL_FILTER_TYPES)[number], string> = {
  text: 'Tekst',
  number: 'Tall',
  date: 'Dato',
  select: 'Nedtrekksliste',
}

const PRESET_LABELS = {
  period: 'perioden',
  website: 'valgt nettside',
  url_path: 'sidestien',
}

export default function SqlVariablesPanel({
  projectId,
  query,
  filters,
  onConfigChange,
  onFixSingleBraces,
  onApplyFix,
}: Props) {
  const issues = getSqlTemplateIssueDetails(query)
  const singleBraceCount = issues.filter((issue) => issue.message.includes('ikke gyldig Metabase-syntaks')).length
  const linked = getLinkedFieldFilters(query)
  if (!filters.length && !issues.length && !linked.length) return null
  const columns = [
    ...new Set(
      getBigQueryTables(projectId)
        .filter((table) => query.includes(table.datasetTable))
        .flatMap((table) => table.columns.map((column) => column.name)),
    ),
  ]

  return (
    <div className="flex flex-col gap-4">
      {issues.length > 0 && (
        <Alert variant="warning" size="small">
          <TemplateIssueList issues={issues} onApplyFix={onApplyFix} />
          {onFixSingleBraces && singleBraceCount > 1 && (
            <Button type="button" size="small" variant="secondary" className="mt-2" onClick={onFixSingleBraces}>
              Bytt alle {'{navn}'} til {'{{navn}}'}
            </Button>
          )}
        </Alert>
      )}
      <div className="flex flex-col gap-3">
        {filters.map((filter) => {
          const unsupported = filter.kind === 'time-grouping' || filter.kind === 'table'
          const suggestedColumn = columns.includes(filter.name.toLowerCase()) ? filter.name.toLowerCase() : undefined
          const preset = getFilterPreset(filter.column)
          return (
            <section
              key={filter.name}
              className="flex flex-col gap-4 rounded-lg border border-[var(--ax-border-neutral-subtle)] p-4"
              aria-label={filter.label}
            >
              <div className="flex flex-wrap items-center gap-2">
                <Heading level="3" size="xsmall">
                  {filter.label}
                </Heading>
                <code className="text-sm text-[var(--ax-text-subtle)]">{`{{${filter.name}}}`}</code>
                {filter.kind && (
                  <Tag size="xsmall" variant={unsupported ? 'warning' : 'info'}>
                    {KIND_LABELS[filter.kind]}
                  </Tag>
                )}
                {filter.optional && (
                  <Tag size="xsmall" variant="neutral">
                    Valgfri
                  </Tag>
                )}
              </div>
              {unsupported ? (
                <BodyShort size="small">{filter.error}</BodyShort>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField
                    key={`${filter.name}:${filter.label}`}
                    label="Etikett"
                    size="small"
                    defaultValue={filter.label}
                    onBlur={(event) => {
                      const label = event.target.value.trim()
                      if (label !== filter.label) onConfigChange(filter.name, { label: label || undefined })
                    }}
                  />
                  {filter.kind === 'field-filter' && (
                    <div className="sm:col-span-2 flex flex-col gap-2">
                      <UNSAFE_Combobox
                        label="Kolonne"
                        description="Hvilken kolonne variabelen filtrerer på. Bruk tabellalias ved behov, f.eks. e.created_at."
                        size="small"
                        options={columns}
                        selectedOptions={filter.column ? [filter.column] : []}
                        onToggleSelected={(option, selected) =>
                          onConfigChange(filter.name, { column: selected ? option : undefined })
                        }
                        allowNewValues
                        error={!filter.column ? 'Velg en kolonne.' : undefined}
                      />
                      {!filter.column && suggestedColumn && (
                        <Button
                          type="button"
                          size="xsmall"
                          variant="secondary"
                          className="self-start"
                          onClick={() => onConfigChange(filter.name, { column: suggestedColumn })}
                        >
                          Bruk {suggestedColumn}
                        </Button>
                      )}
                      {preset && (
                        <Switch
                          size="small"
                          checked={false}
                          onChange={() => onConfigChange(filter.name, { linked: true })}
                        >
                          Styr med {PRESET_LABELS[preset]} øverst på siden
                        </Switch>
                      )}
                    </div>
                  )}
                  <>
                    <Select
                      label="Type"
                      size="small"
                      value={filter.type ?? ''}
                      onChange={(event) =>
                        onConfigChange(filter.name, {
                          type: SQL_FILTER_TYPES.find((type) => type === event.target.value),
                        })
                      }
                    >
                      <option value="">Automatisk (tall eller tekst)</option>
                      {SQL_FILTER_TYPES.map((type) => (
                        <option key={type} value={type}>
                          {TYPE_LABELS[type]}
                        </option>
                      ))}
                    </Select>
                    {filter.type === 'select' && (
                      <UNSAFE_Combobox
                        className="sm:col-span-2"
                        label="Valg i listen"
                        description="Skriv et valg og trykk Enter. Trykk på et valg for å fjerne det."
                        size="small"
                        isMultiSelect
                        allowNewValues
                        options={[]}
                        selectedOptions={filter.options ?? []}
                        onToggleSelected={(option, selected) => {
                          const current = (filter.options ?? []).filter((item) => item !== option)
                          const options = selected ? [...current, option] : current
                          onConfigChange(filter.name, { options: options.length ? options : undefined })
                        }}
                      />
                    )}
                    <Switch
                      className="sm:col-span-2"
                      size="small"
                      checked={Boolean(filter.multiple)}
                      onChange={(event) => onConfigChange(filter.name, { multiple: event.target.checked })}
                    >
                      Tillat flere verdier
                    </Switch>
                  </>
                  {filter.error && filter.kind !== 'field-filter' && (
                    <BodyShort size="small" className="sm:col-span-2 text-[var(--ax-text-danger)]">
                      {filter.error}
                    </BodyShort>
                  )}
                </div>
              )}
            </section>
          )
        })}
        {linked.map((filter) => (
          <section
            key={filter.name}
            className="flex flex-col gap-4 rounded-lg border border-[var(--ax-border-neutral-subtle)] p-4"
            aria-label={filter.label}
          >
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="3" size="xsmall">
                {filter.label}
              </Heading>
              <code className="text-sm text-[var(--ax-text-subtle)]">{`{{${filter.name}}}`}</code>
              <Tag size="xsmall" variant="success">
                Koblet til siden
              </Tag>
            </div>
            <BodyShort size="small">
              Filtrerer <code>{filter.column}</code> med {PRESET_LABELS[filter.preset]} øverst på siden.
            </BodyShort>
            <Switch size="small" checked onChange={() => onConfigChange(filter.name, { linked: undefined })}>
              Styr med {PRESET_LABELS[filter.preset]} øverst på siden
            </Switch>
          </section>
        ))}
      </div>
    </div>
  )
}
