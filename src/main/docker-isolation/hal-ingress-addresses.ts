import { isIPv4 } from 'node:net'
import type { ComposeService } from './compose-model'

export function halIngressAddresses(services: ComposeService[]): string[] {
  const environments = services.flatMap(({ environment }) => (environment ? [environment] : []))
  const keycloakUrls = environments.flatMap(({ HAL_KEYCLOAK_URL, KEYCLOAK_FRONTEND_URL }) =>
    HAL_KEYCLOAK_URL ? [HAL_KEYCLOAK_URL, KEYCLOAK_FRONTEND_URL] : []
  )
  if (!keycloakUrls.length) {
    return []
  }
  // HAL uses DOMAIN for the issuer and may also hardcode the original Docker host in aliases.
  return [
    '172.17.0.1',
    ...environments.flatMap(({ DOMAIN }) => (DOMAIN ? [DOMAIN] : [])),
    ...keycloakUrls.flatMap((url) => {
      const parsed = url && URL.parse(url.replaceAll('$$', () => '$'))
      return parsed ? [parsed.hostname] : []
    })
  ].filter(isIPv4)
}

export function removeLegacyHalLoopbackAlias(service: ComposeService): void {
  if (Array.isArray(service.extra_hosts)) {
    service.extra_hosts = service.extra_hosts.filter((entry) => entry !== 'localhost=172.17.0.1')
  }
}
