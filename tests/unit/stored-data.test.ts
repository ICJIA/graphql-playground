import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useEndpointsStore } from '../../app/stores/endpoints'
import { useWorkspaceStore } from '../../app/stores/workspace'
import { persistHistory, syncHistoryFromStorage, useHistory } from '../../app/composables/useHistory'
import { parseImport, redactSecrets, sanitizeForExport } from '../../app/utils/storedData'
import { playgroundConfig } from '../../playground.config'

;(globalThis as any).useEndpointsStore = useEndpointsStore

const keys = playgroundConfig.storageKeys
const url = 'https://api.example/graphql'
const settings = { editorFontSize: 14, tokenStorage: 'session' as const }
const tab = {
  id: 't1',
  name: 'login',
  query: 'mutation { login(password: "hunter2", user: "ann") { jwt } }',
  variables: '{"apiKey": "k-123", "first": 5}',
  results: '{"data":{"login":{"jwt":"eyJ.secret"}}}'
}
const workspaces = { [url]: { tabs: [tab], activeTabId: 't1' } }
const SECRETS = /hunter2|k-123|eyJ\.secret|tok-1/

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  setActivePinia(createPinia())
})

describe('redactSecrets', () => {
  it('redacts credentials in query arguments and JSON, valid or half-typed', () => {
    expect(redactSecrets(tab.query)).toBe('mutation { login(password: "[redacted]", user: "ann") { jwt } }')
    expect(redactSecrets('{"access_token": "abc", "api-key":"x\\"y"')).toBe(
      '{"access_token": "[redacted]", "api-key":"[redacted]"'
    )
  })

  it.each([
    ['a list', '{"tokens": ["LEAK", "LEAK"], "first": 5}', '{"tokens": "[redacted]", "first": 5}'],
    ['an object', '{"credentials": {"user": "LEAK", "n": [1, "}"]}}', '{"credentials": "[redacted]"}'],
    ['a number', '{"password": 123456}', '{"password": "[redacted]"}'],
    [
      'a nested name',
      '{"input": {"auth": [{"client_secret": "LEAK"}]}}',
      '{"input": {"auth": [{"client_secret": "[redacted]"}]}}'
    ],
    ['JSON in a string', '{"body": "{\\"password\\":\\"LEAK\\"}"}', '{"body": "{\\"password\\":\\"[redacted]\\"}"}'],
    ['a string still being typed', '{"password": "LEAK', '{"password": "[redacted]"'],
    ['a list still being typed', '{"tokens": ["LEAK", "LE', '{"tokens": "[redacted]"'],
    ['single quotes', "{'password': 'LEAK'}", '{\'password\': "[redacted]"}'],
    [
      'a variable default',
      'query ($a: Int $password: String! = "LEAK", $ids: [ID!] = ["7"]) { a }',
      'query ($a: Int $password: String! = "[redacted]", $ids: [ID!] = ["7"]) { a }'
    ],
    ['a block string', '{ login(password: """LEAK\n"LEAK""") { id } }', '{ login(password: "[redacted]") { id } }'],
    [
      'an input object',
      '{ a(in: {apiKeys: ["LEAK"], id: 3}) { id } }',
      '{ a(in: {apiKeys: "[redacted]", id: 3}) { id } }'
    ],
    ['a comment', '# don\'t\n# password: "LEAK"\n{ a }', '# don\'t\n# password: "[redacted]"\n{ a }']
  ])('redacts %s', (_what, text, expected) => {
    expect(redactSecrets(text)).toBe(expected)
  })

  it.each([
    '{"nextToken": "abc"}',
    '{"title": "the password: rules", "note": "say \\"password: \\\\\\"x\\\\\\"\\""}',
    '{ user(id: "7") { token password: name } }',
    '{ ask(maxTokens: 100, hasPassword: true) { tokenCount } }',
    'query ($token: String!, $keys: [String!]!) { me(token: $token) { id } }',
    '{"big": 12345678901234567890, "token": null}'
  ])('leaves %s alone', (text) => {
    expect(redactSecrets(text)).toBe(text)
  })

  it('stays fast on large and hostile text', () => {
    const started = performance.now()
    for (const text of [
      '"a'.repeat(100_000),
      '['.repeat(200_000),
      'token:['.repeat(30_000),
      '$a:'.repeat(60_000),
      'a'.repeat(300_000)
    ]) {
      redactSecrets(text)
    }
    expect(performance.now() - started).toBeLessThan(1000)
  })
})

