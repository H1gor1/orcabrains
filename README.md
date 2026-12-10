<p align="center">
  <img src="resources/build/icon.png" width="80" alt="Ícone do OrcaBrains" />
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

| Área              | O que dá para fazer                                                                                                                                                                                      |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Run / Debug**   | Barra superior no estilo IntelliJ com seletor de configurações (`Recent`, `All Configurations`, `Current File`, `Edit Configurations…`) e botões **Run / Rerun**, **Debug** e **Stop**.                  |
| **Services**      | Painel inferior (`Alt+8`) com árvore **Docker** (`Docker-compose`, `Containers`, `Images`) e execuções ativas, abas **Console** e **Dashboard**, logs ao vivo e ações **Start / Restart / Stop / Down**. |
| **Docker**        | Painel inferior para subir arquivos Compose com portas, redes e volumes separados por worktree.                                                                                                          |
| **Debugger Java** | Painel inferior (`Alt+5`) para iniciar classe principal ou JAR executável (Spring Boot) com JDK por configuração, inspecionar pilha/variáveis, executar passo a passo e abrir o fonte.                   |
| **Editor**        | Ir à definição com clique modificado em Java, JavaScript e TypeScript. Marcar breakpoints na margem de arquivos Java e de scripts Node.js.                                                               |
| **Layout**        | Trocar os lados de Worktrees e Arquivos/Git em **Settings → Appearance → Window & sidebar → Swap sidebar positions**.                                                                                    |
| **Orca**          | Trabalhar com worktrees, agentes, automações, tarefas, Git e hosts remotos.                                                                                                                              |

## Comece aqui

Você vai precisar de **Node.js 24**, da versão de **pnpm** indicada em [package.json](package.json), da versão de **Bun** em [config/.bun-version](config/.bun-version) e das ferramentas de compilação nativas do seu sistema. Para depurar Java, instale um **JDK 17 ou mais recente** compatível com a versão da aplicação. O [guia de desenvolvimento](docs/development.md) reúne os pré-requisitos por sistema operacional.

```bash
git clone https://github.com/H1gor1/orcabrains.git
cd orcabrains
pnpm install --frozen-lockfile
pnpm dev
```

No app, adicione a pasta ou o repositório da sua aplicação e abra o workspace. O seletor de **Run/Debug Configurations** fica na barra superior e os painéis **Services** (`Alt+8`) e **Debug** (`Alt+5`) ficam na barra inferior.

## AppImage para Linux

