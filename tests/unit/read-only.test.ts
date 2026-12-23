import { describe, expect, it } from 'vitest'
import { getIntrospectionQuery } from 'graphql'
import { playgroundConfig } from '../../playground.config'
import { findQueryProblem, hasRequestInUrl } from '../../shared/utils/readOnly'

const reason = (query: string) => findQueryProblem(query)?.reason

describe('findQueryProblem', () => {
  it('allows queries, introspection and the word mutation where it is only text', () => {
    const queries = ['{ a }', 'query A { a } query B { ...F } fragment F on T { b }', getIntrospectionQuery()]
    queries.push(
      '# mutation { a }\n{ a }',
      '{ a(text: "mutation { b }") }',
      '{ mutation { a } }',
      'query mutation { a }'
    )
    queries.push(...playgroundConfig.exampleEndpoints.map((ep) => ep.exampleQuery))
    for (const query of queries) expect(reason(query), query).toBeUndefined()
  })

  it('refuses a mutation however it is written or hidden', () => {
    const mutations = ['mutation { a }', 'mutation A($x: Int) @d { a(x: $x) }', '\uFEFF,,\n# note\nmutation{a}']
    mutations.push(
      'query A { a } mutation B { b }',
      'fragment F on T { c } mutation { ...F }',
      '{ a } # }\rmutation { b }'
    )
    for (const query of mutations) expect(reason(query), query).toBe('mutation')
  })

  it('refuses subscriptions, and text that does not parse', () => {
    expect(reason('subscription { a }')).toBe('subscription')
    for (const query of ['', 'MUTATION { a }', 'mutation { a', '{ a } mutation', '{'.repeat(50_000)]) {
      expect(reason(query), query.slice(0, 20)).toBe('syntax')
    }
  })
})

describe('hasRequestInUrl', () => {
  const check = (search: string) => hasRequestInUrl(new URL(`https://api.example/graphql${search}`))

  it('finds a request in the URL, however the name is written', () => {
    const searches = ['?query=mutation{a}', '?key=1&QUERY=x', '?%71uery=x', '?query[]=x', '?query[a]=x', '?+query=x']
    searches.push('?operationName=B', '?variables={}', '?extensions={}', '?documentId=1', '?doc_id=1', '?query')
    for (const search of searches) expect(check(search), search).toBe(true)
  })

  it('leaves other parameters alone', () => {
    for (const search of ['', '?key=abc', '?api_key=query', '?version=2&env=prod'])
      expect(check(search), search).toBe(false)
  })
})
