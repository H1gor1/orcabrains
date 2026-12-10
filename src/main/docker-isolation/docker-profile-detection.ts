import type { DatabaseProfile } from './docker-profile-databases'
import type { DockerProjectProfile } from './docker-profile-schema'

type DatabaseChoice = DatabaseProfile['choices'][number]

function imageRepository(image: string): string {
  return image
    .replace(/@.*$/, '')
    .replace(/:[^/]*$/, '')
    .replace(/^(?:docker\.io|index\.docker\.io)\//, '')
    .replace(/^library\//, '')
}

export function detectDatabaseChoices(
  choices: DatabaseChoice[],
  services: { name: string; image?: string }[],
  fallbackIdeEnv?: DockerProjectProfile['ideEnv']
): DatabaseChoice[] {
  const effectiveImages = new Map<string, string | undefined>()
  for (const { name, image } of services) {
    effectiveImages.set(name, image ?? effectiveImages.get(name))
  }
  const detected = [...effectiveImages].flatMap(([name, image]) => {
    const named = choices.find(({ service }) => service.name === name)
    const candidates = named
      ? [named]
      : choices.filter(
          ({ service }) => image && imageRepository(service.image) === imageRepository(image)
        )
    const exact = candidates.filter(({ service }) => service.image === image)
    const choice =
      exact.length === 1 ? exact[0] : candidates.length === 1 ? candidates[0] : undefined
    if (!choice) {
      return []
    }
    const original = choice.service.name
    const replaceHost = (value: string) =>
      value.replace(new RegExp(`(^|//|@)${original}(?=[:/?#]|$)`, 'g'), `$1${name}`)
    return [
      {
        ...choice,
        service: { ...choice.service, name },
        env: Object.fromEntries(
          Object.entries(choice.env ?? {}).map(([key, value]) => [key, replaceHost(value)])
        )
      }
    ]
  })
  const names = new Map(
    detected.map((choice) => [
      choices.find(({ id }) => id === choice.id)!.service.name,
      choice.service.name
    ])
  )
  const selectedIdeEnv = detected.find((choice) => choice.ideEnv)?.ideEnv ?? fallbackIdeEnv
  return detected.map((choice) => {
    const ideEnv = choice.ideEnv ?? selectedIdeEnv
    return {
      ...choice,
      ideEnv: ideEnv && {
        ...ideEnv,
        ports: Object.fromEntries(
          Object.entries(ideEnv.ports).map(([key, port]) => [
            key,
            {
              ...port,
              service: names.get(port.service) ?? port.service
            }
          ])
        )
      }
    }
  })
}
