import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { describe, expect, it } from 'vitest'
import { isolateComposeModel, type ComposeModel } from './compose-model'
import { readComposeProfileInputs, renderEffectiveEnv } from './docker-profile-compose'
import { resolveProfileHealthUrl, waitForProfileHealth } from './docker-profile-health'
import { renderIdeEnv } from './docker-profile-ide-env'
import { parseDockerProjectProfile, validateDockerProjectProfile } from './docker-profile-schema'
import { loadDockerProfiles, saveProfileSelection } from './docker-profile-store'
import { exampleProfile } from './docker-profile.test-fixture'

async function inTemporaryDirectory<T>(action: (root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'orca-docker-profile-'))
  try {
    return await action(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

describe('declarative Docker project profiles', () => {
  it('validates and round-trips data and rejects paths that escape the workspace', () => {
    expect(parseDockerProjectProfile(JSON.stringify(exampleProfile))).toEqual(exampleProfile)
    expect(() => parseDockerProjectProfile('{')).toThrow('valid JSON')
    expect(() => validateDockerProjectProfile({ ...exampleProfile, version: 2 })).toThrow('version')
    expect(() =>
      validateDockerProjectProfile({
        ...exampleProfile,
        ideEnv: { ...exampleProfile.ideEnv, template: '../credentials.env' }
      })
    ).toThrow('ideEnv.template')
    expect(() =>
      validateDockerProjectProfile({ ...exampleProfile, readOnlyBindDirs: ['../etc'] })
    ).toThrow('readOnlyBindDirs.0')
  })

  it('stores imported profiles per project and supports automatic selection and disabling', async () =>
    inTemporaryDirectory(async (root) => {
      const settings = join(root, 'storage', 'profile.json')
      await writeFile(join(root, '.example-stack.json'), '{}')
      expect((await loadDockerProfiles(root, settings)).active).toBeUndefined()
      await saveProfileSelection(settings, 'imported:example', exampleProfile)
      expect((await loadDockerProfiles(root, settings)).active).toEqual(exampleProfile)
      await saveProfileSelection(settings, 'none')
      expect((await loadDockerProfiles(root, settings)).active).toBeUndefined()
      await saveProfileSelection(settings, 'auto')
      expect((await loadDockerProfiles(root, settings)).active?.id).toBe('example')
    }))

  it('renders effective env with the preferred source and accepts addresses from its legacy fallback', async () =>
    inTemporaryDirectory(async (root) => {
      await writeFile(
        join(root, 'service-defaults.env'),
        'PUBLIC_ADDRESS=192.0.2.10\nDEVELOPMENT=true\n'
      )
      await writeFile(
        join(root, 'service-runtime.env'),
        'PUBLIC_ADDRESS=198.51.100.20\nDEVELOPMENT=false\n'
      )
      const inputs = await readComposeProfileInputs(root, exampleProfile)
      expect(inputs.hostAddresses).toEqual(['192.0.2.10', '198.51.100.20'])
      expect(parseEnv(renderEffectiveEnv(inputs, '10.129.32.10') ?? '')).toEqual({
        PUBLIC_ADDRESS: '10.129.32.10',
        DEVELOPMENT: 'true',
        SERVICE_URL: 'http://10.129.32.10/api',
        LOGIN_URL: 'http://10.129.32.10/login/'
      })
    }))

  it('rejects a profile-declared bind that escapes the linked primary checkout after applying the model rules', async () =>
    inTemporaryDirectory(async (root) => {
      const workspace = join(root, 'workspace')
      const primaryCheckout = join(root, 'primary')
      const unrelated = join(root, 'unrelated')
      await Promise.all([mkdir(workspace), mkdir(primaryCheckout), mkdir(unrelated)])
      await symlink(unrelated, join(workspace, 'shared-assets'), 'junction')
      const model: ComposeModel = {
        name: 'original',
        services: {
          gateway: {
            environment: { PUBLIC_ADDRESS: '192.0.2.10' },
            ports: [{ published: '80', target: 80 }],
            volumes: [{ type: 'bind', source: join(workspace, 'shared-assets'), target: '/certs' }]
          }
        },
        networks: { default: { name: 'default' } }
      }
      await expect(
        isolateComposeModel(model, {
          workspaceRoot: workspace,
          workspaceProject: 'owner',
          project: 'owner-project',
          manifest: 'stack.yml',
          primaryCheckout,
          profile: { profile: exampleProfile, hostAddresses: ['192.0.2.10'] },
          networking: {
            allocate: async () => ({
              'owner-project_default': {
                subnet: '10.129.32.0/24',
                entries: { 'owner-project/gateway': 10 }
              }
            })
          }
        })
      ).rejects.toThrow('bind symlink outside the workspace')
      expect(model.services.gateway.environment?.PUBLIC_ADDRESS).toBe('10.129.32.10')
    }))

  it('renders the IDE file with runtime TCP publications and drops stale addresses', () => {
    expect(exampleProfile.ideEnv).toBeDefined()
    if (!exampleProfile.ideEnv) {
      throw new Error('Missing IDE config')
    }
    const result = renderIdeEnv(
      'DATABASE_URL=jdbc:postgresql://localhost:5432/my_database\nCACHE_PORT=6379\nSERVICE_URL=http://192.0.2.10/auth\n',
      exampleProfile.ideEnv,
      [{ service: 'db', target: 5432, published: 42151, protocol: 'tcp' }],
      '10.129.32.10'
    )
    expect(parseEnv(result)).toEqual({
      DATABASE_URL: 'jdbc:postgresql://127.0.0.1:42151/my_database',
      PUBLIC_ADDRESS: '10.129.32.10',
      PROXY_ADDRESS: '10.129.32.10',
      SERVICE_URL: 'http://10.129.32.10/api',
      LOGIN_URL: 'http://10.129.32.10/login/'
    })
  })

  it('rewrites the health origin to the detected ingress and distinguishes UP from timeout', async () =>
    inTemporaryDirectory(async (root) => {
      if (!exampleProfile.healthCheck) {
        throw new Error('Missing health config')
      }
      await writeFile(join(root, '.example-stack.json'), '{"healthUrl":"http://192.0.2.10/status"}')
      const server = createServer((request, response) => {
        response.end(JSON.stringify({ status: request.url === '/status' ? 'UP' : 'DOWN' }))
      })
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
      try {
        const address = server.address()
        if (!address || typeof address === 'string') {
          throw new Error('Missing HTTP test listener')
        }
        const endpoint = {
          service: 'gateway',
          ip: '127.0.0.1',
          target: 80,
          protocol: 'tcp',
          url: `http://127.0.0.1:${address.port}/`
        }
        const url = await resolveProfileHealthUrl(root, exampleProfile.healthCheck, [endpoint])
        expect(url?.href).toBe(`http://127.0.0.1:${address.port}/status`)
        const rule = { ...exampleProfile.healthCheck, intervalMs: 500, timeoutMs: 2_000 }
        const signal = new AbortController().signal
        expect(await waitForProfileHealth(new URL('/status', endpoint.url), rule, signal)).toBe(
          'up'
        )
        expect(
          await waitForProfileHealth(
            new URL('/other', endpoint.url),
            { ...rule, timeoutMs: 200 },
            signal
          )
        ).toBe('timeout')
      } finally {
        server.closeAllConnections()
        await new Promise<void>((done) => server.close(() => done()))
      }
    }))
})
