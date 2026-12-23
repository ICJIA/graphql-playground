import { SECURITY_HEADERS, buildCsp } from '../utils/security-headers'

/** Sets the security headers on every function response, and a hash-based CSP on the HTML. */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('request', (event) => {
    setResponseHeaders(event, SECURITY_HEADERS)
  })

  // Vite's dev client needs inline scripts and a websocket, so the CSP is production-only
  if (import.meta.dev) return

  nitroApp.hooks.hook('render:response', (response) => {
    if (typeof response.body !== 'string') return
    response.headers = { ...response.headers, 'content-security-policy': buildCsp(response.body) }
  })
})
