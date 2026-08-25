import { DateTime } from 'luxon'
import { ASSUMED_TIME_ZONE, CLIENT_NAME_SENTINELS } from '../reconciliation/config'
import type {
  DataQualityWarning,
  NormalizedInstant,
  Repair,
  Source,
} from '../model/types'

export interface RepairContext {
  source: Source
  recordId: string
}

/**
 * Timezone interpretation is deliberately NOT emitted as a per-record repair.
 *
 * It applies uniformly to every naive timestamp in both files, so listing it
 * forty-odd times would bury the four repairs that actually fix malformed data.
 * The fact is preserved where it belongs: `NormalizedInstant.zoneAssumed` per
 * record, and `IngestionSummary.assumedTimeZone` once for the run. CAL-A4 is
 * the only record where `zoneAssumed` is false, which is exactly the asymmetry
 * worth being able to see.
 */
export interface Repaired<T> {
  value: T
  repairs: Repair[]
  warnings: DataQualityWarning[]
}

const EMPTY_INSTANT: NormalizedInstant = {
  instant: null,
  localDate: null,
  localTime: null,
  hasTime: false,
  zoneAssumed: false,
}

function repair(
  ctx: RepairContext,
  field: string,
  rawValue: unknown,
  repairedValue: unknown,
  rule: Repair['rule'],
  detail: string,
): Repair {
  return { source: ctx.source, recordId: ctx.recordId, field, rawValue, repairedValue, rule, detail }
}

/**
 * Parse a timestamp that carries no UTC offset.
 *
 * Never route these through `new Date(string)`. Node's behaviour for naive
 * strings varies with the host's locale, which would make the timezone
 * assumption an accident of the machine rather than a declared property of the
 * engine. `TZ=Asia/Kolkata npm test` exists to prove this stays true.
 */
export function parseNaiveTimestamp(raw: string, zone: string = ASSUMED_TIME_ZONE): DateTime {
  return DateTime.fromISO(raw, { zone })
}

/**
 * Repair a date that is not in ISO form.
 *
 * The dataset contains `"03-15/2025"` (CRM-1008). Rather than special-casing
 * that literal, pull the digit groups out: the four-digit group is the year and
 * the remaining two are read as month-then-day, matching the US convention the
 * rest of the file uses. That yields 2025-03-15, which CAL-A9 independently
 * corroborates -- the Atlas Ventures lunch is on 2025-03-15 in the calendar.
 */
export function repairDate(raw: string | null | undefined, ctx: RepairContext, field: string): Repaired<string | null> {
  if (!raw) return { value: null, repairs: [], warnings: [] }

  if (DateTime.fromISO(raw, { zone: 'utc' }).isValid && /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return { value: raw, repairs: [], warnings: [] }
  }

  const groups = raw.match(/\d+/g) ?? []
  const yearIndex = groups.findIndex((g) => g.length === 4)
  if (yearIndex !== -1 && groups.length === 3) {
    const year = groups[yearIndex]
    const rest = groups.filter((_, i) => i !== yearIndex)
    const [month, day] = rest
    const candidate = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
    if (DateTime.fromISO(candidate, { zone: 'utc' }).isValid) {
      return {
        value: candidate,
        repairs: [
          repair(
            ctx,
            field,
            raw,
            candidate,
            'date_format_normalized',
            `Non-ISO date "${raw}" reassembled as ${candidate} (four-digit group read as year, remaining groups as month then day).`,
          ),
        ],
        warnings: [],
      }
    }
  }

  return {
    value: null,
    repairs: [],
    warnings: [
      {
        source: ctx.source,
        recordId: ctx.recordId,
        field,
        detail: `Date "${raw}" could not be parsed or repaired; treated as unknown.`,
      },
    ],
  }
}

/** Build an instant from a repaired `YYYY-MM-DD` plus an optional `HH:mm`. */
export function instantFromDateAndTime(
  date: string | null,
  time: string | null,
  ctx: RepairContext,
  field: string,
): Repaired<NormalizedInstant> {
  if (!date) return { value: EMPTY_INSTANT, repairs: [], warnings: [] }

  if (!time) {
    const dayOnly = DateTime.fromISO(date, { zone: ASSUMED_TIME_ZONE })
    return {
      value: {
        instant: null,
        localDate: dayOnly.toISODate(),
        localTime: null,
        hasTime: false,
        zoneAssumed: false,
      },
      repairs: [],
      warnings: [],
    }
  }

  const parsed = parseNaiveTimestamp(`${date}T${time.length === 5 ? `${time}:00` : time}`)
  if (!parsed.isValid) {
    return {
      value: EMPTY_INSTANT,
      repairs: [],
      warnings: [
        {
          source: ctx.source,
          recordId: ctx.recordId,
          field,
          detail: `Could not build a timestamp from date "${date}" and time "${time}".`,
        },
      ],
    }
  }

  return {
    value: {
      instant: parsed.toUTC().toISO(),
      localDate: parsed.toISODate(),
      localTime: parsed.toFormat('HH:mm'),
      hasTime: true,
      zoneAssumed: true,
    },
    repairs: [],
    warnings: [],
  }
}

