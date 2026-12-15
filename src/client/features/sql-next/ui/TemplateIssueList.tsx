import { Button } from '@navikt/ds-react'
import type { TemplateIssue } from '../../sql/utils/metabaseTemplate'

interface Props {
  issues: TemplateIssue[]
  onApplyFix: (sql: string) => void
}

/** Template problems as a list, each with its one-click fix when there is one. */
export default function TemplateIssueList({ issues, onApplyFix }: Props) {
  const unique = issues.filter((issue, index) => issues.findIndex((other) => other.message === issue.message) === index)
  return (
    <ul className="list-disc pl-4 flex flex-col gap-2">
      {unique.map(({ message, fix }) => (
        <li key={message}>
          {message}
          {fix && (
            <Button
              type="button"
              size="xsmall"
              variant="secondary"
              className="ml-2 align-middle"
              onClick={() => onApplyFix(fix.sql)}
            >
              {fix.label}
            </Button>
          )}
        </li>
      ))}
    </ul>
  )
}
