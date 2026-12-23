/**
 * GraphQL Proxy Server Route
 *
 * Forwards GraphQL requests from the browser to external endpoints,
 * bypassing CORS restrictions. Includes security hardening to prevent
 * SSRF, header injection, and abuse. Read-only: it refuses mutations.
 *
 * Other websites cannot use it through a visitor's browser (origin check).
 * That check is not authentication: a script can send any Origin header.
 */

import { lookup } from 'node:dns/promises'
import { playgroundConfig } from '../../playground.config'
import { findQueryProblem, hasRequestInUrl } from '../../shared/utils/readOnly'
import { pinnedRequest, UpstreamError } from '../utils/pinned-request'
import { getRequestOrigin, isAllowedOrigin, isPrivateIP, sanitizeHeaders, unbracketHost } from '../utils/proxy-security'

const ALLOWED_ORIGINS: readonly string[] = playgroundConfig.proxy.allowedOrigins
const BLOCKED_HOSTNAMES: readonly string[] = playgroundConfig.proxy.blockedHostnames
const MAX_QUERY_LENGTH = playgroundConfig.proxy.maxQueryLength
const REQUEST_TIMEOUT = playgroundConfig.proxy.requestTimeout
const MAX_RESPONSE_SIZE = playgroundConfig.proxy.maxResponseSize
const RATE_LIMIT_WINDOW = playgroundConfig.proxy.rateLimitWindow
const RATE_LIMIT_MAX = playgroundConfig.proxy.rateLimitMax

/**
 * In-memory sliding window rate limiter keyed by client IP.
 * Effective within a single warm serverless function instance.
 * Entries are lazily pruned on each check.
 */
const rateLimitMap = new Map<string, number[]>()

function isRateLimited(ip: string): boolean {
  const now = Date.now()
  const windowStart = now - RATE_LIMIT_WINDOW

  let timestamps = rateLimitMap.get(ip)
  if (timestamps) {
    // Prune entries outside the window
    timestamps = timestamps.filter((t) => t > windowStart)
  } else {
    timestamps = []
  }

  if (timestamps.length >= RATE_LIMIT_MAX) {
    rateLimitMap.set(ip, timestamps)
    return true
  }

  timestamps.push(now)
  rateLimitMap.set(ip, timestamps)

  // Lazy eviction: if the map grows beyond 10 000 IPs, clear stale entries
  if (rateLimitMap.size > 10_000) {
    for (const [key, ts] of rateLimitMap) {
      if (ts.every((t) => t <= windowStart)) rateLimitMap.delete(key)
    }
  }

  return false
}

/**
 * Extracts the GraphQL operation name from a query string for logging.
 * Returns the operation name or 'anonymous' if none found.
 */
function extractOperationName(query: string): string {
  const match = query.match(/(?:query|mutation|subscription)\s+(\w+)/)
  return match?.[1] || 'anonymous'
}

/**
 * Logs a structured proxy request entry for Netlify function logs.
 * Format is designed for easy parsing and abuse detection.
 */
function logProxyRequest(entry: {
  status: 'ok' | 'blocked' | 'error'
  statusCode: number
  hostname?: string
  origin?: string
  reason?: string
  operation?: string
  queryLength?: number
  durationMs?: number
  ip?: string
}) {
  const log = {
    proxy: true,
    ts: new Date().toISOString(),
    ...entry
  }
  // Use console.log for ok/blocked, console.warn for errors — all visible in Netlify logs
  if (entry.status === 'error') {
    console.warn('[proxy]', JSON.stringify(log))
  } else {
    console.log('[proxy]', JSON.stringify(log))
  }
}

/**
 * Main proxy handler that validates the incoming request, enforces security checks
 * (origin, HTTPS, SSRF, query length), and forwards the GraphQL query to the target endpoint.
 */
