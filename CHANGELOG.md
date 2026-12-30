# Changelog

All notable changes to this project will be documented in this file.

This project follows [Semantic Versioning](https://semver.org/):
- **MAJOR** — breaking changes to configuration, storage keys, or proxy API
- **MINOR** — new features, new UI capabilities, new endpoints
- **PATCH** — bug fixes, styling tweaks, test additions, dependency bumps

---

## [2.0.3] - 2026-12-30

### Fixed
- **Keyboard focus is easy to see**: a solid green ring in place of a faint one, which was about 1.7:1 against the background (WCAG 2.1 AA asks for 3:1)
- **Hint text in empty fields, and the small print in Settings, is lighter** (3.7:1 and 4.0:1 before, 4.5:1 is the minimum)
- **The divider between the query and the results says its name and position** to screen readers; it can be moved with the arrow keys
- The endpoint menu's name includes the endpoint that is shown, and the address field and schema search have names of their own

## [2.0.2] - 2026-12-23

### Security
- **A mutation could pass the read-only check inside the endpoint URL** (`/graphql?query=mutation…`), which some servers run instead of the request body. The proxy refuses endpoint URLs that carry a GraphQL request. Other parameters, such as an API key, still work

## [2.0.1] - 2026-12-23

### Fixed
- **Copy CURL refuses mutations and subscriptions too**, as well as queries with a syntax error, and leaves the clipboard alone

## [2.0.0] - 2026-12-23

### Changed
- **The playground is read-only.** The proxy refuses mutations and subscriptions with a `403`, whatever the target API allows, and the app explains why before sending anything. A tab that holds a mutation next to a query is refused as a whole
- A query with a syntax error is no longer sent to the API

## [1.5.1] - 2026-12-23

### Fixed
- **Without an endpoint, the app now says that one is needed** and offers the sample endpoints as buttons. This covers Connect with an empty or invalid address, the run shortcut, and the Docs and Schema buttons, which did nothing or opened an empty panel

## [1.5.0] - 2026-12-23

### Added
- The status bar shows the version and links to the changelog, next to the GitHub link

## [1.4.1] - 2026-12-23

### Security
- **`yarn audit` reports 0 advisories**, down from 24 high, 6 moderate and 1 low, all in build and test packages. `tar` and `glob` are held at patched versions, and `happy-dom` moves to 21

### Changed
- `@nuxtjs/robots` and `@nuxtjs/sitemap` replace `@nuxtjs/seo`, whose other modules were unused

### Fixed
- The browser tab title no longer ends in `| %siteName`
- The canonical link is the full address instead of `/`

## [1.4.0] - 2026-12-23

### Added
- **Custom headers** per endpoint, such as `X-API-Key`, sent with queries, schema requests and Copy CURL. Their values are protected like the bearer token: kept in `sessionStorage` in Session Only mode, left out of exports, and masked on screen
- **Operation picker** for tabs that hold several named operations
- **Cancel** a running request from the Execute button
- **Refresh schema** button
- **Status, time and size** of each response, and highlighted JSON with folding and search
- **Rename and delete** saved endpoints. Deleting also removes the endpoint's tabs and credentials
- An endpoint that answers 401 is saved, so its credentials can be entered

### Changed
- The proxy forwards any custom header except reserved names, instead of five fixed ones. `proxy.allowedHeaders` is gone from `playground.config.ts`
- The proxy reports the API's status and response size in `X-Upstream-Status` and `X-Upstream-Bytes`

### Fixed
- **`Cmd+Enter` and `Ctrl+Enter` run the query.** The editor's own shortcut inserted a blank line instead
- A second Execute while a query is running no longer sends it twice
- The query toolbar no longer covers the first line of the editor
- Low-contrast line numbers, and unlabelled font size buttons and variables field

## [1.3.0] - 2026-12-23

Red team / blue team security review. Findings, fixes and open risks are in the [README](README.md#red-team--blue-team-review-december-23-2026).

### Security
- **Security headers and a hash-based CSP on the HTML** — they were only ever sent with static files
- **Proxy deadline** — 30 seconds for the whole upstream exchange; cut-off compressed responses no longer hang
- **SSRF filter** allows only public unicast addresses and checks every address a name resolves to
- **Session Only mode** removes at startup what 1.2.0 saved, no longer saves results, and redacts named credentials in saved and imported queries, variables and history
- **Exports** leave out results and named credentials as well as tokens
- **Imports** are validated; damaged storage can no longer stop the app from loading
- **Clear All Data** also removes session-only tokens
- **Copy CURL** masks the bearer token in its on-screen preview
- **CSV formulas** from untrusted data are defused
- **Dependencies** updated within their ranges (Nuxt 4.7, Vite 8.4, Nuxt UI 4.13); Node 22.23.4, and 22.22.3 is now the minimum, as Nuxt requires

### Added
- Brotli responses, public IPv6 endpoints, and use of the proxy from Netlify deploy previews
- 112 tests (374 total); the proxy and export tests now run the real code instead of copies

### Changed
- Upstream failures say what went wrong (redirect, timeout, size, HTTP status) instead of "Failed to reach the GraphQL endpoint"
- Maximum response size is 5 MB, down from 10 MB, to stay under Netlify's 6 MB limit
- Icons are served by the app instead of `api.iconify.design`
- The og:image leads the README

### Fixed
- Reconnecting to a saved endpoint no longer erases its bearer token
- Hostnames that look like IPv6 prefixes (`fcbarcelona.com`) are no longer blocked
- YAML downloads are valid and keep string values intact

### Removed
- `scripts/generate-csp.mjs`, replaced by `server/plugins/security-headers.ts`

---

## [1.2.0] - 2026-03-16

### Added
- **Copy query button** — new COPY button next to CLEAR and PRETTIFY with check icon feedback
- **`?quickstart=true` URL parameter** — forces the welcome guide to display even for returning users, useful for demos and stakeholder walkthroughs
- **localStorage quota handling** — `safePersist` utility catches `QuotaExceededError` and shows a toast instead of silently failing
- **Cross-tab synchronization** — Pinia stores and query history now sync across browser tabs via `storage` events
- **Exponential backoff for schema introspection** — replaced single retry with 3 retries at 1s, 2s, 4s intervals
- **ICJIA ResearchHub example endpoint** — `https://v2.hub.icjia-api.cloud/graphql` with articles query (title, abstract, date, splash, thumbnail, createdAt, tags sorted by date desc)
- **6 new tests** for storage safety and cross-tab sync (262 total)
- **CHANGELOG.md** — this file

### Changed
- **High-contrast Nuxt green links** — all ghost/link buttons now use `#00DC82` (10.2:1 contrast ratio on dark backgrounds), matching the Nuxt.com brand green
- **Dark backgrounds on slideover and modals** — schema explorer, settings, and history modals forced to `#0a0f1a` with white text for WCAG AA compliance
- **Play button redesign** — larger 56px circle with Nuxt green background, breathing glow animation, and expanding ring pulse
- **Schema sidebar text contrast** — section headings bumped to white, field names to lighter shades, SDL text to `gray-100`
- **DOCS/SCHEMA toggle buttons** — added gap between buttons, green text for visibility
- **Hover state safety** — all hover backgrounds forced dark with explicit CSS to maintain WCAG AA 4.5:1 contrast
- **Dropdown/popover dark backgrounds** — forced dark on all Nuxt UI dropdown menus and popovers

### Removed
- **Countries API example endpoint** — replaced with ICJIA ResearchHub

---

## [1.1.0] - 2026-03-09

### Added
- Session-only token storage option (cleared on browser tab close)
- Content Security Policy generation script with hash-based inline scripts
- Redirect rejection in proxy (prevents SSRF via 3xx redirects)
- Per-IP rate limiting (60 req/min sliding window)
- Response size limit (10 MB) and JSON.parse crash protection
- 34 SEO tests (OG image validation, meta tags, sitemap/robots config)
- @nuxtjs/seo module with sitemap, robots, and canonical link
- OG/Twitter SEO image and full meta tags
- Schema retry on transient failure with endpoint switching guard

### Changed
- Security header hardening (HSTS, X-Frame-Options, CSP, Permissions-Policy, Referrer-Policy)
- Proxy hardening with stricter origin validation and header sanitization

---

## [1.0.0] - 2026-03-01

### Added
- **Core playground** — CodeMirror 6 editor with GraphQL syntax highlighting and schema-aware autocomplete (`Ctrl+Space`)
- **Multi-endpoint management** — save, switch, and remove GraphQL endpoints with persistent workspaces
- **Per-endpoint tabs** — multiple query tabs per endpoint with auto-naming from query content
- **Bearer token authentication** — dedicated token input per endpoint, forwarded as `Authorization: Bearer` header
- **CORS proxy** — serverless function at `/api/graphql-proxy` with SSRF protection (private IP blocking, DNS pinning, header sanitization)
- **Schema introspection** — automatic schema fetching with searchable docs sidebar and SDL view
- **Schema/docs download** — export as `.graphql` SDL or structured JSON for LLM consumption
- **Multi-format export** — download results as JSON, CSV, Markdown, YAML, or TypeScript
- **Copy CURL** — generate shell-safe curl command for any query
- **Query history** — browse and restore last 50 executed queries across all endpoints
- **Settings panel** — font size adjustment, data export/import, full data clear with confirmation
- **Quick-start guide** — example endpoints and keyboard shortcuts shown on first launch
- **Full localStorage persistence** — queries, results, variables, tokens, history, and settings survive browser restarts
- **WCAG 2.1 AA accessibility** — Lighthouse 100 score, semantic HTML, ARIA attributes, keyboard navigation
- **Dark theme** — Tailwind CSS v4 with custom dark theme for all components
- **217 tests** — unit, component, and API test suites via Vitest 4.x
- **Netlify deployment** — `netlify.toml` with security headers and Node 22
