export type Status =
  | { supported: false }
  | {
      supported: true
      ppp: string[]
      managed: boolean
      destinations: string[]
      installed: { id: string; destination: string; gateway: string; device: string }[]
    }

export type Change =
  | { action: 'connect' | 'show' | 'disconnect' | 'apply' }
  | { action: 'add' | 'forget' | 'remove'; destination: string }

declare module 'orca' {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- declaration merging needs an interface
  interface PluginRequests {
    'vpn.status': { input: Record<string, never>; output: Status }
    'vpn.change': { input: Change; output: { message: string } }
  }
}
