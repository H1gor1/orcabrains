import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { isolateComposeModel, type ComposeModel } from './compose-model'
import { generatedFilesRoot, prepareManagedFiles, removeManagedFiles } from './docker-managed-files'
import { buildDatabaseCompose } from './docker-profile-databases'
import { validateDockerProjectProfile } from './docker-profile-schema'

const profile = validateDockerProjectProfile({
  id: 'demo',
  name: 'Database demo',
  version: 1,
  generatedFiles: { worker: [{ source: 'worker.conf', target: '/etc/example/worker.conf' }] },
  databases: {
    manifest: 'database.yml',
    choices: [
      {
        id: 'warehouse',
        name: 'Warehouse',
        group: 'sql',
        service: {
          name: 'warehouse',
          image: 'example.test/warehouse:1',
          ports: [4321],
          volumes: [{ name: 'warehouse-data', target: '/data' }],
          generatedFiles: [
            {
              target: '/bootstrap/config.sql',
              mode: '0444',
              tokenVariables: ['SCHEMA_TOKEN'],
              content: 'CREATE USER sample IDENTIFIED BY "${SCHEMA_TOKEN}";'
            }
          ]
        }
      },
      {
        id: 'documents',
        name: 'Documents',
        group: 'doc',
        requiresGroup: 'sql',
        service: {
          name: 'documents',
          image: 'example.test/documents:1',
          ports: [4322],
          volumes: [{ name: 'documents-{sql}', target: '/data' }]
        }
      }
    ]
  }
})

async function temporary<T>(action: (dir: string) => Promise<T>): Promise<T> {
  const path = await mkdtemp(join(await realpath(tmpdir()), 'docker-files-test-'))
  try {
    return await action(path)
  } finally {
    await rm(path, { recursive: true, force: true })
  }
}

const project = 'owner-workspace-files'
const definition = profile.databases?.choices[0].service.generatedFiles ?? []

function composeModel(): ComposeModel {
  return { name: 'example', services: { warehouse: {}, worker: {} } }
}

it('pairs an initialized relational database with a scoped document volume', () => {
  const databases = profile.databases
  if (!databases) {
    throw new Error('Missing test database profile')
  }
  const single = buildDatabaseCompose(databases, ['warehouse'])
  const pair = buildDatabaseCompose(databases, ['documents', 'warehouse'])
  expect(single.generatedFiles.warehouse).toEqual(definition)
  expect(pair.generatedFiles.warehouse).toEqual(definition)
  expect(Object.keys(pair.model.volumes)).toEqual(['documents-warehouse', 'warehouse-data'])
  expect(() => buildDatabaseCompose(databases, ['documents'])).toThrow('from sql')
})

it('publishes inline and local files privately, accepts only their generated mounts and removes the stack files', async () =>
  temporary(async (root) => {
    const workspace = join(root, 'workspace')
    const storage = join(root, 'storage')
    await mkdir(workspace)
    await writeFile(join(workspace, 'worker.conf'), 'url=${SERVICE_URL}')
    const model = composeModel()
    const runOptions = {
      workspaceRoot: workspace,
      workspaceProject: 'owner',
      project,
      manifest: 'database.yml'
    }
    const prepared = await prepareManagedFiles(
      model,
      workspace,
      storage,
      project,
      {
        ...profile.generatedFiles,
        warehouse: definition
      },
      async () => ({ SCHEMA_TOKEN: 'sample#8', SERVICE_URL: 'http://10.0.0.4' })
    )
    expect(prepared.binds).toHaveLength(2)
    const sql = prepared.binds.find(({ service }) => service === 'warehouse')
    const config = prepared.binds.find(({ service }) => service === 'worker')
    if (!sql || !config || !prepared.directory) {
      throw new Error('Missing generated test files')
    }
    expect(await readFile(sql.source, 'utf8')).toBe('CREATE USER sample IDENTIFIED BY "sample#8";')
    expect(await readFile(config.source, 'utf8')).toBe('url=http://10.0.0.4')
    if (process.platform !== 'win32') {
      expect((await lstat(sql.source)).mode & 0o777).toBe(0o444)
      expect((await lstat(config.source)).mode & 0o777).toBe(0o400)
      expect((await lstat(prepared.directory)).mode & 0o777).toBe(0o700)
    }
    await isolateComposeModel(model, { ...runOptions, prepareFiles: async () => prepared.binds })
    expect(model.services.warehouse.volumes?.[0]).toMatchObject({
      type: 'bind',
      read_only: true,
      target: '/bootstrap/config.sql',
      bind: { create_host_path: false }
    })
    const arbitrary = join(prepared.directory, 'arbitrary.conf')
    await writeFile(arbitrary, 'not registered')
    model.services.worker.volumes = [
      { type: 'bind', source: arbitrary, target: '/etc/example/worker.conf', read_only: true }
    ]
    await expect(
      isolateComposeModel(model, { ...runOptions, prepareFiles: async () => prepared.binds })
    ).rejects.toThrow('outside workspace files')
    await removeManagedFiles(storage, project)
    await expect(lstat(generatedFilesRoot(storage, project))).rejects.toHaveProperty(
      'code',
      'ENOENT'
    )
  }))

it('rejects missing or unsafe secret values before creating any bind files', async () =>
  temporary(async (root) => {
    const storage = join(root, 'storage')
    const model = composeModel()
    const files = { warehouse: definition }
    await expect(
      prepareManagedFiles(model, root, storage, project, files, async () => ({}))
    ).rejects.toThrow('Required Docker profile variable SCHEMA_TOKEN is missing')
    await expect(
      prepareManagedFiles(model, root, storage, project, files, async () => ({
        SCHEMA_TOKEN: 'bad";'
      }))
    ).rejects.toThrow('SCHEMA_TOKEN must be a token')
    await expect(lstat(generatedFilesRoot(storage))).rejects.toHaveProperty('code', 'ENOENT')
  }))
