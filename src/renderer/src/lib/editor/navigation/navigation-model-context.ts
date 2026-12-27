export type NavigationModelContext = {
  worktreeId: string
  filePath: string
  relativePath: string
  mode?: 'edit' | 'diff'
  diffSide?: 'original' | 'modified'
}

type RegisteredEntry = {
  context: NavigationModelContext
  token: symbol
}

const modelContexts = new Map<string, RegisteredEntry>()

export function registerNavigationModelContext(
  modelUri: string,
  context: NavigationModelContext
): () => void {
  const token = Symbol('navigationModelContext')
  modelContexts.set(modelUri, { context, token })
  return () => {
    const current = modelContexts.get(modelUri)
    if (current?.token === token) {
      modelContexts.delete(modelUri)
    }
  }
}

export function getNavigationModelContext(modelUri: string): NavigationModelContext | null {
  return modelContexts.get(modelUri)?.context ?? null
}
