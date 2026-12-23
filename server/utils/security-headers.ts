import { createHash } from 'node:crypto'

/**
 * Headers for everything the server function sends. Netlify applies
 * `netlify.toml` headers only to static files, and this app's HTML is not one.
 */
export const SECURITY_HEADERS = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
} as const

/** SHA-256 CSP sources for each inline script in the page; JSON data blocks never execute. */
function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = []
  for (const [, attributes = '', content = ''] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (!content || /\bsrc\s*=/i.test(attributes) || /\btype\s*=\s*["']?application\/json/i.test(attributes)) continue
    hashes.push(`'sha256-${createHash('sha256').update(content, 'utf-8').digest('base64')}'`)
  }
  return hashes
}

/** Builds a Content-Security-Policy that allows exactly the inline scripts in this HTML. */
export function buildCsp(html: string): string {
  return [
    "default-src 'self'",
    ["script-src 'self'", ...inlineScriptHashes(html)].join(' '),
    "style-src 'self' 'unsafe-inline'", // CodeMirror and Vue set styles at runtime
    "connect-src 'self'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  ].join('; ')
}
