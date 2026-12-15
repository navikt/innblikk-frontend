# PRD: Dashboard variables linked to chart queries

Status: draft · Related: `metabase-sql-templating-prd.md`

## Problem

Chart variables (`{{x}}` + `-- @filter`) render as inputs on each dashboard widget. Values live in widget React state only: not in the URL, not persisted, lost on reload. Built-in dashboard filters (website, period, URL path) live only in the URL (+ localStorage for paths). A dashboard has no stored filter config (`DashboardDto` = id, projectId, name, description).

## Decisions

| Topic                     | Decision                                                                                                                |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Where links live          | Backend dashboard config (new JSON column on dashboard). SQL stays reusable.                                            |
| Values                    | Editor-set defaults saved on the dashboard; runtime selections in the URL (shareable).                                  |
| Linking                   | Edit mode: add dashboard filter, map chart variables to it. Same name/column auto-suggested, user confirms.             |
| Linked variable on widget | Hidden; small indicator (tag/icon + tooltip naming the dashboard filter).                                               |
| Built-ins                 | Website, period, URL path become built-in dashboard filters in the same model. `linked:true` field filters map to them. |
| Unlinked variables        | Stay on the widget as today.                                                                                            |

## Data model (backend)

Tables `dashboard_filters` and `dashboard_filter_targets` (innblikk-backend, migration `V1.17.0`). Targets reference `queries(id)` with `ON DELETE CASCADE`; the backend checks that target queries belong to the dashboard. Exposed as a list on `DashboardDto` and the update endpoint.

```ts
type DashboardFilter = {
  id: string // stable, used as URL key: f_<id>
  label: string
  kind: 'website' | 'period' | 'url_path' | 'variable'
  type?: 'text' | 'number' | 'date' | 'select'
  multiple?: boolean
  options?: string[]
  default?: string[]
  targets: { queryId: number; variable: string; graphId?: number /* read-only */ }[]
}
```

Built-in filters exist implicitly if absent (no filters = today's behaviour).

## Runtime

```mermaid
flowchart LR
  URL[URL params] --> Resolve
  Defaults[dashboard.filters defaults] --> Resolve
  Resolve[resolved values] --> W1[Widget A]
  Resolve --> W2[Widget B]
  W1 -->|unlinked vars| Local[widget inputs]
```

- Value precedence: URL → dashboard default → empty.
- Widget receives `linkedVariables: Record<variable, { value, filterLabel }>`; linked names are removed from its own input list; indicator shown.
- Target removed from SQL → link shown as broken in edit mode, ignored at runtime.

## Phases

1. ✅ Backend: tables + DTO/endpoint for `filters`. Tests.
2. ✅ Frontend: types, read config, resolve values (URL/defaults), pass into widgets, hide linked inputs + indicator.
3. ✅ Edit mode UI ("Dashboardfiltre"): add/edit/remove filters, suggested targets, defaults, broken links.
4. Later: linking variables to the built-in website/period/URL path filters (today those still work via `"linked": true` field filters), type-mismatch warnings, unlinked widget values in the URL, canvas/share views.

## Settled

- Filters are dashboard-wide (can target charts on any tab).
- Canvas/share views keep current behaviour for now.

## Open questions

- Who may edit dashboard filters — assumed same permission as editing the dashboard.
