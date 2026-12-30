<!-- app/components/ResultsPanel.vue -->
<template>
  <div class="h-full flex flex-col overflow-hidden bg-gray-950">
    <!-- Toolbar when results exist -->
    <div v-if="activeTab?.results" class="flex items-center justify-end gap-1 px-2 py-1 border-b border-gray-800">
      <p v-if="summary" role="status" class="mr-auto pl-2 text-xs font-mono" :class="summary.color">
        {{ summary.text }}
      </p>
      <UButton
        label="Copy"
        icon="i-lucide-clipboard-copy"
        variant="ghost"
        color="neutral"
        size="xs"
        class="btn-link-green"
        @click="copyResults"
      />
      <UDropdownMenu :items="exportItems" :modal="false">
        <UButton
          label="Download"
          icon="i-lucide-download"
          trailing-icon="i-lucide-chevron-down"
          variant="ghost"
          color="neutral"
          size="xs"
          class="btn-link-green"
        />
      </UDropdownMenu>
    </div>

    <!-- Results content -->
    <div class="flex-1 min-h-0">
      <div v-if="!activeTab?.results" class="h-full flex items-center justify-center text-gray-400">
        <div class="text-center">
          <UIcon name="i-lucide-play" class="text-4xl mb-2" />
          <p>Hit the Play Button to</p>
          <p>get a response here</p>
        </div>
      </div>
      <ResultsViewer v-else :text="activeTab.results" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { toCsv, toMarkdownTable, toTypeScript, toYaml } from '~/utils/exportFormats'

const workspaceStore = useWorkspaceStore()
const toast = useToast()
const activeTab = computed(() => workspaceStore.activeTab)

/** Status, time and size of the last response, such as `HTTP 200 · 142 ms · 3.1 KB`. */
const summary = computed(() => {
  const response = activeTab.value?.response
  if (!response) return null
  const { status, durationMs, bytes } = response
  const time = durationMs < 1000 ? `${durationMs} ms` : `${(durationMs / 1000).toFixed(1)} s`
  const kilobytes = bytes / 1024
  const size =
    bytes < 1024
      ? `${bytes} B`
      : kilobytes < 1024
        ? `${kilobytes.toFixed(1)} KB`
        : `${(kilobytes / 1024).toFixed(1)} MB`
  return {
    text: [status ? `HTTP ${status}` : 'No response', time, size].join(' · '),
    color: status >= 200 && status < 300 ? 'text-green-400' : 'text-amber-400'
  }
})

/**
 * Converts the active tab name into a filename-safe slug by replacing non-alphanumeric characters.
 * @returns {string} A sanitized slug suitable for use in filenames.
 */
function getTabSlug(): string {
  const name = activeTab.value?.name || 'query'
  return name.replace(/[^a-zA-Z0-9-_]/g, '_')
}

/**
 * Returns an ISO timestamp formatted for filenames (colons replaced with dashes).
 * @returns {string} A filename-safe ISO timestamp string.
 */
function getTimestamp(): string {
  return new Date().toISOString().slice(0, 19).replace(/:/g, '-')
}

/**
 * Creates a Blob URL and triggers a browser file download.
 * @param {string} content - The file content to download.
 * @param {string} filename - The suggested filename for the download.
 * @param {string} type - The MIME type of the file.
 */
function downloadFile(content: string, filename: string, type: string) {
  const blob = new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

/**
 * Parses the active tab's JSON results string into an object.
 * @returns {any} The parsed JSON data, or null if parsing fails or no results exist.
 */
function getParsedData(): any {
  if (!activeTab.value?.results) return null
  try {
    return JSON.parse(activeTab.value.results)
  } catch {
    return null
  }
}

// --- Actions ---

/**
 * Copies raw JSON results to the clipboard.
 */
function copyResults() {
  if (!activeTab.value?.results) return
  navigator.clipboard.writeText(activeTab.value.results)
  toast.add({ title: 'JSON copied to clipboard', icon: 'i-lucide-check-circle', color: 'success' })
}

/**
 * Downloads results as a `.json` file.
 */
function downloadJson() {
  if (!activeTab.value?.results) return
  downloadFile(activeTab.value.results, `${getTabSlug()}-${getTimestamp()}.json`, 'application/json')
  toast.add({ title: 'JSON downloaded', icon: 'i-lucide-check-circle', color: 'success' })
}

/**
 * Downloads results as a `.csv` file.
 */
function downloadCsv() {
  const data = getParsedData()
  if (!data) return
  const csv = toCsv(data)
  if (!csv) {
    toast.add({ title: 'No tabular data found to export', icon: 'i-lucide-alert-triangle', color: 'warning' })
    return
  }
  downloadFile(csv, `${getTabSlug()}-${getTimestamp()}.csv`, 'text/csv')
  toast.add({ title: 'CSV downloaded', icon: 'i-lucide-check-circle', color: 'success' })
}

/**
 * Downloads results as a `.md` Markdown file.
 */
function downloadMarkdown() {
  const data = getParsedData()
  if (!data) return
  const md = toMarkdownTable(data)
  downloadFile(md, `${getTabSlug()}-${getTimestamp()}.md`, 'text/markdown')
  toast.add({ title: 'Markdown downloaded', icon: 'i-lucide-check-circle', color: 'success' })
}

/**
 * Downloads results as a `.yaml` file.
 */
function downloadYaml() {
  const data = getParsedData()
  if (!data) return
  const yaml = toYaml(data)
  downloadFile(yaml, `${getTabSlug()}-${getTimestamp()}.yaml`, 'text/yaml')
  toast.add({ title: 'YAML downloaded', icon: 'i-lucide-check-circle', color: 'success' })
}

/**
 * Downloads results as a `.ts` TypeScript file.
 */
function downloadTypeScript() {
  const data = getParsedData()
  if (!data) return
  const ts = toTypeScript(data)
  downloadFile(ts, `${getTabSlug()}-${getTimestamp()}.ts`, 'text/typescript')
  toast.add({ title: 'TypeScript downloaded', icon: 'i-lucide-check-circle', color: 'success' })
}

const exportItems = [
  [
    { label: 'JSON', icon: 'i-lucide-braces', onSelect: downloadJson },
    { label: 'CSV', icon: 'i-lucide-table', onSelect: downloadCsv },
    { label: 'Markdown Table', icon: 'i-lucide-hash', onSelect: downloadMarkdown },
    { label: 'YAML', icon: 'i-lucide-file-text', onSelect: downloadYaml },
    { label: 'TypeScript', icon: 'i-lucide-file-code', onSelect: downloadTypeScript }
  ]
]
</script>
