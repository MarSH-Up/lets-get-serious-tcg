import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { CachedResponse, ResponseCache } from './tcgdexClient.ts'

const SAFE_PATH = /^\/[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/

function fileFor(rootDir: string, requestPath: string): string {
  const unsafe = !SAFE_PATH.test(requestPath) || requestPath.split('/').some((part) => part === '..' || part === '.')
  if (unsafe) throw new Error(`Unsafe cache path: ${requestPath}`)
  return `${rootDir}${requestPath}.json`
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
      await mkdir(path.dirname(file), { recursive: true })
      const temporary = `${file}.tmp`
      await writeFile(temporary, JSON.stringify(value))
      await rename(temporary, file)
    },
  }
}
