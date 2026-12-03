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
