import { GraphQLError, Kind, parse } from 'graphql'

/** Why a document may not run. */
export interface QueryProblem {
  reason: 'mutation' | 'subscription' | 'syntax'
  message: string
}

/** Names under which GraphQL servers accept a request, or a stored one, in the URL. */
const REQUEST_PARAMETER =
  /^(query|mutation|operations?|operationname|variables|extensions|map|id|queryid|doc_?id|documentid|hash)$/

/**
 * True when an endpoint URL carries a GraphQL request of its own. Some servers run
 * that one instead of the one in the body, which is the only one checked here.
 */
export function hasRequestInUrl(url: URL): boolean {
  // `query[]` and `query.x` count as `query`, as some servers read them
  return [...url.searchParams.keys()].some((key) => REQUEST_PARAMETER.test(key.trim().toLowerCase().split(/[[.]/)[0]!))
}

/**
 * Checks that a document only reads data. Any mutation or subscription in it rules
 * out the whole document, whichever operation is selected. So does text that does
 * not parse, since nobody can tell what an API would make of it.
 */
export function findQueryProblem(query: string): QueryProblem | undefined {
  try {
    for (const definition of parse(query, { noLocation: true }).definitions) {
      if (definition.kind === Kind.OPERATION_DEFINITION && definition.operation !== 'query') {
        const reason = definition.operation
        return { reason, message: `Only queries are allowed here, not ${reason}s` }
      }
    }
  } catch (error) {
    return { reason: 'syntax', message: error instanceof GraphQLError ? error.message : 'Query could not be parsed' }
  }
}
