import { execFile } from 'node:child_process'
import { access } from 'node:fs/promises'
import { promisify } from 'node:util'
import {
  IP_COMMAND,
  ownedRoutes,
  parseDestination,
  planApply,
  planRemove,
  routeCommand
} from './routes.mjs'

const runFile = promisify(execFile)
const DESTINATIONS = 'destinations'
const VPN_TERMINAL = 'vpn-terminal'

async function ipJson(args) {
  const { stdout } = await runFile(IP_COMMAND, ['-j', '-N', ...args], { timeout: 5000 })
  const result = JSON.parse(stdout)
  if (!Array.isArray(result)) {
    throw new Error('O ip não retornou uma lista JSON válida.')
  }
  return result
}

function readLinks() {
  return ipJson(['-d', 'link', 'show'])
}

function readPpp(links) {
  return links
    .filter((link) => /^ppp\d+$/.test(link.ifname) && link.flags?.includes('UP'))
    .map((link) => link.ifname)
}

async function readTables() {
  const [ipv4, ipv6] = await Promise.all(
    ['-4', '-6'].map((family) => ipJson([family, 'route', 'show', 'table', 'main']))
  )
  return { 4: ipv4, 6: ipv6 }
}

/** @type {import('orca/worker').Activate} */
export default function activate(orca) {
  let changing = false

  async function destinations() {
    const saved = await orca.storage.get(DESTINATIONS)
    return Array.isArray(saved)
      ? [...new Set(saved.map((value) => parseDestination(value)?.destination).filter(Boolean))]
      : []
  }

  async function localWorkspace() {
    const context = await orca.host.call('workspace.readContext', {})
    const { workspaces } = await orca.host.call('workspace.list', {})
    const workspace = workspaces.find(({ id }) => id === context?.workspaceId)
    if (!workspace || (workspace.hostId !== null && workspace.hostId !== 'local')) {
      throw new Error('Abra um workspace do próprio computador para executar comandos de rede.')
    }
    return workspace.id
  }

  async function vpnTerminal() {
    const saved = await orca.storage.get(VPN_TERMINAL)
    if (typeof saved?.workspaceId !== 'string' || typeof saved?.terminalId !== 'string') {
      return null
    }
    const { workspaces, truncated: workspacesTruncated } = await orca.host.call(
      'workspace.list',
      {}
    )
    if (!workspacesTruncated && !workspaces.some(({ id }) => id === saved.workspaceId)) {
      return null
    }
    const { terminals, truncated } = await orca.host.call('terminal.list', {
      workspaceId: saved.workspaceId
    })
    return truncated || terminals.some(({ id }) => id === saved.terminalId) ? saved : null
  }

  async function openTerminal(workspaceId, title, command) {
    return orca.host.call('terminal.create', { workspaceId, title, command })
  }

  async function revealTerminal(terminalId) {
    await orca.host.call('terminal.focus', { terminalId }).catch(() => undefined)
  }

  orca.panels.handle('vpn.status', async () => {
    if (process.platform !== 'linux') {
      return { supported: false }
    }
    const [links, tables, saved, terminal] = await Promise.all([
      readLinks(),
      readTables(),
      destinations(),
      vpnTerminal()
    ])
    return {
      supported: true,
      ppp: readPpp(links),
      managed: terminal !== null,
      destinations: saved,
      installed: [...ownedRoutes(tables[4]), ...ownedRoutes(tables[6])].flatMap(
        ({ dst, gateway, dev, metric }) => {
          const parsed = parseDestination(dst)
          return parsed && typeof gateway === 'string' && typeof dev === 'string'
            ? [
                {
                  id: JSON.stringify([parsed.destination, gateway, dev, metric ?? null]),
                  destination: parsed.destination,
                  gateway,
                  device: dev
                }
              ]
            : []
        }
      )
    }
  })

  async function change({ action, destination }) {
    switch (action) {
      case 'add':
      case 'forget': {
        const parsed = parseDestination(destination)
        if (!parsed) {
          throw new Error('Informe um IPv4, IPv6 ou CIDR válido com prefixo maior que zero.')
        }
        const saved = await destinations()
        const next =
          action === 'add'
            ? [...new Set([...saved, parsed.destination])]
            : saved.filter((value) => value !== parsed.destination)
        if (next.length > 20) {
          throw new Error('A lista aceita até 20 destinos por aplicação.')
        }
        await orca.storage.set(DESTINATIONS, next)
        return { message: action === 'add' ? 'Destino salvo.' : 'Destino retirado da lista.' }
      }
      case 'connect': {
        if (readPpp(await readLinks()).length || (await vpnTerminal())) {
          throw new Error('Já existe uma interface PPP ativa ou um terminal da VPN aberto.')
        }
        await access('/usr/bin/openfortivpn').catch(() => {
          throw new Error('Instale o pacote openfortivpn no Fedora antes de conectar.')
        })
        const workspaceId = await localWorkspace()
        const { terminalId } = await openTerminal(
          workspaceId,
          'FortiGate VPN',
          'exec /usr/bin/sudo -- /usr/bin/openfortivpn'
        )
        try {
          await orca.storage.set(VPN_TERMINAL, { workspaceId, terminalId })
        } catch (error) {
          await orca.host.call('terminal.close', { terminalId })
          throw error
        }
        await revealTerminal(terminalId)
        return { message: 'Acompanhe a conexão e digite a senha no terminal FortiGate VPN.' }
      }
      case 'show':
      case 'disconnect': {
        const terminal = await vpnTerminal()
        if (!terminal) {
          throw new Error('O terminal da VPN já foi fechado.')
        }
        const { terminalId } = terminal
        if (action === 'show') {
          await revealTerminal(terminalId)
          return { message: 'Terminal FortiGate VPN.' }
        }
        await orca.host.call('terminal.close', { terminalId })
        await orca.storage.delete(VPN_TERMINAL)
        return { message: 'Terminal da VPN fechado.' }
      }
      case 'apply':
      case 'remove': {
        const workspaceId = await localWorkspace()
        const tables = await readTables()
        const commands =
          action === 'apply'
            ? planApply(await destinations(), tables, await readLinks())
            : planRemove(tables, destination)
        if (!commands.length) {
          return { message: 'Nenhuma rota para alterar.' }
        }
        const { terminalId } = await openTerminal(
          workspaceId,
          'Rotas FortiGate VPN',
          routeCommand(commands)
        )
        await revealTerminal(terminalId)
        return { message: 'Confirme o sudo e confira o resultado no terminal Rotas FortiGate VPN.' }
      }
      default:
        throw new Error('Ação desconhecida.')
    }
  }

  orca.panels.handle('vpn.change', async (input) => {
    if (process.platform !== 'linux') {
      throw new Error('O plugin FortiGate VPN está disponível apenas no Linux.')
    }
    if (changing) {
      throw new Error('Aguarde a operação em andamento.')
    }
    changing = true
    try {
      return await change(input ?? {})
    } finally {
      changing = false
    }
  })
}
