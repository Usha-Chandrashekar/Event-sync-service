import type { FastifyInstance } from 'fastify'
import type { MatchStatus, ReconcileOutput } from '../model/types'

export function registerRoutes(app: FastifyInstance, output: ReconcileOutput): void {
  app.get('/api/health', async () => ({
    status: 'ok',
    meetings: output.meetings.length,
    assumedTimeZone: output.summary.assumedTimeZone,
  }))

  app.get<{
    Querystring: { status?: MatchStatus; conflicts?: string; source?: 'crm' | 'calendar' }
  }>('/api/meetings', async (request) => {
    const { status, conflicts, source } = request.query
    let meetings = output.meetings

    if (status) {
      meetings = meetings.filter((m) => m.reconciliation.status === status)
    }
    if (conflicts === 'true') {
      meetings = meetings.filter((m) => m.conflicts.length > 0)
    }
    if (source) {
      meetings = meetings.filter((m) => m.lineage.sourceRecords.some((r) => r.source === source))
    }

    return meetings
  })

  app.get<{ Params: { id: string } }>('/api/meetings/:id', async (request, reply) => {
    const meeting = output.meetings.find((m) => m.id === request.params.id)
    if (!meeting) return reply.code(404).send({ error: `No meeting with id "${request.params.id}"` })
    return meeting
  })

  app.get('/api/ingestion-summary', async () => output.summary)
}
