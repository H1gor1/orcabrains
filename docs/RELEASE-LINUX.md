# Publicar o AppImage do OrcaBrains

Compile o mesmo commit para Linux x64 e ARM64. O GitHub Releases hospeda os arquivos prontos e fornece o canal estável para o atualizador do OrcaBrains. Use os [pré-requisitos do desenvolvimento](development.md) e uma sessão autenticada do GitHub CLI com acesso a `H1gor1/orcabrains`.

## Compilar

Use a mesma versão interna SemVer nas duas arquiteturas. Ela deve ser maior que a versão interna da última release. O OrcaBrains v0.1.2 usa `1.4.214`. A numeração da tag pública, como `orcabrains-v0.1.3`, é independente.

### Pelo GitHub Actions

Em **Actions → Build OrcaBrains packages → Run workflow**, selecione a branch do build e informe a versão interna. Com o campo vazio, o workflow usa a versão do `package.json`. Baixe os dois AppImages com seus manifestos e o instalador Windows x64 sem assinatura na execução do workflow. Os artefatos expiram após um dia. A publicação é manual.

### Localmente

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

O electron-builder gera os AppImages e os manifestos durante o empacotamento local. Reúna os quatro arquivos em `dist` e preserve seus nomes.

| Arquitetura | AppImage                          | Manifesto                |
| ----------- | --------------------------------- | ------------------------ |
| x64         | `orcabrains-linux.AppImage`       | `latest-linux.yml`       |
| ARM64       | `orcabrains-linux-arm64.AppImage` | `latest-linux-arm64.yml` |

Confira a versão, o tamanho e o SHA-512 de cada manifesto contra o binário correspondente. Empacote apenas o alvo AppImage para que cada manifesto contenha exatamente um binário.

## Publicar

Escolha uma tag nova no formato `orcabrains-vMAIOR.MENOR.PATCH`. Execute o comando no commit compilado, depois de escrever as notas em `/tmp/orcabrains-release-notes.md`.

```bash
tag='orcabrains-v0.1.3'
gh release create "$tag" \
  dist/orcabrains-linux.AppImage dist/latest-linux.yml \
  dist/orcabrains-linux-arm64.AppImage dist/latest-linux-arm64.yml \
  --repo H1gor1/orcabrains \
  --target "$(git rev-parse HEAD)" \
  --title "OrcaBrains ${tag#orcabrains-}" \
  --notes-file /tmp/orcabrains-release-notes.md \
  --latest
```

Confira os quatro arquivos na [página de releases](https://github.com/H1gor1/orcabrains/releases). Publique novas versões do canal em releases estáveis do repositório público.

## Como o app recebe a atualização

Com a checagem automática ativada, o OrcaBrains consulta a última release estável no GitHub na primeira abertura do dia. Ele registra a data local após uma checagem bem-sucedida. Se a consulta falhar, o app pode tentar de novo na próxima abertura. Em **Configurações → Atualizações do OrcaBrains**, o botão de verificação consulta mesmo depois de uma checagem no mesmo dia.

O app fixa a tag que encontrou, lê o manifesto da arquitetura em execução e compara a versão interna. Ao escolher **Atualizar**, o OrcaBrains baixa o AppImage e verifica o SHA-512. O app pede confirmação no reinício e instala no mesmo diretório. O diretório do AppImage precisa permitir gravação.

Quem instalou a v0.1.2 ou anterior precisa baixar manualmente a primeira versão que inclua o novo atualizador. Depois disso, o GitHub Releases fornece o canal sem servidor próprio.

[Documentação do electron-builder v26 sobre atualização automática](https://www.electron.build/v26/docs/features/auto-update/)
