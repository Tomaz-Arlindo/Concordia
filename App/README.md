# Concordia

Motor de busca paralelo para artigos científicos (Go + Wails + React + MySQL).

## Como funciona o armazenamento

- Metadados, índice invertido, usuários e logs ficam no MySQL.
- Os PDFs também ficam no MySQL (tabela `article_files`, coluna `LONGBLOB`). Não existe pasta `storage`: qualquer máquina conectada ao mesmo banco enxerga os mesmos artigos. Limite de 50 MB por PDF.
- A conexão (host, porta, usuário, senha e nome do banco) é configurada **na tela de login**, pelo ícone de engrenagem ao lado do status do banco. Ela é salva em `%AppData%\Concordia\config.json`. Logs em `%AppData%\Concordia\concordia.log`.
- Se o banco não existir ou não tiver tabelas, o aplicativo cria tudo sozinho (schema embutido). Em seguida, se não houver administrador, pede a criação dele.
- Durante o uso, a conexão é verificada a cada 5 s; se cair, o aplicativo mostra o erro e volta ao login.

## Desenvolvimento

```
wails dev
```

Para `wails dev` e `go test` você pode usar um `.env` (copie `.env.example`). O aplicativo instalado não usa `.env`.

## Gerar o instalador (Windows)

Requisitos: Go, Node, Wails CLI e NSIS (`winget install NSIS.NSIS`, com `makensis` no PATH).

```
wails build -nsis
```

Saída: `build/bin/Concordia-amd64-installer.exe`. O instalador não leva senha de banco; cada máquina configura a conexão na primeira abertura. O Windows SmartScreen pode alertar enquanto o instalador não for assinado digitalmente.

## Banco de dados para várias máquinas

Use um MySQL 8 acessível por todas. Recomenda-se um usuário próprio do MySQL só para o banco `concordia` (SELECT/INSERT/UPDATE/DELETE, mais CREATE na primeira execução) e, se o servidor estiver fora da rede local, TLS. Se o `max_allowed_packet` do servidor for menor que 64 MB, aumente-o para PDFs grandes.

## Bancos de versões anteriores

Ao conectar, o aplicativo cria a tabela `article_files` e copia para ela os PDFs que estavam em `storage/articles` (executar o app a partir da pasta onde está o `storage`). Artigos cujo arquivo não for encontrado continuam listados, sem PDF.
