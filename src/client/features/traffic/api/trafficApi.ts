import type { SeriesResponse, BreakdownResponse, PageMetricsResponse, ExternalReferrerResponse } from '../model/types'
import type { Sidegroup } from '../../sidegroups/model/types.ts'
import { buildSidegroupQueryParams } from '../../../shared/lib/sidegroupQueryParams.ts'

type CountByParams = {
  countByParams: string
  countBySwitchAtParam: string
}

export const buildSeriesUrl = (
  websiteId: string,
  rangeStartDate: Date,
  rangeEndDate: Date,
  pathOperator: string,
  metricType: string,
  interval: string,
  normalizedPath: string,
  countByQueryParams: CountByParams,
  sidegroup?: Sidegroup | null,
): string => {
  let url = `/api/bigquery/websites/${websiteId}/traffic-series?startAt=${rangeStartDate.getTime()}&endAt=${rangeEndDate.getTime()}&pathOperator=${pathOperator}&metricType=${metricType}&interval=${interval}${countByQueryParams.countByParams}${countByQueryParams.countBySwitchAtParam}`
  if (sidegroup) {
    url += buildSidegroupQueryParams(sidegroup)
  } else if (normalizedPath) {
    url += `&urlPath=${encodeURIComponent(normalizedPath)}`
  }
  return url
}

export const fetchTrafficSeries = async (url: string, signal?: AbortSignal): Promise<SeriesResponse> => {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error('Kunne ikke hente trafikkdata')
  return response.json()
}

export const fetchPreviousTrafficSeries = async (url: string, signal?: AbortSignal): Promise<SeriesResponse> => {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error('Kunne ikke hente sammenligningsdata')
  return response.json()
}

export const fetchTrafficBreakdown = async (
  websiteId: string,
  startDate: Date,
  endDate: Date,
  normalizedPath: string,
  pathOperator: string,
  metricType: string,
  countByParams: CountByParams,
  sidegroup?: Sidegroup | null,
): Promise<BreakdownResponse> => {
  const pathParams = sidegroup
    ? buildSidegroupQueryParams(sidegroup)
    : normalizedPath
      ? `&urlPath=${encodeURIComponent(normalizedPath)}`
      : ''
  const breakdownUrl = `/api/bigquery/websites/${websiteId}/traffic-breakdown?startAt=${startDate.getTime()}&endAt=${endDate.getTime()}&limit=1000${pathParams}&pathOperator=${pathOperator}&metricType=${metricType}${countByParams.countByParams}${countByParams.countBySwitchAtParam}`

  const response = await fetch(breakdownUrl)
  if (!response.ok) throw new Error('Kunne ikke hente trafikkdetaljer')
  return response.json()
}

export const fetchPageMetrics = async (
  websiteId: string,
  startDate: Date,
  endDate: Date,
  normalizedPath: string | string[],
  pathOperator: string,
  metricType: string,
  countByParams: CountByParams,
  options: { unlimited?: boolean; eventNames?: string[]; sidegroup?: Sidegroup | null } = {},
): Promise<PageMetricsResponse> => {
  const pathParams = options.sidegroup
    ? buildSidegroupQueryParams(options.sidegroup)
    : Array.isArray(normalizedPath)
      ? normalizedPath.map((path) => `&urlPaths=${encodeURIComponent(path)}`).join('')
      : normalizedPath
        ? `&urlPath=${encodeURIComponent(normalizedPath)}`
        : ''
  const limitParam = options.unlimited ? '&unlimited=true' : '&limit=1000'
  const eventParams = options.eventNames?.map((name) => `&eventName=${encodeURIComponent(name)}`).join('') ?? ''
  const metricsUrl = `/api/bigquery/websites/${websiteId}/page-metrics?startAt=${startDate.getTime()}&endAt=${endDate.getTime()}${limitParam}${pathParams}${eventParams}&pathOperator=${pathOperator}&metricType=${metricType}${countByParams.countByParams}${countByParams.countBySwitchAtParam}`

  const response = await fetch(metricsUrl)
  if (!response.ok) throw new Error('Kunne ikke hente sidemetrikker')
  return response.json()
}

export const fetchExternalReferrers = async (
  websiteId: string,
  startDate: Date,
  endDate: Date,
  normalizedPath: string,
  pathOperator: string,
  metricType: string,
  countByParams: CountByParams,
  sidegroup?: Sidegroup | null,
): Promise<ExternalReferrerResponse> => {
  const pathParams = sidegroup
    ? buildSidegroupQueryParams(sidegroup)
    : normalizedPath
      ? `&urlPath=${encodeURIComponent(normalizedPath)}`
      : ''
  const url = `/api/bigquery/websites/${websiteId}/marketing-stats?startAt=${startDate.getTime()}&endAt=${endDate.getTime()}&limit=100${pathParams}&pathOperator=${pathOperator}&metricType=${metricType}${countByParams.countByParams}${countByParams.countBySwitchAtParam}`

  const response = await fetch(url)
  if (!response.ok) throw new Error('Kunne ikke hente eksterne trafikkilder')
  return response.json()
}

type MarketingStatsResponse = {
  data?: Record<string, { name: string; count: number }[]>
  queryStats?: { totalBytesProcessedGB?: number; estimatedCostUSD?: number }
}

export const fetchMarketingStats = async (
  websiteId: string,
  startDate: Date,
  endDate: Date,
  normalizedPath: string,
  pathOperator: string,
  metricType: string,
  countByParams: string,
  countBySwitchAtParam: string,
): Promise<MarketingStatsResponse> => {
  const url = `/api/bigquery/websites/${websiteId}/marketing-stats?startAt=${startDate.getTime()}&endAt=${endDate.getTime()}&limit=100${normalizedPath ? `&urlPath=${encodeURIComponent(normalizedPath)}` : ''}&pathOperator=${pathOperator}&metricType=${metricType}${countByParams}${countBySwitchAtParam}`

  const response = await fetch(url)
  if (!response.ok) throw new Error('Kunne ikke hente markedsdata')
  return response.json() as Promise<MarketingStatsResponse>
}
