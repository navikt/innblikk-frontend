import { useEffect, useRef, useState } from 'react'
import { Alert, Button, DatePicker, Select, TextField, UNSAFE_Combobox, useDatepicker } from '@navikt/ds-react'
import { format, isValid, parseISO } from 'date-fns'
import { splitMultipleValues } from '../../sql/utils/customSqlFilters'
import type { CustomSqlFilter } from '../../sql/utils/customSqlFilters'

function DateValueField({
  label,
  value,
  onChange,
  error,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  error?: string
}) {
  const parsed = value ? parseISO(value) : undefined
  const { datepickerProps, inputProps } = useDatepicker({
    defaultSelected: parsed && isValid(parsed) ? parsed : undefined,
    onDateChange: (date) => onChange(date ? format(date, 'yyyy-MM-dd') : ''),
  })
  return (
    <DatePicker {...datepickerProps} strategy="fixed">
      <DatePicker.Input {...inputProps} label={label} size="small" error={error} />
    </DatePicker>
  )
}

const DRAFT_DELAY_MS = 250

/**
 * Keeps keystrokes local and reports the value after a short pause (or on blur), so typing doesn't
 * re-render the whole page on every character.
 */
function DraftTextField({
  label,
  type,
  value,
  onChange,
  error,
}: {
  label: string
  type: 'text' | 'number'
  value: string
  onChange: (value: string) => void
  error?: string
}) {
  const [draft, setDraft] = useState(value)
  const [reported, setReported] = useState(value)
  const timerRef = useRef<number | undefined>(undefined)
  const onChangeRef = useRef(onChange)
  useEffect(() => {
    onChangeRef.current = onChange
  })
  useEffect(() => () => window.clearTimeout(timerRef.current), [])
  if (value !== reported) {
    // Changed from outside (cleared, restored from URL): show it.
    setReported(value)
    setDraft(value)
  }
  const report = (next: string) => {
    window.clearTimeout(timerRef.current)
    if (next === reported) return
    setReported(next)
    onChangeRef.current(next)
  }
  return (
    <TextField
      label={label}
      size="small"
      type={type}
      value={draft}
      onChange={(event) => {
        const next = event.target.value
        setDraft(next)
        window.clearTimeout(timerRef.current)
        timerRef.current = window.setTimeout(() => report(next), DRAFT_DELAY_MS)
      }}
      onBlur={() => report(draft)}
      error={error}
    />
  )
}

interface Props {
  filter: CustomSqlFilter
  value: string
  onChange: (value: string) => void
  websiteIds: string[]
  dateRange: { from: Date | undefined; to: Date | undefined }
  setupInPanel?: boolean
}

