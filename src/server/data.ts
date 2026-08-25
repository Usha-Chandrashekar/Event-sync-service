import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { reconcile } from './reconciliation/reconcile'
import type { ReconcileOutput } from './model/types'

const here = dirname(fileURLToPath(import.meta.url))
const dataDir = resolve(here, '../../data')

export async function loadSources(): Promise<{ crm: unknown[]; calendar: unknown[] }> {
  const [crm, calendar] = await Promise.all([
    readFile(resolve(dataDir, 'crm_events.json'), 'utf8'),
    readFile(resolve(dataDir, 'calendar_events.json'), 'utf8'),
  ])
  return { crm: JSON.parse(crm), calendar: JSON.parse(calendar) }
}

export async function reconcileFromDisk(): Promise<ReconcileOutput> {
  const { crm, calendar } = await loadSources()
  return reconcile(crm, calendar)
}
