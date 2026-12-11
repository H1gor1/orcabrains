import {
  atom,
  Badge,
  Button,
  Callout,
  Code,
  Heading,
  IconButton,
  Input,
  plugin,
  read,
  Row,
  set,
  Stack,
  Text,
  type PanelContext
} from 'orca'
import type { Change, Status } from './protocol'

const status = atom<Status | null>(null)
const draft = atom('')
const busy = atom(false)
const error = atom('')
const notice = atom('')

async function refresh(signal?: AbortSignal) {
  set(status, await plugin.request('vpn.status', {}, { signal }))
}

async function run(change?: Change, signal?: AbortSignal) {
  if (read(busy)) {
    return
  }
  set(busy, true)
  set(error, '')
  set(notice, '')
  try {
    if (change) {
      const answer = await plugin.request('vpn.change', change)
      set(notice, answer.message)
      if (change.action === 'add') {
        set(draft, '')
      }
    }
    await refresh(signal)
  } catch (failure) {
    if (!signal?.aborted) {
      set(error, failure instanceof Error ? failure.message : String(failure))
    }
  } finally {
    set(busy, false)
  }
}

export function setup({ signal }: PanelContext) {
  void run(undefined, signal)
}

export default function Panel() {
  const current = read(status)
  const pending = read(busy)
  const failure = read(error)
  const feedback = read(notice)
  if (current?.supported === false) {
    return <Callout tone="warning">O plugin FortiGate VPN está disponível apenas no Linux.</Callout>
  }

  const ppp = current?.ppp ?? []
  const managed = current?.managed ?? false
  const connecting = managed && ppp.length === 0
  const add = (value: string) => run({ action: 'add', destination: value })

  return (
    <Stack gap="md">
      <Row justify="between" wrap>
        <Heading>FortiGate VPN</Heading>
        <IconButton
          icon="refresh"
          label="Atualizar estado da VPN e das rotas"
          variant="ghost"
          disabled={pending}
          onPress={() => run()}
        />
      </Row>
      {failure ? <Callout tone="danger">{failure}</Callout> : null}
      {feedback ? <Text>{feedback}</Text> : null}
      {current ? (
        <>
          <Row wrap>
            <Badge tone={ppp.length ? 'success' : connecting ? 'warning' : 'neutral'}>
              {ppp.length ? 'PPP ativa' : connecting ? 'Aguardando PPP' : 'Desconectada'}
            </Badge>
            {ppp.length ? <Code>{ppp.join(', ')}</Code> : null}
          </Row>
          <Row wrap>
            {managed ? (
              <>
                <Button disabled={pending} onPress={() => run({ action: 'disconnect' })}>
                  Desconectar
                </Button>
                <Button
                  variant="outline"
                  disabled={pending}
                  onPress={() => run({ action: 'show' })}
                >
                  Ver terminal
                </Button>
              </>
            ) : (
              <Button
                disabled={pending || ppp.length > 0}
                onPress={() => run({ action: 'connect' })}
              >
                Conectar
              </Button>
            )}
          </Row>
          {ppp.length && !managed ? (
            <Text muted>
              Encerre a conexão no terminal ou aplicativo que abriu a interface PPP.
            </Text>
          ) : null}
          <Heading>Rotas fora da VPN</Heading>
          <Input
            label="IP ou CIDR"
            placeholder="43.157.169.21"
            value={read(draft)}
            disabled={pending}
            onChange={(value) => set(draft, value)}
            onSubmit={add}
          />
          <Button
            variant="outline"
            disabled={pending || !read(draft).trim()}
            onPress={() => add(read(draft))}
          >
            Adicionar destino
          </Button>
          {current.destinations.map((destination) => (
            <Row key={destination} justify="between" wrap>
              <Code>{destination}</Code>
              <IconButton
                label={`Retirar ${destination} da lista`}
                icon="delete"
                variant="ghost"
                disabled={pending}
                onPress={() => run({ action: 'forget', destination })}
              />
            </Row>
          ))}
          <Button
            disabled={pending || current.destinations.length === 0}
            onPress={() => run({ action: 'apply' })}
          >
            Aplicar rotas
          </Button>
          {current.installed.length ? (
            <Stack gap="xs">
              <Text muted>Rotas instaladas</Text>
              {current.installed.map(({ id, destination, gateway, device }) => (
                <Row key={id} justify="between" wrap>
                  <Stack gap="xs">
                    <Code>{destination}</Code>
                    <Text muted size="xs">
                      {gateway} · {device}
                    </Text>
                  </Stack>
                  <IconButton
                    label={`Remover rota instalada para ${destination}`}
                    icon="delete"
                    variant="ghost"
                    disabled={pending}
                    onPress={() => run({ action: 'remove', destination })}
                  />
                </Row>
              ))}
            </Stack>
          ) : null}
        </>
      ) : pending ? (
        <Text muted>Verificando a rede local…</Text>
      ) : null}
    </Stack>
  )
}
