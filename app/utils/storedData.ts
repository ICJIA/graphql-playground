import type { HistoryEntry } from '~/composables/useHistory'
import type { PlaygroundSettings, QueryTab, SavedEndpoint, Workspace, WorkspaceMap } from '~/types'
import { playgroundConfig } from '~~/playground.config'
import { redactSecrets } from './redactSecrets'

/**
 * Shape checks and secret redaction for everything that is read from, written
 * to, exported from or imported into browser storage.
 */

type StorageName = keyof typeof playgroundConfig.storageKeys

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const asString = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback)

function isHttpUrl(value: string): boolean {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol)
  } catch {
    return false
  }
}

function parseJson(text: unknown): unknown {
  if (typeof text !== 'string') return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

// --- Shape checks: damaged or hostile data must never stop the app from loading ---

/** Keeps only well-formed endpoints; anything that is not a list becomes an empty one. */
export function normalizeEndpoints(value: unknown): SavedEndpoint[] {
  if (!Array.isArray(value)) return []
  return value.filter(isRecord).flatMap((ep) => {
    const url = asString(ep.url)
    if (!isHttpUrl(url)) return []
    const lastUsed = asString(ep.lastUsed)
    return [
      {
        url,
        label: asString(ep.label) || url,
        lastUsed: Number.isNaN(Date.parse(lastUsed)) ? new Date(0).toISOString() : lastUsed,
        bearerToken: asString(ep.bearerToken)
      }
    ]
  })
}

function normalizeWorkspace(value: unknown): Workspace | null {
  if (!isRecord(value) || !Array.isArray(value.tabs)) return null
  const tabs: QueryTab[] = value.tabs
    .filter((tab) => isRecord(tab) && typeof tab.id === 'string')
    .map((tab) => ({
      id: tab.id,
      name: asString(tab.name, 'New Tab'),
      ...(typeof tab.autoName === 'boolean' ? { autoName: tab.autoName } : {}),
      query: asString(tab.query),
      variables: asString(tab.variables),
      results: typeof tab.results === 'string' ? tab.results : null
    }))
  if (tabs.length === 0) return null
  const activeTabId = tabs.some((tab) => tab.id === value.activeTabId) ? asString(value.activeTabId) : tabs[0]!.id
  return { tabs, activeTabId }
}

/** Keeps only workspaces that have at least one usable tab. */
export function normalizeWorkspaces(value: unknown): WorkspaceMap {
  if (!isRecord(value)) return {}
  return Object.fromEntries(
    Object.entries(value).flatMap(([url, raw]) => {
      const workspace = normalizeWorkspace(raw)
      return workspace ? [[url, workspace]] : []
    })
  )
}

/** Keeps only well-formed history entries, up to the configured maximum. */
export function normalizeHistory(value: unknown): HistoryEntry[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((entry) => isRecord(entry) && typeof entry.query === 'string')
    .map((entry) => ({
      query: entry.query,
      variables: asString(entry.variables),
      timestamp: asString(entry.timestamp),
      endpoint: asString(entry.endpoint)
    }))
    .slice(0, playgroundConfig.history.maxEntries)
}

// --- Redaction ---

/** Workspaces without results, and with credentials in queries and variables redacted. */
export function redactWorkspaces(workspaces: WorkspaceMap): WorkspaceMap {
  return Object.fromEntries(
    Object.entries(workspaces).map(([url, workspace]) => [
      url,
      {
        ...workspace,
        tabs: workspace.tabs.map((tab) => ({
          ...tab,
          query: redactSecrets(tab.query),
          variables: redactSecrets(tab.variables),
          results: null
        }))
      }
    ])
  )
}

/** History with credentials in queries and variables redacted. */
export function redactHistory(history: HistoryEntry[]): HistoryEntry[] {
  return history.map((entry) => ({
    ...entry,
    query: redactSecrets(entry.query),
    variables: redactSecrets(entry.variables)
  }))
}

/**
 * Rejoins a redacted snapshot, saved by another browser tab, with what this tab
 * holds in memory, so its results and credentials stay until it is closed.
 */
export function restoreWorkspaces(snapshot: WorkspaceMap, live: WorkspaceMap): WorkspaceMap {
  return Object.fromEntries(
    Object.entries(snapshot).map(([url, workspace]) => {
      const tabs = workspace.tabs.map((tab) => {
        const mine = live[url]?.tabs?.find((candidate) => candidate.id === tab.id)
        if (!mine) return tab
        return {
          ...tab,
          query: tab.query === redactSecrets(mine.query) ? mine.query : tab.query,
          variables: tab.variables === redactSecrets(mine.variables) ? mine.variables : tab.variables,
          results: tab.results ?? mine.results
        }
      })
      return [url, { ...workspace, tabs }]
    })
  )
}

/** The same for history. */
export function restoreHistory(snapshot: HistoryEntry[], live: HistoryEntry[]): HistoryEntry[] {
  const originals = new Map(redactHistory(live).map((entry, index) => [JSON.stringify(entry), live[index]!]))
  return snapshot.map((entry) => originals.get(JSON.stringify(entry)) ?? entry)
}

// --- Export and import ---

/** Prepares one stored value for an export file: no bearer tokens, no results, no named credentials. */
export function sanitizeForExport(name: string, value: string | null): string | null {
  if (value === null) return null
  const parsed = parseJson(value)
  if (name === 'endpoints') {
    return JSON.stringify(normalizeEndpoints(parsed).map((ep) => ({ ...ep, bearerToken: '' })))
  }
  if (name === 'workspaces') return JSON.stringify(redactWorkspaces(normalizeWorkspaces(parsed)))
  if (name === 'history') return JSON.stringify(redactHistory(normalizeHistory(parsed)))
  return value
}

/**
 * Validates an export file and returns the values to store. Throws when the
 * file holds nothing usable, so a bad file never overwrites good data.
 *
 * Tokens in the file are ignored and `current.tokens` are kept. A label is
 * reset to its URL, so a file cannot pass one server off as another. The
 * token storage mode is never changed, and in session-only mode the file's
 * results and credentials are dropped, as they are from everything else saved.
 */
export function parseImport(
  text: string,
  current: { tokens: Record<string, string>; settings: PlaygroundSettings }
): Partial<Record<StorageName, string>> {
  const data = JSON.parse(text)
  if (!isRecord(data)) throw new Error('Not an export file')

  const result: Partial<Record<StorageName, string>> = {}
  const sessionOnly = current.settings.tokenStorage === 'session'

  const imported = normalizeWorkspaces(parseJson(data.workspaces))
  const workspaces = sessionOnly ? redactWorkspaces(imported) : imported
  if (Object.keys(workspaces).length > 0) result.workspaces = JSON.stringify(workspaces)

  const endpoints = normalizeEndpoints(parseJson(data.endpoints)).map((ep) => ({
    ...ep,
    label: ep.url,
    bearerToken: Object.hasOwn(current.tokens, ep.url) ? current.tokens[ep.url]! : ''
  }))
  if (endpoints.length > 0) {
    result.endpoints = JSON.stringify(endpoints)
    const active = asString(data.activeEndpoint)
    const usable = endpoints.some((ep) => ep.url === active) && Object.hasOwn(workspaces, active)
    result.activeEndpoint = usable ? active : ''
  }

  const history = normalizeHistory(parseJson(data.history))
  if (history.length > 0) result.history = JSON.stringify(sessionOnly ? redactHistory(history) : history)

  const settings = parseJson(data.settings)
  if (isRecord(settings) && typeof settings.editorFontSize === 'number') {
    const editorFontSize = Math.max(10, Math.min(24, Math.round(settings.editorFontSize)))
    result.settings = JSON.stringify({ ...current.settings, editorFontSize })
  }

  if (Object.keys(result).length === 0) throw new Error('Nothing to import')
  return result
}
