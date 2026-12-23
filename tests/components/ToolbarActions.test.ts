import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import ToolbarActions from '../../app/components/ToolbarActions.vue'

const add = vi.fn()
const writeText = vi.fn()

/** Mounts the toolbar with a tab holding the query, and presses Copy CURL. */
async function copyCurl(query: string) {
  vi.stubGlobal('useToast', () => ({ add }))
  vi.stubGlobal('useEndpointsStore', () => ({
    activeEndpointData: { url: 'https://api.example/graphql', bearerToken: 'TOKEN' }
  }))
  vi.stubGlobal('useWorkspaceStore', () => ({ activeTab: { id: 'a', query, variables: '' } }))
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const wrapper = mount(ToolbarActions, {
    global: {
      provide: { schemaState: { isLoading: { value: false } } },
      stubs: { UButton: { template: '<button>{{ label }}</button>', props: ['label'] }, HistoryModal: true }
    }
  })
  await wrapper
    .findAll('button')
    .find((button) => button.text() === 'COPY CURL')!
    .trigger('click')
}

describe('Copy CURL', () => {
  beforeEach(() => vi.clearAllMocks())

  it('copies a query, with the token in the command but not on screen', async () => {
    await copyCurl('{ a }')
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Bearer TOKEN'))
    expect(JSON.stringify(add.mock.calls)).not.toContain('TOKEN')
  })

  it('refuses a mutation, even next to a query, and leaves the clipboard alone', async () => {
    for (const query of ['mutation { a }', 'query A { a } mutation B { b }']) {
      await copyCurl(query)
      expect(add).toHaveBeenLastCalledWith(expect.objectContaining({ title: expect.stringContaining('read-only') }))
    }
    expect(writeText).not.toHaveBeenCalled()
  })
})
