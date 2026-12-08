import { validateDockerProjectProfile } from './docker-profile-schema'

export const exampleProfile = validateDockerProjectProfile({
  $schema: 'urn:orcabrains:docker-profile:1',
  id: 'example',
  name: 'Example Web Stack',
  version: 1,
  detect: ['.example-stack.json'],
  env: {
    sources: ['service-defaults.env', 'service-runtime.env'],
    composeFile: 'service-runtime.env',
    ingress: {
      PUBLIC_ADDRESS: '{entryIp}',
      SERVICE_URL: 'http://{entryIp}/api',
      LOGIN_URL: 'http://{entryIp}/login/'
    }
  },
  hostAddresses: {
    literals: ['192.0.2.10'],
    fromEnv: ['PUBLIC_ADDRESS'],
    fromUrlEnv: ['SERVICE_URL', 'LOGIN_URL']
  },
  readOnlyBindDirs: ['shared-assets'],
  healthCheck: {
    file: '.example-stack.json',
    urlField: 'healthUrl',
    statusField: 'status',
    equals: 'UP',
    intervalMs: 500,
    timeoutMs: 2_000
  },
  ideEnv: {
    output: '.example.orca.env',
    template: 'docs/dev.env',
    ingress: {
      PUBLIC_ADDRESS: '{entryIp}',
      PROXY_ADDRESS: '{entryIp}',
      SERVICE_URL: 'http://{entryIp}/api',
      LOGIN_URL: 'http://{entryIp}/login/'
    },
    ports: {
      DATABASE_URL: { service: 'db', target: 5432 },
      CACHE_PORT: { service: 'cache', target: 6379, value: '{port}' }
    }
  }
})
