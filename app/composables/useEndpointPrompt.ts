// app/composables/useEndpointPrompt.ts
import { playgroundConfig } from '~~/playground.config'

/**
 * Tells the user that an endpoint is needed, with the example endpoints as buttons.
 * @param connect - Connects to the example the user picks and loads its sample query.
 * @returns A function that shows the message; calling it again does not stack a second one.
 */
export function useEndpointPrompt(connect: (url: string, exampleQuery?: string) => void) {
  const toast = useToast()

  return function askForEndpoint() {
    toast.add({
      id: 'endpoint-required',
      title: 'Enter a GraphQL endpoint first',
      description:
        'Type its full address in the bar at the top, such as https://api.example.com/graphql, or try a sample:',
      icon: 'i-lucide-globe',
      color: 'warning',
      duration: 10_000,
      actions: playgroundConfig.exampleEndpoints.map(({ label, url, exampleQuery }) => ({
        label,
        color: 'neutral' as const,
        variant: 'outline' as const,
        onClick: () => connect(url, exampleQuery)
      }))
    })
  }
}
