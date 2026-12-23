<!-- app/components/ToolbarActions.vue -->
<template>
  <div class="flex items-center gap-1">
    <UButton
      icon="i-lucide-refresh-cw"
      label="REFRESH SCHEMA"
      variant="ghost"
      color="neutral"
      size="xs"
      class="btn-link-green"
      aria-label="Refresh schema"
      :loading="schemaState.isLoading.value"
      @click="refreshSchema"
    />
    <UButton
      label="HISTORY"
      variant="ghost"
      color="neutral"
      size="xs"
      class="btn-link-green"
      @click="historyOpen = true"
    />
    <UButton label="COPY CURL" variant="ghost" color="neutral" size="xs" class="btn-link-green" @click="copyCurl" />

    <HistoryModal v-model:open="historyOpen" @select="onHistorySelect" />
  </div>
</template>

<script setup lang="ts">
import type { HistoryEntry } from '~/composables/useHistory'
import { pickOperation } from '~/utils/operations'
import { buildRequestHeaders } from '~/utils/requestHeaders'
import { findQueryProblem } from '~~/shared/utils/readOnly'

const endpointsStore = useEndpointsStore()
const workspaceStore = useWorkspaceStore()
const toast = useToast()

const schemaState = inject<ReturnType<typeof useSchema>>('schemaState')!

const historyOpen = ref(false)

/** Reads the schema again, for an API that changed or that needed credentials the first time. */
async function refreshSchema() {
  await schemaState.fetchSchema()
  if (schemaState.schema.value) {
    toast.add({ title: 'Schema refreshed', icon: 'i-lucide-check-circle', color: 'success' })
  }
}

/** Escapes a string for safe inclusion inside single-quoted shell arguments. */
function shellEscape(s: string): string {
  return s.replace(/'/g, "'\\''")
}

/** Generates a curl command for the current query and copies it to the clipboard. */
function copyCurl() {
  const endpoint = endpointsStore.activeEndpointData
  const tab = workspaceStore.activeTab
  if (!endpoint || !tab) return

  // Read-only covers the terminal too: no command for what the playground will not send
  const problem = findQueryProblem(tab.query)
  if (problem) {
    const title = problem.reason === 'syntax' ? 'Check the query syntax' : 'Not copied: this playground is read-only'
    toast.add({ title, description: problem.message, icon: 'i-lucide-x-circle', color: 'error' })
    return
  }

  const body: Record<string, any> = { query: tab.query }
  if (tab.variables?.trim()) {
    try {
      body.variables = JSON.parse(tab.variables)
    } catch {
      /* skip invalid variables */
    }
  }

  const operationName = pickOperation(tab.query, tab.operationName)
  if (operationName) body.operationName = operationName

  const headers = Object.entries(buildRequestHeaders(endpoint))
  const hasSecrets = headers.length > 0

  const buildCurl = (masked: boolean) =>
    [
      `curl -X POST '${shellEscape(endpoint.url)}'`,
      `  -H 'Content-Type: application/json'`,
      ...headers.map(([name, value]) => `  -H '${shellEscape(`${name}: ${masked ? '••••••' : value}`)}'`),
      `  -d '${shellEscape(JSON.stringify(body))}'`
    ].join(' \\\n')

  navigator.clipboard.writeText(buildCurl(false))
  // The toast may be on a shared screen: show which headers are there, never their values
  const curl = buildCurl(true)
  const preview = curl.length > 300 ? curl.slice(0, 300) + '...' : curl
  toast.add({
    title: hasSecrets ? 'CURL command copied, with your credentials' : 'CURL command copied to clipboard',
    description: preview,
    icon: 'i-lucide-check-circle',
    color: 'success',
    duration: 7000
  })
}

/** Restores a history entry's query and variables, switching endpoints if needed. */
async function onHistorySelect(entry: HistoryEntry) {
  const targetEndpoint = entry.endpoint || endpointsStore.activeEndpoint

  // Switch endpoint if the history entry is from a different one
  if (targetEndpoint !== endpointsStore.activeEndpoint) {
    endpointsStore.setActiveEndpoint(targetEndpoint)
    workspaceStore.ensureWorkspace(targetEndpoint)
    // Wait for reactivity to propagate so workspace getters reflect the new endpoint
    await nextTick()
  }

  const tab = workspaceStore.activeTab
  if (!tab) return

  // Clear results and load the historical query
  workspaceStore.updateTab(targetEndpoint, tab.id, {
    query: entry.query,
    variables: entry.variables,
    results: ''
  })
}
</script>
