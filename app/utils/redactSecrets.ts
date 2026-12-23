import { Kind, parse, parseValue } from 'graphql'

const REDACTED = '"[redacted]"'
const SECRET_NAME =
  /passw(or)?d|pwd|passphrase|secret|token|jwt|bearer|(api|private|access)[-_]?key|authorization|credential/i
const PAGINATION_TOKEN = /^(next|prev|previous|page|continuation|sync)[-_]?token$/i
/** Names such as `maxTokens`, whose number is an amount and not a credential. */
const AMOUNT = /(tokens|count|limit)$/i

const WORD = /[\w-]+/y
const NUMBER = /-?\d[\w.+-]*/y
const QUOTED_NAME = /'([\w-]+)'/y
const EMBEDDED_CODE = /^\s*([{[#]|(query|mutation|subscription|fragment)\b)/
/** Code inside a string inside code… beyond this depth the whole string is redacted. */
const MAX_DEPTH = 5

/** Where a value may start, whatever surrounds it: after `name:`, `\"name\":` or `$name: Type =`. */
const LOOSE_NAME = /\$(\w+)\s*:[\w![\]\s]+=[\s#]*|(?<![\w$-])([\w-]+)\\*["']?\s*:[\s#]*/g
/** A string or number, possibly cut short, or a word that lost its opening quote. */
const LOOSE_VALUE = /\\*"(?:[^"\\\n]|\\.)*"?|'[^'\n]*'?|-?\d[\w.+-]*|[^\s"',:[\]{}()$]+\\*"/y

const isSecretName = (name: string) => SECRET_NAME.test(name) && !PAGINATION_TOKEN.test(name)

function matchAt(pattern: RegExp, text: string, index: number): RegExpExecArray | null {
  pattern.lastIndex = index
  return pattern.exec(text)
}

function lineEnd(text: string, start: number): number {
  const end = text.indexOf('\n', start)
  return end === -1 ? text.length : end
}

/** Returns the end of a run of comment lines, so that a value spread over several is read whole. */
function commentEnd(text: string, start: number): number {
  let end = lineEnd(text, start)
  let next = end
  while (next < text.length) {
    if (text[next] === '#') end = next = lineEnd(text, next)
    else if (/\s/.test(text[next]!)) next++
    else break
  }
  return end
}

/** Skips what GraphQL ignores between tokens: white space, commas and comments. */
function skipIgnored(text: string, start: number): number {
  let i = start
  while (i < text.length) {
    if (text[i] === '#') i = lineEnd(text, i)
    else if (/[\s,]/.test(text[i]!)) i++
    else break
  }
  return i
}

/** Returns where the value after a name starts, or -1 when no colon follows the name. */
function skipColon(text: string, start: number): number {
  const colon = skipIgnored(text, start)
  return text[colon] === ':' ? skipIgnored(text, colon + 1) : -1
}

/** Returns where the default in `$name: Type = default` starts, or -1 when there is none. */
function skipToDefault(text: string, start: number): number {
  let i = skipColon(text, start)
  if (i === -1) return -1
  while (i < text.length && /[\w![\]]/.test(text[i]!)) i = skipIgnored(text, i + 1)
  return text[i] === '=' ? skipIgnored(text, i + 1) : -1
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

/** Finds the end of a literal at `start`: a string, number, list or object. Returns -1 for anything else. */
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
    } else if (char === '#') {
      i = lineEnd(text, i)
    } else {
      if (char === '[' || char === '{') depth++
      if (char === ']' || char === '}') depth--
      i++
      if (depth === 0) return i
    }
  }
  return text.length
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Decodes a quoted string as JSON or, failing that, as GraphQL, which allows tabs and `\u{…}`. */
function decodeString(source: string): string | undefined {
  const json = parseJson(source)
  if (typeof json === 'string') return json
  try {
    const node = parseValue(source, { noLocation: true })
    return node.kind === Kind.STRING ? node.value : undefined
  } catch {
    return undefined
  }
}

/** Redacts JSON or GraphQL carried inside a string; returns the string unchanged when there is none. */
function redactEmbedded(source: string, closed: boolean, depth: number): string {
  const isBlock = source.startsWith('"""')
  const inner = isBlock
    ? source.slice(3, closed ? -3 : undefined).replaceAll('\\"""', '"""')
    : decodeString(closed ? source : `${source}"`)
  if (inner === undefined) return redactLoosely(source)
  if (!EMBEDDED_CODE.test(inner)) return source
  if (depth >= MAX_DEPTH) return REDACTED

  const redacted = redactSecrets(inner, depth + 1)
  if (redacted === inner) return source
  if (isBlock) return `"""${redacted.replaceAll('"""', '\\"""')}${closed ? '"""' : ''}`
  const quoted = JSON.stringify(redacted)
  return closed ? quoted : quoted.slice(0, -1)
}

/** Redacts by pattern alone, for comments and for text whose quotes cannot be trusted. */
function redactLoosely(text: string): string {
  let out = ''
  let copied = 0
  for (const match of text.matchAll(LOOSE_NAME)) {
    const name = match[1] ?? match[2]!
    const start = match.index + match[0].length
    if (start < copied || !isSecretName(name)) continue
    const value = matchAt(LOOSE_VALUE, text, start)?.[0] ?? ''
    if (/^-?\d/.test(value) && AMOUNT.test(name)) continue
    const isNested = text[start] === '[' || text[start] === '{' || text.startsWith('"""', start)
    const end = isNested ? readValue(text, start, name) : start + value.length
    if (end === start) continue
    out += text.slice(copied, start) + REDACTED
    copied = end
  }
  return out + text.slice(copied)
}

/** True for a complete JSON value or GraphQL document. */
function isWellFormed(text: string): boolean {
  if (parseJson(text) !== undefined) return true
  try {
    parse(text, { noLocation: true })
    return true
  } catch {
    return false
  }
}

/**
 * Replaces literal values whose name looks like a credential (`password`,
 * `apiKey`, `jwt`…): strings, numbers, and whole lists and objects.
 *
 * It scans the text once, so it covers GraphQL and JSON alike and keeps the
 * user's formatting. Text that does not parse, such as a query still being
 * typed, gets a second pass that does not rely on its quotes matching up.
 */
export function redactSecrets(text: string, depth = 0): string {
  if (!SECRET_NAME.test(text)) return text

  let out = ''
  let i = 0

  /** Copies the source up to `end`, redacting any comments on the way. */
  const copyTo = (end: number) => {
    const source = text.slice(i, end)
    out += source.includes('#') ? redactLoosely(source) : source
    i = end
  }

  /** Moves to the value at `start` and replaces it if `name` calls for it. */
  const redactValue = (name: string, start: number) => {
    copyTo(start)
    const end = isSecretName(name) ? readValue(text, start, name) : -1
    if (end === -1) return
    out += REDACTED
    i = end
  }

  while (i < text.length) {
    const char = text[i]!

    if (char === '#') {
      copyTo(commentEnd(text, i))
    } else if (char === '"') {
      const { end, closed } = readString(text, i)
      const source = text.slice(i, end)
      const value = skipColon(text, end)
      out += value === -1 ? redactEmbedded(source, closed, depth) : source
      i = end
      if (value !== -1) redactValue(source.slice(1, closed ? -1 : undefined), value)
    } else if (char === '$') {
      const name = matchAt(WORD, text, i + 1)?.[0] ?? ''
      copyTo(i + 1 + name.length)
      const value = skipToDefault(text, i)
      if (value !== -1) redactValue(name, value)
    } else {
      const name = matchAt(QUOTED_NAME, text, i) ?? matchAt(WORD, text, i)
      copyTo(i + (name?.[0].length ?? 1))
      const value = name ? skipColon(text, i) : -1
      if (name && value !== -1) redactValue(name[1] ?? name[0], value)
    }
  }
  return isWellFormed(text) ? out : redactLoosely(out)
}
