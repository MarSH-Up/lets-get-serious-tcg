import { AiError } from '../errors.ts'
import type { ModelTurn, ModelTurnRequest, ReviewProvider } from '../provider.ts'

type ScriptStep = ModelTurn | AiError | ((request: ModelTurnRequest) => ModelTurn)

/**
 * A scripted provider for tests and the local dev endpoint: each runTurn
 * consumes the next step (a turn, an AiError to throw, or a function of the
 * request). Every request is recorded as a snapshot in `requests`.
 */
export function mockProvider(
  script: ScriptStep[],
  opts?: { formatWithTools?: boolean },
): ReviewProvider & { requests: ModelTurnRequest[] } {
  const steps = [...script]
  const requests: ModelTurnRequest[] = []
  return {
    id: 'mock',
    formatWithTools: opts?.formatWithTools ?? true,
    requests,
    async runTurn(request: ModelTurnRequest): Promise<ModelTurn> {
      requests.push(structuredClone(request))
      const step = steps.shift()
      if (step === undefined) throw new Error(`mockProvider: script exhausted at request ${requests.length}`)
      if (step instanceof AiError) throw step
      if (typeof step === 'function') return step(request)
      return step
    },
  }
}