Baixe o `orcabrains-linux.AppImage` na [página de releases do OrcaBrains](https://github.com/H1gor1/orcabrains/releases/latest). O [guia de publicação local](docs/RELEASE-LINUX.md) mostra como compilar no Linux x64 e enviar o arquivo ao GitHub Releases.

## Navegue pelas definições Java

O OrcaBrains inclui o [java-analyzer v0.3.11](https://github.com/l0ng-ai/java-analyzer/releases/tag/v0.3.11) nos pacotes desktop para Linux, macOS e Windows. O servidor em Rust usa o JDK que você já tem no projeto para ler as classes da plataforma.

Ao abrir um arquivo Java no desktop local, o OrcaBrains começa a indexar a worktree ou pasta. **Ctrl+clique** (**⌘+clique** no Mac) abre declarações nos fontes do workspace, inclusive de outros módulos importados. O servidor recebe o texto da aba atual, incluindo mudanças ainda sem salvar. Se o servidor estiver indisponível ou a busca não encontrar um destino no workspace, o OrcaBrains tenta a navegação pelo `javac`.

O servidor importa Maven a partir dos POMs e das dependências no cache local. Para permitir que execute o Gradle na importação de um projeto em que você confia, inicie o app com `ORCA_JAVA_ANALYZER_GRADLE=1`. Sem essa variável, o servidor usa o modelo Gradle já em cache, quando disponível.

## Depure um projeto Java

1. Compile a aplicação com a ferramenta do projeto. Para um projeto Spring Boot com o plugin correspondente, use `./mvnw -DskipTests package` ou `./gradlew bootJar`.
2. Na barra superior, abra o seletor de configurações → **Edit Configurations…** e crie uma configuração **Spring Boot** ou **Java Application** (ou escolha um módulo Maven/Gradle detectado na lista).
3. Escolha **Main class** e informe a classe qualificada, como `com.example.Main`, e o classpath. Informe um diretório de classes ou JAR de dependência por linha. Para um JAR já empacotado, escolha **Executable JAR** e informe o caminho do artefato. Se quiser apenas rodar (sem debug), também é possível informar um comando como `mvn spring-boot:run`.
4. Ajuste **Working directory**, **Source roots** e **JDK home**, se necessário. Classpath, JAR e fontes são relativos ao diretório de trabalho. Com o campo de JDK vazio, o app procura `JAVA_HOME` e depois o `PATH`.
5. Clique na margem de numeração de um arquivo `.java` para marcar um breakpoint e clique no botão **Debug** na barra superior. O painel inferior **Debug** (`Alt+5`) abre automaticamente com pilha, variáveis, passo a passo e console.

## Gerencie Docker e Docker Compose em Services

1. Abra o painel inferior **Services** clicando em **Services** na barra inferior ou pressionando `Alt+8`.
2. Expanda **Docker** na árvore à esquerda para inspecionar stacks **Docker-compose** (descobertos no workspace e em execução no daemon local), **Containers** e **Images**.
3. Use as abas **Console** (saída de comando e logs ao vivo) e **Dashboard** (status, portas e containers) e os botões **Start / Restart**, **Stop** e **Down**. Você também pode salvar configurações do tipo **Docker Compose** no seletor da barra superior.

### Exemplo de configuração

| Campo                   | Aplicação Maven com classe principal   | Spring Boot com JAR executável |
| ----------------------- | -------------------------------------- | ------------------------------ |
| Launch target           | Main class                             | Executable JAR                 |
| Classe principal ou JAR | `com.example.Main`                     | `target/minha-aplicacao.jar`   |
| Working directory       | `.`                                    | `.`                            |
| Classpath               | `target/classes` e os JARs necessários | Resolvido pelo JAR             |
| Source roots            | `src/main/java`                        | `src/main/java`                |

Em um projeto Gradle, os caminhos mais comuns são `build/classes/java/main` para as classes e `build/libs/` para o JAR. Se a JVM iniciar e o breakpoint não bater, confira se o artefato foi recompilado a partir dos fontes abertos e contém informações de linha.

## Isole uma stack Docker por worktree

Abra **Docker** ao lado de **Services** e **Debug** no desktop. A worktree principal usa o Docker compartilhado e permite gerar seeds. Em outra worktree, ative o isolamento e inicie os arquivos Compose pelo painel. O Docker escolhe portas livres em `127.0.0.1`. Consulte as portas publicadas no painel para conectar o navegador, o cliente de banco ou a aplicação no host. Dentro dos containers, continue usando o nome do serviço e a porta original.

Em projetos HAL, suba primeiro `docker-database.yml`, depois `docker-dependencies.yml`, e escolha `docker-development.yml` ou `docker-project.yml`. Deixe `variables.env` ou `.variables.env` na worktree. Os serviços da mesma worktree se comunicam pela rede isolada que substitui a `siganet`. Configure os callbacks ou URLs públicas da aplicação com a porta publicada se eles pressupõem uma porta fixa no host. O comando `hal` do terminal continua usando a configuração global.

Use **Remover ambiente…** antes de excluir a worktree para remover seus containers e redes. Os volumes nomeados começam vazios e são preservados entre execuções. O painel requer Docker Compose v2 e um daemon acessível pelo socket local do desktop.

Com um perfil Docker ativo, o Orca usa o primeiro arquivo disponível em `env.sources` como base. Quando a lista não fornece um arquivo, usa `env.composeFile` se ele existir. Os demais arquivos ajudam a reconhecer endereços legados, sem mesclar seus valores com a base. Em seguida, o Orca aplica a configuração de banco do perfil em todas as stacks da worktree e, por último, os valores de entrada isolada. As variáveis explícitas de cada serviço mantêm a precedência do Docker Compose sobre seu env file.

Se a worktree fornece um manifesto de banco ou um alias declarado no perfil, o painel lista os bancos detectados para a próxima inicialização. **Trocar bancos** permite salvar uma seleção para essa worktree e gerar a configuração no armazenamento do Orca. A primeira execução da combinação usa volumes novos. Use **Seeds de volumes…** para reutilizar dados ou **Usar arquivo do projeto** para voltar ao manifesto original. Pare as stacks isoladas antes de salvar a troca. Clique em **Iniciar** na stack para aplicar a configuração aos contêineres afetados.

Em **Seeds de volumes…**, escolha um container local e marque os volumes que quer copiar. Na restauração, volumes anônimos entram apenas quando existe um volume nomeado correspondente no destino. **Gerar seed** e **Atualizar seed** param temporariamente o container se ele estiver rodando. O painel tenta religá-lo mesmo se a cópia falhar. O seed anterior só é substituído depois de copiar todos os volumes e religar a origem, quando necessário.

Na worktree, selecione o arquivo Compose e use **Iniciar com seed**. O serviço de destino deve declarar volumes nomeados nos mesmos caminhos de montagem e os volumes da worktree devem ser novos. Isso vale para bancos e para outros serviços. Para bancos, selecione juntos os volumes de dados e logs e use a mesma versão da imagem entre origem e destino. A cópia usa volumes do driver local padrão em modo de containers Linux. Cada worktree mantém seus dados quando o seed é atualizado.

## Atalhos

| Ação                            | Linux / Windows    | macOS              |
| ------------------------------- | ------------------ | ------------------ |
| Busca geral                     | `Shift` duas vezes | `Shift` duas vezes |
| Abrir arquivo por nome          | `Ctrl+Shift+N`     | `⌘+Shift+O`        |
| Buscar no conteúdo dos arquivos | `Ctrl+Shift+F`     | `⌘+Shift+F`        |
| Buscar ações                    | `Ctrl+Shift+A`     | `⌘+Shift+A`        |
| Ir à definição                  | `Ctrl+clique`      | `⌘+clique`         |
| Alternar breakpoint no editor   | `Ctrl+F8`          | `⌘+F8`             |
| Abrir / fechar Services         | `Alt+8`            | `⌥+8`              |
| Abrir / fechar Debug            | `Alt+5`            | `⌥+5`              |

## Escopo atual

- O debugger Java roda no desktop local e usa classes ou um JAR já compilados.
- A navegação Java abre declarações dentro do workspace local. Dependências externas entram na resolução de tipos, e seus fontes ainda não abrem no editor.
- A execução de comandos em **Services** usa o terminal do workspace. A depuração Java e Node.js exige um workspace local.

## Desenvolvimento

Para incorporar releases estáveis do projeto original, consulte o [guia de atualização a partir do Orca](docs/ATUALIZAR-DO-ORCA.md).

Ao rodar o app pelo checkout, `pnpm build:java-analyzer` prepara o mesmo servidor que vai no instalador. Para testar outro binário, inicie o app com `ORCA_JAVA_ANALYZER` apontando para o caminho absoluto.

```bash
pnpm check:changed --base=HEAD
pnpm build:web
```

O fluxo de debug em JVM real foi validado no Electron Linux com JDK 17, com lançamento por classe e por JAR, breakpoints, variáveis, passo a passo e abertura do fonte.

## Créditos e licença

O OrcaBrains deriva do [Orca](https://github.com/stablyai/orca) e é distribuído sob a [licença MIT](LICENSE). O painel Services e as interações de edição têm como referência o [OpenIDEA](https://github.com/l0ng-ai/openidea) e a [documentação do IntelliJ IDEA](https://www.jetbrains.com/help/idea/). Para os recursos herdados, consulte a [documentação do Orca](https://orca.dev/docs).
