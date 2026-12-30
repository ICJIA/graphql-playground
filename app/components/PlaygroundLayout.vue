<!-- app/components/PlaygroundLayout.vue -->
<template>
  <div class="h-screen flex flex-col bg-gray-950 text-white" @click="dismissToasts">
    <!-- Top bar: Endpoint selector -->
    <header class="flex items-center gap-2 px-4 py-2 border-b border-gray-800">
      <h1 class="sr-only">{{ config.app.name }}</h1>
      <div class="flex-1">
        <EndpointSelector ref="endpointSelector" />
      </div>
      <UButton
        icon="i-lucide-settings"
        variant="ghost"
        color="neutral"
        aria-label="Settings"
        @click="settingsOpen = true"
      />
    </header>

    <!-- Connected: show playground -->
    <main v-if="isPlaygroundShown" class="flex-1 flex flex-col overflow-hidden">
      <!-- Tab bar + toolbar -->
      <div class="flex items-center justify-between px-4 py-1 border-b border-gray-800">
        <div class="flex-1">
          <TabBar />
        </div>
        <ToolbarActions />
      </div>

      <!-- Main content: split panes -->
      <div class="flex-1 overflow-hidden relative">
        <Splitpanes ref="panes" class="default-theme h-full" @ready="describeDivider" @resize="describeDivider" @resized="describeDivider">
          <Pane :size="50" :min-size="25">
            <div class="h-full flex flex-col bg-gray-900 relative">
              <div class="flex items-center justify-end gap-1 px-2 py-1 border-b border-gray-800">
                <USelect
                  v-if="operationNames.length > 1"
                  :model-value="selectedOperation"
                  :items="operationNames"
                  size="xs"
                  class="mr-auto min-w-0 max-w-56"
                  aria-label="Operation to run"
                  @update:model-value="selectOperation"
                />
                <UButton
                  label="CLEAR"
                  variant="ghost"
                  color="neutral"
                  size="xs"
                  class="cursor-pointer btn-link-green"
                  @click="clearQuery"
                />
                <UButton
                  label="PRETTIFY"
                  variant="ghost"
                  color="neutral"
                  size="xs"
                  class="cursor-pointer btn-link-green"
                  @click="prettify"
                />
                <UButton
                  :icon="copiedQuery ? 'i-lucide-check' : 'i-lucide-clipboard-copy'"
                  :label="copiedQuery ? 'COPIED' : 'COPY'"
                  variant="ghost"
                  color="neutral"
                  size="xs"
                  class="cursor-pointer btn-link-green"
                  @click="copyQuery"
                />
              </div>
              <div class="flex-1 overflow-hidden">
                <QueryEditor @execute="executeQuery" />
              </div>
              <BottomPanels @execute="executeQuery" />
            </div>
          </Pane>

          <Pane :size="50" :min-size="25">
            <ResultsPanel />
          </Pane>
        </Splitpanes>

        <!-- Execute button overlay on the splitter -->
        <div class="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-10">
          <div class="relative">
            <span
              v-if="!isExecuting"
              class="absolute inset-0 rounded-full bg-[#00DC82]/40 animate-ping-slow"
              aria-hidden="true"
            />
            <button
              class="relative flex items-center justify-center w-14 h-14 rounded-full bg-[#00DC82] hover:bg-[#33E8A0] text-gray-950 shadow-lg ring-2 ring-[#00DC82]/60 transition-colors cursor-pointer"
              :class="{ 'animate-breathe': !isExecuting }"
              :aria-label="isExecuting ? 'Cancel request' : 'Execute query'"
              @click="isExecuting ? cancelQuery() : executeQuery()"
            >
              <UIcon v-if="!isExecuting" name="i-lucide-play" class="text-2xl" />
              <template v-else>
                <UIcon name="i-lucide-loader-2" class="absolute text-5xl animate-spin" />
                <UIcon name="i-lucide-square" class="text-base" />
              </template>
            </button>
          </div>
        </div>
      </div>
      <!-- Status bar -->
      <div class="px-4 py-1 border-t border-gray-800 flex items-center justify-between">
        <button
          class="text-xs text-[#00DC82] hover:text-[#33E8A0] transition-colors flex items-center gap-1 px-2 py-0.5 rounded bg-gray-800/60 hover:bg-gray-700/60 cursor-pointer"
          @click="showQuickstart"
        >
          <UIcon name="i-lucide-rocket" class="text-xs" />
          Quickstart
        </button>
        <div class="flex items-center gap-4 text-xs">
          <span class="text-gray-400">v{{ config.app.version }}</span>
          <a
            :href="`${config.app.repository}/blob/main/CHANGELOG.md`"
            target="_blank"
            rel="noopener noreferrer"
            class="text-[#00DC82] hover:text-[#33E8A0] transition-colors flex items-center gap-1"
          >
            <UIcon name="i-lucide-scroll-text" class="text-sm" />
            Changelog
          </a>
          <a
            :href="config.app.repository"
            target="_blank"
            rel="noopener noreferrer"
            class="text-[#00DC82] hover:text-[#33E8A0] transition-colors flex items-center gap-1"
          >
            <UIcon name="i-lucide-github" class="text-sm" />
            GitHub
          </a>
        </div>
      </div>
    </main>

    <!-- Not connected or forced quickstart: show welcome guide -->
    <main v-else class="flex-1 overflow-hidden">
      <WelcomeGuide @connect="onQuickConnectFromGuide" @manual="onManualConnectFromGuide" />
    </main>

    <!-- Schema sidebar toggle -->
    <aside aria-label="Schema documentation">
      <SchemaSidebar />
    </aside>

    <!-- Settings modal -->
    <SettingsModal v-model:open="settingsOpen" />
  </div>
</template>

