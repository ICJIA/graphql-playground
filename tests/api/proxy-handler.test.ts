// @vitest-environment node
import http, { type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { brotliCompressSync, gzipSync } from 'node:zlib'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { pinnedRequest, UpstreamError } from '../../server/utils/pinned-request'
import { getRequestOrigin, isAllowedOrigin, isPrivateIP } from '../../server/utils/proxy-security'

const lookup = vi.hoisted(() => vi.fn())
vi.mock('node:dns/promises', () => ({ lookup, default: { lookup } }))

describe('isPrivateIP: gaps found on 2026-12-23', () => {
  it.each([
    ['100.64.0.1', 'carrier-grade NAT'],
    ['192.0.0.8', 'protocol assignments'],
    ['198.18.0.1', 'benchmarking'],
    ['224.0.0.1', 'multicast'],
    ['255.255.255.255', 'broadcast'],
    ['::ffff:7f00:1', 'mapped loopback in hex'],
    ['::FFFF:127.0.0.1', 'mapped loopback in capitals'],
    ['64:ff9b::a9fe:a9fe', 'NAT64 to cloud metadata'],
    ['2002:7f00:1::', '6to4 to loopback'],
    ['fec0::1', 'deprecated site-local']
  ])('blocks %s (%s)', (ip) => {
    expect(isPrivateIP(ip)).toBe(true)
  })

  it('does not mistake a hostname for an IPv6 address', () => {
    for (const host of ['fcbarcelona.com', 'fdaapi.example.org', 'fe80tech.com']) expect(isPrivateIP(host)).toBe(false)
  })
})

describe('request origin', () => {
  const allowed = ['https://playground.icjia.app']

  it('reads Origin, falls back to Referer, and survives a malformed one', () => {
    expect(getRequestOrigin('https://a.example', 'https://b.example/x')).toBe('https://a.example')
    expect(getRequestOrigin(undefined, 'https://b.example/x')).toBe('https://b.example')
    expect(getRequestOrigin(undefined, 'not a url')).toBeNull()
    expect(getRequestOrigin(undefined, undefined)).toBeNull()
  })

  it('accepts listed origins and the serving host, and nothing else', () => {
    const preview = 'deploy-preview-1--icjia-graphql-playground.netlify.app'
    expect(isAllowedOrigin('https://playground.icjia.app', 'playground.icjia.app', allowed)).toBe(true)
    expect(isAllowedOrigin(`https://${preview}`, preview, allowed)).toBe(true)
    expect(isAllowedOrigin('https://evil.example', 'playground.icjia.app', allowed)).toBe(false)
    expect(isAllowedOrigin(`http://${preview}`, preview, allowed)).toBe(false)
    expect(isAllowedOrigin(null, preview, allowed)).toBe(false)
  })
})

describe('pinnedRequest', () => {
  let server: http.Server | undefined
  afterEach(() => {
    server?.closeAllConnections()
    server?.close()
  })

  async function ask(listener: RequestListener, options: { timeout?: number; maxResponseSize?: number } = {}) {
    server = http.createServer(listener)
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    return pinnedRequest(new URL(`http://api.example:${port}/graphql`), '127.0.0.1', {
      headers: {},
      body: '{}',
      timeout: 1000,
      maxResponseSize: 10_000,
      ...options
    })
  }

  it('returns JSON, whether plain, gzip or brotli', async () => {
    const json = '{"data":{"ok":true}}'
    expect(await ask((_, res) => res.end(json))).toEqual({ status: 200, bytes: 20, json: { data: { ok: true } } })
    server!.close()
    expect(await ask((_, res) => res.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync(json)))).toMatchObject(
      { bytes: 20, json: { data: { ok: true } } }
    )
    server!.close()
    expect(
      await ask((_, res) => res.writeHead(200, { 'content-encoding': 'br' }).end(brotliCompressSync(json)))
    ).toMatchObject({ bytes: 20, json: { data: { ok: true } } })
  })

  it('rejects when a compressed response is cut off', async () => {
    const body = gzipSync(JSON.stringify({ data: 'x'.repeat(5000) }))
    const cutOff: RequestListener = (_, res) => {
      res.writeHead(200, { 'content-encoding': 'gzip', 'content-length': body.length })
      res.write(body.subarray(0, 20))
      setTimeout(() => res.destroy(), 20)
    }
    await expect(ask(cutOff)).rejects.toThrow()
  })

  it('enforces the deadline on a response that keeps trickling', async () => {
    const drip: RequestListener = (_, res) => {
      res.writeHead(200)
      const timer = setInterval(() => res.write(' '), 30)
      res.on('close', () => clearInterval(timer))
    }
    await expect(ask(drip, { timeout: 200 })).rejects.toMatchObject({ statusCode: 504 })
  })

  it('stops a small body that expands past the limit', async () => {
    const bomb = gzipSync(Buffer.alloc(1_000_000))
    expect(bomb.length).toBeLessThan(10_000)
    await expect(ask((_, res) => res.writeHead(200, { 'content-encoding': 'gzip' }).end(bomb))).rejects.toMatchObject({
      statusCode: 413
    })
  })

  it('refuses redirects and says why', async () => {
    const redirect = ask((_, res) => res.writeHead(302, { location: 'http://169.254.169.254/' }).end())
    await expect(redirect).rejects.toBeInstanceOf(UpstreamError)
    await expect(redirect).rejects.toThrow('does not follow redirects')
  })

  it('reports the status of an answer that is not JSON', async () => {
    await expect(ask((_, res) => res.writeHead(401).end('Unauthorized'))).rejects.toMatchObject({ statusCode: 401 })
  })
})

