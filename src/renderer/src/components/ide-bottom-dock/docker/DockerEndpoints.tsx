import { useTranslate } from '@/i18n/use-translate'
import type { DockerIsolationStatus } from '../../../../../shared/docker-isolation/docker-isolation-contract'

export function DockerEndpoints({ status }: { status: DockerIsolationStatus }): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      {status.usesLoopbackFallback && (
        <p className="text-xs text-muted-foreground">
          {t(
            'ide.dockerIsolation.loopbackFallback',
            'Direct container addresses require native Docker on Linux. This environment uses loopback ports.'
          )}
        </p>
      )}
      {status.ingress.length > 0 && (
        <section className="space-y-1.5">
          <h3 className="text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
            {t('ide.dockerIsolation.ingress', 'Entry addresses')}
          </h3>
          <ul className="max-w-md divide-y divide-border rounded-md border border-border text-xs">
            {status.ingress.map(({ service, ip, target, protocol, url }) => (
              <li
                className="flex flex-wrap justify-between gap-x-4 gap-y-1 px-2 py-1 font-mono"
                key={JSON.stringify([service, ip, target, protocol])}
              >
                <span className="break-all">
                  {service} · {target}/{protocol}
                </span>
                <span className="text-muted-foreground">{url ?? `${ip}:${target}`}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {status.ports.length > 0 && <DockerPublishedPorts status={status} />}
    </>
  )
}

function DockerPublishedPorts({ status }: { status: DockerIsolationStatus }): React.JSX.Element {
  const t = useTranslate()
  return (
    <section className="space-y-1.5">
      <h3 className="text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
        {t('ide.dockerIsolation.publishedPorts', 'Published ports')}
      </h3>
      <ul className="max-w-md divide-y divide-border rounded-md border border-border text-xs">
        {status.ports.map(({ service, target, published, protocol }) => (
          <li
            className="flex flex-wrap justify-between gap-x-4 gap-y-1 px-2 py-1 font-mono"
            key={JSON.stringify([service, target, published, protocol])}
          >
            <span className="break-all">
              {service} · {target}/{protocol}
            </span>
            <span className="text-muted-foreground">
              {status.bindIp}:{published}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
