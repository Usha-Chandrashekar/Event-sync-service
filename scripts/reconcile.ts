/**
 * Manual re-run for development. Deliberately a script and not an API endpoint:
 * a mutation route on a service whose inputs are two static files would raise
 * questions about races, atomic replacement and failure semantics without
 * demonstrating anything about reconciliation.
 */
import { reconcileFromDisk } from '../src/server/data'

const { meetings, summary } = await reconcileFromDisk()

console.log('Status counts:', summary.statusCounts)
console.log('Repairs applied:', summary.repairs.length)
console.log('Rejected records:', summary.rejected.length)
console.log('Within-source relationships:', summary.relationships.length)
console.log('Total unified meetings:', meetings.length)

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ meetings, summary }, null, 2))
}
