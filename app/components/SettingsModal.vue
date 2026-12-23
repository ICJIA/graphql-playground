<!-- app/components/SettingsModal.vue -->
<template>
  <UModal v-model:open="isOpen" title="Settings" description="Configure your playground preferences">
    <template #body>
      <div class="space-y-6 p-1">
        <!-- Editor Font Size -->
        <div class="space-y-2">
          <label class="text-sm font-medium text-gray-300">Editor Font Size</label>
          <div class="flex items-center gap-3">
            <UButton
              icon="i-lucide-minus"
              variant="ghost"
              size="xs"
              aria-label="Smaller text"
              @click="adjustFontSize(-1)"
            />
            <span class="text-sm font-mono w-8 text-center">{{ settingsStore.editorFontSize }}</span>
            <UButton
              icon="i-lucide-plus"
              variant="ghost"
              size="xs"
              aria-label="Larger text"
              @click="adjustFontSize(1)"
            />
            <span class="text-xs text-gray-500 ml-2">px</span>
          </div>
        </div>

        <USeparator />

        <!-- Token Storage Mode -->
        <div class="space-y-2">
          <label class="text-sm font-medium text-gray-300">Token Storage</label>
          <div class="flex items-center gap-3">
            <UButton
              :label="settingsStore.settings.tokenStorage === 'session' ? 'Session Only' : 'Persistent'"
              :icon="
                settingsStore.settings.tokenStorage === 'session' ? 'i-lucide-shield-check' : 'i-lucide-hard-drive'
              "
              :variant="settingsStore.settings.tokenStorage === 'session' ? 'solid' : 'outline'"
              :color="settingsStore.settings.tokenStorage === 'session' ? 'success' : 'neutral'"
              size="sm"
              @click="toggleTokenStorage"
            />
          </div>
          <p class="text-xs text-gray-500 leading-relaxed">
            <span v-if="settingsStore.settings.tokenStorage === 'session'">
              Bearer tokens and header values are kept for this browser tab only and cleared when you close it. Results
              are not saved, and values named like credentials (password, token, apiKey) are redacted in saved queries,
              variables and history. Recommended for sensitive tokens.
            </span>
            <span v-else>
              Bearer tokens, results and history persist in localStorage across browser sessions. Switch to
              <strong class="text-gray-400">Session Only</strong>
              if you use sensitive or production tokens.
            </span>
          </p>
        </div>

        <USeparator />

        <!-- Export / Import -->
        <div class="space-y-2">
          <p class="text-sm font-medium text-gray-300">Data Management</p>
          <div class="flex flex-wrap gap-2">
            <UButton
              label="Export Data"
              icon="i-lucide-download"
              variant="outline"
              color="neutral"
              size="sm"
              @click="exportData"
            />
            <UButton
              label="Import Data"
              icon="i-lucide-upload"
              variant="outline"
              color="neutral"
              size="sm"
              @click="triggerImport"
            />
          </div>
          <input ref="fileInput" type="file" accept=".json" class="hidden" @change="importData" />
        </div>

        <USeparator />

        <!-- Danger Zone -->
        <div class="space-y-3 rounded-lg border border-red-900/50 bg-red-950/20 p-4">
          <div class="flex items-center gap-2">
            <UIcon name="i-lucide-alert-triangle" class="text-red-400" />
            <p class="text-sm font-semibold text-red-400">Danger Zone</p>
          </div>

          <p class="text-xs text-gray-400 leading-relaxed">
            This will permanently delete
            <strong class="text-gray-300">all saved data</strong>
            for this playground, including all saved endpoints, query workspaces, query history, bearer tokens, and
            settings. This applies to every GraphQL endpoint you've connected to.
            <strong class="text-red-400">This action cannot be undone.</strong>
          </p>

          <div v-if="!showClearConfirmation">
            <UButton
              label="Clear All Data"
              icon="i-lucide-trash-2"
              variant="outline"
              color="error"
              size="sm"
              @click="showClearConfirmation = true"
            />
          </div>

          <div v-else class="space-y-3 border-t border-red-900/30 pt-3">
            <p class="text-xs text-red-400 font-medium">
              Type
              <code class="bg-red-950 px-1 py-0.5 rounded font-mono">DELETE</code>
              to confirm:
            </p>
            <UInput
              v-model="clearConfirmText"
              placeholder="Type DELETE to confirm"
              size="sm"
              class="max-w-48"
              @keydown.enter="executeClear"
            />
            <div class="flex gap-2">
              <UButton
                label="Permanently Delete Everything"
                icon="i-lucide-trash-2"
                color="error"
                size="sm"
                :disabled="clearConfirmText !== 'DELETE'"
                @click="executeClear"
              />
              <UButton label="Cancel" variant="ghost" color="neutral" size="sm" @click="cancelClear" />
            </div>
          </div>
        </div>

        <!-- App Info -->
        <div class="text-xs text-gray-400 space-y-2">
          <p>{{ config.app.name }} v{{ config.app.version }}</p>
          <div class="flex items-center gap-3">
            <a
              :href="config.app.repository"
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex items-center gap-1 text-[#00DC82] hover:text-[#33E8A0] hover:underline"
            >
              <UIcon name="i-lucide-github" class="text-sm" />
              GitHub Repository
            </a>
            <a
              :href="config.app.liveUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex items-center gap-1 text-[#00DC82] hover:text-[#33E8A0] hover:underline"
            >
              <UIcon name="i-lucide-external-link" class="text-sm" />
              Live Site
            </a>
          </div>
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { playgroundConfig as config } from '~~/playground.config'
import { parseImport, sanitizeForExport } from '~/utils/storedData'

const isOpen = defineModel<boolean>('open', { default: false })

const settingsStore = useSettingsStore()
const toast = useToast()

const fileInput = ref<HTMLInputElement | null>(null)
const showClearConfirmation = ref(false)
const clearConfirmText = ref('')

/** Toggles bearer token storage between localStorage and sessionStorage. */
function toggleTokenStorage() {
  const next = settingsStore.settings.tokenStorage === 'session' ? 'local' : 'session'
  settingsStore.updateSettings({ tokenStorage: next })
  if (getTokenStorageMode() !== next) {
    // Storage is full. Drop the saved workspaces, which are rewritten below, to make room.
    localStorage.removeItem(config.storageKeys.workspaces)
    settingsStore.persist()
  }
  // Re-persist endpoints with the new storage mode
  useEndpointsStore().persist()
  // Queries, variables, results and history can hold credentials too
  useWorkspaceStore().persist()
  persistHistory()
  toast.add({
    title: next === 'session' ? 'Tokens now stored in session only' : 'Tokens now persist across sessions',
    icon: next === 'session' ? 'i-lucide-shield-check' : 'i-lucide-hard-drive',
    color: 'success'
  })
}

/**
 * Adjusts the editor font size by the given delta, clamped to the 10-24 px range.
 * @param {number} delta - The amount to change the font size by (positive or negative).
 */
function adjustFontSize(delta: number) {
  const current = settingsStore.editorFontSize
  const next = Math.max(10, Math.min(24, current + delta))
  settingsStore.updateSettings({ editorFontSize: next })
}

/**
 * Exports all localStorage data as a JSON file for backup or transfer.
 * Bearer tokens, results and values named like credentials are left out.
 */
function exportData() {
  const data: Record<string, any> = {
    version: config.app.version,
    exportedAt: new Date().toISOString()
  }

  for (const [name, key] of Object.entries(config.storageKeys)) {
    data[name] = sanitizeForExport(name, localStorage.getItem(key))
  }

  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `graphql-playground-export-${new Date().toISOString().slice(0, 10)}.json`
  a.click()
  URL.revokeObjectURL(url)

  toast.add({ title: 'Data exported, without tokens or results', icon: 'i-lucide-check-circle', color: 'success' })
}

/**
 * Opens the hidden file input to select a JSON backup file for import.
 */
function triggerImport() {
  fileInput.value?.click()
}

/**
 * Reads and restores data from an exported JSON backup file, then reloads the page.
 * @param {Event} event - The file input change event containing the selected file.
 */
function importData(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return

  const reader = new FileReader()
  reader.onload = () => {
    try {
      const sessionOnly = getTokenStorageMode() === 'session'
      const { endpoints } = useEndpointsStore()
      const imported = parseImport(reader.result as string, {
        // In session-only mode tokens stay in sessionStorage and rejoin their endpoints on reload
        tokens: sessionOnly ? {} : Object.fromEntries(endpoints.map((ep) => [ep.url, ep.bearerToken])),
        headers: sessionOnly
          ? {}
          : Object.fromEntries(endpoints.flatMap((ep) => (ep.headers ? [[ep.url, ep.headers]] : []))),
        settings: settingsStore.settings
      })

      for (const [name, value] of Object.entries(imported)) {
        localStorage.setItem(config.storageKeys[name as keyof typeof config.storageKeys], value)
      }

      toast.add({ title: 'Data imported — reloading', icon: 'i-lucide-check-circle', color: 'success' })
      setTimeout(() => window.location.reload(), 500)
    } catch {
      toast.add({ title: 'Invalid export file', icon: 'i-lucide-x-circle', color: 'error' })
    }
  }
  reader.readAsText(file)
}

/**
 * Resets the danger zone confirmation UI without clearing data.
 */
function cancelClear() {
  showClearConfirmation.value = false
  clearConfirmText.value = ''
}

/**
 * Deletes all playground data from localStorage and sessionStorage and reloads the page.
 */
function executeClear() {
  if (clearConfirmText.value !== 'DELETE') return

  for (const key of Object.values(config.storageKeys)) {
    localStorage.removeItem(key)
  }
  for (const key of Object.values(config.sessionStorageKeys)) {
    sessionStorage.removeItem(key)
  }

  toast.add({ title: 'All data cleared — reloading', icon: 'i-lucide-check-circle', color: 'success' })
  setTimeout(() => window.location.reload(), 500)
}

// Reset confirmation state when modal closes
watch(isOpen, (open) => {
  if (!open) cancelClear()
})
</script>
