<!-- app/components/ResultsViewer.vue -->
<template>
  <div ref="container" class="h-full w-full overflow-hidden" />
</template>

<script setup lang="ts">
import { EditorView, basicSetup } from 'codemirror'
import { Compartment, EditorState } from '@codemirror/state'
import { json } from '@codemirror/lang-json'
import { oneDark } from '@codemirror/theme-one-dark'

/** Read-only JSON with highlighting, folding and search (Ctrl/Cmd+F). It draws only the visible lines. */
const props = defineProps<{ text: string }>()

const settingsStore = useSettingsStore()
const container = ref<HTMLElement | null>(null)
const fontSize = new Compartment()
let view: EditorView | null = null

const fontSizeTheme = (size: number) =>
  EditorView.theme({ '.cm-content': { fontSize: `${size}px` }, '.cm-gutters': { fontSize: `${size}px` } })

function createState(doc: string) {
  return EditorState.create({
    doc,
    extensions: [
      basicSetup,
      json(),
      EditorState.readOnly.of(true),
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({ 'aria-label': 'Query results', 'aria-readonly': 'true' }),
      fontSize.of(fontSizeTheme(settingsStore.editorFontSize)),
      EditorView.theme({
        '&': { height: '100%', backgroundColor: '#030712' },
        '.cm-scroller': { overflow: 'auto' },
        '.cm-gutters': { backgroundColor: '#030712', color: '#9ca3af', borderRight: '1px solid #1f2937' }
      }),
      // After the theme above, which it would otherwise override
      oneDark
    ]
  })
}

onMounted(() => {
  if (!container.value) return
  view = new EditorView({ state: createState(props.text), parent: container.value })
  view.scrollDOM.tabIndex = 0
})
onUnmounted(() => view?.destroy())

// A new state, not an edit, so that folds, search and scroll position start fresh
watch(
  () => props.text,
  (text) => view?.setState(createState(text))
)
watch(
  () => settingsStore.editorFontSize,
  (size) => view?.dispatch({ effects: fontSize.reconfigure(fontSizeTheme(size)) })
)
</script>
