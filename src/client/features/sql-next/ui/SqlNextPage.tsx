import { useEffect, useRef, useState } from 'react'
import { Alert, BodyShort, Button, Heading, Link, Modal, ReadMore, TextField } from '@navikt/ds-react'
import { SnippetBlock } from '../../settings/ui/SnippetBlock'
import { CogIcon } from '@navikt/aksel-icons'
import { PageHeader } from '../../../shared/ui/theme/PageHeader/PageHeader.tsx'
import { AppBlock } from '../../../shared/ui/theme/AppBlock/AppBlock.tsx'
import { WebsiteSelect } from '../../../shared/ui/WebsiteSelect.tsx'
import PeriodPicker from '../../analysis/ui/PeriodPicker.tsx'
import { getGcpProjectId } from '../../sql/utils/formatters'
import QueryErrorDisplay from '../../sql/ui/QueryErrorDisplay'
import SqlResultsSection from '../../sql/ui/SqlResultsSection'
import { MORE_ROWS, useSqlNextEditor } from '../hooks/useSqlNextEditor'
import type { MonacoEditorInstance } from '../model/types'
import ErDiagramAccordion from './ErDiagramAccordion.tsx'
import SqlVariablesPanel from './SqlVariablesPanel'
import TemplateIssueList from './TemplateIssueList'
import { addSelectAll } from '../model/sqlCode'
import { getLinkedFieldFilters, getSqlTemplateIssueDetails } from '../../sql/utils/customSqlFilters'
import SqlBuilderPanel from './SqlBuilderPanel'
import JoinQueryDialog, { type JoinTableId } from './JoinQueryDialog'
import GroupQueryDialog from './GroupQueryDialog'
import FilterQueryDialog from './FilterQueryDialog'
import { getSqlQuoteFix } from '../model/sqlQuoteFix'
import { getSqlCommaFix } from '../model/sqlCommaFix'
import { getSqlClauseOrderFix } from '../model/sqlClauseOrderFix'
import { getSqlJoinHint, getSqlJoinSuggestion } from '../model/sqlJoins'
import { getGroupBySimplification } from '../model/groupBySimplification'
import CustomSqlFilterField from './CustomSqlFilterField'

const JOIN_HINT_DELAY_MS = 1000

const VARIABLE_GUIDE_SQL = `-- @filter dato {"column":"e.created_at","linked":true}
-- @filter enhet {"label":"Enhet","options":["mobile","desktop"]}
-- @filter sok {"label":"Søk i sti"}
SELECT COUNT(*)
FROM \`umami_views.event\` e
WHERE {{dato}}
  [[AND device = {{enhet}}]]
  [[AND url_path LIKE CONCAT('%', {{sok}}, '%')]]`

