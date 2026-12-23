import { productionDeps } from '../../server/ai/compose.ts'
import { createReviewHandler } from '../../server/ai/reviewHandler.ts'

const handler = createReviewHandler(productionDeps(process.env))

export default { fetch: (request: Request) => handler(request) }