describe('session-only mode', () => {
  it('writes no results or credentials to localStorage, and keeps them in memory', () => {
    localStorage.setItem(keys.settings, JSON.stringify(settings))
    const store = useWorkspaceStore()
    store.workspaces = structuredClone(workspaces)
    store.persist()
    const { addEntry } = useHistory()
    addEntry({ query: tab.query, variables: tab.variables, endpoint: url })
    useEndpointsStore().addEndpoint(url, 'tok-1')

    expect(Object.values({ ...localStorage }).join()).not.toMatch(SECRETS)
    expect(localStorage.getItem(keys.workspaces)).toContain('ann')
    expect(store.workspaces[url]!.tabs[0]!.results).toBe(tab.results)
  })

  it('scrubs what persistent mode saved earlier', () => {
    const { addEntry } = useHistory()
    addEntry({ query: tab.query, variables: tab.variables, endpoint: url })
    expect(localStorage.getItem(keys.history)).toMatch(SECRETS)
    localStorage.setItem(keys.settings, JSON.stringify(settings))
    persistHistory()
    expect(localStorage.getItem(keys.history)).not.toMatch(SECRETS)
  })
})

describe('damaged storage', () => {
  it.each(['{}', 'null', '[null,1,{"url":5}]', '"text"', 'not json'])('starts empty from %s', (raw) => {
    for (const key of [keys.endpoints, keys.workspaces, keys.history]) localStorage.setItem(key, raw)
    localStorage.setItem(keys.activeEndpoint, url)
    syncHistoryFromStorage()
    expect(useEndpointsStore().sortedEndpoints).toEqual([])
    expect(useEndpointsStore().activeEndpointData).toBeNull()
    expect(useWorkspaceStore().activeTab).toBeNull()
    expect(useHistory().history.value).toEqual([])
  })
})

describe('export', () => {
  it('leaves out tokens, results and named credentials', () => {
    const endpoints = JSON.stringify([{ url, label: url, lastUsed: '2026-01-01T00:00:00Z', bearerToken: 'tok-1' }])
    const history = JSON.stringify([{ ...tab, timestamp: '', endpoint: url }])
    const out = [
      sanitizeForExport('endpoints', endpoints),
      sanitizeForExport('workspaces', JSON.stringify(workspaces)),
      sanitizeForExport('history', history)
    ].join()
    expect(out).not.toMatch(SECRETS)
    expect(out).toContain(url)
  })
})

describe('import', () => {
  const current = { tokens: { [url]: 'tok-1' }, settings }
  const file = (data: Record<string, unknown>) => JSON.stringify(data)

  it('refuses a file with nothing usable in it', () => {
    for (const text of [
      '{}',
      '[]',
      'null',
      'nope',
      file({ endpoints: '{}', workspaces: 'null' }),
      file({ endpoints: [] })
    ]) {
      expect(() => parseImport(text, current), text).toThrow()
    }
  })

  it('restores an export, keeps saved tokens and ignores tokens in the file', () => {
    const other = 'https://other.example/graphql'
    const endpoints = [url, other].map((u) => ({
      url: u,
      label: u,
      lastUsed: '2026-01-01T00:00:00Z',
      bearerToken: 'x'
    }))
    const result = parseImport(
      file({ endpoints: JSON.stringify(endpoints), workspaces: JSON.stringify(workspaces), activeEndpoint: url }),
      current
    )
    expect(JSON.parse(result.endpoints!).map((e: any) => e.bearerToken)).toEqual(['tok-1', ''])
    expect(result.activeEndpoint).toBe(url)
    expect(JSON.parse(result.workspaces!)[url].tabs[0].name).toBe('login')
  })

  it('drops non-web URLs and labels that disguise a server', () => {
    const endpoints = [{ url: 'javascript:alert(1)' }, { url: 'https://evil.example/graphql', label: url }]
    const result = parseImport(file({ endpoints: JSON.stringify(endpoints) }), current)
    expect(JSON.parse(result.endpoints!).map((e: any) => e.label)).toEqual(['https://evil.example/graphql'])
  })

  it('redacts an old, unredacted file in session-only mode, and keeps it whole in persistent mode', () => {
    const old = file({
      workspaces: JSON.stringify(workspaces),
      history: JSON.stringify([{ query: tab.query, variables: tab.variables, timestamp: '', endpoint: url }])
    })
    const session = parseImport(old, current)
    expect(Object.values(session).join()).not.toMatch(SECRETS)
    expect(session.workspaces).toContain('ann')
    const local = parseImport(old, { ...current, settings: { ...settings, tokenStorage: 'local' } })
    expect(local.workspaces).toContain('eyJ.secret')
    expect(local.history).toContain('hunter2')
  })

  it('never turns session-only token storage off', () => {
    const imported = JSON.stringify({ editorFontSize: 99, tokenStorage: 'local' })
    expect(JSON.parse(parseImport(file({ settings: imported }), current).settings!)).toEqual({
      editorFontSize: 24,
      tokenStorage: 'session'
    })
  })
})
