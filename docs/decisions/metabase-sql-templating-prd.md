# PRD: Metabase SQL templating compatibility (2026-12-15)

Reference: Metabase docs v65 — SQL parameters, basic variables, field filters, optional variables, time grouping, table variables, snippets, referencing saved questions.

## Problem Statement

Analysts write queries in Metabase and expect to paste them into Innblikk (SQL editor and dashboard charts) and have them "just work". Today they often don't:

- Only a hardcoded set of variable names gets special treatment (`created_at`, `url_sti`/`url_path`, `website_id`, `nettside`), and only in exact spellings (e.g. `[[AND {{created_at}}]]` works, `[[ AND {{ created_at }} ]]` or `WHERE {{created_at}}` does not).
- Any other variable becomes a plain text box. A Metabase field filter like `WHERE {{status}}` becomes `WHERE 'value'` — invalid SQL.
- Number vs text is guessed from the typed value (`007` becomes `7`).
- Multi-value (`IN ({{x}})`), date/boolean widgets, time grouping and table variables are unsupported.
- `{{snippet: …}}` and `{{#123}}` are passed through to BigQuery and fail with a cryptic syntax error.
- A query that uses one of the special names for its own purpose is silently hijacked.

Root cause: in Metabase the SQL text only holds the _shape_ of a variable. Its _type_ and _column mapping_ live in Metabase's own database, so they are lost on copy. Innblikk compensates by guessing from names.

## Solution

1. **Detect every Metabase template construct reliably** with one tokenizer (`{{name}}`, `[[ … ]]`, `[[ {{x}} --]] default`, any whitespace, ignoring comments and string literals).
2. **Classify the shape** of each variable from where it appears (field-filter position, comparison, `IN (…)`, `SELECT … GROUP BY`, `FROM/JOIN`). Shape is shown as a suggestion, never silently trusted.
3. **The user confirms type and mapping** per variable in a sidebar, mirroring Metabase's sidebar. Nothing is guessed at execution time.
4. **Configuration is stored in the SQL** as `-- @filter` comment directives (extending the existing format), so it travels with the SQL through URL, share links, saved charts and copy/paste. BigQuery ignores comments; pasting back into Metabase is harmless.
5. **Known columns become autofill suggestions, not rules.** If a field filter is mapped (or likely mappable) to a known Umami column — `created_at`, `url_path`, `website_id` — Innblikk suggests the matching preset (period picker, URL path picker, website). The variable _name_ alone never triggers behaviour.
6. **Metabase-only references get a clear message.** `{{snippet: …}}`, `{{#123-…}}` and single-brace `{thing}` that looks like a mistyped variable are detected and explained, with a fix suggestion where possible (`{thing}` → `{{thing}}`). These are rare (est. <1 % of queries) — detection only, no resolution.

### Directive format

- One `-- @filter <name> {json}` line per variable. Keys: `label`, `options`, `source` (existing) plus `type` and `column` (new), and `multiple` for multi-value.
- **Read anywhere** in the SQL (backwards-compatible with hand-written queries).
- **Written as a preamble** at the top of the SQL when the UI creates/updates config, grouped together.
- Validation errors (shown, never guessed around): duplicate directive for the same name, directive for a variable not present in the query, unknown keys/types, invalid JSON.

### Variable kinds (v1)

| Kind                                   | Shape in SQL                            | Needs from user         | Rendering                                                                   |
| -------------------------------------- | --------------------------------------- | ----------------------- | --------------------------------------------------------------------------- |
| Text / Number / Date / Boolean (basic) | `col = {{x}}`, `{{x}}` in an expression | type                    | literal, quoted per type (no value-based guessing)                          |
| Multi-value basic                      | `col IN ({{x}})`                        | type + `multiple`       | comma-separated quoted list                                                 |
| Field filter                           | `WHERE {{x}}` / `[[AND {{x}}]]`         | column (+ derived type) | generated predicate (`=`, `IN`, `BETWEEN`, `LIKE` for url_path starts-with) |
| Optional clause                        | `[[ … ]]`                               | —                       | dropped when any variable inside lacks a value                              |
| Optional with default                  | `col = [[ {{x}} --]] DEFAULT`           | —                       | unchanged semantics, any whitespace, any variable                           |

## User Stories

