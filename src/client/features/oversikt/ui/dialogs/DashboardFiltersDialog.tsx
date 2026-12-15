import { useEffect, useMemo, useState } from 'react'
import {
  Alert,
  BodyShort,
  Button,
  Checkbox,
  Loader,
  Modal,
  Select,
  Switch,
  Tag,
  TextField,
  UNSAFE_Combobox,
} from '@navikt/ds-react'
import { PlusIcon, TrashIcon } from '@navikt/aksel-icons'
import type { DashboardDto, DashboardFilterDto } from '../../../../shared/types/backend'
import { splitMultipleValues } from '../../../sql/utils/customSqlFilters'
import CustomSqlFilterField from '../../../sql-next/ui/CustomSqlFilterField'
import {
  createFilterId,
  getBrokenTargets,
  getDashboardQueryVariables,
  getVariableFilters,
  suggestTargets,
  toCustomSqlFilter,
  type DashboardQuerySource,
  type DashboardQueryVariable,
} from '../../../dashboard/model/dashboardFilters'
import { fetchCategories, fetchGraphs, fetchQueries, updateDashboard } from '../../api/oversiktApi'

interface Props {
  open: boolean
  onClose: () => void
  projectId: number
  dashboard: DashboardDto
  onSaved: (dashboard: DashboardDto) => void
}

type Draft = DashboardFilterDto & { uid: string }

const TYPE_LABELS = { text: 'Tekst', number: 'Tall', date: 'Dato', select: 'Nedtrekksliste' } as const

const targetKey = (target: { queryId: number; variable: string }) => `${target.queryId}:${target.variable}`

const loadDashboardQueries = async (projectId: number, dashboardId: number): Promise<DashboardQuerySource[]> => {
  const categories = await fetchCategories(projectId, dashboardId)
  const perCategory = await Promise.all(
    categories.map(async (category) => {
      const graphs = await fetchGraphs(projectId, dashboardId, category.id)
      const perGraph = await Promise.all(
        graphs.map(async (graph) =>
          (await fetchQueries(projectId, dashboardId, category.id, graph.id)).map((query) => ({
            queryId: query.id,
            queryName: query.name,
            graphId: graph.id,
            graphName: graph.name,
            categoryName: category.name,
            sql: query.sqlText,
          })),
        ),
      )
      return perGraph.flat()
    }),
  )
  return perCategory.flat()
}

