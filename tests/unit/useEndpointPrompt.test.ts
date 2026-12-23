import { describe, expect, it, vi } from 'vitest'
import { useEndpointPrompt } from '../../app/composables/useEndpointPrompt'
import { playgroundConfig } from '../../playground.config'

describe('useEndpointPrompt', () => {
  it('offers every example endpoint, connects to the one picked, and never stacks', () => {
    const add = vi.fn()
    const connect = vi.fn()
    vi.stubGlobal('useToast', () => ({ add }))
    const askForEndpoint = useEndpointPrompt(connect)
    askForEndpoint()
    askForEndpoint()

    const [first, second] = add.mock.calls.map(([toast]) => toast)
    expect(first.id).toBe(second.id)
    const examples = playgroundConfig.exampleEndpoints
    expect(first.actions.map((action: { label: string }) => action.label)).toEqual(examples.map((ep) => ep.label))
    first.actions[1].onClick()
    expect(connect).toHaveBeenCalledWith(examples[1]!.url, examples[1]!.exampleQuery)
  })
})
