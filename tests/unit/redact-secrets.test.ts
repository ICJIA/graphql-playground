import { describe, expect, it } from 'vitest'
import { redactSecrets } from '../../app/utils/redactSecrets'

/** Each `LEAK` is a credential; `lines` joins its arguments with line breaks. */
const lines = (...parts: string[]) => parts.join('\n')

describe('redactSecrets', () => {
  it.each([
    [
      'a query argument',
      '{ login(password: "LEAK", user: "ann") { jwt } }',
      '{ login(password: "[redacted]", user: "ann") { jwt } }'
    ],
    [
      'JSON names',
      '{"access_token": "LEAK", "api-key": "a\\"LEAK"}',
      '{"access_token": "[redacted]", "api-key": "[redacted]"}'
    ],
    ['a list', '{"tokens": ["LEAK", "LEAK"], "first": 5}', '{"tokens": "[redacted]", "first": 5}'],
    ['an object', '{"credentials": {"user": "LEAK", "n": [1, "}"]}}', '{"credentials": "[redacted]"}'],
    ['a number', '{"password": 123456}', '{"password": "[redacted]"}'],
    [
      'a nested name',
      '{"in": [{"client_secret": "LEAK", "id": 3}]}',
      '{"in": [{"client_secret": "[redacted]", "id": 3}]}'
    ],
    ['JSON in a string', '{"body": "{\\"password\\":\\"LEAK\\"}"}', '{"body": "{\\"password\\":\\"[redacted]\\"}"}'],
    [
      'JSON in a string with a tab',
      '{ a(b: "{\\"token\\":\t\\"LEAK\\"}") }',
      '{ a(b: "{\\"token\\":\\t\\"[redacted]\\"}") }'
    ],
    [
      'JSON in a string with a GraphQL escape',
      '{ a(b: "{\\"n\\u{22}:1,\\"token\\":\\"LEAK\\"}") }',
      '{ a(b: "{\\"n\\":1,\\"token\\":\\"[redacted]\\"}") }'
    ],
    ['a block string', lines('{ a(password: """LEAK', '"LEAK""") { id } }'), '{ a(password: "[redacted]") { id } }'],
    [
      'code in a block string',
      '{ a(q: """{ b(c: \\"""d\\""", token: "LEAK") }""") }',
      '{ a(q: """{ b(c: \\"""d\\""", token: "[redacted]") }""") }'
    ],
    [
      'an input object',
      '{ a(in: {apiKeys: ["LEAK"], id: 3}) { id } }',
      '{ a(in: {apiKeys: "[redacted]", id: 3}) { id } }'
    ],
    [
      'a variable default',
      'query ($a: Int $password: String! = "LEAK", $ids: [ID!] = ["7"]) { a }',
      'query ($a: Int $password: String! = "[redacted]", $ids: [ID!] = ["7"]) { a }'
    ]
  ])('redacts %s', (_what, text, expected) => {
    expect(redactSecrets(text)).toBe(expected)
  })

  it.each([
    [
      'a commented-out value',
      lines("# don't", '# password: "LEAK"', '{ a }'),
      lines("# don't", '# password: "[redacted]"', '{ a }')
    ],
    [
      'quotes in a comment',
      lines('# """ [ {', '{ a(token: "LEAK") }'),
      lines('# """ [ {', '{ a(token: "[redacted]") }')
    ],
    [
      'comments around the colon',
      lines('{ a(token # or ]', ': # "', ' "LEAK", id: 3) }'),
      lines('{ a(token # or ]', ': # "', ' "[redacted]", id: 3) }')
    ],
    [
      'a block string in a comment',
      lines('# token: """a "b"', '# LEAK"""', '{ a }'),
      lines('# token: "[redacted]"', '{ a }')
    ],
    [
      'a nested list in a comment',
      lines('# tokens: [["a"], "LEAK"]', '{ a }'),
      lines('# tokens: "[redacted]"', '{ a }')
    ],
    [
      'a value on the next comment line',
      lines('# password:', '#   "LEAK"', '{ a }'),
      lines('# password:', '#   "[redacted]"', '{ a }')
    ],
    [
      'a comment in a list',
      lines('{ a(tokens: ["LEAK" # ]', ' "LEAK"], id: 3) }'),
      '{ a(tokens: "[redacted]", id: 3) }'
    ]
  ])('is not confused by %s', (_what, text, expected) => {
    expect(redactSecrets(text)).toBe(expected)
  })

  it.each([
    ['an open string', '{"password": "LEAK', '{"password": "[redacted]"'],
    ['open JSON in a string', '{"body": "{\\"jwt\\":\\"LEAK\\",\\', '{"body": "{\\"jwt\\":"[redacted]"\\'],
    ['a missing opening quote', '{"apiKey":LEAK", "id":"7"}', '{"apiKey":"[redacted]", "id":"7"}'],
    ['an open list', '{"tokens": ["LEAK", "LE', '{"tokens": "[redacted]"'],
    ['single quotes', "{'password': 'LEAK'}", '{\'password\': "[redacted]"}'],
    ['a missing quote', '{"user: "ann", "password": "LEAK"}', '{"user: "ann", "password": "[redacted]"}'],
    [
      'an open block string',
      lines('{ a(n: """x) }', '{ login(password: "LEAK") }'),
      lines('{ a(n: """x) }', '{ login(password: "[redacted]") }')
    ],
    [
      'an open query',
      'query ($tokens: [String!]) { a(token: "LEAK", b: "c"',
      'query ($tokens: [String!]) { a(token: "[redacted]", b: "c"'
    ]
  ])('redacts text that does not parse: %s', (_what, text, expected) => {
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

  it('stays fast and never throws on large and hostile text', () => {
    const parts = [
      '"a',
      '[',
      'token:[',
      '$a:',
      'a',
      'token ',
      '# token: ',
      '$token: [ ',
      "'token",
      '\\"',
      'token: {"',
      '\\"""{'
    ]
    const started = performance.now()
    for (const part of parts) redactSecrets('token """{' + part.repeat(100_000 / part.length))
    for (const part of parts) redactSecrets('token ' + part.repeat(100_000 / part.length))
    expect(performance.now() - started).toBeLessThan(3000)
  })
})