export default function DashboardFiltersDialog({ open, onClose, projectId, dashboard, onSaved }: Props) {
  const [drafts, setDrafts] = useState<Draft[]>(() =>
    getVariableFilters(dashboard.filters).map((filter) => ({ ...filter, uid: filter.id })),
  )
  const [queries, setQueries] = useState<DashboardQuerySource[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // Mounted per opening (see Oversikt), so drafts are initialised from props and only the queries load here.
  useEffect(() => {
    let cancelled = false
    loadDashboardQueries(projectId, dashboard.id)
      .then((result) => !cancelled && setQueries(result))
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : 'Kunne ikke hente grafene.')
      })
    return () => {
      cancelled = true
    }
  }, [projectId, dashboard.id])

  const candidates = useMemo(() => getDashboardQueryVariables(queries ?? []), [queries])
  const candidatesByGraph = useMemo(() => {
    const groups = new Map<number, DashboardQueryVariable[]>()
    for (const candidate of candidates)
      groups.set(candidate.graphId, [...(groups.get(candidate.graphId) ?? []), candidate])
    return [...groups.values()]
  }, [candidates])

  const update = (uid: string, patch: Partial<DashboardFilterDto>) =>
    setDrafts((previous) => previous.map((draft) => (draft.uid === uid ? { ...draft, ...patch } : draft)))

  const toggleTarget = (uid: string, candidate: DashboardQueryVariable, checked: boolean) =>
    setDrafts((previous) =>
      previous.map((draft) => {
        if (draft.uid !== uid) return draft
        const rest = draft.targets.filter((target) => targetKey(target) !== targetKey(candidate))
        return {
          ...draft,
          targets: checked ? [...rest, { queryId: candidate.queryId, variable: candidate.variable }] : rest,
        }
      }),
    )

  const addFilter = () =>
    setDrafts((previous) => [
      ...previous,
      { uid: crypto.randomUUID(), id: '', label: 'Nytt filter', kind: 'variable', targets: [] },
    ])

  const save = async () => {
    setSaving(true)
    setSaveError(null)
    try {
      const builtIns = (dashboard.filters ?? []).filter((filter) => filter.kind !== 'variable')
      const taken = [...builtIns.map((filter) => filter.id), ...drafts.map((draft) => draft.id).filter(Boolean)]
      const filters: DashboardFilterDto[] = [
        ...builtIns,
        ...drafts.map(({ uid: _uid, ...draft }) => {
          const id = draft.id || createFilterId(draft.label, taken)
          taken.push(id)
          return {
            ...draft,
            id,
            label: draft.label.trim() || id,
            targets: draft.targets.map(({ queryId, variable }) => ({ queryId, variable })),
          }
        }),
      ]
      const updated = await updateDashboard(projectId, dashboard.id, {
        name: dashboard.name,
        description: dashboard.description,
        filters,
      })
      onSaved(updated)
      onClose()
    } catch (error: unknown) {
      setSaveError(error instanceof Error ? error.message : 'Kunne ikke lagre filtrene.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} header={{ heading: 'Dashboardfiltre' }} width="1000px">
      <Modal.Body>
        <BodyShort size="small" spacing>
          Et dashboardfilter vises øverst på dashboardet og styrer variabler ({'{{navn}}'}) i grafene du kobler det til.
          Koblede variabler skjules på selve grafen.
        </BodyShort>

        {loadError && (
          <Alert variant="error" size="small" className="mb-4">
            {loadError}
          </Alert>
        )}
        {!queries && !loadError && <Loader size="small" title="Henter grafer" />}

        {queries && (
          <div className="flex flex-col gap-6">
            {drafts.length === 0 && (
              <BodyShort size="small" className="text-[var(--ax-text-subtle)]">
                {candidates.length > 0
                  ? 'Ingen filtre ennå.'
                  : 'Ingen av grafene på dashboardet har variabler ennå. Legg til {{variabel}} i SQL-en først.'}
              </BodyShort>
            )}

            {drafts.map((draft) => {
              const suggestions = suggestTargets(draft, candidates).filter(
                (candidate) =>
                  !drafts.some(
                    (other) =>
                      other.uid !== draft.uid &&
                      other.targets.some((target) => targetKey(target) === targetKey(candidate)),
                  ),
              )
              const broken = getBrokenTargets(draft, candidates)
              const defaultValue = (draft.default ?? []).join(', ')
              return (
                <section
                  key={draft.uid}
                  className="rounded-lg border border-[var(--ax-border-neutral-subtle)] p-4 flex flex-col gap-4"
                  aria-label={draft.label}
                >
                  <div className="flex flex-wrap items-start gap-4">
                    <TextField
                      className="grow basis-56"
                      label="Navn"
                      size="small"
                      value={draft.label}
                      onChange={(event) => update(draft.uid, { label: event.target.value })}
                    />
                    <Select
                      className="basis-40"
                      label="Type"
                      size="small"
                      value={draft.type ?? 'text'}
                      onChange={(event) =>
                        update(draft.uid, { type: event.target.value as NonNullable<DashboardFilterDto['type']> })
                      }
                    >
                      {Object.entries(TYPE_LABELS).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </Select>
                    <div className="pt-6">
                      <Switch
                        size="small"
                        checked={Boolean(draft.multiple)}
                        onChange={(event) => update(draft.uid, { multiple: event.target.checked })}
                      >
                        Flere verdier
                      </Switch>
                    </div>
                  </div>

                  {(draft.type === 'select' || (draft.options?.length ?? 0) > 0) && (
                    <UNSAFE_Combobox
                      label="Valg"
                      description={
                        draft.type === 'select' ? 'Verdiene brukeren kan velge mellom.' : 'Forslag i feltet.'
                      }
                      size="small"
                      isMultiSelect
                      allowNewValues
                      options={[]}
                      selectedOptions={draft.options ?? []}
                      onToggleSelected={(option, selected) =>
                        update(draft.uid, {
                          options: selected
                            ? [...new Set([...(draft.options ?? []), option])]
                            : (draft.options ?? []).filter((item) => item !== option),
                        })
                      }
                    />
                  )}

                  <CustomSqlFilterField
                    key={`${draft.type}-${draft.multiple}`}
                    filter={{ ...toCustomSqlFilter(draft), label: 'Standardverdi' }}
                    value={defaultValue}
                    onChange={(value) =>
                      update(draft.uid, {
                        default: value ? (draft.multiple ? splitMultipleValues(value) : [value]) : [],
                      })
                    }
                    websiteIds={[]}
                    dateRange={{ from: undefined, to: undefined }}
                  />

                  <fieldset className="flex flex-col gap-2">
                    <legend className="font-semibold text-sm mb-1">Koblet til</legend>
                    {suggestions.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        <BodyShort size="small">
                          {suggestions.length === 1 ? '1 forslag' : `${suggestions.length} forslag`} med samme navn
                          eller kolonne.
                        </BodyShort>
                        <Button
                          type="button"
                          size="xsmall"
                          variant="secondary"
                          onClick={() => suggestions.forEach((candidate) => toggleTarget(draft.uid, candidate, true))}
                        >
                          Koble til forslagene
                        </Button>
                      </div>
                    )}
                    {candidatesByGraph.map((group) => (
                      <div key={group[0].graphId}>
                        <BodyShort size="small" weight="semibold">
                          {group[0].graphName}{' '}
                          <span className="font-normal text-[var(--ax-text-subtle)]">({group[0].categoryName})</span>
                        </BodyShort>
                        {group.map((candidate) => {
                          const takenBy = drafts.find(
                            (other) =>
                              other.uid !== draft.uid &&
                              other.targets.some((target) => targetKey(target) === targetKey(candidate)),
                          )
                          const suggested = suggestions.some((item) => targetKey(item) === targetKey(candidate))
                          return (
                            <Checkbox
                              key={targetKey(candidate)}
                              size="small"
                              checked={draft.targets.some((target) => targetKey(target) === targetKey(candidate))}
                              disabled={Boolean(takenBy)}
                              onChange={(event) => toggleTarget(draft.uid, candidate, event.target.checked)}
                            >
                              <span className="inline-flex flex-wrap items-center gap-2">
                                <code>{`{{${candidate.variable}}}`}</code>
                                {group.some((other) => other.queryId !== candidate.queryId) && (
                                  <span className="text-[var(--ax-text-subtle)]">{candidate.queryName}</span>
                                )}
                                {suggested && (
                                  <Tag size="xsmall" variant="info">
                                    Forslag
                                  </Tag>
                                )}
                                {takenBy && (
                                  <span className="text-[var(--ax-text-subtle)]">styres av «{takenBy.label}»</span>
                                )}
                              </span>
                            </Checkbox>
                          )
                        })}
                      </div>
                    ))}
                    {broken.length > 0 && (
                      <Alert variant="warning" size="small">
                        <BodyShort size="small" spacing>
                          Disse koblingene peker på variabler som ikke finnes lenger:
                        </BodyShort>
                        <ul className="list-disc pl-5">
                          {broken.map((target) => (
                            <li key={targetKey(target)}>
                              <code>{`{{${target.variable}}}`}</code> i spørring {target.queryId}{' '}
                              <Button
                                type="button"
                                size="xsmall"
                                variant="tertiary"
                                onClick={() =>
                                  update(draft.uid, {
                                    targets: draft.targets.filter((item) => targetKey(item) !== targetKey(target)),
                                  })
                                }
                              >
                                Fjern
                              </Button>
                            </li>
                          ))}
                        </ul>
                      </Alert>
                    )}
                  </fieldset>

                  <div>
                    <Button
                      type="button"
                      size="xsmall"
                      variant="tertiary"
                      icon={<TrashIcon aria-hidden />}
                      onClick={() => setDrafts((previous) => previous.filter((item) => item.uid !== draft.uid))}
                    >
                      Slett filter
                    </Button>
                  </div>
                </section>
              )
            })}

            <div>
              <Button
                type="button"
                size="small"
                variant="secondary"
                icon={<PlusIcon aria-hidden />}
                onClick={addFilter}
              >
                Legg til filter
              </Button>
            </div>
          </div>
        )}

        {saveError && (
          <Alert variant="error" size="small" className="mt-4">
            {saveError}
          </Alert>
        )}
      </Modal.Body>
      <Modal.Footer>
        <Button type="button" onClick={() => void save()} loading={saving} disabled={!queries}>
          Lagre
        </Button>
        <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>
          Avbryt
        </Button>
      </Modal.Footer>
    </Modal>
  )
}
