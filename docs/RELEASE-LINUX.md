# Publicar o OrcaBrains

## Publicar pelo GitHub Actions

Parta de um commit da `main` já validado. A versão interna do `package.json` precisa ser maior que a do manifesto da última release para que o atualizador ofereça a nova versão. A numeração da tag pública é independente. Por exemplo, `orcabrains-v0.1.3` usa a versão interna `1.4.215`.

Crie uma tag nova no formato `orcabrains-vMAIOR.MENOR.PATCH` e envie somente essa tag ao fork.

```bash
git fetch origin main
git tag -a orcabrains-v0.1.4 origin/main -m 'OrcaBrains v0.1.4'
git push origin refs/tags/orcabrains-v0.1.4
```

O workflow **Publish OrcaBrains release** compila os dois AppImages e o instalador Windows x64 sem assinatura. Depois de validar os pacotes, anexa os cinco arquivos à release, gera as notas e publica a versão como a mais recente. Acompanhe o status em **Actions**. Os instaladores ficam disponíveis na [página da última release](https://github.com/H1gor1/orcabrains/releases/latest).

| Plataforma  | Instalador                         | Manifesto                |
| ----------- | ---------------------------------- | ------------------------ |
| Linux x64   | `orcabrains-linux.AppImage`        | `latest-linux.yml`       |
| Linux ARM64 | `orcabrains-linux-arm64.AppImage`  | `latest-linux-arm64.yml` |
| Windows x64 | `orcabrains-windows-x64-setup.exe` |                          |

## Compilar AppImages localmente

Use os [pré-requisitos do desenvolvimento](development.md) e compile o mesmo commit com a mesma versão interna nas duas arquiteturas.

```bash
git pull --ff-only
pnpm install --frozen-lockfile
pnpm -C mobile install --frozen-lockfile
export ORCA_LOCAL_BUILD_VERSION=1.4.215
ORCA_BACKGROUND_LAUNCH=1 pnpm build:linux:appimage
```

Para ARM64, compile no mesmo commit com a mesma versão interna, em um ambiente Linux ARM64 nativo ou emulado, com Electron e dependências nativas para ARM64.

```bash
export ORCA_LOCAL_BUILD_VERSION=1.4.215
export ORCA_BACKGROUND_LAUNCH=1
pnpm run build:desktop:assets
pnpm run ensure:electron-runtime
ORCA_LINUX_ARM64_RELEASE=1 ORCA_REUSE_PREPARED_NATIVE_RUNTIME=1 \
  pnpm exec electron-builder --config config/electron-builder.config.cjs \
  --linux AppImage --arm64 --publish never
```

O electron-builder gera os AppImages e os manifestos em `dist`. Confira a versão, o tamanho e o SHA-512 de cada manifesto contra o binário correspondente. Empacote apenas o alvo AppImage para que cada manifesto contenha exatamente um binário.

## Como o app recebe a atualização

Com a checagem automática ativada, o OrcaBrains consulta a última release estável no GitHub na primeira abertura do dia. Ele registra a data local após uma checagem bem-sucedida. Se a consulta falhar, o app pode tentar de novo na próxima abertura. Em **Configurações → Atualizações do OrcaBrains**, o botão de verificação consulta mesmo depois de uma checagem no mesmo dia.

O app fixa a tag que encontrou, lê o manifesto da arquitetura em execução e compara a versão interna. Ao escolher **Atualizar**, o OrcaBrains baixa o AppImage e verifica o SHA-512. O app pede confirmação no reinício e instala no mesmo diretório. O diretório do AppImage precisa permitir gravação.

Quem instalou a v0.1.2 ou anterior precisa baixar manualmente a primeira versão que inclua o novo atualizador. Depois disso, o GitHub Releases fornece o canal sem servidor próprio.

[Documentação do electron-builder v26 sobre atualização automática](https://www.electron.build/v26/docs/features/auto-update/)