export default defineEventHandler(async (event) => {
  const startTime = Date.now()
  const clientIP =
    getRequestHeader(event, 'x-nf-client-connection-ip') ||
    getRequestHeader(event, 'x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'

  // --- Rate limiting (per-IP sliding window) ---
  if (isRateLimited(clientIP)) {
    logProxyRequest({
      status: 'blocked',
      statusCode: 429,
      reason: 'rate_limited',
      ip: clientIP
    })
    throw createError({
      statusCode: 429,
      statusMessage: 'Too many requests — please slow down'
    })
  }

  // --- Origin validation (prevent external abuse) ---
  const origin = getRequestHeader(event, 'origin')

  if (!import.meta.dev) {
    const requestOrigin = getRequestOrigin(origin, getRequestHeader(event, 'referer'))
    if (!isAllowedOrigin(requestOrigin, getRequestHeader(event, 'host'), ALLOWED_ORIGINS)) {
      logProxyRequest({
        status: 'blocked',
        statusCode: 403,
        origin: requestOrigin || 'none',
        reason: 'origin_rejected',
        ip: clientIP
      })
      throw createError({
        statusCode: 403,
        statusMessage: 'Forbidden: requests must originate from the playground app'
      })
    }
  }

  const body = await readBody(event)

  // --- Validate endpoint ---
  const {
    endpoint,
    query,
    variables,
    operationName,
    headers: customHeaders
  } = body && typeof body === 'object' ? body : {}

  if (!endpoint || typeof endpoint !== 'string') {
    logProxyRequest({
      status: 'blocked',
      statusCode: 400,
      reason: 'missing_endpoint',
      ip: clientIP,
      origin: origin || undefined
    })
    throw createError({
      statusCode: 400,
      statusMessage: 'Missing or invalid endpoint URL'
    })
  }

  let parsedUrl: URL
  try {
    parsedUrl = new URL(endpoint)
  } catch {
    logProxyRequest({ status: 'blocked', statusCode: 400, reason: 'invalid_url', ip: clientIP })
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid endpoint URL format'
    })
  }

  // Enforce HTTPS (allow HTTP only in development)
  if (parsedUrl.protocol !== 'https:' && !import.meta.dev) {
    logProxyRequest({
      status: 'blocked',
      statusCode: 400,
      reason: 'http_rejected',
      hostname: parsedUrl.hostname,
      ip: clientIP
    })
    throw createError({
      statusCode: 400,
      statusMessage: 'Only HTTPS endpoints are allowed in production'
    })
  }

  // Block requests to private/internal addresses (SSRF protection)
  const hostname = unbracketHost(parsedUrl.hostname)
  if (BLOCKED_HOSTNAMES.includes(parsedUrl.hostname) || isPrivateIP(hostname)) {
    logProxyRequest({
      status: 'blocked',
      statusCode: 403,
      reason: 'ssrf_hostname',
      hostname: parsedUrl.hostname,
      ip: clientIP
    })
    throw createError({
      statusCode: 403,
      statusMessage: 'Requests to private or internal addresses are not allowed'
    })
  }

  // DNS resolution check: resolve hostname and verify that none of its IPs is private.
  // The resolved IP is reused for the actual request (pinned DNS) to prevent
  // DNS rebinding / TOCTOU attacks where a second lookup returns a different IP.
  let resolvedIP: string
  try {
    const addresses = await lookup(hostname, { all: true })
    if (addresses.some(({ address }) => isPrivateIP(address))) {
      logProxyRequest({
        status: 'blocked',
        statusCode: 403,
        reason: 'ssrf_resolved_ip',
        hostname: parsedUrl.hostname,
        ip: clientIP
      })
      throw createError({
        statusCode: 403,
        statusMessage: 'Requests to private or internal addresses are not allowed'
      })
    }
    resolvedIP = addresses[0]!.address
  } catch (error: any) {
    if (error?.statusCode === 403) throw error
    logProxyRequest({
      status: 'blocked',
      statusCode: 400,
      reason: 'dns_failure',
      hostname: parsedUrl.hostname,
      ip: clientIP
    })
    throw createError({
      statusCode: 400,
      statusMessage: 'Could not resolve endpoint hostname'
    })
  }

  // --- Validate query ---
  if (!query || typeof query !== 'string') {
    logProxyRequest({
      status: 'blocked',
      statusCode: 400,
      reason: 'missing_query',
      hostname: parsedUrl.hostname,
      ip: clientIP
    })
    throw createError({
      statusCode: 400,
      statusMessage: 'Missing or invalid query'
    })
  }

  if (query.length > MAX_QUERY_LENGTH) {
    logProxyRequest({
      status: 'blocked',
      statusCode: 413,
      reason: 'query_too_large',
      hostname: parsedUrl.hostname,
      queryLength: query.length,
      ip: clientIP
    })
    throw createError({
      statusCode: 413,
      statusMessage: `Query exceeds maximum length of ${MAX_QUERY_LENGTH} characters`
    })
  }

  // Read-only: refuse mutations here, whatever the page or the API allows
  const problem = findQueryProblem(query)
  if (problem) {
    const statusCode = problem.reason === 'syntax' ? 400 : 403
    logProxyRequest({
      status: 'blocked',
      statusCode,
      reason: `query_${problem.reason}`,
      hostname: parsedUrl.hostname,
      queryLength: query.length,
      ip: clientIP
    })
    throw createError({
      statusCode,
      // A syntax message can quote the query, and a status line cannot hold every character
      statusMessage: problem.reason === 'syntax' ? 'The query has a syntax error' : problem.message
    })
  }

  if (hasRequestInUrl(parsedUrl)) {
    logProxyRequest({
      status: 'blocked',
      statusCode: 400,
      reason: 'query_in_url',
      hostname: parsedUrl.hostname,
      ip: clientIP
    })
    throw createError({
      statusCode: 400,
      statusMessage: 'The endpoint URL must not contain a GraphQL request, such as ?query='
    })
  }

  // Verify the endpoint path looks like a GraphQL endpoint
  if (!parsedUrl.pathname.includes('graphql')) {
    logProxyRequest({
      status: 'blocked',
      statusCode: 400,
      reason: 'not_graphql_path',
      hostname: parsedUrl.hostname,
      ip: clientIP
    })
    throw createError({
      statusCode: 400,
      statusMessage: 'Endpoint URL must contain "graphql" in the path'
    })
  }

  // --- Build safe headers ---
  const fetchHeaders = sanitizeHeaders(customHeaders)
  const operation = extractOperationName(query)

  // --- Forward request (using pinned IP to prevent DNS rebinding) ---
  try {
    const result = await pinnedRequest(parsedUrl, resolvedIP, {
      headers: fetchHeaders,
      body: JSON.stringify({
        query,
        variables: variables || undefined,
        operationName: typeof operationName === 'string' ? operationName : undefined
      }),
      timeout: REQUEST_TIMEOUT,
      maxResponseSize: MAX_RESPONSE_SIZE
    })

    logProxyRequest({
      status: 'ok',
      statusCode: 200,
      hostname: parsedUrl.hostname,
      operation,
      queryLength: query.length,
      durationMs: Date.now() - startTime,
      ip: clientIP
    })

    // The API's own status and size, which the browser cannot see through the proxy
    setResponseHeader(event, 'X-Upstream-Status', result.status)
    setResponseHeader(event, 'X-Upstream-Bytes', result.bytes)
    return result.json
  } catch (error: any) {
    const statusCode = error instanceof UpstreamError ? error.statusCode : 502
    logProxyRequest({
      status: 'error',
      statusCode,
      hostname: parsedUrl.hostname,
      operation,
      reason: error?.message || 'upstream_failure',
      queryLength: query.length,
      durationMs: Date.now() - startTime,
      ip: clientIP
    })
    throw createError({
      statusCode,
      statusMessage: error instanceof UpstreamError ? error.message : 'Failed to reach the GraphQL endpoint'
    })
  }
})
