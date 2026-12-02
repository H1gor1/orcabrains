<p align="center">
  <img src="resources/build/icon.png" width="80" alt="Ícone do Orca" />
</p>

<h1 align="center">OrcaBrains</h1>

<p align="center"><strong>Worktrees e agentes do Orca, com um fluxo de edição e depuração voltado para Java.</strong></p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licen%C3%A7a-MIT-3867a8" alt="Licença MIT" /></a>
  <img src="https://img.shields.io/badge/debug-Java%20%7C%20Node.js-3867a8" alt="Debug Java e Node.js" />
  <img src="https://img.shields.io/badge/desktop-Electron-3867a8" alt="Desktop Electron" />
</p>

<p align="center">
  <a href="#comece-aqui">Comece aqui</a> · <a href="#depure-um-projeto-java">Debug Java</a> · <a href="#atalhos">Atalhos</a> · <a href="#escopo-atual">Escopo atual</a>
</p>

O **OrcaBrains** é uma variante do [Orca](https://github.com/stablyai/orca) inspirada em fluxos do IntelliJ IDEA. Abra a worktree de uma tarefa, acompanhe o agente e depure a aplicação Java no mesmo workspace.

## O que você encontra

| Área              | O que dá para fazer                                                                                                                                                                |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Services**      | Descobrir módulos Maven, Gradle e JavaScript, salvar configurações por workspace, executar comandos e acompanhar o terminal.                                                       |
| **Debugger Java** | Iniciar uma classe principal ou um JAR executável com um JDK escolhido na configuração. Inspecionar a pilha e variáveis, executar passo a passo e abrir o fonte a partir da pilha. |
| **Editor**        | Ir à definição com clique modificado em Java, JavaScript e TypeScript. Marcar breakpoints na margem de arquivos Java e de scripts Node.js.                                         |
| **Layout**        | Trocar os lados de Worktrees e Arquivos/Git em **Settings → Appearance → Window & sidebar → Swap sidebar positions**.                                                              |
| **Orca**          | Trabalhar com worktrees, agentes, automações, tarefas, Git e hosts remotos.                                                                                                        |

## Comece aqui

Você vai precisar de **Node.js 24**, da versão de **pnpm** indicada em [package.json](package.json), da versão de **Bun** em [config/.bun-version](config/.bun-version) e das ferramentas de compilação nativas do seu sistema. Para depurar Java, instale um **JDK 17 ou mais recente** compatível com a versão da aplicação. O [guia de desenvolvimento](docs/development.md) reúne os pré-requisitos por sistema operacional.

```bash
git clone https://github.com/H1gor1/orcabrains.git
cd orcabrains
pnpm install --frozen-lockfile
pnpm dev
```

No app, adicione a pasta ou o repositório da sua aplicação e abra o workspace. O ícone **Services** fica na barra do painel de Arquivos/Git.

## Depure um projeto Java

1. Compile a aplicação com a ferramenta do projeto. Para um projeto Spring Boot com o plugin correspondente, use `./mvnw -DskipTests package` ou `./gradlew bootJar`.
2. Em **Services → Add**, nomeie a configuração. Para partir de um módulo detectado, abra o menu desse módulo em **Services → Modules** e crie uma configuração Java.
3. Escolha **Main class** e informe a classe qualificada, como `com.example.Main`, e o classpath. Informe um diretório de classes ou JAR de dependência por linha. Para um JAR já empacotado, escolha **Executable JAR** e informe o caminho do artefato.
4. Ajuste **Working directory**, **Source roots** e **JDK home**, se necessário. Classpath, JAR e fontes são relativos ao diretório de trabalho. Com o campo de JDK vazio, o app procura `JAVA_HOME` e depois o `PATH`.
5. Clique na margem de numeração de um arquivo `.java` para marcar um breakpoint. Abra a configuração pelo botão **Debug** e clique em **Start Debugging**. Você também pode inserir um breakpoint manualmente, como `src/main/java/com/example/Main.java:12`.

### Exemplo de configuração

| Campo                   | Aplicação Maven com classe principal   | Spring Boot com JAR executável |
| ----------------------- | -------------------------------------- | ------------------------------ |
| Launch target           | Main class                             | Executable JAR                 |
| Classe principal ou JAR | `com.example.Main`                     | `target/minha-aplicacao.jar`   |
| Working directory       | `.`                                    | `.`                            |
| Classpath               | `target/classes` e os JARs necessários | Resolvido pelo JAR             |
| Source roots            | `src/main/java`                        | `src/main/java`                |

Em um projeto Gradle, os caminhos mais comuns são `build/classes/java/main` para as classes e `build/libs/` para o JAR. Se a JVM iniciar e o breakpoint não bater, confira se o artefato foi recompilado a partir dos fontes abertos e contém informações de linha.

## Atalhos

| Ação                            | Linux / Windows    | macOS              |
| ------------------------------- | ------------------ | ------------------ |
| Busca geral                     | `Shift` duas vezes | `Shift` duas vezes |
| Abrir arquivo por nome          | `Ctrl+Shift+N`     | `⌘+Shift+O`        |
| Buscar no conteúdo dos arquivos | `Ctrl+Shift+F`     | `⌘+Shift+F`        |
| Buscar ações                    | `Ctrl+Shift+A`     | `⌘+Shift+A`        |
| Ir à definição                  | `Ctrl+clique`      | `⌘+clique`         |
| Alternar breakpoint no editor   | `Ctrl+F8`          | `⌘+F8`             |

## Escopo atual

- O debugger Java roda no desktop local e usa classes ou um JAR já compilados.
- A navegação Java resolve declarações nos fontes do módulo com o JDK disponível. A indexação global por classes e símbolos e a navegação em dependências externas ainda estão fora do escopo atual.
- A execução de comandos em **Services** usa o terminal do workspace. A depuração Java e Node.js exige um workspace local.

## Desenvolvimento

```bash
pnpm check:changed --base=HEAD
pnpm build:web
```

O fluxo de debug em JVM real foi validado no Electron Linux com JDK 17, com lançamento por classe e por JAR, breakpoints, variáveis, passo a passo e abertura do fonte.

## Créditos e licença

O OrcaBrains deriva do [Orca](https://github.com/stablyai/orca) e é distribuído sob a [licença MIT](LICENSE). O painel Services e as interações de edição têm como referência o [OpenIDEA](https://github.com/l0ng-ai/openidea) e a [documentação do IntelliJ IDEA](https://www.jetbrains.com/help/idea/). Para os recursos herdados, consulte a [documentação do Orca](https://orca.dev/docs).