describe('handler', () => {
  type Event = { headers: Record<string, string>; body?: unknown }
  let handler: (event: Event) => Promise<unknown>
  const origin = { origin: 'https://playground.icjia.app' }
  const query = '{ __typename }'

  beforeAll(async () => {
    vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
    vi.stubGlobal('getRequestHeader', (event: Event, name: string) => event.headers[name])
    vi.stubGlobal('readBody', async (event: Event) => event.body)
    vi.stubGlobal('createError', (o: { statusCode: number; statusMessage: string }) =>
      Object.assign(new Error(o.statusMessage), o)
    )
    handler = (await import('../../server/api/graphql-proxy.post')).default as unknown as typeof handler
  })

  beforeEach(() => {
    lookup.mockReset()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it('answers 403 to a missing, foreign or malformed origin', async () => {
    for (const headers of [{}, { origin: 'https://evil.example' }, { referer: 'not a url' }] as Event['headers'][]) {
      await expect(handler({ headers, body: {} })).rejects.toMatchObject({ statusCode: 403 })
    }
  })

  it('answers 400 to an empty body', async () => {
    await expect(handler({ headers: origin })).rejects.toMatchObject({ statusCode: 400 })
  })

  it('refuses private addresses however they are written', async () => {
    for (const host of ['127.0.0.1', '2130706433', '0x7f.1', '[::1]', '[::ffff:127.0.0.1]', '169.254.169.254']) {
      const event = { headers: origin, body: { endpoint: `https://${host}/graphql`, query } }
      await expect(handler(event), host).rejects.toMatchObject({ statusCode: 403 })
    }
    expect(lookup).not.toHaveBeenCalled()
  })

  it('refuses a name when any of its addresses is private', async () => {
    lookup.mockResolvedValue([{ address: '8.8.8.8' }, { address: '10.0.0.5' }])
    const event = { headers: origin, body: { endpoint: 'https://mixed.example/graphql', query } }
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 403 })
  })

  it('refuses mutations and subscriptions, even next to a selected query', async () => {
    lookup.mockResolvedValue([{ address: '8.8.8.8' }])
    const send = (query: string, operationName?: string) =>
      handler({ headers: origin, body: { endpoint: 'https://api.example/graphql', query, operationName } })
    await expect(send('mutation { a }')).rejects.toMatchObject({ statusCode: 403 })
    await expect(send('query A { a } mutation B { b }', 'A')).rejects.toMatchObject({ statusCode: 403 })
    await expect(send('subscription { a }')).rejects.toMatchObject({ statusCode: 403 })
    await expect(send('mutation { a')).rejects.toMatchObject({ statusCode: 400 })
  })

  it('refuses a mutation in the endpoint URL next to a query in the body', async () => {
    lookup.mockResolvedValue([{ address: '8.8.8.8' }])
    const endpoint = 'https://api.example/graphql?query=mutation{a}'
    await expect(handler({ headers: origin, body: { endpoint, query } })).rejects.toMatchObject({ statusCode: 400 })
  })

  it('never logs a rejected URL, which may hold a pasted secret', async () => {
    await expect(handler({ headers: origin, body: { endpoint: 'sk-secret-value', query } })).rejects.toMatchObject({
      statusCode: 400
    })
    expect(JSON.stringify(vi.mocked(console.log).mock.calls)).not.toContain('sk-secret-value')
  })
})
