import { Button } from '@navikt/ds-react'
import { ReadMore } from '@navikt/ds-react'
import { Events } from '@navikt/analytics-types'
import { trackEvent } from '../../../shared/lib/trackEvent.ts'
import { getUmamiDataset, getUmamiViewsDataset } from '../../../shared/lib/runtimeConfig'

interface AvailableTablesInfoProps {
  projectId: string
}

function TableEntry({ label, tableName }: { label: string; tableName: string }) {
  return (
    <li className="flex flex-col gap-1">
      <span className="font-semibold text-sm mt-2">{label}</span>
      <div className="flex items-center gap-2">
        <span className="font-mono text-xs bg-[var(--ax-bg-neutral-soft)] px-2 py-1 rounded border border-[var(--ax-border-neutral-subtle)]">
          {tableName}
        </span>
        <Button
          size="xsmall"
          variant="tertiary"
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(tableName)
          }}
        >
          Kopier
        </Button>
      </div>
    </li>
  )
}

export default function AvailableTablesInfo({ projectId }: AvailableTablesInfoProps) {
  return (
    <ReadMore
      header="Tilgjengelige tabeller"
      size="small"
      className="mt-4"
      onOpenChange={(open) =>
        trackEvent(open ? Events.LES_MER_APNET : Events.LES_MER_LUKKET, {
          seksjon: 'sql',
          tittel: 'tilgjengelige-tabeller',
        })
      }
    >
      <ul className="space-y-3">
        <TableEntry label="Nettsider/apper" tableName={`${projectId}.${getUmamiDataset()}.public_website`} />
        <TableEntry label="Personer" tableName={`${projectId}.${getUmamiViewsDataset()}.session`} />
        <TableEntry label="Alle hendelser" tableName={`${projectId}.${getUmamiViewsDataset()}.event`} />
        <TableEntry
          label="Egenfedinerte hendelser metadata"
          tableName={`${projectId}.${getUmamiViewsDataset()}.event_data`}
        />
      </ul>
      <ReadMore header="Umami (legacy)" size="small" className="mt-6 mb-6">
        <ul className="space-y-3">
          <TableEntry label="Nettsider/apper" tableName={`${projectId}.${getUmamiDataset()}.public_website`} />
          <TableEntry label="Personer" tableName={`${projectId}.${getUmamiDataset()}.public_session`} />
          <TableEntry label="Alle hendelser" tableName={`${projectId}.${getUmamiDataset()}.public_website_event`} />
          <TableEntry
            label="Egenfedinerte hendelser metadata"
            tableName={`${projectId}.${getUmamiDataset()}.public_event_data`}
          />
        </ul>
      </ReadMore>
    </ReadMore>
  )
}
