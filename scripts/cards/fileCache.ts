import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { CachedResponse, ResponseCache } from './tcgdexClient.ts'

const SAFE_PATH = /^\/[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/

function fileFor(rootDir: string, requestPath: string): string {
  const unsafe = !SAFE_PATH.test(requestPath) || requestPath.split('/').some((part) => part === '..' || part === '.')
  if (unsafe) throw new Error(`Unsafe cache path: ${requestPath}`)
  return `${rootDir}${requestPath}.json`
}

export function resolvePath(target: string): string {
  return path.resolve(target)
}

export interface AtomicWriteOps {
  writeFile?: (file: string, text: string) => Promise<void>
}

let writeCounter = 0

// Writes to a temp file in the same directory (unique per write), then renames it
// over the target, so a killed process or a failed write never leaves a truncated
// target. The previous content stays intact until the rename succeeds.
export async function writeTextAtomic(target: string, text: string, ops: AtomicWriteOps = {}): Promise<void> {
  const write = ops.writeFile ?? ((file: string, content: string) => writeFile(file, content))
  writeCounter += 1
  const temporary = `${target}.${process.pid}.${writeCounter}.tmp`
  await mkdir(path.dirname(target), { recursive: true })
  try {
    await write(temporary, text)
    await rename(temporary, target)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
}

function isCachedResponse(value: unknown): value is CachedResponse {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as { retrievedAt?: unknown }
  return typeof candidate.retrievedAt === 'string' && 'body' in value
}

export function createFileCache(rootDir: string): ResponseCache {
  return {
    async get(requestPath: string): Promise<CachedResponse | null> {
      const file = fileFor(rootDir, requestPath)
      let text: string
      try {
        text = await readFile(file, 'utf8')
      } catch {
        return null
      }
      try {
        const parsed: unknown = JSON.parse(text)
        return isCachedResponse(parsed) ? parsed : null
      } catch {
        return null
      }
    },
    async set(requestPath: string, value: CachedResponse): Promise<void> {
      const file = fileFor(rootDir, requestPath)
      await writeTextAtomic(file, JSON.stringify(value))
    },
  }
}
