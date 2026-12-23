import { describe, it, expect } from 'vitest'
import { parse } from 'yaml'
import { extractRows, flattenObject, toCsv, toMarkdownTable, toTypeScript, toYaml } from '../../app/utils/exportFormats'

describe('flattenObject', () => {
  it('flattens nested objects with dot notation', () => {
    const result = flattenObject({ a: { b: { c: 1 } } })
    expect(result).toEqual({ 'a.b.c': 1 })
  })

  it('handles arrays of primitives', () => {
    const result = flattenObject({ tags: ['a', 'b', 'c'] })
    expect(result).toEqual({ tags: 'a, b, c' })
  })

  it('stringifies arrays of objects', () => {
    const result = flattenObject({ items: [{ id: 1 }, { id: 2 }] })
    expect(result.items).toBe(JSON.stringify([{ id: 1 }, { id: 2 }]))
  })

  it('handles flat objects unchanged', () => {
    const result = flattenObject({ name: 'Alice', age: 30 })
    expect(result).toEqual({ name: 'Alice', age: 30 })
  })

  it('handles null and undefined values', () => {
    const result = flattenObject({ a: null, b: undefined })
    expect(result.a).toBeNull()
    expect(result.b).toBeUndefined()
  })
})

describe('extractRows', () => {
  it('extracts array from data.field', () => {
    const data = {
      data: {
        users: [
          { id: 1, name: 'A' },
          { id: 2, name: 'B' }
        ]
      }
    }
    const rows = extractRows(data)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toEqual({ id: 1, name: 'A' })
    expect(rows[1]).toEqual({ id: 2, name: 'B' })
  })

  it('wraps single object in data as one row', () => {
    const data = { data: { user: 'Alice', role: 'admin' } }
    const rows = extractRows(data)
    expect(rows).toHaveLength(1)
  })

  it('returns empty array for null', () => {
    expect(extractRows(null)).toEqual([])
  })

  it('handles arrays of nested objects', () => {
    const data = { data: { posts: [{ title: 'Hi', author: { name: 'A' } }] } }
    const rows = extractRows(data)
    expect(rows[0]).toEqual({ title: 'Hi', 'author.name': 'A' })
  })
})

describe('toCsv', () => {
  it('converts array result to CSV', () => {
    const data = {
      data: {
        users: [
          { id: 1, name: 'Alice' },
          { id: 2, name: 'Bob' }
        ]
      }
    }
    const csv = toCsv(data)
    expect(csv).toContain('id,name')
    expect(csv).toContain('1,Alice')
    expect(csv).toContain('2,Bob')
  })

  it('escapes commas in values', () => {
    const data = { data: { items: [{ note: 'a, b, c' }] } }
    const csv = toCsv(data)
    expect(csv).toContain('"a, b, c"')
  })

  it('escapes double quotes in values', () => {
    const data = { data: { items: [{ note: 'say "hello"' }] } }
    const csv = toCsv(data)
    expect(csv).toContain('"say ""hello"""')
  })

  it('returns empty string for null data', () => {
    expect(toCsv(null)).toBe('')
  })

  it('defuses spreadsheet formulas but leaves numbers alone', () => {
    const csv = toCsv({ data: { items: [{ a: '=1+1', b: '@SUM(A1)', c: '+1', d: '-x', e: -5 }] } })
    expect(csv.split('\n')[1]).toBe("'=1+1,'@SUM(A1),'+1,'-x,-5")
  })

  it('quotes a formula that also needs CSV quoting', () => {
    const csv = toCsv({ data: { items: [{ a: '=HYPERLINK("http://x","y")' }] } })
    expect(csv).toContain(`"'=HYPERLINK(""http://x"",""y"")"`)
  })
})

describe('toMarkdownTable', () => {
  it('creates a markdown table from array data', () => {
    const data = { data: { users: [{ id: 1, name: 'Alice' }] } }
    const md = toMarkdownTable(data)
    expect(md).toContain('| id | name |')
    expect(md).toContain('| --- | --- |')
    expect(md).toContain('| 1 | Alice |')
  })

  it('escapes pipes in values', () => {
    const data = { data: { items: [{ note: 'a | b' }] } }
    const md = toMarkdownTable(data)
    expect(md).toContain('a \\| b')
  })

  it('returns fallback for no data', () => {
    expect(toMarkdownTable(null)).toBe('_No tabular data_')
  })
})

describe('toYaml', () => {
  it('converts simple object', () => {
    const yaml = toYaml({ name: 'Alice', active: true })
    expect(yaml).toContain('name: Alice')
    expect(yaml).toContain('active: true')
  })

  it('handles nested objects with indentation', () => {
    const yaml = toYaml({ user: { name: 'Alice' } })
    expect(yaml).toContain('user:')
    expect(yaml).toContain('  name: Alice')
  })

  it('handles arrays', () => {
    const yaml = toYaml({ tags: ['a', 'b'] })
    expect(yaml).toContain('tags:')
    expect(yaml).toContain('  - a')
    expect(yaml).toContain('  - b')
  })

  it('quotes strings that look like numbers', () => {
    const yaml = toYaml({ code: '12345' })
    expect(yaml).toContain('"12345"')
  })

  it('quotes strings containing colons', () => {
    const yaml = toYaml({ note: 'key: value' })
    expect(yaml).toContain('"key: value"')
  })

  it('handles null values', () => {
    const yaml = toYaml({ a: null })
    expect(yaml).toContain('a: null')
  })

  it('handles empty arrays', () => {
    const yaml = toYaml({ items: [] })
    expect(yaml).toContain('items:')
    expect(yaml).toContain('[]')
  })

  it('handles empty objects', () => {
    const yaml = toYaml({ meta: {} })
    expect(yaml).toContain('meta:')
    expect(yaml).toContain('{}')
  })
})

describe('toYaml round trip', () => {
  const strings = [
    'yes',
    'no',
    '~',
    'Null',
    'True',
    '- item',
    '* star',
    '& amp',
    '! bang',
    '@handle',
    '`tick`',
    '%dir',
    '> quote',
    '| pipe',
    '? q',
    'key:',
    'a: b',
    '-1.5',
    '.5',
    '1e3',
    '2026-01-01',
    ' lead',
    'trail ',
    'tab\there',
    'cr\rhere',
    'plain text',
    "it's fine",
    ', x',
    '=1',
    '',
    '# hash',
    'new\nline',
    'naïve café',
    'back\\slash "q"'
  ]

  it.each(strings)('gives %j back unchanged from a YAML parser', (value) => {
    const data = { data: { value, list: [value], [value || 'k']: 1 } }
    expect(parse(toYaml(data))).toEqual(data)
  })
})

describe('toTypeScript', () => {
  it('wraps data as const export', () => {
    const ts = toTypeScript({ data: { id: 1 } })
    expect(ts).toContain('export const queryResult =')
    expect(ts).toContain('as const;')
    expect(ts).toContain('"id": 1')
  })

  it('preserves full JSON structure', () => {
    const input = { data: { users: [{ id: 1 }] } }
    const ts = toTypeScript(input)
    expect(ts).toContain(JSON.stringify(input, null, 2))
  })
})
