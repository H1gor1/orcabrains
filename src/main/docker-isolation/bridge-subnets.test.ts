import { expect, it } from 'vitest'
import { chooseBridgeSubnet, planBridgeLeases } from './bridge-subnets'

const request = { network: 'demo-bridge', entries: ['site/entry'] }

it('avoids both a host route and a Docker network when allocating bridges', () => {
  const first = chooseBridgeSubnet(request.network, [])
  const second = chooseBridgeSubnet(request.network, [first])
  const result = planBridgeLeases(
    [request],
    [{ Name: 'shared-default', IPAM: { Config: [{ Subnet: second }] } }],
    [{ dst: 'default' }, { dst: first.replace(/0\/24$/, '80/32') }],
    {}
  )
  expect(result.requested[request.network]).toEqual({
    subnet: chooseBridgeSubnet(request.network, [first, second]),
    entries: { 'site/entry': 10 }
  })
})

it('keeps an existing bridge reservation and keeps a free reservation after removal', () => {
  const subnet = '10.200.80.0/24'
  const entry = { subnet, entries: { 'site/entry': 21 } }
  const saved = { [request.network]: entry }
  const result = planBridgeLeases(
    [request],
    [{ Name: request.network, IPAM: { Config: [{ Subnet: subnet }] } }],
    [{ dst: subnet }],
    saved
  )
  expect(result.requested[request.network]).toEqual(entry)
  expect(planBridgeLeases([request], [], [], saved).requested[request.network]).toEqual(entry)
  const occupied = planBridgeLeases(
    [request],
    [{ Name: 'another-bridge', IPAM: { Config: [{ Subnet: subnet }] } }],
    [],
    saved
  )
  expect(occupied.requested[request.network].subnet).not.toBe(subnet)
  expect(occupied.requested[request.network].entries).toEqual(entry.entries)
  expect(saved[request.network]).toEqual(entry)
})
