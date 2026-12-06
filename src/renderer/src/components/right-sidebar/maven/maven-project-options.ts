import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type MavenOptions = {
  offline: boolean
  skipTests: boolean
  profiles: Record<string, string[]>
}

const defaultOptions: MavenOptions = { offline: false, skipTests: false, profiles: {} }

type MavenPreferences = {
  workspaces: Record<string, MavenOptions>
  update: (key: string, patch: Partial<MavenOptions>) => void
}

const useMavenPreferences = create<MavenPreferences>()(
  persist(
    (set) => ({
      workspaces: {},
      update: (key, patch) =>
        set(({ workspaces }) => ({
          workspaces: {
            ...workspaces,
            [key]: { ...(workspaces[key] ?? defaultOptions), ...patch }
          }
        }))
    }),
    { name: 'orca:maven-project-options' }
  )
)

export function useMavenOptions(key: string): [MavenOptions, MavenPreferences['update']] {
  return [
    useMavenPreferences((state) => state.workspaces[key] ?? defaultOptions),
    useMavenPreferences((state) => state.update)
  ]
}
