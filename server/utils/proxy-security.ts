/**
 * Security rules for the GraphQL proxy, kept free of Nitro globals so the
 * tests exercise this code rather than a copy of it.
 */
import { BlockList, isIP } from 'node:net'

/** IPv4 ranges that are not public unicast (IANA special-purpose registry). */
const SPECIAL_IPV4: readonly [string, number][] = [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // deprecated 6to4 relay
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4] // reserved, broadcast
]

/** Ranges inside 2000::/3 that are not ordinary public hosts, or that embed an IPv4 address. */
const SPECIAL_IPV6: readonly [string, number][] = [
  ['2001::', 23], // IETF protocol assignments, Teredo
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4 (embeds an IPv4 address)
  ['3fff::', 20] // documentation
]

const specialV4 = new BlockList()
for (const [net, prefix] of SPECIAL_IPV4) specialV4.addSubnet(net, prefix, 'ipv4')

const specialV6 = new BlockList()
for (const [net, prefix] of SPECIAL_IPV6) specialV6.addSubnet(net, prefix, 'ipv6')

const mappedV4 = new BlockList()
mappedV4.addSubnet('::ffff:0:0', 96, 'ipv6')

/** All public IPv6 unicast is allocated from 2000::/3; anything outside it is refused. */
const globalV6 = new BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')

/** Removes the brackets a URL puts around an IPv6 host. */
export function unbracketHost(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname
}

/**
 * True when an IP address is not a public unicast address (SSRF protection).
 * Only IP literals are judged: a hostname returns false, because it is the
 * addresses it resolves to that matter.
 */
export function isPrivateIP(ip: string): boolean {
  const address = ip.split('%')[0]! // drop an IPv6 zone index
  const family = isIP(address)
  if (family === 4) return specialV4.check(address, 'ipv4')
  if (family === 6) {
    // Node matches IPv4 rules against IPv4-mapped addresses, in either notation
    if (mappedV4.check(address, 'ipv6')) return specialV4.check(address, 'ipv6')
    return !globalV6.check(address, 'ipv6') || specialV6.check(address, 'ipv6')
  }
  return false
}

/**
 * Filters client-provided headers through the configured allowlist.
 * Always includes `Content-Type: application/json`; values containing CR, LF
 * or NUL are dropped (header injection).
 */
export function sanitizeHeaders(
  customHeaders: Record<string, string> | undefined,
  allowedHeaders: readonly string[]
): Record<string, string> {
  const sanitized: Record<string, string> = { 'Content-Type': 'application/json' }
  if (!customHeaders || typeof customHeaders !== 'object') return sanitized

  for (const [key, value] of Object.entries(customHeaders)) {
    if (typeof value === 'string' && allowedHeaders.includes(key.toLowerCase())) {
      if (/[\r\n\0]/.test(value)) continue
      sanitized[key] = value
    }
  }
  return sanitized
}

/** The origin of a request, from `Origin` or else `Referer`; null when absent or malformed. */
export function getRequestOrigin(origin: string | undefined, referer: string | undefined): string | null {
  const source = origin || referer
  if (!source) return null
  try {
    return new URL(source).origin
  } catch {
    return null
  }
}

/**
 * True when the request comes from the app itself: a listed origin, or the very
 * host that served it (so Netlify deploy previews work).
 *
 * This stops other websites from using the proxy through a visitor's browser. It
 * is not authentication: a script can send any `Origin` it likes.
 */
export function isAllowedOrigin(
  requestOrigin: string | null,
  host: string | undefined,
  allowedOrigins: readonly string[]
): boolean {
  if (!requestOrigin) return false
  return allowedOrigins.includes(requestOrigin) || (!!host && requestOrigin === `https://${host}`)
}
