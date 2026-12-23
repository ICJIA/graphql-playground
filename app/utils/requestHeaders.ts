import type { SavedEndpoint } from '~/types'
import { isForwardableHeader, isHeaderValue } from '~~/shared/utils/headers'

/**
 * The headers to send with a request to an endpoint: its custom headers, and its
 * bearer token unless a custom `Authorization` header replaces it. Rows that are
 * incomplete or that the proxy would refuse are left out.
 */
export function buildRequestHeaders(endpoint: Pick<SavedEndpoint, 'bearerToken' | 'headers'>): Record<string, string> {
  const headers = new Map<string, [name: string, value: string]>()
  if (endpoint.bearerToken) headers.set('authorization', ['Authorization', `Bearer ${endpoint.bearerToken}`])
  for (const header of endpoint.headers ?? []) {
    const name = header.name.trim()
    const value = header.value.trim()
    if (value && isForwardableHeader(name) && isHeaderValue(value)) headers.set(name.toLowerCase(), [name, value])
  }
  return Object.fromEntries(headers.values())
}