export default function SqlNextPage() {
  const projectId = getGcpProjectId()
  const editorInstanceRef = useRef<MonacoEditorInstance | null>(null)
  const [joinTableId, setJoinTableId] = useState<JoinTableId | null>(null)
  const [showGroupDialog, setShowGroupDialog] = useState(false)
  const [showFilterDialog, setShowFilterDialog] = useState(false)

  const {
    query,
    result,
    estimate,
    dryRunError,
    loading,
    estimating,
    error,
    validateError,
    incompleteQueryMessage,
    isSelectEmpty,
    shareSuccess,
    lastProcessedSql,
    copiedMetabase,
    hasAttemptedFetch,
    oldTableWarning,
    websiteId,
    websiteIds,
    availableWebsites,
    period,
    dateRange,
    urlPath,
    selectedWebsite,
    customVariables,
    customFilters,
    filterInputMessage,
    customVariableValues,
    hasUrlPathFilter,
    hasWebsiteIdPlaceholder,
    hasNettsidePlaceholder,
    hasPeriodPlaceholder,
    explicitLimit,
    isResultLimited,
    canLoadMoreRows,
    loadMoreRows,
    isSelectStarOnBigTable,
    isMissingPartitionFilter,
    isHighCost,
    groupByField,
    showConfirmModal,
    pendingQueryEstimate,

    setUrlPath,
    handleCustomVariableChange,
    handleCustomFilterConfigChange,
    handleFixSingleBraces,
    handleQueryChange,
    handleEditorChange,
    settledQuery,
    externalRevision,
    missingDirectives,
    restoreRemovedDirectives,
    dismissRemovedDirectives,
    handleWebsiteIdsChange,
    handleUpgradeTables,
    handleAddDateFilter,
    handleAddGroupBy,
    handleAddWebsiteFilter,
    handleCopyMetabase,
    getExportQuery,
    handlePeriodChange,
    handleStartDateChange,
    handleEndDateChange,
    handleConfirmQuery,
    handleCancelQuery,
    executeQuery,
    validateSQL,
    formatSQL,
    shareQuery,

    prepareLineChartData,
    prepareBarChartData,
    preparePieChartData,
  } = useSqlNextEditor()

  const queryError = filterInputMessage ? null : (error ?? dryRunError)
  const showWebsiteFilter = hasWebsiteIdPlaceholder || hasNettsidePlaceholder
  const templateIssueDetails = getSqlTemplateIssueDetails(settledQuery)
  const templateIssues = templateIssueDetails.map((issue) => issue.message)
  const blockingIssues = [
    ...templateIssueDetails,
    ...customFilters.flatMap((filter) => (filter.error ? [{ message: filter.error }] : [])),
  ]
  const linkedFilterCount = getLinkedFieldFilters(settledQuery).length
  const needsVariableSetup = templateIssues.length > 0 || customFilters.some((filter) => filter.error)
  const [variablesOpen, setVariablesOpen] = useState(false)
  const hasVariableSetup = customFilters.length > 0 || templateIssues.length > 0 || linkedFilterCount > 0
  const showFilterBar =
    showWebsiteFilter ||
    hasPeriodPlaceholder ||
    hasUrlPathFilter ||
    customVariables.length > 0 ||
    templateIssues.length > 0 ||
    linkedFilterCount > 0
  const groupBySimplification =
    estimate && !queryError && !loading && !estimating ? getGroupBySimplification(query) : null
  const commaFix = queryError ? getSqlCommaFix(query) : null
  const clauseOrderFix = queryError ? getSqlClauseOrderFix(query) : null
  const quoteFix = queryError ? getSqlQuoteFix(query) : null
  const joinSuggestion = queryError ? getSqlJoinSuggestion(query, queryError, projectId) : null
  const [joinHintQuery, setJoinHintQuery] = useState(query)
  useEffect(() => {
    const timer = window.setTimeout(() => setJoinHintQuery(query), JOIN_HINT_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [query])
  const joinHint = getSqlJoinHint(joinHintQuery, projectId)
  const showJoinHint = Boolean(joinHint) && !queryError
  const applyJoinHint = () => {
    const current = getSqlJoinHint(query, projectId)
    if (!current) return
    handleQueryChange(current.sql)
    setJoinHintQuery(current.sql)
  }

  const handleInsertSnippet = (code: string) => {
    const ed = editorInstanceRef.current
    if (ed) {
      const selection = ed.getSelection()
      if (selection) {
        ed.executeEdits('sql-next-insert', [
          {
            range: selection,
            text: code,
            forceMoveMarkers: true,
          },
        ])
        ed.focus()
        return
      }
    }
    handleQueryChange(query ? `${query.trimEnd()}\n${code}` : code)
  }

  return (
    <>
      <PageHeader
        title="SQL-bygger"
        description="Kjør SQL-spørringer mot Innblikk datasettet i BigQuery."
        beta
        compactGutters
      />

      <AppBlock className="pb-12" gutters="compact">
        <div className="flex flex-col gap-4">
          {showFilterBar && (
            <div className="rounded-lg border border-[var(--ax-border-neutral-subtle)] bg-[var(--ax-bg-default)] p-3.5">
              <div className="flex flex-wrap items-start gap-4">
                {showWebsiteFilter && (
                  <div className="w-full sm:w-auto sm:grow-[3] sm:basis-80 sm:max-w-2xl min-w-0">
                    <WebsiteSelect
                      websites={availableWebsites}
                      selectedId={websiteIds[0] ?? null}
                      onSelect={(id) => handleWebsiteIdsChange(id ? [id] : [])}
                      selectedIds={websiteIds}
                      onSelectMultiple={handleWebsiteIdsChange}
                      label="Nettsider eller apper"
                      fullWidth
                      size="small"
                    />
                  </div>
                )}

                {hasPeriodPlaceholder && (
                  <div className="w-full sm:w-auto sm:grow sm:basis-60 sm:max-w-sm min-w-0">
                    <PeriodPicker
                      period={period}
                      onPeriodChange={handlePeriodChange}
                      startDate={dateRange.from}
                      onStartDateChange={handleStartDateChange}
                      endDate={dateRange.to}
                      onEndDateChange={handleEndDateChange}
                    />
                  </div>
                )}

                {hasUrlPathFilter && (
                  <div className="w-full sm:w-auto sm:grow sm:basis-56 sm:max-w-sm min-w-0">
                    <TextField
                      label="Sidesti (URL)"
                      size="small"
                      value={urlPath}
                      onChange={(e) => setUrlPath(e.target.value)}
                    />
                  </div>
                )}

                {customFilters.map((filter) => (
                  <CustomSqlFilterField
                    key={filter.name}
                    filter={filter}
                    value={customVariableValues[filter.name] || ''}
                    onChange={(value) => handleCustomVariableChange(filter.name, value)}
                    setupInPanel
                    websiteIds={websiteIds}
                    dateRange={dateRange}
                  />
                ))}
              </div>
              {hasVariableSetup && (
                <Button
                  type="button"
                  size="small"
                  variant={needsVariableSetup ? 'primary' : 'tertiary'}
                  icon={<CogIcon aria-hidden />}
                  className="mt-3"
                  onClick={() => setVariablesOpen(true)}
                >
                  {needsVariableSetup ? 'Sett opp variabler' : 'Variabler'}
                </Button>
              )}
            </div>
          )}

          <Modal
            open={variablesOpen}
            onClose={() => setVariablesOpen(false)}
            header={{ heading: 'Variabler' }}
            width="1440px"
          >
            <Modal.Body>
              <div className="grid gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] items-start">
                <section aria-labelledby="sql-variables-heading" className="min-w-0">
                  <Heading id="sql-variables-heading" level="2" size="small" spacing>
                    Variabler i spørringen
                  </Heading>
                  <SqlVariablesPanel
                    projectId={projectId}
                    query={query}
                    filters={customFilters}
                    onConfigChange={handleCustomFilterConfigChange}
                    onFixSingleBraces={handleFixSingleBraces}
                    onApplyFix={handleQueryChange}
                  />
                </section>
                <aside
                  aria-labelledby="sql-variables-guide-heading"
                  className="rounded-lg bg-[var(--ax-bg-neutral-soft)] p-4 lg:sticky lg:top-0"
                >
                  <Heading id="sql-variables-guide-heading" level="2" size="xsmall" spacing>
                    Slik bruker du variabler i SQL
                  </Heading>
                  <BodyShort size="small" spacing>
                    Innblikk bruker variabelsyntaksen fra Metabase, så spørringer kan kopieres mellom dem.
                  </BodyShort>
                  <ul className="list-disc pl-5 mb-4 flex flex-col gap-1 text-sm">
                    <li>
                      <code>[[ … ]]</code> gjør variabelen valgfri: står feltet tomt, utelates blokken.
                    </li>
                    <li>
                      Tekst får anførselstegn automatisk – skriv <code>{'{{navn}}'}</code> uten. Inni en tekst, som i
                      LIKE, bruker du <code>CONCAT</code>.
                    </li>
                    <li>
                      Innstillingene lagres som <code>-- @filter</code>-kommentarer i SQL-en og følger med når du deler.
                    </li>
                  </ul>
                  <SnippetBlock language="sql" text={VARIABLE_GUIDE_SQL} wrapLongLines={false} />
                  <BodyShort size="small" className="mt-3">
                    Les mer hos Metabase:{' '}
                    <Link
                      href="https://www.metabase.com/docs/latest/questions/native-editor/basic-sql-parameters"
                      target="_blank"
                    >
                      variabler
                    </Link>
                    ,{' '}
                    <Link
                      href="https://www.metabase.com/docs/latest/questions/native-editor/field-filters"
                      target="_blank"
                    >
                      feltfiltre
                    </Link>{' '}
                    og{' '}
                    <Link
                      href="https://www.metabase.com/docs/latest/questions/native-editor/optional-variables"
                      target="_blank"
                    >
                      valgfrie blokker
                    </Link>{' '}
                    (åpnes i ny fane).
                  </BodyShort>
                </aside>
              </div>
            </Modal.Body>
            <Modal.Footer>
              <Button type="button" onClick={() => setVariablesOpen(false)}>
                Ferdig
              </Button>
            </Modal.Footer>
          </Modal>

          {/* Side-by-side Builder + Results */}
          <div className="flex flex-col gap-4">
            <div className="min-w-0 flex flex-col gap-3">
              {missingDirectives.length > 0 && (
                <Alert variant="warning" size="small">
                  <BodyShort size="small" spacing>
                    Du slettet <code>-- @filter</code>-linjene for{' '}
                    {missingDirectives.map((line) => `{{${/@filter\s+(\w+)/.exec(line)?.[1] ?? ''}}}`).join(', ')}. Der
                    ligger etikett, type og valg for variablene. Vil du legge dem tilbake? Velger du ikke, legges de
                    tilbake når du formaterer eller kjører spørringen.
                  </BodyShort>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="xsmall" variant="secondary" onClick={restoreRemovedDirectives}>
                      Legg tilbake
                    </Button>
                    <Button type="button" size="xsmall" variant="tertiary" onClick={dismissRemovedDirectives}>
                      Nei, slett dem
                    </Button>
                  </div>
                </Alert>
              )}
              <SqlBuilderPanel
                projectId={projectId}
                selectedWebsiteId={selectedWebsite?.id || websiteId}
                selectedWebsiteIds={websiteIds}
                query={query}
                loading={loading}
                estimating={estimating}
                estimate={estimate}
                dryRunError={dryRunError}
                validateError={validateError}
                incompleteQueryMessage={incompleteQueryMessage}
                oldTableWarning={oldTableWarning}
                shareSuccess={shareSuccess}
                explicitLimit={explicitLimit}
                isSelectStarOnBigTable={isSelectStarOnBigTable}
                isMissingPartitionFilter={isMissingPartitionFilter}
                onQueryChange={handleQueryChange}
                onEditorChange={handleEditorChange}
                externalRevision={externalRevision}
                onUpgradeTables={handleUpgradeTables}
                onAddDateFilter={handleAddDateFilter}
                onAddWebsiteFilter={handleAddWebsiteFilter}
                onOpenFilters={() => setShowFilterDialog(true)}
                onShare={shareQuery}
                onExecute={executeQuery}
                onValidate={() => void validateSQL()}
                onFormat={formatSQL}
                onOpenJoin={() => setJoinTableId('session')}
                onOpenGroup={() => setShowGroupDialog(true)}
                editorInstanceRef={editorInstanceRef}
                toolbarExtra={
                  <ErDiagramAccordion
                    projectId={projectId}
                    onOpenJoin={setJoinTableId}
                    onInsertSnippet={handleInsertSnippet}
                  />
                }
              />
            </div>

            <div className="min-w-0 flex flex-col gap-3">
              {isHighCost && (
                <Alert
                  variant={
                    Number(estimate?.totalBytesProcessedGB ?? 0) >= 300
                      ? 'error'
                      : Number(estimate?.totalBytesProcessedGB ?? 0) >= 100
                        ? 'warning'
                        : 'info'
                  }
                  size="small"
                >
                  <Heading level="2" size="xsmall" className="mb-2">
                    Spørringen leser mye data
                  </Heading>
                  <BodyShort>
                    Spørringen leser {Number(estimate?.totalBytesProcessedGB ?? 0).toFixed(2)} GB. Begrens gjerne med
                    nettside og kortere tidsperiode.
                  </BodyShort>
                </Alert>
              )}
              {showJoinHint && joinHint && (
                <Alert variant="info" size="small">
                  <div className="flex flex-col items-start gap-3">
                    <BodyShort>
                      <code>{joinHint.field}</code> finnes i {joinHint.tableTitle}, ikke i {joinHint.sourceTitle}.
                    </BodyShort>
                    {joinHint.warning && <BodyShort size="small">{joinHint.warning}</BodyShort>}
                    <Button size="small" variant="secondary" type="button" onClick={applyJoinHint}>
                      Koble til {joinHint.tableTitle}
                    </Button>
                    <ReadMore header="Vis JOIN-kode" size="small">
                      <pre className="m-0 whitespace-pre-wrap break-words text-xs">{joinHint.joinSql}</pre>
                    </ReadMore>
                  </div>
                </Alert>
              )}
              {groupBySimplification && (
                <Alert variant="info" size="small">
                  <div className="flex flex-col items-start gap-3">
                    <BodyShort>
                      <code>{groupBySimplification.fields.join(', ')}</code> er allerede låst til én verdi i WHERE og
                      kan fjernes fra GROUP BY.
                    </BodyShort>
                    <Button
                      size="small"
                      variant="secondary"
                      type="button"
                      onClick={() => handleQueryChange(groupBySimplification.sql)}
                    >
                      Forenkle GROUP BY
                    </Button>
                  </div>
                </Alert>
              )}
              {isSelectEmpty && (
                <Alert variant="info" size="small">
                  <div className="flex flex-col items-start gap-3">
                    <Heading level="2" size="xsmall">
                      Velg felt
                    </Heading>
                    <BodyShort>
                      SELECT mangler felt. Velg feltene du vil hente, eller bruk * for alle felt. Alle felt kan lese mer
                      data.
                    </BodyShort>
                    <Button
                      size="small"
                      variant="secondary"
                      type="button"
                      onClick={() => handleQueryChange(addSelectAll(query))}
                    >
                      Legg til * (alle felt)
                    </Button>
                  </div>
                </Alert>
              )}
              {filterInputMessage &&
                (blockingIssues.length > 0 ? (
                  <Alert variant="warning">
                    <BodyShort spacing>Rett dette før spørringen kan kjøres:</BodyShort>
                    <TemplateIssueList issues={blockingIssues} onApplyFix={handleQueryChange} />
                    <Button
                      type="button"
                      size="small"
                      variant="secondary"
                      className="mt-3"
                      icon={<CogIcon aria-hidden />}
                      onClick={() => setVariablesOpen(true)}
                    >
                      Sett opp variabler
                    </Button>
                  </Alert>
                ) : (
                  <Alert variant="info">{filterInputMessage}</Alert>
                ))}
              {queryError && (
                <QueryErrorDisplay
                  error={queryError}
                  lastProcessedSql={lastProcessedSql}
                  onAddDateFilter={handleAddDateFilter}
                  groupByField={groupByField}
                  onAddGroupBy={handleAddGroupBy}
                  quoteFixValues={quoteFix?.values}
                  onAddQuotes={quoteFix ? () => handleQueryChange(quoteFix.sql) : undefined}
                  onAddComma={commaFix ? () => handleQueryChange(commaFix) : undefined}
                  onMoveWhere={clauseOrderFix ? () => handleQueryChange(clauseOrderFix) : undefined}
                  joinSuggestion={joinSuggestion}
                  onAddJoin={joinSuggestion ? () => handleQueryChange(joinSuggestion.sql) : undefined}
                />
              )}

              {hasAttemptedFetch && result?.truncated && !queryError && !filterInputMessage && (
                <Alert variant="warning" size="small">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Viser de første {result.data?.length.toLocaleString('nb-NO')}{' '}
                      {result.totalRows
                        ? `av ${result.totalRows.toLocaleString('nb-NO')} rader.`
                        : 'rader. Det kan være flere.'}
                      {canLoadMoreRows
                        ? ' Nedlasting og diagram bruker bare disse.'
                        : ' Legg til filtre eller LIMIT for å begrense resultatet.'}
                    </span>
                    {canLoadMoreRows && (
                      <Button
                        size="xsmall"
                        variant="secondary"
                        type="button"
                        loading={loading}
                        onClick={() => void loadMoreRows()}
                      >
                        Vis flere ({MORE_ROWS.toLocaleString('nb-NO')})
                      </Button>
                    )}
                  </div>
                </Alert>
              )}

              {hasAttemptedFetch && isResultLimited && !queryError && !filterInputMessage && (
                <Alert variant="info" size="small">
                  Resultatet er begrenset av <code>LIMIT {explicitLimit}</code> i SQL-en.
                </Alert>
              )}

              {filterInputMessage ? null : hasAttemptedFetch || queryError ? (
                queryError ? null : (
                  <SqlResultsSection
                    copyableCells
                    showJson={false}
                    showSqlCode={false}
                    tableTitle={`Resultater · ${(result?.data?.length ?? 0).toLocaleString('nb-NO')} rader`}
                    result={result}
                    loading={loading}
                    estimating={estimating}
                    error={error}
                    queryStats={result?.queryStats ?? estimate}
                    query={query}
                    getExportQuery={getExportQuery}
                    lastProcessedSql={lastProcessedSql}
                    websiteId={websiteIds.length === 1 ? websiteIds[0] : undefined}
                    copiedMetabase={copiedMetabase}
                    onExecuteQuery={executeQuery}
                    onCopyMetabase={handleCopyMetabase}
                    prepareLineChartData={prepareLineChartData}
                    prepareBarChartData={prepareBarChartData}
                    preparePieChartData={preparePieChartData}
                  />
                )
              ) : (
                <div className="rounded-lg border border-dashed border-[var(--ax-border-neutral-subtle)] bg-[var(--ax-bg-default)] p-8 text-center flex flex-col items-center justify-center min-h-[340px] gap-2">
                  <Heading level="2" size="small">
                    Resultater vises her
                  </Heading>
                  <BodyShort size="small" className="text-[var(--ax-text-subtle)] max-w-[360px]">
                    Bygg spørringen til venstre og trykk «Vis resultater» for å se tabell eller graf.
                  </BodyShort>
                </div>
              )}
            </div>
          </div>
        </div>
      </AppBlock>

      {showGroupDialog && (
        <GroupQueryDialog
          projectId={projectId}
          query={query}
          websiteIds={websiteIds}
          websites={availableWebsites}
          onWebsiteIdsChange={handleWebsiteIdsChange}
          onApply={handleQueryChange}
          onClose={() => setShowGroupDialog(false)}
        />
      )}

      {showFilterDialog && (
        <FilterQueryDialog
          projectId={projectId}
          query={query}
          onApply={handleQueryChange}
          onClose={() => setShowFilterDialog(false)}
        />
      )}

      {joinTableId && (
        <JoinQueryDialog
          projectId={projectId}
          query={query}
          initialTableId={joinTableId}
          onApply={handleQueryChange}
          onClose={() => setJoinTableId(null)}
        />
      )}

      {/* Confirmation Modal for Large Queries (same safeguard pattern as /grafbygger) */}
      <Modal
        open={showConfirmModal}
        onClose={handleCancelQuery}
        header={{
          heading: 'Bekreft stor spørring',
          closeButton: false,
        }}
      >
        <Modal.Body>
          {pendingQueryEstimate &&
            (() => {
              const gb = Number(pendingQueryEstimate.totalBytesProcessedGB ?? 0)
              const cost = Number(pendingQueryEstimate.estimatedCostUSD ?? NaN) || gb * 0.00625
              let variant: 'info' | 'warning' | 'error' = 'info'
              let message = 'Denne spørringen vil lese en del data.'

              if (gb >= 100) {
                variant = 'error'
                message = 'Dette er en veldig stor spørring!'
              } else if (gb >= 20) {
                variant = 'warning'
                message = 'Dette er en stor spørring.'
              } else if (isSelectStarOnBigTable) {
                variant = 'warning'
                message = 'SELECT * henter alle kolonner fra en stor tabell.'
              }

              return (
                <div className="space-y-4">
                  <Alert variant={variant}>
                    <div className="space-y-2">
                      <p className="font-medium">{message}</p>
                      <p>
                        <strong>Data å prosessere:</strong> {pendingQueryEstimate.totalBytesProcessedGB} GB
                        {cost > 0 && ` • Kostnad: $${cost.toFixed(2)}`}
                      </p>
                      {isSelectStarOnBigTable && (
                        <p className="text-sm">
                          Tips: I BigQuery koster det mer å bruke <code>SELECT *</code> selv med <code>LIMIT</code>.
                          Velg gjerne kun kolonnene du trenger, eller koble på nettside og kortere tidsperiode.
                        </p>
                      )}
                    </div>
                  </Alert>
                  <p>Er du sikker på at du vil kjøre denne spørringen?</p>
                </div>
              )
            })()}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="primary" onClick={() => void handleConfirmQuery()} loading={loading}>
            Ja, kjør spørringen
          </Button>
          <Button variant="secondary" onClick={handleCancelQuery}>
            Avbryt
          </Button>
        </Modal.Footer>
      </Modal>
    </>
  )
}
