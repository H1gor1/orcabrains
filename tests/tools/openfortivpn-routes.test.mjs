import assert from 'node:assert/strict'
import { test } from 'vitest'
import {
  parseDestination,
  planApply,
  planRemove,
  routeCommand
} from '../../examples/plugins/openfortivpn/worker/routes.mjs'

test('canonicalizes valid IPv4 and IPv6 prefixes and refuses invalid or executable input', () => {
  assert.deepEqual(parseDestination('43.157.169.21/32'), {
    family: 4,
    destination: '43.157.169.21'
  })
  assert.deepEqual(parseDestination('192.168.1.9/24'), {
    family: 4,
    destination: '192.168.1.0/24'
  })
  assert.deepEqual(parseDestination('2001:0DB8:1:2::f/48'), {
    family: 6,
    destination: '2001:db8:1::/48'
  })
  for (const input of [
    '43.157.169.21; id',
    '43.157.169.21\nwhoami',
    '43.157.169.21$(id)',
    '043.157.169.21',
    '256.157.169.21',
    '0.0.0.0/0',
    '2001:db8::/129',
    'fe80::1%wlp0s20f3'
  ]) {
    assert.equal(parseDestination(input), null, input)
  }
})

test('applies through the best active physical default and removes only the matching owned route', () => {
  const links = [
    { ifname: 'ppp0', link_type: 'ppp', flags: ['UP'] },
    { ifname: 'enp1s0', link_type: 'ether', flags: ['UP'] },
    { ifname: 'wlp0s20f3', link_type: 'ether', flags: ['UP'] },
    { ifname: 'bad;id', link_type: 'ether', flags: ['UP'] }
  ]
  const tables = {
    4: [
      { dst: 'default', gateway: '10.0.0.1', dev: 'ppp0', metric: 5 },
      { dst: 'default', gateway: '10.0.0.2', dev: 'bad;id', metric: 1 },
      { dst: 'default', gateway: '192.168.0.1', dev: 'enp1s0', metric: 50, flags: ['linkdown'] },
      { dst: 'default', gateway: '192.168.1.1', dev: 'wlp0s20f3', metric: 600 },
      { dst: '43.157.169.21', gateway: '192.168.0.1', dev: 'enp1s0', protocol: '242' },
      { dst: '192.168.0.0/24', dev: 'enp1s0', protocol: '2' }
    ],
    6: []
  }
  assert.equal(
    routeCommand(planApply(['43.157.169.21', '203.0.113.9'], tables, links)),
    '/usr/bin/sudo -- /usr/bin/ip -4 route replace 43.157.169.21 via 192.168.1.1 dev wlp0s20f3 table main proto 242 && /usr/bin/sudo -- /usr/bin/ip -4 route add 203.0.113.9 via 192.168.1.1 dev wlp0s20f3 table main proto 242'
  )
  assert.throws(() => planApply(['192.168.0.5/24'], tables, links), /fora do controle/)
  assert.throws(() => planApply(['2001:db8::1'], tables, links), /Nenhuma rota padrão IPv6/)
  assert.deepEqual(planRemove(tables, '192.168.0.0/24'), [])
  assert.equal(
    routeCommand(planRemove(tables, '43.157.169.21')),
    '/usr/bin/sudo -- /usr/bin/ip -4 route del 43.157.169.21 via 192.168.0.1 dev enp1s0 table main proto 242'
  )
})
