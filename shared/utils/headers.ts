/** Limits on the custom headers of one request. */
export const MAX_CUSTOM_HEADERS = 20
export const MAX_HEADER_VALUE_LENGTH = 8192

/**
 * Headers the proxy never forwards: those it sets itself, those that control the
 * connection, cookies, and those that claim who or where the client is.
 */
const BLOCKED_HEADER =
  /^(host|connection|keep-alive|te|trailer|transfer-encoding|upgrade|expect|content-(length|type|encoding)|accept-encoding|cookie2?|set-cookie2?|origin|referer|forwarded|via|x-real-ip|(x-|true-)?client-ip|x-(forwarded|nf|http-method|original|rewrite)(-.*)?|x-method-override|(proxy|sec|cf|access-control)-.*)$/i

const HEADER_NAME = /^[!#$%&'*+.^_`|~\w-]+$/

/** True when the proxy will send a header of this name to the target API. */
export function isForwardableHeader(name: string): boolean {
  return HEADER_NAME.test(name) && !BLOCKED_HEADER.test(name)
}

/** True for a value that is legal in an HTTP header: no line breaks, control or non-Latin-1 characters. */
export function isHeaderValue(value: string): boolean {
  return value.length <= MAX_HEADER_VALUE_LENGTH && /^[\t\x20-\x7e\x80-\xff]*$/.test(value)
}