<script setup lang="ts">
import { Splitpanes, Pane } from 'splitpanes'
import { parse, print } from 'graphql'
import { getOperationNames, pickOperation } from '~/utils/operations'
import { playgroundConfig as config } from '~~/playground.config'
import 'splitpanes/dist/splitpanes.css'

const endpointsStore = useEndpointsStore()
const workspaceStore = useWorkspaceStore()
const { isExecuting, executeQuery, cancelQuery } = useGraphQL()
const toast = useToast()

const settingsOpen = ref(false)
const endpointSelector = ref()
const forceQuickstart = ref(false)
const isPlaygroundShown = computed(() => Boolean(endpointsStore.activeEndpoint) && !forceQuickstart.value)

/**
 * The divider can be moved with the arrow keys, so it has to say where it is
 * (WCAG 4.1.2). splitpanes gives it a role and no name or value.
 */
const panes = ref<{ $el: HTMLElement } | null>(null)
function describeDivider(event?: { panes?: { size: number }[] }) {
  const divider = panes.value?.$el.querySelector('.splitpanes__splitter')
  divider?.setAttribute('aria-label', 'Width of the query editor, in percent')
  divider?.setAttribute('aria-valuemin', '25')
  divider?.setAttribute('aria-valuemax', '75')
  divider?.setAttribute('aria-valuenow', String(Math.round(event?.panes?.[0]?.size ?? 50)))
}

// Check for ?quickstart=true URL parameter — forces the welcome guide to show
onMounted(() => {
  const params = new URLSearchParams(window.location.search)
  if (params.get('quickstart') === 'true') {
    forceQuickstart.value = true
    // Clean the param from the URL so a refresh won't re-trigger
    params.delete('quickstart')
    const clean = params.toString()
    const newUrl = window.location.pathname + (clean ? `?${clean}` : '') + window.location.hash
    window.history.replaceState({}, '', newUrl)
  }
})

// Provide schema state so QueryEditor and SchemaSidebar share one instance
const schemaState = useSchema()
provide('schemaState', schemaState)

/** Focuses the endpoint URL input for manual entry. */
function onManualConnect() {
  endpointSelector.value?.focusInput()
}

/** Wrappers that clear forceQuickstart before delegating to the real handlers. */
function onManualConnectFromGuide() {
  forceQuickstart.value = false
  onManualConnect()
}

async function onQuickConnectFromGuide(url: string, exampleQuery?: string) {
  forceQuickstart.value = false
  await onQuickConnect(url, exampleQuery)
}

/** Handles quick-connect from the welcome guide: connects to the endpoint and optionally pre-populates the first tab with an example query. */
async function onQuickConnect(url: string, exampleQuery?: string) {
  // Trigger connection via the EndpointSelector and wait for it to complete
  await endpointSelector.value?.connectToUrl(url)

  // Pre-populate the first tab with the example query
  if (exampleQuery) {
    const tab = workspaceStore.activeTab
    if (tab) {
      workspaceStore.updateTab(url, tab.id, { query: exampleQuery, results: '' })
    }
  }
}

// Shown wherever the user tries to run, connect or browse without an endpoint
const askForEndpoint = useEndpointPrompt(onQuickConnectFromGuide)
provide('askForEndpoint', askForEndpoint)

/** The run shortcut has no editor to handle it until an endpoint is connected. */
function onRunShortcut(event: KeyboardEvent) {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !isPlaygroundShown.value) askForEndpoint()
}
onMounted(() => window.addEventListener('keydown', onRunShortcut))
onUnmounted(() => window.removeEventListener('keydown', onRunShortcut))

const operationNames = computed(() => getOperationNames(workspaceStore.activeTab?.query ?? ''))
const selectedOperation = computed(() => {
  const tab = workspaceStore.activeTab
  return tab ? pickOperation(tab.query, tab.operationName) : undefined
})

/** Chooses which operation runs in a tab that holds several. */
function selectOperation(operationName: string) {
  const tab = workspaceStore.activeTab
  if (tab) workspaceStore.updateTab(endpointsStore.activeEndpoint, tab.id, { operationName })
}

/** Clears the active tab's query and results. */
function clearQuery() {
  const tab = workspaceStore.activeTab
  if (!tab) return
  workspaceStore.updateTab(endpointsStore.activeEndpoint, tab.id, { query: '', results: '' })
}

/** Parses and re-prints the active tab's GraphQL query for consistent formatting. */
function prettify() {
  const tab = workspaceStore.activeTab
  if (!tab) return
  try {
    const formatted = print(parse(tab.query))
    workspaceStore.updateTab(endpointsStore.activeEndpoint, tab.id, { query: formatted })
  } catch {
    toast.add({ title: 'Could not prettify — check query syntax', icon: 'i-lucide-x-circle', color: 'error' })
  }
}

/** Copies the active tab's query to the clipboard with a brief check icon feedback. */
const copiedQuery = ref(false)
function copyQuery() {
  const tab = workspaceStore.activeTab
  if (!tab?.query) return
  navigator.clipboard.writeText(tab.query)
  copiedQuery.value = true
  setTimeout(() => {
    copiedQuery.value = false
  }, 1500)
}

/** Dismisses all visible toasts when clicking on background areas (not buttons or inputs). */
function dismissToasts(event: MouseEvent) {
  const target = event.target as HTMLElement
  if (
    target.closest('[data-sonner-toaster]') ||
    target.closest('button') ||
    target.closest('a') ||
    target.closest('input') ||
    target.closest('select')
  ) {
    return
  }
  toast.clear()
}

/** Deactivates the current endpoint to show the full-page welcome guide. All saved data is preserved in localStorage. */
function showQuickstart() {
  endpointsStore.activeEndpoint = ''
  endpointsStore.persist()
}
</script>
