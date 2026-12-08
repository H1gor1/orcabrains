import { describe, expect, it } from 'vitest'
import { chooseBridgeSubnet, type BridgeNetworking } from './bridge-subnets'
import { isolateComposeModel, type ComposeModel } from './compose-model'
import { exampleProfile } from './docker-profile.test-fixture'

const options = {
  workspaceRoot: '/workspace',
  project: 'orca-workspace-stack',
  workspaceProject: 'orca-workspace',
  manifest: 'services.yaml'
}

const networking: BridgeNetworking = {
  hostGateway: '192.0.2.10',
  allocate: async (requests) =>
    Object.fromEntries(
      requests.map(({ network, entries }) => [
        network,
        {
          subnet: '10.131.27.0/24',
          entries: Object.fromEntries(entries.map((entry, index) => [entry, 10 + index]))
        }
      ])
    )
}

describe('isolated Compose ingress', () => {
  it('transforms the resolved project model around the gateway container address', async () => {
    const model: ComposeModel = {
      name: 'original',
      networks: { default: { name: 'edge-net', external: true } },
      services: {
        edge: {
          ports: [
            { published: '80', target: 80 },
            { published: '443', target: 443 }
          ],
          networks: { default: null }
        },
        login: {
          command: ['-Dservice.url=http://198.51.100.20/auth'],
          ports: [{ published: '8080', target: 8080 }]
        },
        api: {
          environment: {
            PUBLIC_ADDRESS: '198.51.100.20',
            SERVICE_URL: 'http://198.51.100.20/auth',
            LOGIN_URL: 'http://198.51.100.20/auth/',
            OTHER: 'http://198.51.100.201',
            UNSET: null
          },
          extra_hosts: ['localhost=198.51.100.20', 'engine=host-gateway', 'keep=203.0.113.9'],
          entrypoint: 'start http://192.0.2.10/auth'
        }
      }
    }
    const { externalNetworks, subnets } = await isolateComposeModel(model, {
      ...options,
      networking,
      profile: { profile: exampleProfile, hostAddresses: [] }
    })
    expect(externalNetworks).toEqual(['orca-workspace-net-edge-net-6c4b67d69a90'])
    expect(subnets[externalNetworks[0]]).toEqual({
      subnet: '10.131.27.0/24',
      gateway: '10.131.27.1',
      ipRange: '10.131.27.128/25'
    })
    expect(model.services['edge']).toMatchObject({
      ports: [],
      networks: { default: { ipv4_address: '10.131.27.10' } }
    })
    expect(model.services['login']).toMatchObject({
      command: ['-Dservice.url=http://10.131.27.10/auth'],
      ports: [{ published: '0', target: 8080, host_ip: '127.0.0.1' }]
    })
    expect(model.services['api']).toMatchObject({
      environment: {
        PUBLIC_ADDRESS: '10.131.27.10',
        SERVICE_URL: 'http://10.131.27.10/api',
        LOGIN_URL: 'http://10.131.27.10/login/',
        OTHER: 'http://198.51.100.201',
        UNSET: null
      },
      extra_hosts: ['localhost=10.131.27.10', 'engine=10.131.27.10', 'keep=203.0.113.9'],
      entrypoint: 'start http://10.131.27.10/auth'
    })
  })

  it('configures a standard Compose bridge for multiple generic entry services', async () => {
    const model: ComposeModel = {
      name: 'original',
      networks: { default: { name: 'original_default' } },
      services: {
        dns: { ports: [{ published: '53', target: 53, protocol: 'udp' }] },
        web: { ports: [{ published: '80', target: 8080 }] },
        app: { environment: { WEB_URL: 'http://host.docker.internal:8080' } }
      }
    }
    await isolateComposeModel(model, { ...options, networking })
    expect(model.networks?.default.ipam?.config).toEqual([
      { subnet: '10.131.27.0/24', gateway: '10.131.27.1', ip_range: '10.131.27.128/25' }
    ])
    expect(model.services.web.networks?.default?.ipv4_address).toBe('10.131.27.10')
    expect(model.services.dns.networks?.default?.ipv4_address).toBe('10.131.27.11')
    expect(model.services.app.environment?.WEB_URL).toBe('http://10.131.27.10:8080')
  })

  it('retains ephemeral loopback publications in fallback mode', async () => {
    const model: ComposeModel = {
      name: 'original',
      services: { web: { ports: [{ published: '80', target: 80 }] } }
    }
    expect(await isolateComposeModel(model, options)).toEqual({ externalNetworks: [], subnets: {} })
    expect(model.services.web.ports).toEqual([{ target: 80, host_ip: '127.0.0.1', published: '0' }])
  })

  it('skips occupied routes and subnets including ranges smaller than the proposed bridge', () => {
    const subnet = chooseBridgeSubnet('test-bridge', ['10.0.0.0/8', '172.16.0.0/12'])
    expect(subnet).toMatch(/^192\.168\./)
    const singleAddress = subnet.replace(/0\/24$/, '10/32')
    expect(
      chooseBridgeSubnet('test-bridge', ['10.0.0.0/8', '172.16.0.0/12', singleAddress])
    ).not.toBe(subnet)
  })
})
