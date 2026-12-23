import { GraphQLError, Kind, parse } from 'graphql'

/** Why a document may not run. */
export interface QueryProblem {
  reason: 'mutation' | 'subscription' | 'syntax'
  message: string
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
        return { reason, message: `Only queries can run here: this playground does not send ${reason}s` }
      }
    }
  } catch (error) {
    return { reason: 'syntax', message: error instanceof GraphQLError ? error.message : 'Query could not be parsed' }
  }
}
