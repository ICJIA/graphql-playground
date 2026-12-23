import { Kind, parse } from 'graphql'

/** The names of the operations in a document, in order; empty while it does not parse. */
export function getOperationNames(query: string): string[] {
  try {
    return parse(query, { noLocation: true }).definitions.flatMap((definition) =>
      definition.kind === Kind.OPERATION_DEFINITION && definition.name ? [definition.name.value] : []
    )
  } catch {
    return []
  }
}

/**
 * The operation to name in a request: the selected one, or the first if that is
 * gone. Undefined when the document has only one, which needs no name.
 */
export function pickOperation(query: string, selected?: string): string | undefined {
  const names = getOperationNames(query)
  if (names.length < 2) return undefined
  return selected && names.includes(selected) ? selected : names[0]
}
