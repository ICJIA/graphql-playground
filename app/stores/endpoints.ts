import { defineStore } from 'pinia'
import type { RequestHeader, SavedEndpoint } from '~/types'
import { playgroundConfig } from '~~/playground.config'
import { getTokenStorageMode } from '~/utils/storage'
import { blankHeaders, normalizeEndpoints, normalizeHeaders } from '~/utils/storedData'

const STORAGE_KEY_ENDPOINTS = playgroundConfig.storageKeys.endpoints
const STORAGE_KEY_ACTIVE = playgroundConfig.storageKeys.activeEndpoint
const STORAGE_KEY_SESSION_TOKENS = playgroundConfig.sessionStorageKeys.tokens
const STORAGE_KEY_SESSION_HEADERS = playgroundConfig.sessionStorageKeys.headers

/** Loads a map of endpoint URL to secret from sessionStorage. */
function loadSessionMap<T>(key: string): Record<string, T> {
  if (import.meta.server) return {}
  try {
    const raw = sessionStorage.getItem(key)
    return (raw && JSON.parse(raw)) || {}
  } catch {
    return {}
  }
}

/** Loads saved endpoints from localStorage; returns an empty array on the server or if no data exists. */
function loadEndpoints(): SavedEndpoint[] {
  if (import.meta.server) return []
  const raw = localStorage.getItem(STORAGE_KEY_ENDPOINTS)
  if (!raw) return []
  try {
    const endpoints = normalizeEndpoints(JSON.parse(raw))
    // If using session storage for tokens, overlay session tokens onto endpoints
    if (getTokenStorageMode() === 'session') {
      const sessionTokens = loadSessionMap<string>(STORAGE_KEY_SESSION_TOKENS)
      const sessionHeaders = loadSessionMap<unknown>(STORAGE_KEY_SESSION_HEADERS)
      return endpoints.map((ep) => ({
        ...ep,
        bearerToken: sessionTokens[ep.url] || '',
        ...(sessionHeaders[ep.url] ? { headers: normalizeHeaders(sessionHeaders[ep.url]) } : {})
      }))
    }
    return endpoints
  } catch {
    return []
  }
}

/** Loads the active endpoint URL from localStorage; returns an empty string on the server or if no data exists. */
function loadActiveEndpoint(): string {
  if (import.meta.server) return ''
  return localStorage.getItem(STORAGE_KEY_ACTIVE) || ''
}

/** Pinia store managing saved GraphQL endpoints with sorting, selection, and bearer token management. */
export const useEndpointsStore = defineStore('endpoints', {
  state: () => ({
    endpoints: loadEndpoints(),
    activeEndpoint: loadActiveEndpoint()
  }),

  getters: {
    /** Returns all endpoints sorted by most recently used first. */
    sortedEndpoints: (state) => {
      return [...state.endpoints].sort((a, b) => new Date(b.lastUsed).getTime() - new Date(a.lastUsed).getTime())
    },

    /** Returns the full SavedEndpoint object for the currently active endpoint, or null if none matches. */
    activeEndpointData: (state) => {
      return state.endpoints.find((e) => e.url === state.activeEndpoint) || null
    }
  },

  actions: {
    /**
     * Adds or updates an endpoint by URL and sets it as active, persisting changes to localStorage.
     * Reconnecting without a token keeps the one already saved.
     */
    addEndpoint(url: string, bearerToken?: string) {
      const existing = this.endpoints.find((e) => e.url === url)
      if (existing) {
        existing.lastUsed = new Date().toISOString()
        if (bearerToken !== undefined) existing.bearerToken = bearerToken
      } else {
        this.endpoints.push({
          url,
          label: url,
          lastUsed: new Date().toISOString(),
          bearerToken: bearerToken ?? ''
        })
      }
      this.activeEndpoint = url
      this.persist()
    },

    /** Sets the given URL as the active endpoint and updates its lastUsed timestamp. */
    setActiveEndpoint(url: string) {
      const endpoint = this.endpoints.find((e) => e.url === url)
      if (endpoint) {
        endpoint.lastUsed = new Date().toISOString()
        this.activeEndpoint = url
        this.persist()
      }
    },

    /** Updates the bearer token for the endpoint matching the given URL. */
    updateBearerToken(url: string, token: string) {
      const endpoint = this.endpoints.find((e) => e.url === url)
      if (endpoint) {
        endpoint.bearerToken = token
        this.persist()
      }
    },

    /** Replaces the custom headers of the endpoint matching the given URL. */
    setHeaders(url: string, headers: RequestHeader[]) {
      const endpoint = this.endpoints.find((e) => e.url === url)
      if (endpoint) {
        endpoint.headers = headers
        this.persist()
      }
    },

    /** Names the endpoint matching the given URL; an empty name restores the URL. */
    renameEndpoint(url: string, label: string) {
      const endpoint = this.endpoints.find((e) => e.url === url)
      if (endpoint) {
        endpoint.label = label.trim() || url
        this.persist()
      }
    },

    /** Removes the endpoint matching the given URL and selects the first remaining endpoint if the removed one was active. */
    removeEndpoint(url: string) {
      this.endpoints = this.endpoints.filter((e) => e.url !== url)
      if (this.activeEndpoint === url) {
        this.activeEndpoint = this.endpoints[0]?.url || ''
      }
      this.persist()
    },

    /** Persists the current endpoints list and active endpoint URL to localStorage. */
    persist() {
      if (getTokenStorageMode() === 'session') {
        // Store tokens and header values in sessionStorage, strip them from localStorage
        const sessionTokens: Record<string, string> = {}
        const sessionHeaders: Record<string, RequestHeader[]> = {}
        const stripped = this.endpoints.map((ep) => {
          if (ep.bearerToken) sessionTokens[ep.url] = ep.bearerToken
          if (ep.headers) sessionHeaders[ep.url] = ep.headers
          return { ...ep, bearerToken: '', ...blankHeaders(ep.headers) }
        })
        safePersist(STORAGE_KEY_ENDPOINTS, JSON.stringify(stripped))
        sessionStorage.setItem(STORAGE_KEY_SESSION_TOKENS, JSON.stringify(sessionTokens))
        sessionStorage.setItem(STORAGE_KEY_SESSION_HEADERS, JSON.stringify(sessionHeaders))
      } else {
        safePersist(STORAGE_KEY_ENDPOINTS, JSON.stringify(this.endpoints))
        // Clean up any stale session secrets
        sessionStorage.removeItem(STORAGE_KEY_SESSION_TOKENS)
        sessionStorage.removeItem(STORAGE_KEY_SESSION_HEADERS)
      }
      safePersist(STORAGE_KEY_ACTIVE, this.activeEndpoint)
    },

    /** Reloads state from localStorage (used for cross-tab synchronization). */
    syncFromStorage() {
      this.endpoints = loadEndpoints()
      this.activeEndpoint = loadActiveEndpoint()
    }
  }
})
