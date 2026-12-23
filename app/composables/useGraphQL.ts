// app/composables/useGraphQL.ts
import type { QueryResponse } from '~/types'
import { pickOperation } from '~/utils/operations'
import { buildRequestHeaders } from '~/utils/requestHeaders'
import { findQueryProblem } from '~~/shared/utils/readOnly'

/**
 * Composable providing GraphQL query execution with cancellation, error handling, variable parsing, and history tracking.
 * @returns The `isExecuting` ref and the `executeQuery` and `cancelQuery` functions.
 */
export function useGraphQL() {
  const endpointsStore = useEndpointsStore()
  const workspaceStore = useWorkspaceStore()
  const toast = useToast()
  const { addEntry } = useHistory()

  const isExecuting = ref(false)
  let controller: AbortController | null = null

  /**
   * Sends the active tab's query to the proxy endpoint, stores the result, and records the query in history.
   * Does nothing while another query is running.
   */
  async function executeQuery() {
    const endpoint = endpointsStore.activeEndpointData
    const tab = workspaceStore.activeTab
    if (!endpoint || !tab || isExecuting.value) return

    // The proxy refuses these too; checking here explains why
    const problem = findQueryProblem(tab.query)
    if (problem) {
      const title = problem.reason === 'syntax' ? 'Check the query syntax' : 'Not sent: this playground is read-only'
      toast.add({ title, description: problem.message, icon: 'i-lucide-x-circle', color: 'error' })
      return
    }

    let variables: Record<string, any> | undefined
    if (tab.variables?.trim()) {
      try {
        variables = JSON.parse(tab.variables)
      } catch {
        toast.add({ title: 'Invalid JSON in variables panel', icon: 'i-lucide-x-circle', color: 'error' })
        return
      }
    }

    // The user can edit the tab while the request runs: keep what was sent
    const sent = { url: endpoint.url, tabId: tab.id, query: tab.query, variables: tab.variables }
    const { signal } = (controller = new AbortController())
    isExecuting.value = true

    const startedAt = performance.now()
    let status = 200
    let bytes = 0

    const save = (result: unknown) => {
      const results = JSON.stringify(result, null, 2)
      const response: QueryResponse = {
        status,
        durationMs: Math.round(performance.now() - startedAt),
        bytes: bytes || new Blob([JSON.stringify(result)]).size
      }
      workspaceStore.updateTab(sent.url, sent.tabId, { results, response })
    }

    try {
      const result = await $fetch('/api/graphql-proxy', {
        method: 'POST',
        body: {
          endpoint: sent.url,
          query: sent.query,
          variables,
          operationName: pickOperation(sent.query, tab.operationName),
          headers: buildRequestHeaders(endpoint)
        },
        signal,
        onResponse({ response }) {
          status = Number(response.headers.get('x-upstream-status')) || response.status
          bytes = Number(response.headers.get('x-upstream-bytes')) || 0
        }
      })
      if (signal.aborted) return
      save(result)
      addEntry({ query: sent.query, variables: sent.variables, endpoint: sent.url })
    } catch (error: any) {
      if (signal.aborted) return
      const message = error?.data?.message || error?.message || 'Request failed'
      status = error?.statusCode || 0
      bytes = 0
      save({ error: message })
      toast.add({ title: 'Query failed', description: message, icon: 'i-lucide-x-circle', color: 'error' })
    } finally {
      isExecuting.value = false
    }
  }

  /** Stops waiting for the running query. The API may still finish the work it started. */
  function cancelQuery() {
    if (!isExecuting.value) return
    controller?.abort()
    toast.add({ title: 'Request cancelled', icon: 'i-lucide-x-circle', color: 'neutral' })
  }

  return { isExecuting, executeQuery, cancelQuery }
}