/**
 * Normalize an ISO timestamp that may or may not carry a UTC offset.
 *
 * CAL-A4 is the only value in either file with a `Z`. Everything else is naive
 * and picks up the assumed zone -- including DST, which is the whole point.
 */
export function normalizeTimestamp(
  raw: string | null | undefined,
  ctx: RepairContext,
  field: string,
): Repaired<NormalizedInstant> {
  if (!raw) return { value: EMPTY_INSTANT, repairs: [], warnings: [] }

  const repairs: Repair[] = []
  let candidate = raw

  // "2025-03-14T20:00" -- valid ISO, but flagged so the fix is visible.
  if (/T\d{2}:\d{2}$/.test(candidate)) {
    const fixed = `${candidate}:00`
    repairs.push(
      repair(ctx, field, raw, fixed, 'timestamp_seconds_added', `Timestamp "${raw}" was missing seconds.`),
    )
    candidate = fixed
  }

  const hasExplicitOffset = /(Z|[+-]\d{2}:?\d{2})$/.test(candidate)
  const parsed = hasExplicitOffset
    ? DateTime.fromISO(candidate).setZone(ASSUMED_TIME_ZONE)
    : parseNaiveTimestamp(candidate)

  if (!parsed.isValid) {
    return {
      value: EMPTY_INSTANT,
      repairs,
      warnings: [
        { source: ctx.source, recordId: ctx.recordId, field, detail: `Timestamp "${raw}" could not be parsed.` },
      ],
    }
  }

  return {
    value: {
      instant: parsed.toUTC().toISO(),
      localDate: parsed.toISODate(),
      localTime: parsed.toFormat('HH:mm'),
      hasTime: true,
      zoneAssumed: !hasExplicitOffset,
    },
    repairs,
    warnings: [],
  }
}

/** `raj.patel[at]atlasvc.com` -> `raj.patel@atlasvc.com`. */
export function repairEmail(raw: string, ctx: RepairContext, field: string): Repaired<string> {
  if (raw.includes('@')) return { value: raw, repairs: [], warnings: [] }

  const deobfuscated = raw.replace(/\s*[[({]\s*at\s*[\])}]\s*/i, '@').replace(/\s+at\s+/i, '@')
  if (deobfuscated.includes('@')) {
    return {
      value: deobfuscated,
      repairs: [
        repair(
          ctx,
          field,
          raw,
          deobfuscated,
          'email_obfuscation_repaired',
          `Obfuscated address "${raw}" restored to "${deobfuscated}".`,
        ),
      ],
      warnings: [],
    }
  }

  // e.g. the literal "external-guests" in CAL-A20: a real entry, but not a person.
  return {
    value: raw,
    repairs: [],
    warnings: [
      {
        source: ctx.source,
        recordId: ctx.recordId,
        field,
        detail: `Attendee "${raw}" is not an email address; retained as an opaque participant.`,
      },
    ],
  }
}

/**
 * `"Multiple"` in CRM-1017 is a placeholder, not a person.
 *
 * Repair it at the boundary so nothing downstream has to know the string is
 * special -- otherwise person-name matching acquires a magic case.
 */
export function sentinelToNull(
  raw: string | null | undefined,
  ctx: RepairContext,
  field: string,
): Repaired<string | null> {
  if (!raw) return { value: null, repairs: [], warnings: [] }
  if (!CLIENT_NAME_SENTINELS.includes(raw.trim().toLowerCase())) {
    return { value: raw, repairs: [], warnings: [] }
  }
  return {
    value: null,
    repairs: [
      repair(
        ctx,
        field,
        raw,
        null,
        'sentinel_to_null',
        `"${raw}" is a placeholder rather than a person; treated as unknown.`,
      ),
    ],
    warnings: [],
  }
}
