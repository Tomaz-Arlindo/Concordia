# Concordia

**Motor de busca full-text paralelo para artigos científicos.**

O Concordia é um aplicativo desktop que forma um acervo de artigos científicos em PDF, indexa o texto desses artigos em paralelo e permite pesquisá-los por relevância, com tolerância a erros de digitação. É um projeto acadêmico do **Grupo 17** (turma **CC-8-MB**), desenvolvido para as disciplinas de Fábrica de Software e Tópicos Avançados em Ciência da Computação.

## Sumário

- [Objetivo](#objetivo)
- [Funcionalidades](#funcionalidades)
- [Tecnologias utilizadas](#tecnologias-utilizadas)
- [Requisitos](#requisitos)
- [Instalação e configuração](#instalação-e-configuração)
- [Configuração do banco de dados](#configuração-do-banco-de-dados)
- [Como executar](#como-executar)
- [Primeiro uso](#primeiro-uso)
- [Testes](#testes)
- [Estrutura do projeto](#estrutura-do-projeto)
- [Documentação adicional](#documentação-adicional)
- [Equipe](#equipe)

## Objetivo

Oferecer uma ferramenta útil para a pesquisa acadêmica: reunir artigos científicos em um acervo e encontrar rapidamente os mais relevantes para uma consulta, a partir do **conteúdo** dos documentos e não apenas de seus títulos.

Do ponto de vista técnico, o projeto demonstra o uso de **computação paralela** em um problema real: a indexação dos PDFs é feita por um *worker pool* de goroutines, e a busca usa um **índice invertido** persistido no banco e o ranqueamento **BM25**, a mesma base de técnicas usada na recuperação de informação que alimenta sistemas de RAG.

## Funcionalidades

O sistema possui três perfis de usuário:

| Perfil | O que faz |
| --- | --- |
| **Pesquisador** | Pesquisa por relevância (BM25) com busca aproximada e filtros; abre os detalhes e exporta o PDF de um artigo; acompanha o histórico de operações |
| **Curador** | Tudo o que o Pesquisador faz, mais: importa PDFs (individual e em lote), edita e exclui artigos, executa a indexação paralela com número de workers configurável, vê as métricas e o benchmark de paralelismo e exporta o histórico em CSV |
| **Administrador** | Tudo o que o Curador faz, mais a gestão de usuários: lista, busca, altera a função (entre Pesquisador e Curador) e exclui usuários |

Principais recursos:

- **PDFs no banco de dados:** o PDF de cada artigo é armazenado no MySQL (`LONGBLOB`), junto com os metadados e o índice. Todas as máquinas conectadas ao mesmo banco enxergam o mesmo acervo.
- **Indexação paralela:** os workers leem o PDF, extraem o texto, normalizam e tokenizam, enquanto um único writer grava o índice no MySQL.
- **Busca ranqueada:** BM25 sobre o índice invertido, com pontuação e termos encontrados em cada resultado.
- **Busca aproximada (fuzzy):** termos ausentes do índice são substituídos pelo termo indexado mais próximo (distância de Levenshtein).
- **Filtros:** fonte, autor, idioma e período de publicação.
- **Benchmark de paralelismo:** compara a indexação com 1, 2, 4 e 8 workers, com tempo de processamento, speedup, eficiência e tempo no MySQL.
- **Dashboard:** indicadores do acervo e da indexação, gráficos e últimos artigos adicionados.
- **Histórico de operações:** registro persistente das ações dos usuários, com filtros e exportação em CSV.
- **Conexão com o banco configurável e monitorada:** a conexão é definida na tela de login e verificada durante o uso; se cair, o sistema avisa e volta ao login.
- **Controle de permissões** validado no backend, e não apenas na interface.

## Tecnologias utilizadas

| Camada | Tecnologia |
| --- | --- |
| Núcleo do sistema | **Go** 1.27 (linguagem compilada, com concorrência nativa) |
| Aplicativo desktop | **Wails** v2.17 (Go + WebView) |
| Interface | **React** 19, **TypeScript** 5 e **Vite** 7 |
| Banco de dados | **MySQL** 8 (driver `go-sql-driver/mysql` 1.10) |
| Autenticação | **bcrypt** (`golang.org/x/crypto`) |
| Leitura de PDF | `github.com/giraffesyo/pdf` |
| Normalização de texto | `golang.org/x/text` |
| Configuração | Arquivo `config.json` na pasta do usuário, editado pela interface; `godotenv` (arquivo `.env`) apenas em desenvolvimento e testes |
| Instalador | **NSIS** (gerado pelo Wails) |

## Requisitos

Para executar o projeto são necessários:

- **Go 1.27** ou superior (versão declarada no `go.mod`);
- **Node.js 20.19+** (ou 22.12+) e **npm**, requisito do Vite 7;
- **Wails CLI v2**;
- **MySQL 8.0** ou superior, em execução;
- **NSIS**, apenas para gerar o instalador (`winget install NSIS.NSIS`, com o `makensis` no `PATH`);
- Git.

O projeto foi desenvolvido em Windows (que exige o WebView2 Runtime, normalmente já instalado no Windows 10 e 11). O Wails também suporta macOS e Linux, com dependências próprias de cada sistema.

Instalação do Wails CLI e verificação do ambiente:

```bash
go install github.com/wailsapp/wails/v2/cmd/wails@latest
wails doctor
```

O comando `wails doctor` indica o que ainda falta no ambiente.

## Instalação e configuração

**1. Clone o repositório e entre na pasta do aplicativo:**

```bash
git clone https://github.com/Tomaz-Arlindo/Concordia.git
cd Concordia/App
```

**2. Instale as dependências do frontend** (o `wails dev` também faz isso sozinho na primeira execução):

```bash
cd frontend
npm install
cd ..
```

**3. Configure a conexão com o banco.** O aplicativo guarda a conexão no arquivo `config.json`, na pasta de dados do usuário (no Windows, `%AppData%\Concordia`), e ela é definida pela própria interface (veja [Configuração do banco de dados](#configuração-do-banco-de-dados)). Não é preciso criar um `.env` para usar o aplicativo.

*Opcional, para desenvolvimento e testes:* o arquivo `.env` serve de configuração padrão para o `wails dev` (enquanto não houver conexão salva) e para os testes de integração. Crie-o a partir do exemplo:

Windows (cmd):

```cmd
copy .env.example .env
```

Linux ou macOS:

```bash
cp .env.example .env
```

Em seguida edite o `.env` e informe os dados do seu MySQL:

| Variável | Descrição | Valor padrão |
| --- | --- | --- |
| `DB_HOST` | Endereço do servidor MySQL | `localhost` |
| `DB_PORT` | Porta do MySQL | `3306` |
| `DB_USER` | Usuário do MySQL | `root` |
| `DB_PASSWORD` | Senha do usuário | *(sem padrão: obrigatória se o usuário tiver senha)* |
| `DB_NAME` | Nome do banco de dados | `concordia` |

O arquivo `.env` contém a senha do banco e **não deve ser versionado** (ele já está no `.gitignore`). O aplicativo instalado não usa o `.env`.

## Configuração do banco de dados

O aplicativo **não cria o banco (database)**, mas **cria as tabelas sozinho**. Você só precisa criar o banco vazio uma vez, no MySQL:

```sql
CREATE DATABASE concordia CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

Depois, na **tela de login**, clique no ícone de **engrenagem** ao lado do indicador de banco e informe servidor, porta, usuário, senha e nome do banco. Use **Testar conexão** para conferir e **Salvar e conectar** para concluir. Se o banco estiver sem tabelas, o aplicativo aplica o schema embutido (10 tabelas, índices, chaves estrangeiras e as quatro fontes padrão: `local`, `arxiv`, `pubmed` e `openalex`). Em seguida, se ainda não existir um Administrador, ele pede a criação.

O menu de conexão só aparece na tela de login. A configuração fica salva em `%AppData%\Concordia\config.json` e os logs do aplicativo em `%AppData%\Concordia\concordia.log`.

**Aplicar o schema manualmente (opcional):** o arquivo `database/schema.sql` usa `CREATE ... IF NOT EXISTS`, então pode ser executado mais de uma vez sem apagar dados. Ele não cria nem seleciona o banco; com o banco já criado, rode na pasta `App`:

```bash
mysql -u root -p concordia < database/schema.sql
```

> **No Windows**, se aparecer "`mysql` não é reconhecido", use o caminho completo do executável, por exemplo:
> `"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -u root -p concordia < database/schema.sql`

**Alternativa gráfica:** no MySQL Workbench, conecte ao servidor, selecione o banco `concordia` como padrão, abra `database/schema.sql` em *File > Open SQL Script* e execute o script inteiro.

**Para conferir** se deu certo:

```sql
USE concordia;
SHOW TABLES;
```

Devem aparecer 10 tabelas: `article_authors`, `article_files`, `article_index_stats`, `article_sources`, `articles`, `authors`, `operation_logs`, `term_occurrences`, `terms` e `users`.

Outros scripts da pasta `database/`:

| Arquivo | Uso |
| --- | --- |
| `schema.sql` | Criação das tabelas (embutido no aplicativo; também pode ser executado manualmente) |
| `migration_operation_logs.sql` | Acrescenta a tabela `operation_logs` a um banco criado antes do histórico de operações |
| `consultas_validacao.sql` | Consultas para conferir os dados |
| `limpeza_autores_orfaos_opcional.sql` | Remove autores sem artigo vinculado (opcional) |

**Vários computadores:** para que mais de uma máquina use o mesmo acervo, todas devem apontar, na engrenagem, para o mesmo MySQL. O servidor precisa aceitar conexões da rede (porta 3306 liberada e um usuário que possa conectar de outro host). Se o `max_allowed_packet` do servidor for menor que 64 MB, aumente-o para suportar PDFs grandes (limite de 50 MB por PDF).

Se o MySQL estiver desligado ou a conexão estiver incorreta, o aplicativo abre mostrando **"Banco desconectado"**. Depois de corrigir o problema, o botão de reconexão ao lado do indicador refaz a conexão sem reiniciar o programa. Durante o uso, a conexão é verificada a cada 5 segundos: se o banco cair, o sistema mostra o erro e volta para a tela de login.

## Como executar

Todos os comandos abaixo são executados na pasta `App`.

**Modo de desenvolvimento** (com atualização automática da interface):

```bash
wails dev
```

**Gerar o executável:**

```bash
wails build
```

O executável é gerado em `build/bin/` (no Windows, `build/bin/Concordia.exe`).

**Gerar o instalador (Windows):** com o NSIS instalado,

```bash
wails build -nsis
```

O instalador é gerado em `build/bin/Concordia-amd64-installer.exe`. Ele não leva senha de banco: cada máquina configura a conexão na primeira abertura, pela engrenagem da tela de login. Enquanto o instalador não for assinado digitalmente, o Windows SmartScreen pode exibir um alerta.

> Como os PDFs ficam no banco de dados, o programa pode ser executado de qualquer pasta.

## Primeiro uso

1. Na tela de login, clique na engrenagem e configure a conexão com o MySQL (veja [Configuração do banco de dados](#configuração-do-banco-de-dados)).
2. Se ainda não existir um Administrador, o sistema exibe um pop-up obrigatório para criá-lo (nome, e-mail, senha com no mínimo 8 caracteres e confirmação).
3. Entre como Administrador. Novos usuários se cadastram pela tela de login e começam como **Pesquisador**.
4. Na tela **Usuários**, o Administrador promove quem for atuar como **Curador**.
5. O Curador importa PDFs em **Importar** (individual ou em lote) e executa a indexação em **Indexação**.
6. Depois de indexados, os artigos aparecem nos resultados da tela **Pesquisar**.

## Testes

O projeto possui 37 funções de teste em Go, distribuídas em 14 arquivos, que cobrem autenticação, permissões, validação de artigos, indexação, busca (BM25, filtros e busca aproximada), exportação, histórico e repositórios.

```bash
go test ./... -v
```

Observações:

- O pacote da raiz embute a pasta `frontend/dist`, que precisa existir. Gere-a com `wails build` ou, dentro de `frontend`, com `npm run build`. Para rodar apenas os testes do núcleo, sem o frontend: `go test ./internal/... -v`.
- Os **testes de integração** usam o MySQL configurado no `.env` e são ignorados (`t.Skip`) quando o banco não está disponível. Os dados criados usam o prefixo `TESTE_`, são removidos ao final, e nenhum teste usa `DROP` ou `TRUNCATE`.
- Para medir a cobertura:

```bash
go test ./... -coverprofile=cover.out
go tool cover -func=cover.out
```

O plano de testes e os resultados registrados pela equipe estão em [`docs/TESTES.md`](docs/TESTES.md).

## Estrutura do projeto

```
App/
├── main.go, app.go                      Ponto de entrada e sessão (login, cadastro, saúde do banco)
├── db_connection.go                     Conexão com o banco: menu de conexão, reconexão e monitoramento
├── logging.go                           Log do aplicativo em arquivo
├── article_api.go                       Rotas de artigos (listar, importar, editar, excluir)
├── article_export.go                    Exportação do PDF de um artigo
├── indexing_api.go                      Indexação paralela, busca BM25 e benchmark
├── log_api.go                           Histórico de operações e exportação em CSV
├── user_management_api.go               Gestão de usuários (Administrador)
├── admin_setup.go                       Criação do primeiro Administrador
├── internal/
│   ├── config/                          Configuração e conexão com o MySQL
│   ├── models/                          Modelos de dados
│   ├── repositories/                    Acesso ao banco de dados
│   └── services/                        Regras de negócio e testes
├── database/                            Scripts SQL (schema embutido no aplicativo, migração e consultas)
├── frontend/
│   ├── src/                             Interface em React e TypeScript
│   └── wailsjs/                         Ligações (bindings) geradas pelo Wails
├── docs/                                Documentação técnica
├── .env.example                         Modelo do .env (apenas desenvolvimento e testes)
├── go.mod, wails.json
└── README.md
```

O código segue uma arquitetura em camadas: **interface (React) → rotas (Go) → serviços → repositórios → MySQL**. A comunicação entre a interface e o backend não usa HTTP: o Wails expõe os métodos Go diretamente ao frontend (veja [`docs/API.md`](docs/API.md)).

## Documentação adicional

| Documento | Conteúdo |
| --- | --- |
| [`App/docs/API.md`](App/docs/API.md) | Documentação das rotas (métodos expostos pelo backend) |
| [`App/docs/ARQUITETURA_FINAL.md`](App/docs/ARQUITETURA_FINAL.md) | Arquitetura do sistema |
| [`App/docs/MODELO_RELACIONAL.md`](App/docs/MODELO_RELACIONAL.md) | Modelo relacional |
| [`App/docs/TESTES.md`](App/docs/TESTES.md) | Plano de testes e resultados |

## Equipe

**Grupo 17** · Turma **CC-8-MB**

- Maria Karolina Rodrigues de Andrade
- Pedro Felipe Oliveira Tavares
- Pedro Oliveira Barros Batista de Lima
- Tomaz Arlindo Silva Ribeiro
- Vladison Lucas Costa Dos Santos
