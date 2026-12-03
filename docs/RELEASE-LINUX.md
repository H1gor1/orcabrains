# Publicar o AppImage do OrcaBrains

As releases do OrcaBrains são empacotadas em um PC Linux x64. O GitHub Releases recebe o AppImage pronto. Use os [pré-requisitos do desenvolvimento](development.md) e uma sessão autenticada do GitHub CLI com acesso ao repositório `H1gor1/orcabrains`.

## Compilar

Use o commit que será publicado. Para atualizar um checkout da `main` com a versão validada:

```bash
git pull --ff-only
pnpm install --frozen-lockfile
ORCA_BACKGROUND_LAUNCH=1 pnpm build:linux:appimage
```

O arquivo `dist/orcabrains-linux.AppImage` inclui o Java Analyzer e o runtime necessários para o app.

## Publicar

Escolha uma tag nova no formato `orcabrains-vMAIOR.MENOR.PATCH`. Use o mesmo commit da compilação em `--target` e escreva as notas de versão em `/tmp/orcabrains-release-notes.md` antes de executar o comando.

```bash
tag='orcabrains-v0.1.2'
gh release create "$tag" dist/orcabrains-linux.AppImage \
  --repo H1gor1/orcabrains \
  --target "$(git rev-parse HEAD)" \
  --title "OrcaBrains ${tag#orcabrains-}" \
  --notes-file /tmp/orcabrains-release-notes.md \
  --latest
```

Confira a tag e o AppImage na [página de releases](https://github.com/H1gor1/orcabrains/releases). A publicação do arquivo pronto dispensa um workflow de empacotamento. As versões podem ser instaladas pelo download manual do AppImage.

## Preparar um servidor para atualizações automáticas

O OrcaBrains v0.1.2 tem a atualização automática desabilitada. Um servidor por si só não ativa esse recurso nos AppImages já distribuídos. Quem instalou a v0.1.2 precisará baixar manualmente a primeira versão do OrcaBrains que inclua o novo endereço de atualização.

1. Crie um endereço HTTPS estável, por exemplo `https://updates.seudominio.com/orcabrains/stable/`. Sirva essa pasta como arquivos estáticos no Nginx ou Caddy. O endpoint deve aceitar `GET`, `HEAD` e requisições `Range` para que os downloads diferenciais possam funcionar.
2. Publique `latest-linux.yml` para x64 e `latest-linux-arm64.yml` para ARM64. Cada manifesto deve apontar para o AppImage da mesma compilação e arquitetura. Preserve o SHA-512 em base64, o tamanho e os metadados gerados pelo empacotador. Envie os AppImages antes de atualizar os manifestos. Evite cache prolongado nos manifestos e use URLs versionadas para os binários.
3. Use versões internas SemVer crescentes. A release GitHub `orcabrains-v0.1.2` carrega a versão interna `1.4.214`. O atualizador compara a versão interna do app com o campo `version` do manifesto.
4. Antes de divulgar o canal, configure o OrcaBrains para usar exclusivamente esse feed, restrinja a atualização ao AppImage Linux e teste a consulta, o download e a instalação em uma cópia gravável de cada arquitetura. A implementação precisa preservar o bloqueio aos endereços do Orca original nos caminhos de consulta e instalação.

[Documentação do electron-builder v26 sobre atualização automática](https://www.electron.build/v26/docs/features/auto-update/)
