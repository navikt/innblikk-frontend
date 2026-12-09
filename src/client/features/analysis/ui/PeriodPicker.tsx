import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { CalendarIcon, CheckmarkIcon, ChevronDownIcon, ChevronUpIcon } from '@navikt/aksel-icons'
import {
  Button,
  DatePicker,
  Detail,
  HGrid,
  HStack,
  Label,
  Modal,
  Popover,
  VStack,
  useDatepicker,
} from '@navikt/ds-react'
import { format, isValid, startOfDay } from 'date-fns'
import { Events } from '@navikt/analytics-types'
import { trackEvent } from '../../../shared/lib/trackEvent.ts'
import { getDateRangeFromPeriod, PERIOD_OPTIONS } from '../../../shared/lib/utils.ts'
import type { PeriodPickerProps } from '../model/types.ts'
import styles from './PeriodPicker.module.css'

const pageSection = () => window.location.pathname.split('/').filter(Boolean)[0] ?? 'forside'
const quickPeriods = ['today', 'last_7_days', 'last_30_days', 'last_90_days', 'current_year']
const mobileQuery = '(max-width: 479px)'
const isMobileViewport = () => window.matchMedia(mobileQuery).matches
const subscribeToViewport = (onChange: () => void) => {
  const media = window.matchMedia(mobileQuery)
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}

function CustomPeriodInputs({
  startDate,
  endDate,
  onApply,
}: {
  startDate?: Date
  endDate?: Date
  onApply: (from: Date, to: Date) => void
}) {
  const [attempted, setAttempted] = useState(false)
  const fromRef = useRef<HTMLInputElement>(null)
  const toRef = useRef<HTMLInputElement>(null)
  const from = useDatepicker({
    defaultSelected: startDate && isValid(startDate) ? startOfDay(startDate) : undefined,
  })
  const to = useDatepicker({
    defaultSelected: endDate && isValid(endDate) ? startOfDay(endDate) : undefined,
  })
  const reversed = Boolean(from.selectedDay && to.selectedDay && to.selectedDay < from.selectedDay)
  const fromError =
    attempted && !from.selectedDay
      ? from.inputProps.value
        ? 'Oppgi en gyldig fra-dato.'
        : 'Velg en fra-dato.'
      : undefined
  const toError = attempted
    ? !to.selectedDay
      ? to.inputProps.value
        ? 'Oppgi en gyldig til-dato.'
        : 'Velg en til-dato.'
      : reversed
        ? 'Til-dato må være samme dag som eller etter fra-dato.'
        : undefined
    : undefined

  return (
    <VStack gap="space-16">
      <Label as="span" size="small">
        Egendefinert periode
      </Label>
      <DatePicker {...from.datepickerProps} strategy="fixed">
        <DatePicker.Input {...from.inputProps} ref={fromRef} label="Fra" size="small" error={fromError} />
      </DatePicker>
      <DatePicker {...to.datepickerProps} strategy="fixed">
        <DatePicker.Input {...to.inputProps} ref={toRef} label="Til" size="small" error={toError} />
      </DatePicker>
      <HStack>
        <Button
          type="button"
          size="small"
          onClick={() => {
            setAttempted(true)
            if (!from.selectedDay || !to.selectedDay || reversed) {
              requestAnimationFrame(() => {
                const input = !from.selectedDay ? fromRef.current : toRef.current
                input?.focus()
              })
              return
            }
            onApply(from.selectedDay, to.selectedDay)
          }}
        >
          Velg periode
        </Button>
      </HStack>
    </VStack>
  )
}

