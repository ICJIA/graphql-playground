import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useEndpointsStore } from '../../app/stores/endpoints'
import { useWorkspaceStore } from '../../app/stores/workspace'
import { persistHistory, syncHistoryFromStorage, useHistory } from '../../app/composables/useHistory'
import { getTokenStorageMode } from '../../app/utils/storage'
import { parseImport, sanitizeForExport } from '../../app/utils/storedData'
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

describe('session-only mode with older data and other browser tabs', () => {
  const history = [{ query: tab.query, variables: tab.variables, timestamp: '2026-01-01T00:00:00Z', endpoint: url }]

  it('scrubs at startup what version 1.2.0 saved in this mode', async () => {
    localStorage.setItem(keys.settings, JSON.stringify(settings))
    localStorage.setItem(keys.workspaces, JSON.stringify(workspaces))
    localStorage.setItem(keys.history, JSON.stringify(history))
    syncHistoryFromStorage()
    Object.assign(globalThis, {
      defineNuxtPlugin: (setup: () => void) => setup,
      getTokenStorageMode,
      persistHistory,
      useWorkspaceStore
    })
    const plugin = (await import('../../app/plugins/storage-sync.client')).default as unknown as () => void
    plugin()
    expect(Object.values({ ...localStorage }).join()).not.toMatch(SECRETS)
    expect(localStorage.getItem(keys.workspaces)).toContain('ann')
  })

  it('keeps live results and credentials when another tab saves a redacted copy', () => {
    localStorage.setItem(keys.settings, JSON.stringify(settings))
    const store = useWorkspaceStore()
    store.workspaces = structuredClone(workspaces)
    useHistory().history.value = structuredClone(history)
    store.persist()
    persistHistory()

    store.syncFromStorage()
    syncHistoryFromStorage()
    expect(store.workspaces[url]!.tabs[0]).toEqual(tab)
    expect(useHistory().history.value).toEqual(history)

    const edited = JSON.parse(localStorage.getItem(keys.workspaces)!)
    edited[url].tabs[0].query = '{ edited }'
    localStorage.setItem(keys.workspaces, JSON.stringify(edited))
    store.syncFromStorage()
    expect(store.workspaces[url]!.tabs[0]).toEqual({ ...tab, query: '{ edited }' })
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
