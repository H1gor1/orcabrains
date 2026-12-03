// Shell words with quoted directory prefixes and unquoted version globs.
export const POSIX_NODE_EXECUTABLES = [
  '/usr/local/bin/node',
  '/usr/bin/node',
  '/opt/homebrew/bin/node',
  '"$HOME/.local/bin/node"',
  '"$HOME/.fnm/aliases/default/bin/node"',
  '"$HOME/.fnm/node-versions"/*/installation/bin/node',
  '"$HOME/.local/share/fnm/node-versions"/*/installation/bin/node',
  '"$HOME/.local/share/mise/shims/node"',
  '"$HOME/.local/share/mise/installs/node"/*/bin/node',
  '"$HOME/.asdf/shims/node"',
  '"$HOME/.asdf/installs/nodejs"/*/bin/node',
  '"$HOME/.volta/bin/node"',
  '/usr/local/n/versions/node/*/bin/node'
] as const
