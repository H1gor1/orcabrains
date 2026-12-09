import type { DatabaseProfile } from './docker-profile-databases'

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
  services: { name: string; image?: string }[]
): DatabaseChoice[] {
  return services.flatMap(({ name, image }) => {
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
      value.replace(new RegExp(`(?<![a-zA-Z0-9_.-])${original}(?![a-zA-Z0-9_.-])`, 'g'), name)
    return [
      {
        ...choice,
        env: Object.fromEntries(
          Object.entries(choice.env ?? {}).map(([key, value]) => [key, replaceHost(value)])
        ),
        ideEnv: choice.ideEnv && {
          ...choice.ideEnv,
          ports: Object.fromEntries(
            Object.entries(choice.ideEnv.ports).map(([key, port]) => [
              key,
              {
                ...port,
                service: port.service === original ? name : port.service
              }
            ])
          )
        }
      }
    ]
  })
}
