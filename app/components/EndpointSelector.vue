<!-- app/components/EndpointSelector.vue -->
<template>
  <div class="flex items-center gap-2">
    <UIcon name="i-lucide-globe" class="text-gray-400 shrink-0" />

    <div v-if="endpointsStore.endpoints.length > 0 && !isEditing" class="flex-1 flex items-center gap-2 min-w-0">
      <USelectMenu
        v-model="selectedUrl"
        :items="endpointOptions"
        value-key="value"
        class="flex-1 min-w-0"
        placeholder="Select an endpoint..."
        :aria-label="endpointName"
        @update:model-value="onSelectEndpoint"
      />
      <UButton
        icon="i-lucide-plus"
        variant="ghost"
        color="neutral"
        size="xs"
        aria-label="Add endpoint"
        @click="startEditing"
      />
      <UDropdownMenu v-if="endpointsStore.activeEndpointData" :items="manageItems" :modal="false">
        <UButton
          icon="i-lucide-ellipsis-vertical"
          variant="ghost"
          color="neutral"
          size="xs"
          aria-label="Manage endpoint"
        />
      </UDropdownMenu>
    </div>

    <div v-else class="flex-1 flex items-center gap-2">
      <UInput
        ref="urlInput"
        v-model="newUrl"
        placeholder="Enter GraphQL endpoint URL (e.g., https://api.example.com/graphql)"
        class="flex-1"
        aria-label="GraphQL endpoint URL"
        :color="urlError ? 'error' : undefined"
        @keydown.enter="connectToEndpoint"
      />
      <UButton label="Connect" color="primary" :loading="isConnecting" @click="connectToEndpoint" />
      <UButton
        v-if="endpointsStore.endpoints.length > 0"
        icon="i-lucide-x"
        variant="ghost"
        color="neutral"
        size="xs"
        aria-label="Cancel adding an endpoint"
        @click="cancelEditing"
      />
    </div>

    <UModal v-model:open="renameOpen" title="Rename endpoint" :description="endpointsStore.activeEndpoint">
      <template #body>
        <form class="flex items-center gap-2" @submit.prevent="rename">
          <UInput v-model="newLabel" class="flex-1" aria-label="Endpoint name" placeholder="Use its URL" autofocus />
          <UButton type="submit" label="Save" color="primary" />
        </form>
      </template>
    </UModal>

    <UModal v-model:open="deleteOpen" title="Delete endpoint?" :description="endpointsStore.activeEndpoint">
      <template #body>
        <p class="text-sm text-gray-300">
          This deletes its tabs, results, bearer token and headers from this browser. Its query history is kept.
        </p>
        <div class="mt-4 flex justify-end gap-2">
          <UButton label="Cancel" variant="ghost" color="neutral" @click="deleteOpen = false" />
          <UButton label="Delete endpoint" color="error" @click="deleteEndpoint" />
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
import { buildRequestHeaders } from '~/utils/requestHeaders'

const endpointsStore = useEndpointsStore()
const workspaceStore = useWorkspaceStore()
const toast = useToast()
const askForEndpoint = inject<() => void>('askForEndpoint')!

const isEditing = ref(false)
const isConnecting = ref(false)
const newUrl = ref('')
const urlError = ref('')
const urlInput = ref()

const selectedUrl = computed({
  get: () => endpointsStore.activeEndpoint,
  set: () => {}
})

const endpointOptions = computed(() =>
  endpointsStore.sortedEndpoints.map((ep) => ({
    // The URL always shows, so a name cannot pass one server off as another
    label: ep.label === ep.url ? ep.url : `${ep.label} (${ep.url})`,
    value: ep.url
  }))
)

// The name has to hold the text that is shown, for people who speak it (WCAG 2.5.3)
const endpointName = computed(() => {
  const shown = endpointOptions.value.find((option) => option.value === selectedUrl.value)?.label
  return shown ? `Endpoint: ${shown}` : 'Select an endpoint...'
})

const renameOpen = ref(false)
const deleteOpen = ref(false)
const newLabel = ref('')

const manageItems = [
  [
    { label: 'Rename', icon: 'i-lucide-pencil', onSelect: startRenaming },
    { label: 'Delete', icon: 'i-lucide-trash-2', color: 'error' as const, onSelect: () => (deleteOpen.value = true) }
  ]
]

