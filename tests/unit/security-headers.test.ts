// @vitest-environment node
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { buildCsp, SECURITY_HEADERS } from '../../server/utils/security-headers'

const sha = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`

describe('security headers', () => {
  it('hashes inline scripts, and only those', () => {
    const csp = buildCsp(
      '<script src="/a.js"></script><script type="application/json">{"a":1}</script><script>run()</script><script type="module">go()</script>'
    )
    expect(csp).toContain(`script-src 'self' ${sha('run()')} ${sha('go()')};`)
  })

  it('never allows arbitrary inline scripts, framing, plugins or outside connections', () => {
    const csp = buildCsp('<p>no scripts</p>')
    expect(csp).toContain("script-src 'self';")
    for (const rule of ["frame-ancestors 'none'", "object-src 'none'", "base-uri 'none'", "connect-src 'self'"]) {
      expect(csp).toContain(rule)
    }
    expect(SECURITY_HEADERS['X-Frame-Options']).toBe('DENY')
  })
})
