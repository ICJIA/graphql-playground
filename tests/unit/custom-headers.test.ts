import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useEndpointsStore } from '../../app/stores/endpoints'
import { getOperationNames, pickOperation } from '../../app/utils/operations'
import { buildRequestHeaders } from '../../app/utils/requestHeaders'
import { parseImport, sanitizeForExport } from '../../app/utils/storedData'
import { sanitizeHeaders } from '../../server/utils/proxy-security'
import { isForwardableHeader } from '../../shared/utils/headers'
import { playgroundConfig } from '../../playground.config'

const { storageKeys, sessionStorageKeys } = playgroundConfig
const url = 'https://api.example/graphql'
const secret = { name: 'X-API-Key', value: 'SECRET' }

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  setActivePinia(createPinia())
})

describe('which headers the proxy forwards', () => {
  it('forwards API headers', () => {
    for (const name of ['Authorization', 'X-API-Key', 'apikey', 'x-hasura-admin-secret', 'Accept', 'X-Request-ID']) {
      expect(isForwardableHeader(name), name).toBe(true)
    }
  })

  it('refuses reserved and malformed names', () => {
    const names = ['Host', 'cookie', 'Content-Length', 'Transfer-Encoding', 'Connection', 'Origin', 'X-Forwarded-Host']
    names.push('X-Real-IP', 'Proxy-Authorization', 'Sec-Fetch-Site', 'CF-Connecting-IP', 'X-NF-Client-Connection-IP')
    names.push(
      'Client-IP',
      'True-Client-IP',
      'X-HTTP-Method-Override',
      'Accept-Encoding',
      '',
      'a b',
      'a:b',
      'a\r\nb',
      'é'
    )
    for (const name of names) expect(isForwardableHeader(name), name).toBe(false)
  })

  it('sends each name once, limits their number and size, and fixes the content type', () => {
    expect(
      sanitizeHeaders({ 'x-key': '1', 'X-Key': '2', 'content-type': 'text/plain', 'X-Big': 'x'.repeat(9000) })
    ).toEqual({
      'Content-Type': 'application/json',
      'X-Key': '2'
    })
    const many = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`X-${i}`, 'v']))
    expect(Object.keys(sanitizeHeaders(many)).length).toBeLessThan(25)
  })
})

describe('buildRequestHeaders', () => {
  it('joins the token and complete rows, and lets a custom Authorization win', () => {
    const headers = [secret, { name: 'X-Empty', value: '' }, { name: '', value: 'x' }, { name: 'Cookie', value: 'x' }]
    expect(buildRequestHeaders({ bearerToken: 't', headers })).toEqual({
      Authorization: 'Bearer t',
      'X-API-Key': 'SECRET'
    })
    const basic = [{ name: 'authorization', value: 'Basic x' }]
    expect(buildRequestHeaders({ bearerToken: 't', headers: basic })).toEqual({ authorization: 'Basic x' })
  })
})

describe('stored headers', () => {
  it('keep their values out of localStorage in session-only mode, and survive a reload', () => {
    localStorage.setItem(storageKeys.settings, JSON.stringify({ tokenStorage: 'session' }))
    const store = useEndpointsStore()
    store.addEndpoint(url)
    store.setHeaders(url, [secret])
    expect(localStorage.getItem(storageKeys.endpoints)).not.toContain('SECRET')
    expect(sessionStorage.getItem(sessionStorageKeys.headers)).toContain('SECRET')
    setActivePinia(createPinia())
    expect(useEndpointsStore().activeEndpointData!.headers).toEqual([secret])
  })

  it('are exported without values, and an import keeps the current ones', () => {
    const endpoints = JSON.stringify([{ url, label: url, lastUsed: '2026-01-01', bearerToken: '', headers: [secret] }])
    const exported = sanitizeForExport('endpoints', endpoints)!
    expect(exported).toContain('X-API-Key')
    expect(exported).not.toContain('SECRET')
    const settings = { editorFontSize: 14, tokenStorage: 'local' as const }
    const imported = (headers = {}) =>
      JSON.parse(parseImport(JSON.stringify({ endpoints }), { tokens: {}, headers, settings }).endpoints!)[0].headers
    expect(imported()).toEqual([{ name: 'X-API-Key', value: '' }])
    expect(imported({ [url]: [secret] })).toEqual([secret])
  })
})

describe('endpoints', () => {
  it('can be renamed, and an empty name restores the URL', () => {
    const store = useEndpointsStore()
    store.addEndpoint(url)
    store.renameEndpoint(url, ' Research ')
    expect(store.activeEndpointData!.label).toBe('Research')
    store.renameEndpoint(url, ' ')
    expect(store.activeEndpointData!.label).toBe(url)
  })
})

describe('operations', () => {
  const two = 'query A { a } mutation B { b } fragment F on T { c }'

  it('lists named operations, and none while the text does not parse', () => {
    expect(getOperationNames(two)).toEqual(['A', 'B'])
    expect(getOperationNames('query A {')).toEqual([])
  })

  it('picks the selected one, else the first, and none for a single operation', () => {
    expect(pickOperation(two, 'B')).toBe('B')
    expect(pickOperation(two, 'gone')).toBe('A')
    expect(pickOperation('query A { a }', 'A')).toBeUndefined()
  })
})