/** Opens the rename dialog with the current name, or empty when the endpoint goes by its URL. */
function startRenaming() {
  const endpoint = endpointsStore.activeEndpointData
  if (!endpoint) return
  newLabel.value = endpoint.label === endpoint.url ? '' : endpoint.label
  renameOpen.value = true
}

function rename() {
  endpointsStore.renameEndpoint(endpointsStore.activeEndpoint, newLabel.value)
  renameOpen.value = false
}

/** Deletes the active endpoint with its workspace, then shows the next one, if any. */
function deleteEndpoint() {
  const url = endpointsStore.activeEndpoint
  deleteOpen.value = false
  endpointsStore.removeEndpoint(url)
  workspaceStore.removeWorkspace(url)
  if (endpointsStore.activeEndpoint) workspaceStore.ensureWorkspace(endpointsStore.activeEndpoint)
  else isEditing.value = true
  toast.add({ title: 'Endpoint deleted', description: url, icon: 'i-lucide-check-circle', color: 'success' })
}

/** Switches to the URL input mode for entering a new endpoint. */
function startEditing() {
  isEditing.value = true
  newUrl.value = ''
  urlError.value = ''
}

/** Returns to the endpoint dropdown without making changes. */
function cancelEditing() {
  isEditing.value = false
  newUrl.value = ''
  urlError.value = ''
}

/** Handles selecting a saved endpoint from the dropdown, activating it and ensuring its workspace exists. */
function onSelectEndpoint(url: string) {
  endpointsStore.setActiveEndpoint(url)
  workspaceStore.ensureWorkspace(url)
}

/** Saves an endpoint, makes it active and leaves the URL input mode. */
function openEndpoint(url: string) {
  endpointsStore.addEndpoint(url)
  workspaceStore.ensureWorkspace(url)
  isEditing.value = false
  newUrl.value = ''
}

/** Validates the URL, tests connectivity via the proxy, and saves the endpoint on success. */
async function connectToEndpoint() {
  const url = newUrl.value.trim()
  urlError.value = ''

  try {
    new URL(url)
  } catch {
    urlError.value = 'Invalid URL format'
    askForEndpoint()
    return
  }

  isConnecting.value = true
  const saved = endpointsStore.endpoints.find((ep) => ep.url === url)

  try {
    await $fetch('/api/graphql-proxy', {
      method: 'POST',
      body: {
        endpoint: url,
        query: '{ __typename }',
        headers: saved && buildRequestHeaders(saved)
      }
    })

    openEndpoint(url)
    toast.add({ title: 'Connected', description: url, icon: 'i-lucide-check-circle', color: 'success' })
  } catch (error: any) {
    // The API is there and wants credentials, which can only be entered once it is saved
    if (error?.statusCode === 401) {
      openEndpoint(url)
      toast.add({
        title: 'This endpoint needs credentials',
        description: 'Add a bearer token or header under HTTP Headers, then refresh the schema.',
        icon: 'i-lucide-shield-alert',
        color: 'warning'
      })
      return
    }
    urlError.value = 'Could not reach endpoint'
    toast.add({
      title: 'Could not reach endpoint',
      description: error?.data?.message || 'Check the URL and try again.',
      icon: 'i-lucide-x-circle',
      color: 'error'
    })
  } finally {
    isConnecting.value = false
  }
}

// Start in editing mode if no endpoints saved
if (endpointsStore.endpoints.length === 0) {
  isEditing.value = true
}

/** Programmatic connection method exposed via defineExpose for use by WelcomeGuide. */
async function connectToUrl(url: string) {
  newUrl.value = url
  isEditing.value = true
  await nextTick()
  await connectToEndpoint()
}

/** Ensures the URL input is visible and focused for manual endpoint entry. */
async function focusInput() {
  isEditing.value = true
  newUrl.value = ''
  urlError.value = ''
  await nextTick()
  const el = urlInput.value
  const input = el?.$el?.querySelector?.('input') ?? el?.inputRef
  input?.focus()
}

defineExpose({ connectToUrl, focusInput })
</script>
