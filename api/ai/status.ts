import { productionDeps } from '../../server/ai/compose.ts'
import { createStatusHandler } from '../../server/ai/statusHandler.ts'

const handler = createStatusHandler(productionDeps(process.env))

export default { fetch: (request: Request) => handler(request) }
