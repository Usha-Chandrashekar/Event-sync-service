import Fastify from 'fastify'
import cors from '@fastify/cors'
import { reconcileFromDisk } from './data'
import { registerRoutes } from './routes/meetings'

const PORT = Number(process.env.PORT ?? 3000)

async function main(): Promise<void> {
  // Reconciliation runs once, at startup. The inputs are two static files, so
  // there is nothing to poll and no mutation endpoint to justify.
  const output = await reconcileFromDisk()

  const app = Fastify({ logger: true })
  await app.register(cors, { origin: true })
  registerRoutes(app, output)

  await app.listen({ port: PORT, host: '0.0.0.0' })
  app.log.info(
    { ...output.summary.statusCounts, repairs: output.summary.repairs.length },
    'reconciliation complete',
  )
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