1. As an analyst, I want to paste a Metabase query into Innblikk and see every variable detected, so that I know what needs a value.
2. As an analyst, I want variables written with any spacing (`{{x}}`, `{{ x }}`) to be detected, so that formatting differences don't break queries.
3. As an analyst, I want `[[ … ]]` optional clauses to behave exactly like Metabase, so that queries without values still run.
4. As an analyst, I want `[[ {{x}} --]] default` defaults to work for any variable, so that Metabase default tricks keep working.
5. As an analyst, I want Innblikk to suggest a variable's kind from its position in the SQL, so that setup is fast.
6. As an analyst, I want to confirm or change the suggested kind, so that Innblikk never runs on a wrong guess.
7. As an analyst, I want to set a basic variable's type (text, number, date, boolean), so that values are quoted correctly.
8. As an analyst, I want an ID like `007` entered in a text variable to stay `'007'`, so that results are correct.
9. As an analyst, I want a date variable to show a date picker, so that I don't type dates by hand.
10. As an analyst, I want a boolean variable to show a yes/no choice, so that I can't enter invalid values.
11. As an analyst, I want to mark a variable as multi-value, so that `IN ({{x}})` gets a proper list.
12. As an analyst, I want field filters (`WHERE {{x}}`) mapped to a column, so that Innblikk generates the right predicate.
13. As an analyst, I want a field filter mapped to `created_at` to be driven by the page's period picker, so that it behaves like today's date filter.
14. As an analyst, I want a field filter mapped to `url_path` to use the URL-path picker (equals / starts-with), so that it behaves like today's `url_sti`.
15. As an analyst, I want a field filter mapped to `website_id` to follow the selected website(s), so that I don't set it twice.
16. As an analyst, I want Innblikk to suggest those mappings when the column exists in my query's tables, so that common cases are one click.
17. As an analyst, I want a variable that happens to be named `created_at` but used as plain text not to be hijacked, so that my query does what I wrote.
18. As an analyst, I want existing queries using `[[AND {{created_at}}]]`, `[[ {{url_sti}} --]] '/'`, `{{website_id}}` and `{{nettside}}` to keep working unchanged, so that saved dashboards don't break.
19. As an analyst, I want my variable configuration saved inside the SQL, so that sharing a link or copying SQL keeps it.
20. As an analyst, I want config directives collected at the top of the SQL when the UI writes them, so that they're easy to find and edit.
21. As an analyst, I want hand-written directives anywhere in the SQL to still be read, so that my own layout isn't rejected.
22. As an analyst, I want a clear error for duplicate or orphaned directives, so that I can fix config mistakes.
23. As an analyst, I want a clear message when my query contains `{{snippet: …}}`, so that I know to paste the snippet's SQL in.
24. As an analyst, I want a clear message when my query contains `{{#123}}`, so that I know to inline the saved question's SQL.
25. As an analyst, I want a fix suggestion when I write `{thing}` instead of `{{thing}}`, so that typos are easy to correct.
26. As an analyst, I want the SQL formatter and validator to keep working with all template constructs, so that formatting never corrupts placeholders.
27. As an analyst, I want required (non-optional) unset variables to block execution with a message naming them, so that I don't run half-filled queries.
28. As a dashboard author, I want chart queries to use the same variable engine as the SQL editor, so that behaviour is identical in both places.
29. As a dashboard author, I want "copy for Metabase" to output SQL that Metabase accepts, so that round-tripping works.
30. As a maintainer, I want one tokenizer instead of scattered regexes, so that new syntax is added in one place.

## Implementation Decisions

- **Template tokenizer (new deep module).** Input: SQL string. Output: ordered list of tokens/nodes — literal SQL, comment, string literal, variable reference (name, raw text), optional block (children, trailing-default form), Metabase reference (snippet / card id), suspicious single-brace. Pure, synchronous, no BigQuery knowledge. Replaces regex detection in the old editor hook, the custom-filter helpers and the placeholder sanitizer.
- **Shape classifier.** Given tokens (and optionally the BigQuery AST from the existing `node-sql-parser` use in sql-next), returns per-variable suggested kind: field-filter position, comparison, `IN` list, select+group-by, table position, unknown.
- **Directive module (extends existing `@filter` parsing).** Parse anywhere, validate, and serialize as a top preamble. Adds `type`, `column`, `multiple`.
- **Renderer (new deep module).** Input: tokens + resolved variable configs + values + filter context (website(s), period, url path). Output: executable SQL or a list of blocking errors. Owns quoting per declared type, multi-value lists, field-filter predicate generation, optional-block removal, default-comment handling. Variables without a declared `type` keep the old number-vs-text behaviour so existing queries render unchanged; declaring a type turns the guess off.
- **Column presets.** `created_at` → period, `url_path` → URL path picker, `website_id` → selected website(s). Applied only when the user opts in with `"linked": true` (a switch in the Variables panel), never by variable name or column alone. Unlinked, such a variable is an ordinary field filter with its own input.
- **Legacy compatibility layer.** Existing queries without directives that use the legacy names in their legacy positions are treated as if they had the corresponding preset directive, so saved charts and templates keep working. New/unsuggested names get no implicit behaviour.
- **sql-next automatic filters** keep their existing behaviour (auto website/period injection) and consume the new tokenizer instead of `sanitizePlaceholders`.
- **Unsupported references** (`{{snippet: …}}`, `{{#…}}`) surface through the existing SQL editor suggestion/fix UI, blocking execution with a Norwegian message.

## Testing Decisions

- Test external behaviour only: SQL in → tokens / suggestions / rendered SQL / errors out.
- Tokenizer, classifier, directive module and renderer get thorough unit tests, including a corpus of real Metabase queries (from the traffic dashboard templates and analyst-provided samples) as golden tests.
- Regression tests: every currently supported legacy pattern renders identically to today.
- Prior art: `customSqlFilters.test.ts`, `sql-next/model/sqlFilters.test.ts`, `automaticFilters.test.ts`, `CustomSqlFilterField.test.tsx`.

## Out of Scope

- Resolving `{{snippet: …}}` or `{{#123}}` (via Metabase API or an Innblikk snippet library). Detection + message only.
- Time grouping parameters (`{{grp}}` in SELECT/GROUP BY) — detected and flagged as unsupported in v1.
- Table variables (`FROM {{tbl}}`) — detected and flagged as unsupported in v1.
- Metabase-style `?var=value` URL params.
- Importing variable config from the Metabase API.

## Further Notes

- Metabase uses `--` for the default-value trick; BigQuery accepts `--`, so no dialect handling is needed.
- Metabase does not support nested `[[ ]]`; neither will we (error on nesting).
- Module split confirmed (tokenizer, classifier, directive module, renderer + legacy layer). Tests required for all four; no UI component tests in scope.
