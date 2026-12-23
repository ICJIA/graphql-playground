import { describe, it, expect, beforeEach, vi } from 'vitest'
import { useGraphQL } from '../../app/composables/useGraphQL'

describe('useGraphQL', () => {
  const mockUpdateTab = vi.fn()
  const mockAddEntry = vi.fn()
  const mockToastAdd = vi.fn()

  const defaultEndpoint = {
    url: 'https://example.com/graphql',
    label: 'Example',
    lastUsed: new Date().toISOString(),
    bearerToken: ''
  }

  const defaultTab = {
    id: 'tab-1',
    name: 'Test',
    autoName: true,
    query: '{ users { name } }',
    variables: '',
    results: null
  }

  beforeEach(() => {
    vi.clearAllMocks()
    ;(globalThis as any).useEndpointsStore = () => ({
      activeEndpointData: defaultEndpoint
    })
    ;(globalThis as any).useWorkspaceStore = () => ({
      activeTab: defaultTab,
      updateTab: mockUpdateTab
    })
    ;(globalThis as any).useToast = () => ({
      add: mockToastAdd
    })
    ;(globalThis as any).useHistory = () => ({
      addEntry: mockAddEntry
    })
    ;(globalThis as any).$fetch = vi.fn()
  })

  it('returns isExecuting ref and executeQuery function', () => {
    const { isExecuting, executeQuery } = useGraphQL()
    expect(isExecuting.value).toBe(false)
    expect(typeof executeQuery).toBe('function')
  })

  it('returns early when no endpoint data', async () => {
    ;(globalThis as any).useEndpointsStore = () => ({ activeEndpointData: null })
    const { executeQuery, isExecuting } = useGraphQL()
    await executeQuery()
    expect(isExecuting.value).toBe(false)
    expect(globalThis.$fetch).not.toHaveBeenCalled()
  })

  it('returns early when no active tab', async () => {
    ;(globalThis as any).useWorkspaceStore = () => ({ activeTab: null, updateTab: mockUpdateTab })
    const { executeQuery } = useGraphQL()
    await executeQuery()
    expect(globalThis.$fetch).not.toHaveBeenCalled()
  })

  it('sends query to proxy endpoint', async () => {
    const mockResult = { data: { users: [{ name: 'Alice' }] } }
    ;(globalThis.$fetch as any).mockResolvedValue(mockResult)

    const { executeQuery } = useGraphQL()
    await executeQuery()

    expect(globalThis.$fetch).toHaveBeenCalledWith(
      '/api/graphql-proxy',
      expect.objectContaining({
        method: 'POST',
        body: {
          endpoint: 'https://example.com/graphql',
          query: '{ users { name } }',
          variables: undefined,
          operationName: undefined,
          headers: {}
        }
      })
    )
  })

  it('stores formatted result in tab', async () => {
    const mockResult = { data: { users: [{ name: 'Alice' }] } }
    ;(globalThis.$fetch as any).mockResolvedValue(mockResult)

    const { executeQuery } = useGraphQL()
    await executeQuery()

    expect(mockUpdateTab).toHaveBeenCalledWith('https://example.com/graphql', 'tab-1', {
      results: JSON.stringify(mockResult, null, 2),
      response: expect.any(Object)
    })
  })

  it('records history entry on success', async () => {
    ;(globalThis.$fetch as any).mockResolvedValue({ data: {} })
    const { executeQuery } = useGraphQL()
    await executeQuery()

    expect(mockAddEntry).toHaveBeenCalledWith({
      query: '{ users { name } }',
      variables: '',
      endpoint: 'https://example.com/graphql'
    })
  })

  it('does not record history on failure', async () => {
    ;(globalThis.$fetch as any).mockRejectedValue(new Error('fail'))
    const { executeQuery } = useGraphQL()
    await executeQuery()

    expect(mockAddEntry).not.toHaveBeenCalled()
  })

  it('parses valid JSON variables', async () => {
    const tabWithVars = { ...defaultTab, variables: '{"id": 1, "name": "test"}' }
    ;(globalThis as any).useWorkspaceStore = () => ({
      activeTab: tabWithVars,
      updateTab: mockUpdateTab
    })
    ;(globalThis.$fetch as any).mockResolvedValue({ data: {} })

    const { executeQuery } = useGraphQL()
    await executeQuery()

    expect(globalThis.$fetch).toHaveBeenCalledWith(
      '/api/graphql-proxy',
      expect.objectContaining({
        body: expect.objectContaining({
          variables: { id: 1, name: 'test' }
        })
      })
    )
  })

  it('shows error toast for invalid JSON variables', async () => {
    const tabWithBadVars = { ...defaultTab, variables: '{ bad json }' }
    ;(globalThis as any).useWorkspaceStore = () => ({
      activeTab: tabWithBadVars,
      updateTab: mockUpdateTab
    })

    const { executeQuery, isExecuting } = useGraphQL()
    await executeQuery()

    expect(mockToastAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Invalid JSON in variables panel',
        color: 'error'
      })
    )
    expect(globalThis.$fetch).not.toHaveBeenCalled()
    expect(isExecuting.value).toBe(false)
  })

  it('skips variable parsing when variables is empty', async () => {
    ;(globalThis.$fetch as any).mockResolvedValue({ data: {} })
    const { executeQuery } = useGraphQL()
    await executeQuery()

    expect(globalThis.$fetch).toHaveBeenCalledWith(
      '/api/graphql-proxy',
      expect.objectContaining({
        body: expect.objectContaining({
          variables: undefined
        })
      })
    )
  })

  it('skips variable parsing when variables is whitespace', async () => {
    const tabWhitespace = { ...defaultTab, variables: '   ' }
    ;(globalThis as any).useWorkspaceStore = () => ({
      activeTab: tabWhitespace,
      updateTab: mockUpdateTab
    })
    ;(globalThis.$fetch as any).mockResolvedValue({ data: {} })

    const { executeQuery } = useGraphQL()
    await executeQuery()

    expect(globalThis.$fetch).toHaveBeenCalledWith(
      '/api/graphql-proxy',
      expect.objectContaining({
        body: expect.objectContaining({
          variables: undefined
        })
      })
    )
  })

  it('adds Authorization header when bearer token exists', async () => {
    ;(globalThis as any).useEndpointsStore = () => ({
      activeEndpointData: { ...defaultEndpoint, bearerToken: 'my-secret-token' }
    })
    ;(globalThis.$fetch as any).mockResolvedValue({ data: {} })

    const { executeQuery } = useGraphQL()
    await executeQuery()

    expect(globalThis.$fetch).toHaveBeenCalledWith(
      '/api/graphql-proxy',
      expect.objectContaining({
        body: expect.objectContaining({
          headers: { Authorization: 'Bearer my-secret-token' }
        })
      })
    )
  })

  it('sends empty headers when no bearer token', async () => {
    ;(globalThis.$fetch as any).mockResolvedValue({ data: {} })

    const { executeQuery } = useGraphQL()
    await executeQuery()

    expect(globalThis.$fetch).toHaveBeenCalledWith(
      '/api/graphql-proxy',
      expect.objectContaining({
        body: expect.objectContaining({
          headers: {}
        })
      })
    )
  })

  it('handles fetch error with error.message', async () => {
    ;(globalThis.$fetch as any).mockRejectedValue(new Error('Network error'))

    const { executeQuery } = useGraphQL()
    await executeQuery()

    expect(mockUpdateTab).toHaveBeenCalledWith('https://example.com/graphql', 'tab-1', {
      results: JSON.stringify({ error: 'Network error' }, null, 2),
      response: expect.any(Object)
    })
  })

  it('handles fetch error with error.data.message', async () => {
    const error = new Error('Bad Request')
    ;(error as any).data = { message: 'Missing query field' }
    ;(globalThis.$fetch as any).mockRejectedValue(error)

    const { executeQuery } = useGraphQL()
    await executeQuery()

    expect(mockUpdateTab).toHaveBeenCalledWith('https://example.com/graphql', 'tab-1', {
      results: JSON.stringify({ error: 'Missing query field' }, null, 2),
      response: expect.any(Object)
    })
  })

  it('shows error toast on failure', async () => {
    ;(globalThis.$fetch as any).mockRejectedValue(new Error('fail'))

    const { executeQuery } = useGraphQL()
    await executeQuery()

    expect(mockToastAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Query failed',
        color: 'error'
      })
    )
  })

  it('falls back to "Request failed" when error has no message', async () => {
    ;(globalThis.$fetch as any).mockRejectedValue({})

    const { executeQuery } = useGraphQL()
    await executeQuery()

    expect(mockUpdateTab).toHaveBeenCalledWith('https://example.com/graphql', 'tab-1', {
      results: JSON.stringify({ error: 'Request failed' }, null, 2),
      response: expect.any(Object)
    })
  })

  it('sets isExecuting true during execution', async () => {
    let resolve!: (value: any) => void
    ;(globalThis.$fetch as any).mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r
        })
    )

    const { executeQuery, isExecuting } = useGraphQL()
    const promise = executeQuery()
    expect(isExecuting.value).toBe(true)

    resolve({ data: {} })
    await promise
    expect(isExecuting.value).toBe(false)
  })

  it('resets isExecuting on error', async () => {
    ;(globalThis.$fetch as any).mockRejectedValue(new Error('fail'))

    const { executeQuery, isExecuting } = useGraphQL()
    await executeQuery()
    expect(isExecuting.value).toBe(false)
  })

  it('names the operation when the tab holds several, and sends custom headers', async () => {
    const query = 'query A { a } query B { b }'
    vi.stubGlobal('useWorkspaceStore', () => ({
      activeTab: { ...defaultTab, query, operationName: 'B' },
      updateTab: mockUpdateTab
    }))
    vi.stubGlobal('useEndpointsStore', () => ({
      activeEndpointData: { ...defaultEndpoint, headers: [{ name: 'X-API-Key', value: 'k' }] }
    }))
    await useGraphQL().executeQuery()
    expect((globalThis.$fetch as any).mock.calls[0][1].body).toMatchObject({
      operationName: 'B',
      headers: { 'X-API-Key': 'k' }
    })
  })

  it('records the status and size reported by the API', async () => {
    ;(globalThis.$fetch as any).mockImplementation(async (_: string, options: any) => {
      const headers = new Headers({ 'x-upstream-status': '400', 'x-upstream-bytes': '1234' })
      options.onResponse({ response: { status: 200, headers } })
      return { errors: [] }
    })
    await useGraphQL().executeQuery()
    expect(mockUpdateTab.mock.calls[0]![2].response).toEqual({
      status: 400,
      bytes: 1234,
      durationMs: expect.any(Number)
    })
  })

  it('runs one query at a time, and leaves the tab alone when cancelled', async () => {
    ;(globalThis.$fetch as any).mockImplementation(
      (_: string, { signal }: { signal: AbortSignal }) =>
        new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))
    )
    const { executeQuery, cancelQuery, isExecuting } = useGraphQL()
    const running = executeQuery()
    await executeQuery()
    expect(globalThis.$fetch).toHaveBeenCalledTimes(1)
    cancelQuery()
    await running
    expect(isExecuting.value).toBe(false)
    expect(mockUpdateTab).not.toHaveBeenCalled()
    expect(mockAddEntry).not.toHaveBeenCalled()
  })

  it('does not send a mutation, and says why', async () => {
    vi.stubGlobal('useWorkspaceStore', () => ({
      activeTab: { ...defaultTab, query: 'mutation { deleteUser(id: 1) { id } }' },
      updateTab: mockUpdateTab
    }))
    const add = vi.fn()
    vi.stubGlobal('useToast', () => ({ add }))
    await useGraphQL().executeQuery()
    expect(globalThis.$fetch).not.toHaveBeenCalled()
    expect(add).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringContaining('read-only') }))
  })
})
