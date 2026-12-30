import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiErrorMessage, apiFetch } from '@/lib/api'

const refuse = (body: string) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(body, { status: 409 }))
  )
const failure = () => apiFetch('/api/x').catch((e: unknown) => e as Error)

describe('apiFetch errors', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('keep their message text and carry the reason beside it', async () => {
    refuse('{"detail":"the task is closed"}')
    const e = (await failure()) as Error
    // Callers match on this text (services/groups.ts, lib/flags-api.ts).
    expect(e.message).toBe('GET /api/x failed: 409')
    expect(apiErrorMessage(e)).toBe('the task is closed')
  })

  it('fall back to the message when the reason is absent or not words', async () => {
    for (const body of ['<html>', 'null', '{"detail":[{"msg":"too long"}]}']) {
      refuse(body)
      expect(apiErrorMessage(await failure())).toBe('GET /api/x failed: 409')
    }
  })
})
