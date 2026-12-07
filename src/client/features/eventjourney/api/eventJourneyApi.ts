import type { EventJourneyResponse } from '../model/types'
import { rewriteRawUmamiTablesToViews } from '../../../shared/lib/runtimeConfig'

export interface FetchEventJourneysParams {
  websiteId: string
  urlPath: string
  startDate: string
  endDate: string
  minEvents?: number
}

export const fetchEventJourneys = async (params: FetchEventJourneysParams): Promise<EventJourneyResponse> => {
  const response = await fetch('/api/bigquery/event-journeys', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      websiteId: params.websiteId,
      urlPath: params.urlPath,
      startDate: params.startDate,
      endDate: params.endDate,
      minEvents: params.minEvents ?? 1,
    }),
  })

  if (!response.ok) {
    throw new Error('Failed to fetch event journeys')
  }

  const result = (await response.json()) as EventJourneyResponse
  const normalizeGeneratedSql = (sql: string): string => rewriteRawUmamiTablesToViews(sql)

  return result.generatedSql ? { ...result, generatedSql: normalizeGeneratedSql(result.generatedSql) } : result
}
