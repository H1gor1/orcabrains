# Atualizar o OrcaBrains a partir do Orca

Integre uma **release estável publicada do desktop** por vez, em um ramo de integração a partir da `main` do OrcaBrains. Escolha uma tag `vMAIOR.MENOR.PATCH` da [página de releases do Orca](https://github.com/stablyai/orca/releases). Exclua drafts, pré-releases e canais de teste, como RC, perf, hourly e adhoc. A `main` do upstream pode ajudar a investigar a origem de uma mudança. A referência de entrada da integração é a tag publicada e verificada.

## Selecione e fixe a release

Use Bash, Git, `curl` e `jq`. Consulte primeiro o [endpoint da última release estável](https://api.github.com/repos/stablyai/orca/releases/latest) ou escolha uma versão específica nas notas. Rode as verificações no mesmo shell, a partir de um checkout completo do fork. Substitua o exemplo por uma tag superior à última release já integrada.

```bash
set -euo pipefail
tag='vX.Y.Z'
[[ "$tag" =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]

upstream_git='https://github.com/stablyai/orca.git'
release_api="https://api.github.com/repos/stablyai/orca/releases/tags/$tag"
curl -fsS "$release_api" | jq -e --arg tag "$tag" '
  .tag_name == $tag and .draft == false and .prerelease == false
  and .published_at != null
' >/dev/null

tag_ref="refs/tags/$tag"
review_ref="refs/orca-upstream/releases/$tag"
remote_tag="$(git ls-remote --exit-code --tags "$upstream_git" "$tag_ref" "$tag_ref^{}")"
tag_object="$(printf '%s\n' "$remote_tag" | awk -v ref="$tag_ref" '$2 == ref {print $1}')"
tag_commit="$(printf '%s\n' "$remote_tag" | awk -v ref="$tag_ref^{}" '$2 == ref {print $1}')"
test -n "$tag_object"
tag_commit="${tag_commit:-$tag_object}"

if ! git show-ref --verify --quiet "$review_ref"; then
  git fetch --no-tags "$upstream_git" "$tag_ref:$review_ref"
fi
test "$(git rev-parse --verify "$review_ref")" = "$tag_object"
release_commit="$(git rev-parse --verify "$review_ref^{commit}")"
test "$release_commit" = "$tag_commit"
git show -s --format='%H %cs %s' "$release_commit"
```

O fetch importa somente a tag escolhida para um namespace local de revisão. Se a referência já existir e divergir da tag remota, pare e investigue a alteração. Registre a tag, o SHA do objeto da tag e o SHA do commit no PR. Se a tag for assinada, verifique a assinatura com `git verify-tag "$review_ref"` e uma chave de confiança. Use as notas da tag e os assets publicados em `https://github.com/stablyai/orca/releases/download/<tag>/<arquivo>`. Confira a plataforma, a arquitetura, os manifestos `latest*.yml`, o hash publicado quando disponível e a assinatura do instalador quando aplicável. A verificação dos binários oficiais serve como referência para a release do Orca.

## Valide a base da primeira atualização

O primeiro commit do fork, `76f9225ccb`, importou a árvore de `f31d71fb3a` sem seus pais. As duas árvores têm SHA `acda4d45bcf24fa47d875f3a94895c3062cc8c7b`. Os commits têm históricos separados. A igualdade de árvores permite criar um ponto de junção sem alterar os arquivos do fork.

```bash
snapshot='76f9225ccb2309d8a1d6d2eb9fc2254c44ded867'
upstream_base='f31d71fb3a355b9ee6ba989883957f1d32a0046a'
fork_before="$(git rev-parse --verify refs/heads/main)"

test "$(git rev-parse --is-shallow-repository)" = false
git merge-base --is-ancestor "$snapshot" "$fork_before"
test "$(git rev-parse "$snapshot^{tree}")" = "$(git rev-parse "$upstream_base^{tree}")"
test -z "$(git show -s --format=%P "$snapshot")"
if git merge-base "$snapshot" "$upstream_base"; then
  echo 'A importação inicial já tem ancestral comum. Investigue antes de continuar.' >&2
  exit 1
else
  test "$?" -eq 1
fi
git merge-base --is-ancestor "$upstream_base" "$release_commit"
```

O último comando deve passar **antes de integrar a primeira release**. A tag estável [`v1.4.287`](https://github.com/stablyai/orca/releases/tag/v1.4.287), consultada em 2 de dezembro de 2026, aponta para `2b532cbb78828706c43415fb5052adddca152c19` e diverge de `f31d71fb3a`. Ela ilustra a condição de parada. Se seu alvo falhar nessa verificação, escolha uma release estável posterior cuja descendência possa ser provada. Se faltar a base ou o histórico estiver incompleto, obtenha os objetos necessários antes de concluir sobre a ancestralidade.

## Faça a integração de três vias

Na primeira integração, confirme que a ponta do fork e a release ainda estão sem ancestral comum. Use uma worktree dedicada a partir do SHA fixado da `main`.

```bash
if git merge-base "$fork_before" "$release_commit"; then
  echo 'Já existe ancestral comum. Use o procedimento de atualização seguinte.' >&2
  exit 1
else
  test "$?" -eq 1
fi

branch="integracao/orca-$tag"
integration="$(git rev-parse --show-toplevel)-integracao-$tag"
git worktree add -b "$branch" "$integration" "$fork_before"

git -C "$integration" merge --no-ff --no-commit -s ours --allow-unrelated-histories "$upstream_base"
test "$(git -C "$integration" rev-parse MERGE_HEAD)" = "$upstream_base"
test "$(git -C "$integration" write-tree)" = "$(git rev-parse "$fork_before^{tree}")"
git -C "$integration" commit -m 'Registra a base original do Orca na ancestralidade do fork'

anchor="$(git -C "$integration" rev-parse HEAD)"
test "$(git -C "$integration" show -s --format=%P "$anchor")" = "$fork_before $upstream_base"
test "$(git -C "$integration" rev-parse "$anchor^{tree}")" = "$(git rev-parse "$fork_before^{tree}")"
test "$(git -C "$integration" merge-base --all "$anchor" "$release_commit")" = "$upstream_base"
merge_base="$upstream_base"
```

O commit de âncora tem dois pais explícitos e mantém a árvore inteira da ponta do fork. Use a [estratégia `ours` do Git](https://git-scm.com/docs/merge-strategies#Documentation/merge-strategies.txt-ours) só para registrar essa base inicial.

Nas atualizações seguintes, crie a worktree com o mesmo `git worktree add` e reaproveite a ancestralidade gravada. Recupere do PR anterior a última tag integrada e sua base e compare com o alvo. Use `git merge-base --all "$fork_before" "$release_commit"` e prossiga se houver uma única base verificada, descendente de ou igual a `f31d71fb3a`, coerente com a linha do upstream já integrada e que não recue em relação à base anterior. Commits de empacotamento de duas releases podem divergir da linha comum. Quando a tag anterior não for ancestral da nova, inspecione a divergência com `git log --left-right --oneline <release-anterior>...<release-nova>` e a faixa de cada lado. Pare se a continuidade das mudanças já integradas não estiver explicada. Defina `merge_base` com o SHA comprovado.

Em ambos os casos, rode o merge normal da **release** na worktree. Se houver conflitos, o Git pode sair com código diferente de zero e deixar o merge aberto para inspeção. Se estiver com `set -e`, continue a revisão em um shell com as variáveis já verificadas ou rode o merge separadamente com os valores fixados.

```bash
git -C "$integration" merge --no-ff --no-commit "$release_commit"
```

Compare o delta de cada lado em relação à base e depois a árvore preparada. Preserve as mudanças unilaterais. Revise por comportamento os pontos alterados nos dois lados, incluindo conflitos de APIs, renomes, migrações, IPC e dependências que o Git possa mesclar sem conflito textual. Em arquivos como `pnpm-lock.yaml`, concilie primeiro os manifestos e as versões e use a ferramenta indicada pelo repositório para reproduzir o lockfile. Evite escolher um lado inteiro ou aplicar `-X ours` ou `-X theirs` globalmente.

```bash
git -C "$integration" diff --name-status --find-renames "$merge_base" "$fork_before"
git -C "$integration" diff --name-status --find-renames "$merge_base" "$release_commit"
git -C "$integration" diff --name-only --diff-filter=U
git -C "$integration" diff --cached --stat "$fork_before"
```

Em um conflito, compare a base, o fork e a release com `git show :1:<arquivo>`, `git show :2:<arquivo>` e `git show :3:<arquivo>` dentro da worktree. Alguns estágios podem faltar em deleções e renomes. Use `git merge --abort` na worktree se a integração precisar ser refeita.

## Customizações do fork para revisar

Os commits abaixo servem como pontos de referência para rastrear a intenção com `git show <commit> -- <caminho>`. Confirme o comportamento atual na `main` do fork antes de resolver qualquer sobreposição.

| Área                          | Commits do fork                                                         | Caminhos e comportamentos para conferir                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Navegação Java e TypeScript   | `3343421b8b`, `7a2b95b989`, `03c9f0de9b`                                | `src/main/editor/java-definition/`, `src/main/editor/local-editor-workspace.ts`, `src/preload/api/workspaces/java-definition-bridge.ts`, `src/renderer/src/components/editor/monaco/definition/` e `config/patches/monaco-editor@0.55.1.patch`. Preserve a navegação e o feedback, a resolução no workspace e a integração com o `java-analyzer` em Rust. Adapte o patch à versão de Monaco aceita pelo destino.                                                                              |
| Distribuição do Java          | `b7b5140ad9`                                                            | `config/scripts/native-build/build-java-analyzer.mjs`, `config/electron-builder.config.cjs`, `native/java-analyzer/NOTICE` e o script `build:java-analyzer` em `package.json`. Preserve o binário por plataforma e arquitetura, a licença, o caminho `resources/bin/java-analyzer` e a compatibilidade Linux.                                                                                                                                                                                 |
| ESLint no Monaco              | `3df5a9b139`, `b40a55e7b5`                                              | `src/main/editor/eslint/`, `src/main/window/confirm-window-action.ts`, `src/preload/api/workspaces/editor-eslint-bridge.ts` e `src/renderer/src/components/editor/monaco/use-monaco-project-eslint.ts`. Preserve o ESLint do projeto, a confirmação de execução, os marcadores do buffer atual e a integração com o React Compiler.                                                                                                                                                           |
| Run, Debug, Docker e Services | `956462e9a7`, `c68761862a`, `8dc8fc1ffc`, `c0fe1d783c`, `b73a4c9d63`    | `src/main/ide-debug/`, `src/main/docker-services/`, `src/renderer/src/components/ide-run-toolbar/`, `src/renderer/src/components/ide-bottom-dock/` e `src/renderer/src/components/right-sidebar/services/`. Confira configurações, Java e Node.js, autorização de comandos e logs Docker/Compose e o acesso às janelas no canto inferior esquerdo.                                                                                                                                            |
| Layout e atalhos              | `d6b51f3863`, `74d10faa44`, `8dc8fc1ffc`                                | `src/renderer/src/app-shell/chrome/sidebar-placement.ts`, `src/renderer/src/app-shell/AppWorkspaceShell.tsx`, `src/renderer/src/components/right-sidebar/`, `src/shared/settings/default-global-settings.ts` e `src/shared/keybindings/`. Preserve a posição das barras laterais, a persistência das preferências e os atalhos por plataforma.                                                                                                                                                |
| Aba OrcaBrains em Settings    | Ramo `H1gor1/orca-aba-orcabrains`                                       | `src/renderer/src/components/settings/orcabrains/` e registros em `settings-navigation-types.ts`, `useSettingsNavigationMetadata.ts` e `settings-page-renderer.tsx`. Concentra as opções exclusivas do fork (troca de posição das barras laterais, estilo dos cartões de worktree, inline git blame, preset de keymap e atualizações do OrcaBrains) sem duplicá-las em Appearance, General ou Shortcuts.                                                                                      |
| Módulos e IntelliJ IDEA       | `adacff3be5`                                                            | `src/renderer/src/components/right-sidebar/services/discover-project-modules.ts`, `project-manifests.ts`, `service-workspace.ts`, `intellij-project-files.ts` e `workspace-intellij-metadata.ts` na mesma pasta. Preserve a descoberta estática de projetos aninhados, os limites de I/O, o gerenciador JS por pacote e a geração explícita de metadados sem sobrescrever configuração existente.                                                                                             |
| Marca OrcaBrains              | `a023e565dd`, `8f8470b7ad` e as alterações de marca do fork posteriores | Preserve a apresentação em `README.md`, a imagem-fonte `resources/icon-source/orcabrains.png` e o gerador em `resources/icon-source/generate.mjs` e `generate.sh`. Preserve as substituições em `resources/build/icon.png`, `icon.ico` e `icon.icns`, além de `resources/icon.png`, `resources/icon-dev.png` e `resources/icon-dev-mac.png`. Confira os rótulos de janela e instalador em `src/main/startup/profile-startup/dev-instance-identity.ts` e `config/electron-builder.config.cjs`. |

Revise também os pontos de ligação em `src/main/ipc/register-core-handlers/lazy-rare-ipc-handlers.ts`, `src/preload/index.ts`, `src/preload/api-types.ts`, os contratos em `src/shared/` e as traduções em `src/renderer/src/i18n/locales/`.

Na descoberta de execuções do IntelliJ, confira a leitura de arquivos `*.run.xml` aninhados e dos arquivos em `.idea`. Preserve a resolução dos caminhos a partir da worktree, a precedência entre as fontes e a indicação de configurações incompatíveis. No diálogo Run/Debug, confira a edição dos arquivos compartilhados em seus caminhos de origem, a preservação dos elementos XML que o formulário não edita e a recusa de gravação quando o arquivo mudou desde a leitura. Na execução, confira a confirmação entre worktrees do mesmo projeto e a espera pelo encerramento antes da troca. Os arquivos `intellij-*` e `project-run-*` em `src/renderer/src/components/ide-run-toolbar/` concentram essas decisões.

No Monaco, preserve os marcadores Git ao lado dos números de linha no editor normal. Confira a comparação com `HEAD`, as marcas de inclusão, modificação e exclusão e a atualização enquanto o usuário digita. A integração está em `src/renderer/src/components/editor/monaco/use-monaco-git-gutter.ts` e no carregamento do conteúdo do editor.

### Marca e compatibilidade

Aplique **OrcaBrains** aos ícones e rótulos visíveis, incluindo o nome exibido no Linux, o atalho no Windows e `CFBundleDisplayName` no macOS. Para regenerar os ícones com a imagem-fonte do fork, rode `node resources/icon-source/generate.mjs`. Preserve a atribuição ao Orca no README e na licença. Preserve `com.stablyai.orca`, o nome interno `Orca` usado pelo Electron, as identidades de assinatura e armazenamento seguro, a classe de janela Linux `orca`, os executáveis e comandos `orca-ide` e `orca`, o esquema `orca://`, `userData` e `ORCA_USER_DATA_PATH`. Preserve os contratos de descoberta de CLI, hooks, daemon e RPC e revise migrações quando a versão upstream realmente mudar algum deles. Um rename global de `Orca` pode separar perfis, credenciais e processos do mesmo usuário.

### Atualizador e distribuição

Para publicar o OrcaBrains após a integração, siga o [guia de release](RELEASE-LINUX.md). O envio da tag do fork aciona a compilação e a publicação no GitHub Releases. Preserve também a compilação local ao incorporar alterações de empacotamento do upstream.

Preserve o atualizador desktop do OrcaBrains em `src/main/updater/orcabrains-updater.ts` e sua seleção em `src/main/updater/updater-service.ts`. Para AppImages Linux x64 e ARM64, preserve o canal estável de `H1gor1/orcabrains`, a validação da tag e do manifesto por arquitetura, a checagem diária e a confirmação de reinício. O feed oficial `https://github.com/stablyai/orca/releases/latest/download` e os assets oficiais pertencem ao Orca original. Habilitar esse feed no fork pode substituir o OrcaBrains pelo Orca oficial. Para builds locais, mantenha `--publish never`.

Em cada publicação do fork, exija uma release própria com tag e assets da mesma versão, manifestos corretos por plataforma e arquitetura, hashes e assinaturas aplicáveis. Valide o endpoint de publicação e o de consumo em conjunto com `config/electron-builder.config.cjs` e `src/main/updater/releases/`. Revise separadamente atualizações de runtimes remotos e sua compatibilidade com o cliente. Trabalhe com credenciais de publicação e assinatura no cofre. Evite imprimir tokens, URLs autenticadas, dados do perfil ou conteúdo de chaveiros no terminal e no PR.

### CI do OrcaBrains

Preserve os workflows do fork em `.github/workflows/`. Resolva conflitos desse diretório com a versão do fork e remova eventuais workflows novos importados do Orca antes do push. Use `.github/upstream-workflow-fixtures/` para as definições de referência lidas pelas verificações locais.

```bash
test "$(git -C "$integration" ls-files -- .github/workflows)" = "$(printf '%s\n' \
  .github/workflows/orcabrains-database-drivers.yml \
  .github/workflows/orcabrains-packages.yml \
  .github/workflows/orcabrains.yml)"
```

O job do OrcaBrains verifica o diff e a lista de workflows em PRs para a `main`. Tags `orcabrains-vMAJOR.MINOR.PATCH` publicam o app. Tags `orcabrains-db-v1.MINOR.PATCH` publicam os conectores Database separadamente como pré-releases. Rode `pnpm check:changed` localmente antes de preparar a release.

### Conexões de agentes

Trate a evolução das conexões de agentes como uma área mantida pelo upstream. Revise o delta da release em `src/main/agent-launch/`, `src/main/provider-process/`, `src/main/acp/`, `src/main/native-chat/`, `src/main/agent-hooks/`, `src/preload/api/agent-accounts/`, `src/shared/agent-launch/`, `src/shared/native-chat/`, `src/shared/remote-runtime/` e nas interfaces de contas e chat em `src/renderer/src/components/`. Siga as dependências e os contratos alterados por esses commits, incluindo permissões, credenciais, retomada e roteamento local, SSH, WSL e servidor pareado. Preserve as mudanças unilaterais do upstream e do fork. Nos pontos compartilhados, concilie a melhoria upstream com a integração local e valide cada fluxo pertinente com fixtures ou um perfil isolado.

## Verifique e encaminhe para revisão

1. Confira a árvore preparada, os conflitos e os dois pais esperados da integração. Rode `git diff --check` e `git diff --cached --check` na worktree. Valide a navegação e a distribuição de Java, ESLint, Run/Debug, Services, módulos/IDEA, layout e atalhos nos cenários afetados.
2. Siga o [AGENTS.md](../AGENTS.md) da versão integrada para o gate e os testes selecionados. Em validações Electron, use `ORCA_BACKGROUND_LAUNCH=1`, perfil isolado e captura CDP. Para uma build local, confira os assets de marca e o binário Java na extração do pacote, incluindo `java-analyzer --version`.
3. Com os conflitos resolvidos e a revisão local concluída, registre no commit de merge e no PR a tag, o SHA verificado, a base de três vias, a âncora se criada, as decisões por sobreposição e os resultados. Envie somente o ramo de integração para `origin` com push normal e abra um PR para a `main` do fork. Use revisão e checks para atualizar a `main`, sem force push ou reescrita do histórico existente.