export const PeriodPicker = ({
  period,
  onPeriodChange,
  startDate,
  onStartDateChange,
  endDate,
  onEndDateChange,
  lastMonthLabel = 'Forrige måned',
  currentMonthLabel = 'Denne måneden',
  showShortPeriods = true,
  className,
}: PeriodPickerProps) => {
  const [open, setOpen] = useState(false)
  const isMobile = useSyncExternalStore(subscribeToViewport, isMobileViewport)
  const [button, setButton] = useState<HTMLButtonElement | null>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const id = useId()
  const options = PERIOD_OPTIONS.filter((option) =>
    showShortPeriods ? quickPeriods.includes(option.value) : ['current_month', 'last_month'].includes(option.value),
  ).map((option) => ({
    ...option,
    label:
      option.value === 'today'
        ? 'Hittil i dag'
        : option.value === 'current_month'
          ? currentMonthLabel
          : option.value === 'last_month'
            ? lastMonthLabel
            : option.label,
  }))
  const label =
    period === 'custom'
      ? startDate && endDate && isValid(startDate) && isValid(endDate)
        ? `${format(startDate, 'dd.MM.yyyy')} – ${format(endDate, 'dd.MM.yyyy')}`
        : 'Velg periode'
      : (options.find((option) => option.value === period)?.label ??
        PERIOD_OPTIONS.find((option) => option.value === period)?.label ??
        'Velg periode')

  useEffect(() => {
    if (!open) return
    trackEvent(Events.MODAL_APNET, {
      seksjon: pageSection(),
      komponentId: 'periode-modal',
      tittel: 'Velg datoperiode',
    })
    popoverRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    return () => {
      trackEvent(Events.MODAL_LUKKET, {
        seksjon: pageSection(),
        komponentId: 'periode-modal',
        tittel: 'Velg datoperiode',
      })
    }
  }, [open])

  const close = (restoreFocus: boolean) => {
    setOpen(false)
    if (restoreFocus) button?.focus()
  }

  const editor = open && (
    <HGrid columns={{ xs: 1, sm: '1fr 1fr' }} gap="space-24">
      <VStack gap="space-8" className={styles.presets}>
        <Label as="span" size="small">
          Hurtigvalg
        </Label>
        {options.map((option) => (
          <Button
            key={option.value}
            type="button"
            size="small"
            variant="tertiary"
            className={styles.preset}
            aria-pressed={period === option.value}
            icon={period === option.value ? <CheckmarkIcon aria-hidden /> : undefined}
            iconPosition="right"
            disabled={option.value === 'current_year' && !getDateRangeFromPeriod('current_year')}
            onClick={() => {
              trackEvent(Events.NEDTREKKSLISTE_VALG_ENDRET, {
                seksjon: pageSection(),
                komponentId: 'periode',
                valgtVerdi: option.value,
                tekst: option.label,
              })
              onPeriodChange(option.value)
              close(true)
            }}
          >
            {option.label}
          </Button>
        ))}
        <Detail textColor="subtle">
          {showShortPeriods ? 'Kun «Hittil i dag» viser tall fra i dag.' : 'Hurtigvalgene inkluderer ikke dagens data.'}
          {period === 'last_90_days' && ' 3 måneder tilsvarer 90 dager.'}
        </Detail>
      </VStack>
      <CustomPeriodInputs
        startDate={period === 'custom' ? startDate : undefined}
        endDate={period === 'custom' ? endDate : undefined}
        onApply={(from, to) => {
          trackEvent(Events.DATO_VALGT, {
            seksjon: pageSection(),
            komponentId: 'periode-egendefinert',
            mode: 'range',
            from: format(from, 'yyyy-MM-dd'),
            to: format(to, 'yyyy-MM-dd'),
          })
          onStartDateChange(from)
          onEndDateChange(to)
          onPeriodChange('custom')
          close(true)
        }}
      />
    </HGrid>
  )

  return (
    <div
      className={`${styles.root} ${className ?? 'w-full sm:w-auto min-w-[200px]'}`}
      data-open={open}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.stopPropagation()
      }}
    >
      <VStack gap="space-8">
        <Label as="span" size="small" id={`${id}-label`}>
          Periode
        </Label>
        <Button
          ref={setButton}
          type="button"
          size="small"
          variant="secondary"
          icon={<CalendarIcon aria-hidden />}
          className={styles.trigger}
          aria-label={`Periode: ${label}`}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-controls={`${id}-popover`}
          onClick={() => setOpen(!open)}
        >
          <span className={styles.triggerLabel}>
            {label}
            {open ? <ChevronUpIcon aria-hidden /> : <ChevronDownIcon aria-hidden />}
          </span>
        </Button>
      </VStack>
      {isMobile ? (
        <Modal
          id={`${id}-popover`}
          open={open}
          onClose={() => close(true)}
          header={{ heading: 'Velg periode' }}
          width="small"
        >
          <Modal.Body>{editor}</Modal.Body>
        </Modal>
      ) : (
        <Popover
          ref={popoverRef}
          id={`${id}-popover`}
          role="dialog"
          aria-label="Velg periode"
          open={open}
          onClose={() => close(Boolean(popoverRef.current?.contains(document.activeElement)))}
          anchorEl={button}
          placement="bottom-start"
          strategy="fixed"
          onKeyDown={(event) => {
            if (
              event.key === 'Escape' &&
              event.target instanceof Element &&
              event.target.closest('[role="dialog"]') === event.currentTarget
            ) {
              event.preventDefault()
              event.stopPropagation()
              close(true)
            }
          }}
        >
          <Popover.Content className={styles.content}>{editor}</Popover.Content>
        </Popover>
      )}
    </div>
  )
}

export default PeriodPicker