export default function CustomSqlFilterField({ filter, value, onChange, websiteIds, dateRange, setupInPanel }: Props) {
  const fieldError = setupInPanel && filter.error ? 'Må settes opp – trykk «Sett opp variabler»' : filter.error
  const [search, setSearch] = useState('')
  const [activated, setActivated] = useState(false)
  const [result, setResult] = useState<{ key: string; events: string[]; error?: string } | null>(null)
  const [retry, setRetry] = useState(0)
  const websiteKey = [...new Set(websiteIds)].sort().join(',')
  const from = dateRange.from?.getTime()
  const to = dateRange.to?.getTime()
  const needsEvents = filter.source === 'event_name' && !filter.options
  const requestKey = JSON.stringify([websiteKey, from, to, retry])
  const canLoad = Boolean(
    needsEvents &&
    activated &&
    websiteKey &&
    from !== undefined &&
    to !== undefined &&
    Number.isFinite(from) &&
    Number.isFinite(to) &&
    from <= to,
  )
  const currentResult = canLoad && result?.key === requestKey ? result : null
  const events = currentResult?.events ?? []
  const error = currentResult?.error
  const loading = canLoad && !currentResult

  useEffect(() => {
    if (!canLoad) return
    const controller = new AbortController()
    const params = new URLSearchParams({ startAt: String(from), endAt: String(to) })
    void Promise.all(
      websiteKey.split(',').map(async (id) => {
        const response = await fetch(`/api/bigquery/websites/${encodeURIComponent(id)}/events?${params}`, {
          signal: controller.signal,
        })
        const data: unknown = await response.json()
        if (!response.ok) {
          throw new Error(
            data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
              ? data.error
              : 'Kunne ikke hente hendelser.',
          )
        }
        if (!data || typeof data !== 'object' || !('events' in data) || !Array.isArray(data.events)) {
          throw new Error('Ugyldig svar ved henting av hendelser.')
        }
        return data.events.map((event: unknown) => {
          if (!event || typeof event !== 'object' || !('name' in event) || typeof event.name !== 'string') {
            throw new Error('Ugyldig hendelsesnavn i svaret.')
          }
          return event.name
        })
      }),
    )
      .then((results) => {
        if (!controller.signal.aborted) {
          setResult({ key: requestKey, events: [...new Set(results.flat().filter(Boolean))].sort() })
        }
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setResult({
            key: requestKey,
            events: [],
            error: cause instanceof Error ? cause.message : 'Kunne ikke hente forslag.',
          })
        }
      })
    return () => controller.abort()
  }, [canLoad, requestKey, websiteKey, from, to])

  const isSelect = filter.type === 'select'
  const hasSuggestions = !isSelect && (filter.options !== undefined || needsEvents)

  return (
    <div
      className={`w-full sm:w-auto min-w-0 focus-within:relative focus-within:z-10 ${
        filter.multiple ? 'sm:grow-[2] sm:basis-72 sm:max-w-xl' : 'sm:grow sm:basis-56 sm:max-w-sm'
      }`}
      onKeyDownCapture={(event) => {
        if (
          hasSuggestions &&
          !filter.multiple &&
          event.key === 'Backspace' &&
          event.target instanceof HTMLInputElement &&
          value &&
          !search
        ) {
          event.preventDefault()
          onChange('')
        }
      }}
    >
      {hasSuggestions || filter.multiple ? (
        <>
          <UNSAFE_Combobox
            label={filter.label}
            size="small"
            isMultiSelect={filter.multiple}
            options={filter.options ?? events}
            selectedOptions={filter.multiple ? splitMultipleValues(value) : value ? [value] : []}
            value={search}
            onChange={setSearch}
            onToggleSelected={(option, selected) => {
              if (!filter.multiple) return onChange(selected ? option : '')
              const current = splitMultipleValues(value).filter((item) => item !== option)
              onChange((selected ? [...current, option] : current).join(', '))
            }}
            onFocus={() => setActivated(true)}
            isLoading={loading}
            allowNewValues={!isSelect}
            error={fieldError}
          />
          {needsEvents && !websiteKey && <p className="text-sm mt-1">Velg en nettside for å hente forslag.</p>}
          {error && (
            <Alert variant="warning" size="small" className="mt-2">
              Forslag kunne ikke lastes: {error} Du kan fortsatt skrive en verdi manuelt.
              <Button
                type="button"
                size="small"
                variant="tertiary"
                onClick={() => setRetry((previous) => previous + 1)}
              >
                Prøv igjen
              </Button>
            </Alert>
          )}
        </>
      ) : filter.type === 'date' && !filter.multiple ? (
        <DateValueField label={filter.label} value={value} onChange={onChange} error={fieldError} />
      ) : isSelect ? (
        <Select
          label={filter.label}
          size="small"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          error={fieldError}
        >
          <option value="">Velg</option>
          {(filter.options ?? []).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </Select>
      ) : (
        <DraftTextField
          label={filter.label}
          type={filter.type === 'number' ? 'number' : 'text'}
          value={value}
          onChange={onChange}
          error={fieldError}
        />
      )}
    </div>
  )
}
