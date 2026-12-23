import type { HistoryEntry } from '~/composables/useHistory'
import type { PlaygroundSettings, QueryTab, SavedEndpoint, Workspace, WorkspaceMap } from '~/types'
import { playgroundConfig } from '~~/playground.config'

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

const REDACTED = '"[redacted]"'
const SECRET_NAME =
  /passw(or)?d|pwd|passphrase|secret|token|jwt|bearer|(api|private|access)[-_]?key|authorization|credential/i
const PAGINATION_TOKEN = /^(next|prev|previous|page|continuation|sync)[-_]?token$/i
/** Names such as `maxTokens`, whose number is an amount and not a credential. */
const AMOUNT = /(tokens|count|limit)$/i

const COLON = /\s*:\s*/y
const WORD = /[\w-]+/y
const NUMBER = /-?\d[\w.+-]*/y
const QUOTED_NAME = /'([\w-]+)'(?=\s*:)/y
const VARIABLE_DEFAULT = /\$(\w+)\s*:[\w![\]\s]+=\s*/y
const EMBEDDED_CODE = /^\s*([{[]|(query|mutation|subscription)\b)/

function matchAt(pattern: RegExp, text: string, index: number): RegExpExecArray | null {
  pattern.lastIndex = index
  return pattern.exec(text)
}

/** Finds the end of the string that opens at `start`. One that is never closed ends with its line. */
function readString(text: string, start: number): { end: number; closed: boolean } {
  if (text.startsWith('"""', start)) {
    let close = text.indexOf('"""', start + 3)
    while (close !== -1 && text[close - 1] === '\\') close = text.indexOf('"""', close + 3)
    return close === -1 ? { end: text.length, closed: false } : { end: close + 3, closed: true }
  }
  let i = start + 1
  while (i < text.length && text[i] !== '\n') {
    if (text[i] === text[start]) return { end: i + 1, closed: true }
    i += text[i] === '\\' ? 2 : 1
  }
  return { end: Math.min(i, text.length), closed: false }
}

/** Finds the end of a literal value at `start`: a string, number, list or object. Returns -1 for anything else. */
function readValue(text: string, start: number, name: string): number {
  const first = text[start]
  if (first === '"' || first === "'") return readString(text, start).end
  if (first !== '[' && first !== '{') {
    const number = AMOUNT.test(name) ? null : matchAt(NUMBER, text, start)
    return number ? start + number[0].length : -1
  }
  let depth = 0
  let i = start
  while (i < text.length) {
    const char = text[i]!
    if (char === '"') {
      i = readString(text, i).end
      continue
    }
    if (char === '[' || char === '{') depth++
    if (char === ']' || char === '}') depth--
    i++
    if (depth === 0) return i
  }
  return text.length
}

/** Redacts JSON or GraphQL carried inside a string; returns the string unchanged when there is none. */
function redactEmbedded(source: string, closed: boolean): string {
  if (source.startsWith('"""')) {
    const inner = source.slice(3, closed ? -3 : undefined)
    return EMBEDDED_CODE.test(inner) ? `"""${redactSecrets(inner)}${closed ? '"""' : ''}` : source
  }
  const inner = parseJson(closed ? source : `${source}"`)
  if (typeof inner !== 'string' || !EMBEDDED_CODE.test(inner)) return source
  const redacted = redactSecrets(inner)
  if (redacted === inner) return source
  const quoted = JSON.stringify(redacted)
  return closed ? quoted : quoted.slice(0, -1)
}

/**
 * Replaces literal values whose name looks like a credential (`password`,
 * `apiKey`, `jwt`…): strings, numbers, and whole lists and objects.
 *
 * It scans the text once instead of parsing it, so it covers GraphQL and JSON
 * alike, keeps the user's formatting and comments, and works on text that is
 * still being typed.
 */
export function redactSecrets(text: string): string {
  let out = ''
  let i = 0

  /** Copies the source up to `end`. */
  const copyTo = (end: number) => {
    out += text.slice(i, end)
    i = end
  }
  /** Replaces the value at `i` if `name` calls for it. */
  const redactValueOf = (name: string) => {
    if (!SECRET_NAME.test(name) || PAGINATION_TOKEN.test(name)) return
    const end = readValue(text, i, name)
    if (end === -1) return
    out += REDACTED
    i = end
  }

  while (i < text.length) {
    const char = text[i]!

    if (char === '"') {
      const { end, closed } = readString(text, i)
      const colon = matchAt(COLON, text, end)
      if (colon) {
        const name = text.slice(i + 1, closed ? end - 1 : end)
        copyTo(end + colon[0].length)
        redactValueOf(name)
      } else {
        out += redactEmbedded(text.slice(i, end), closed)
        i = end
      }
      continue
    }

    if (char === '$') {
      const variable = matchAt(VARIABLE_DEFAULT, text, i)
      const name = matchAt(WORD, text, i + 1)
      copyTo(i + (variable?.[0].length ?? 1 + (name?.[0].length ?? 0)))
      if (variable) redactValueOf(variable[1]!)
      continue
    }

    const name = matchAt(QUOTED_NAME, text, i) ?? matchAt(WORD, text, i)
    if (!name) {
      copyTo(i + 1)
      continue
    }
    copyTo(i + name[0].length)
    const colon = matchAt(COLON, text, i)
    if (colon) {
      copyTo(i + colon[0].length)
      redactValueOf(name[1] ?? name[0])
    }
  }
  return out
}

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
