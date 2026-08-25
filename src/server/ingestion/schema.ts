import { z } from 'zod'

/**
 * Schemas are deliberately lenient.
 *
 * Their job is to establish that a record has an identity and a recognisable
 * shape, NOT to enforce well-formed values. Malformed values are repaired
 * downstream and reported; rejecting them here would quarantine records that
 * reconcile perfectly well once repaired. Nothing in the provided dataset is
 * actually unsalvageable, so the rejected bucket should stay empty -- but it
 * exists, because a real upstream system will eventually send something that
 * has no identity at all.
 */

const nullableString = z.union([z.string(), z.null()]).optional()

export const crmEventSchema = z.object({
  crm_id: z.string().min(1),
  subject: nullableString,
  client_name: nullableString,
  client_company: nullableString,
  relationship_owner: nullableString,
  meeting_date: nullableString,
  meeting_time: nullableString,
  meeting_type: nullableString,
  location: nullableString,
  notes: nullableString,
  status: nullableString,
  created_at: nullableString,
})

export const calendarEventSchema = z.object({
  event_id: z.string().min(1),
  title: nullableString,
  organizer: nullableString,
  attendees: z.array(z.string()).optional(),
  start_time: nullableString,
  end_time: nullableString,
  location: nullableString,
  description: nullableString,
  is_recurring: z.boolean().optional(),
  status: nullableString,
  created_at: nullableString,
})

export type CrmEventInput = z.infer<typeof crmEventSchema>
export type CalendarEventInput = z.infer<typeof calendarEventSchema>
