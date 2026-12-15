import { useEffect, useRef, useState } from 'react'
import { Alert, BodyShort, Button, Heading, Modal, ReadMore, TextField } from '@navikt/ds-react'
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
  const showFilterBar = showWebsiteFilter || hasPeriodPlaceholder || hasUrlPathFilter || customVariables.length > 0
  const groupBySimplification =
    estimate && !queryError && !loading && !estimating ? getGroupBySimplification(query) : null
  const commaFix = queryError ? getSqlCommaFix(query) : null
  const clauseOrderFix = queryError ? getSqlClauseOrderFix(query) : null
  const quoteFix = queryError ? getSqlQuoteFix(query) : null
  const joinSuggestion = queryError ? getSqlJoinSuggestion(query, queryError, projectId) : null
  const [settledQuery, setSettledQuery] = useState(query)
  useEffect(() => {
    const timer = window.setTimeout(() => setSettledQuery(query), JOIN_HINT_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [query])
  const joinHint = getSqlJoinHint(settledQuery, projectId)
  const showJoinHint = Boolean(joinHint) && !queryError
  const applyJoinHint = () => {
    const current = getSqlJoinHint(query, projectId)
    if (!current) return
    handleQueryChange(current.sql)
    setSettledQuery(current.sql)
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
                  <div className="flex-1 min-w-[260px]">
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
                  <div className="flex-1 min-w-[240px]">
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
                  <div className="min-w-[200px]">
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
                    onConfigChange={(patch) => handleCustomFilterConfigChange(filter.name, patch)}
                    websiteIds={websiteIds}
                    dateRange={dateRange}
                  />
                ))}
              </div>
              {customFilters.length > 0 && (
                <ReadMore header="Tilpass SQL-filtre" size="small" className="mt-3">
                  <BodyShort size="small">
                    Bruk doble hakeparenteser for valgfrie filtre. Når feltet er tomt, utelates hele blokken. Uten
                    hakeparenteser må feltet fylles ut. Hendelsesnavn foreslås fra valgte nettsider og periode. Velg et
                    forslag eller skriv en verdi i nedtrekksfelt.
                  </BodyShort>
                  <pre className="whitespace-pre-wrap text-sm my-2">
                    {'-- @filter event_name {"label":"Hendelse"}\n[[AND event_name = {{event_name}}]]'}
                  </pre>
                  <BodyShort size="small">
                    Etiketter og egne forslag kan angis i en SQL-kommentar. Forslag begrenser ikke hvilke verdier du kan
                    skrive.
                  </BodyShort>
                  <BodyShort size="small" className="mt-2">
                    Metabase-feltfiltre (WHERE {'{{dato}}'}) trenger en kolonne. Kolonnene created_at, url_path og
                    website_id styres av periode, URL-sti og nettside på siden. Type og flere verdier angis også i
                    kommentaren, eller med typevelgeren under feltet.
                  </BodyShort>
                  <pre className="whitespace-pre-wrap text-sm my-2">
                    {
                      '-- @filter dato {"column":"e.created_at"}\n-- @filter enheter {"type":"text","multiple":true}\nWHERE {{dato}} [[AND device IN ({{enheter}})]]'
                    }
                  </pre>
                  <pre className="whitespace-pre-wrap text-sm my-2">
                    {'-- @filter device {"label":"Enhet","options":["mobile","desktop"]}\n[[AND device = {{device}}]]'}
                  </pre>
                </ReadMore>
              )}
            </div>
          )}

          {/* Collapsible ER-diagram and table reference */}
          <ErDiagramAccordion projectId={projectId} onOpenJoin={setJoinTableId} onInsertSnippet={handleInsertSnippet} />

          {/* Side-by-side Builder + Results */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            <div className="xl:col-span-6">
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
              />
            </div>

            <div className="xl:col-span-6 min-w-0 flex flex-col gap-3">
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
                      onClick={() => handleQueryChange(query.replace(/^(\s*SELECT)\b/i, '$1 *'))}
                    >
                      Legg til * (alle felt)
                    </Button>
                  </div>
                </Alert>
              )}
              {filterInputMessage && (
                <Alert variant="info">
                  {filterInputMessage}
                  {handleFixSingleBraces && (
                    <Button
                      type="button"
                      size="small"
                      variant="secondary"
                      className="mt-2 block"
                      onClick={handleFixSingleBraces}
                    >
                      Bytt {'{navn}'} til {'{{navn}}'}
                    </Button>
                  )}
                </Alert>
              )}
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
