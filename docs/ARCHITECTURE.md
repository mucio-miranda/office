# Arquitetura

```
office/
├── apps/
│   ├── server/          Fastify + WebSocket + SQLite (node:sqlite) + runtime dos agentes
│   └── web/             React 19 + three.js (react-three-fiber) + zustand
├── packages/
│   ├── shared/          tipos e protocolo do WebSocket
│   └── video-engine/    timeline JSON → ffmpeg (biblioteca + CLI `office-render`)
├── agents/              modelos de funcionários de IA (Markdown com frontmatter)
└── data/                banco e logs dos jobs (fora do git)
```

## Visão geral

```mermaid
flowchart LR
  subgraph Navegadores na LAN
    A[Você] -->|HTTP + WS| S
    B[Equipe] -->|HTTP + WS| S
  end
  S[apps/server] --> DB[(SQLite)]
  S -->|spawn claude -p stream-json| C1[Claude Code: Vic]
  S -->|spawn| C2[Claude Code: Duda]
  S -->|render| E[video-engine → ffmpeg]
  C1 -->|lê CLAUDE.md e .claude/skills| R[(Pasta raiz do escritório)]
  C1 -->|escreve timeline.json e chama office-render| E
  E -->|MP4 + .timeline.json| R
```

## Servidor (`apps/server`)

- **Um processo só**: API REST em `/api`, WebSocket em `/ws` e, em produção, a UI estática de `apps/web/dist`.
- **Banco**: `node:sqlite` (sem dependência nativa para compilar). Migrações em `db.ts`. Colunas JSON são
  serializadas automaticamente e os nomes snake_case viram camelCase.
- **Autenticação**: nome + senha (scrypt, mínimo de 8 caracteres). Conta nova exige convite, salvo no computador do Office ou
  na primeira conta do servidor. O token vai no `Authorization: Bearer` e também num cookie httpOnly (para `<video>`
  conseguir buscar mídia); o banco guarda só o SHA-256 dele, e a sessão vale 30 dias. Todo acesso a escritório confere o
  vínculo de membro, e o que mexe em pastas, permissões e contas exige o papel de dono.
- **Origem**: `guardHost` só atende por IP, pelo nome da máquina, por `*.netbird.cloud` ou por `OFFICE_HOSTS`, o que barra
  DNS rebinding. "Local" vem do socket (`isLocal`), por isso túneis e proxies na mesma máquina não são suportados.
- **Processos** (`PROCESSES` em `packages/shared`): uma demanda com processo tem uma tarefa só, uma sessão do Claude Code na
  pasta do cliente. Cada parada e cada ajuste retoma a sessão. A mesa não exige caminho de saída: `changedFiles` olha o que
  mudou nas pastas reais em cada rodada, sem intermediários, e `newerFiles` nota edições à mão. Vídeos renderizam um por vez.
- **Moodboards** (`clients/moodboard.ts`): só leem. O nicho vem de `REFERENCIAS\\indice.json`, mantido pela skill
  `arte-referencia`; o cliente, de pastas cujo nome começa com REFERENCIA e do `marca.json`. A tela busca as fontes da marca no
  Google Fonts; sem internet, usa uma fonte genérica.
- **Planta** (`office/layout.ts`): as salas novas são anexos a leste do prédio, em colunas de três. `setCustomRooms`,
  `setWallStyles` e `setAgentDesks` alteram no lugar as listas de salas, paredes e colisões; o mapa remonta quando `mapRev` muda.
- **Backup**: `VACUUM INTO` diário em `dados/backups`, com `integrity_check` e os 14 últimos; a segunda cópia opcional usa um
  arquivo por dia da semana e não apaga nada na pasta de destino.
- **Arquivos**: `/fs`, `/media` e `/probe` só enxergam a pasta raiz do escritório e as pastas extras.
  `/media` suporta `Range` (pular no tempo do vídeo).
- **Tempo real** (`realtime.ts`): presença (posição, direção, sala, status), chat por sala ou geral, emotes
  e `invalidate` para a UI recarregar coleções quando o banco muda.

## Funcionários de IA (`apps/server/src/agents`)

1. Modelos em `agents/*.md` são copiados para o banco quando o escritório é criado (`seedAgents`).
2. `enqueueJob` grava o job e entra numa fila com limite de concorrência (`OFFICE_MAX_JOBS`, padrão 2).
3. `start` monta o prompt de sistema (persona + `_regras-da-casa.md` + skills) num arquivo e roda:
   ```
   claude.exe -p --output-format stream-json --verbose
     --append-system-prompt-file <job>/system.md
     --permission-mode acceptEdits
     --allowedTools <do modelo>  --disallowedTools <lista fixa de destrutivos>
     [--add-dir <pastas extras>] [--resume <session_id>]
   ```
   com `cwd` = pasta raiz do escritório e o prompt no **stdin** (sem problemas de aspas no Windows).
4. Cada linha do `stream-json` vira mensagem: o texto do agente, um resumo de cada ferramenta usada e o custo.
5. Se a resposta final contém `[[AGUARDANDO_APROVACAO]]`, o job fica `aguardando` e o avatar levanta a mão ✋.
   A resposta humana roda `--resume` na **mesma sessão**.
6. Concluído com demanda ligada: a demanda vai para a coluna **Aprovação**.

**Segurança**: comandos de apagar, mover e renomear, `git push` e as ferramentas de lixeira e compartilhamento do
Drive estão sempre negados, seja qual for o modelo, assim como editar `.claude/skills` da pasta raiz (`agents/permissions.ts`).
O bloqueio vale para as ferramentas de edição: um script rodado pelo funcionário não passa por ele, e por isso a regra também está
em `_regras-da-casa.md`. Uma pasta extra que sumiu, como um HD desconectado, fica de fora da tarefa com um aviso no chat.
O `CLAUDE.md` da pasta raiz continua valendo.

## Engine de vídeo (`packages/video-engine`)

- `schema.ts`: o formato da timeline (zod). Clipes com in/out, velocidade, reverse, zoom (Ken Burns), cor,
  áudio próprio e transição de entrada. Também trilhas de áudio com fade, sobreposições (logo) e legendas com 4 estilos.
- `compile.ts`: **função pura** que transforma a timeline num comando ffmpeg com um único `filter_complex`.
  - Cada clipe é normalizado (tamanho, fps, SAR, pixel format, timebase) para o `xfade` funcionar.
  - Transições: `xfade` com `offset` calculado por `layout()`. O corte usa `concat`.
  - O áudio de cada clipe entra com `adelay` no ponto exato da timeline. Depois tudo passa por `amix` e `alimiter`.
  - As legendas viram um arquivo `.ass` queimado com `subtitles` (rodando com `cwd` na pasta temporária, o que
    evita o pesadelo de escapar caminhos do Windows dentro do filtro).
  - Opcional: segunda saída `_so-voz.mp4` (mesma imagem, só a voz).
- `render.ts`: `ffprobe` das fontes, validação, execução com `-progress pipe:1` e progresso em tempo real.
- Saídas **nunca sobrescrevem**: `nome_v1.mp4`, `nome_v2.mp4`... e o `.timeline.json` fica ao lado.

Lição registrada: `zoompan` seguido de `xfade` travava o ffmpeg (197 s para 3,6 s de vídeo). Regenerar os
timestamps com `setpts=N/FPS/TB` depois do `zoompan` resolve (1,4 s). Há teste cobrindo isso.

## App de Windows (`apps/desktop`)

Electron 45 (Node 24 embutido, com `node:sqlite`). Nada do servidor foi reescrito:

- `scripts/build.mjs` empacota com esbuild o **servidor inteiro** (`server.mjs`), a **CLI da engine**
  (`office-render.mjs`), o processo principal e o preload, e copia a UI, os modelos de funcionários e os ícones.
- `src/main.ts`:
  - Sobe o servidor num `utilityProcess`, isolado da janela. Se já existe um Office na porta 4747 (`/api/health`), apenas se conecta a ele.
  - Usa a mesma pasta `data/` do repositório em desenvolvimento e `%APPDATA%/Office/data` quando instalado.
  - Cria o atalho `office-render` (bash e .cmd) que roda a CLI com o próprio `Office.exe` em modo Node (`ELECTRON_RUN_AS_NODE`) e o põe no `PATH` dos funcionários.
  - Janela com barra de título embutida (`titleBarOverlay` de 56 px, a mesma altura do cabeçalho), bandeja, atalho global, notificações, `flashFrame`, iniciar com o Windows e electron-updater.
- `src/preload.ts` expõe `window.officeDesktop` com `contextIsolation` e `sandbox`. A UI checa se ele existe e, se não existir, cai no comportamento web.
- `electron-builder` gera o instalador NSIS e publica nos releases do GitHub (`npm run release -w @office/desktop`).

Nota de segurança: o fuse `RunAsNode` precisa ficar ligado para o `office-render` funcionar sem Node instalado.
Quem quiser endurecer o binário pode desligá-lo e apontar `OFFICE_RENDER_CMD` para um Node do sistema.

## UI (`apps/web`)

- `office/layout.ts`: planta (salas, paredes com portas, móveis, mesas dos agentes) e colisão com deslizamento.
- `office/World.tsx`: cena, jogador (WASD, clique para andar, Shift para correr), câmera isométrica que segue
  o jogador, avatares remotos interpolados e funcionários sentados.
- `office/Labels.tsx`: nomes e balões em DOM, projetados num único `useFrame`.
- `OfficeView.tsx`: HUD (contadores), dock, minimapa clicável (teleporte), chat, paleta `Ctrl+K` e atalhos.
- `panels/`: Demandas (kanban com cronômetro e delegação para IA), Calendário, Financeiro, Funcionário de IA,
  Estúdio de vídeo (timeline), Equipe e Atividade.

## Gestão do mês (squad)

- Painel **Gestão do mês** (`web/src/panels/MonthPanel.tsx`): clientes ativos × as 4 etapas do mês (`MONTH_STEPS`: ensaio, conteúdo feito,
  aprovado, programado), com filtro por squad. Cada etapa é marcada à mão (`client_months.checks`) e mostra a contagem automática de
  `autoOf` (posts do calendário por status, peças e fotos de ENSAIOS na pasta do mês). Rotas em `/api/offices/:id/mes/:AAAA-MM` e
  `/clients/:id/mes/:AAAA-MM[/pecas|/mover|/ordenar|/carrossel]`.
- Organizador (`server/src/clients/month.ts`): lê a pasta do mês (raiz, POSTADOS e VÍDEOS; RESERVAS e DESCARTADAS ficam de fora), agrupa as
  lâminas em peças pelo nome (`AAAA-MM-DD[_postado] Formato – Tema – LL`, desde 18/12/2026; os antigos com número na frente, `NN[_postado][ AAAA-MM-DD][ - LL] Formato – Tema`, e `Reels – …`) e liga cada peça
  ao `content_posts` que tem os mesmos arquivos. Arrastar para um dia cria ou move o post.
- **O nome acompanha o calendário** (`clients/order.ts` monta o plano, função pura; `clients/reorder.ts` executa): mudar o dia
  (`/mover`, ou agendar em Para postar) salva a data e põe o dia no nome da peça mexida; `/ordenar` ("Organizar nomes",
  com `previa`) passa a pasta do mês inteira para o padrão, com o dia que a página mostra (escolhido ou sugerido, por
  `feed/report.ts`). O nome é `AAAA-MM-DD Formato – Tema – LL`: o dia do calendário na frente, sem número de ordem (pedido do
  dono, 18/12/2026: a data já põe a pasta na ordem de postagem; o `NN` antigo embaralhava, porque feed e reels tinham contagens
  separadas e o postado não mudava de número). O que já foi ao ar só perde o número; peça sem dia fica como está. Com `/ordenar`,
  a peça que só tinha sugestão de dia, ou data só no nome, fica marcada nele: sugestão anda sozinha e o nome ficaria
  mentindo. Mudar o dia pelo Calendário do Office também acerta o nome (`followSave`). Uma mudança por vez por cliente.
- `/carrossel` junta peças; com `principal`, a primeira é o post clicado (botão "+"): ficam o dia e o tema dela, e os
  posts das outras são cancelados.
- `runRenames` troca em duas fases (nome temporário e depois o final) e nunca sobrescreve. Cada ação grava uma linha em
  `folder_renames` (nomes e campos dos posts) e `/renomeacoes/:id/desfazer` devolve os dois. O cache de enquadramento
  (`feed/frame.ts`) e o de miniaturas não usam o caminho na chave: senão cada troca de nome refaz a conta de todas as peças.
- Miniaturas: `/thumb?path=&w=` gera JPEG com o ffmpeg em `data/thumbs` (chave: caminho, tamanho e data do arquivo).

## Conversa do cliente

Cada cliente tem uma sessão do Claude Code (`clients.session_id`), retomada com `--resume` por toda tarefa dele, na pasta dele. O funcionário só muda o rótulo e a persona da rodada. A aprovação pela IA é a exceção: sessão própria e leitura apenas.

- `clientMessage` (`agents/pipeline.ts`) decide o destino da mensagem: interrompe o que roda, responde a uma decisão, continua o cartão aberto ou abre outro. `/skill` vira pedido da skill (`agents/skills.ts`).
- A fila (`agents/queue.ts`) ordena por prioridade e roda uma tarefa por cliente, um vídeo e uma arte por vez, porque o tunning divide o Chrome e a pasta Downloads. O limite geral é `OFFICE_MAX_JOBS` (4).
- Pastas citadas pelo dono entram em `clients.session_dirs` e valem até a próxima **Nova conversa**.
- `total_cost_usd` é acumulado por sessão: o custo de cada rodada é a diferença (`turnCost`).
- O bloco `Aprendizados:` vira um item na tabela `learnings`; aprovado, entra em `.claude/skills/INSIGHTS-PRODUCAO.md`.
- **Mudança de skill** (`agents/curator.ts`): aprendizados aprovados vão para um curador (Claude Code só com Read, Glob e Grep) que devolve trocas exatas em JSON. `parseProposal` confere que cada trecho existe uma vez e fica em `.claude/skills`; o dono aplica em `skill_changes`, e o Office grava, faz o commit e, havendo remoto, o push. Se as skills mudarem durante uma tarefa, a conversa avisa (`skillsFingerprint`).
- **Skills por escritório** (`agents/skillsRepo.ts`): cada escritório tem as suas, em `<raiz>/.claude/skills`. Ao criar o escritório (`POST /api/offices` com `skills: {from, remote}`) o Office importa de outra pasta sem sobrescrever, liga o histórico git local e, se pedido, o remoto da agência. O endereço remoto não aceita usuário, senha ou token (`cleanRemote`); o push usa o acesso que a máquina já tem, com `GIT_TERMINAL_PROMPT=0`. Sem `user.name` no git, o commit sai assinado como Office. A Equipe mostra o estado (`GET /skills/estado`) e o dono liga o histórico, importa, troca o remoto e envia.
- **Entrada** (`POST /api/auth/enter`): o nome é procurado exato e, se não achar, sem maiúsculas e acentos (só quando há uma conta só nessa forma). No computador do Office, `GET /api/auth/local` lista as contas (nomes, escritórios e papéis, nunca hash) e `POST /api/auth/redefinir` troca a senha sem código; um nome que não existe só vira conta com `create: true`.
- **Sessões** (`agents/sessions.ts`): lê `~/.claude/projects/<pasta do cliente>/*.jsonl` (só o começo, para o título, e o fim, para ler). Retomar põe o id em `clients.session_id`; vinda do terminal, `session_cost = -1` faz a primeira rodada virar a base do custo.
- `job_messages.author` guarda quem escreveu. Demanda pelo mapa: `clientMessage` recebe `NewRequest` (quem faz, processo, prazo, prioridade); o funcionário escolhido fica em `demands.assignee` e faz as etapas de produção.

## Calendário de conteúdo e servidor MCP do Office

- Tabela `content_posts` (cliente, demanda, data, formato, tema, legenda, número, etapa, tunning, arquivos), regras em `agents/calendar.ts`: arte só passa de `conferencia` com `tunning` preenchido, e `approveDemand` recusa demanda com arte sem tunning.
- Toda tarefa de cliente recebe o servidor MCP `office` (`agents/office-mcp.mjs`, JavaScript puro, empacotado como `office-mcp.mjs` no app): `calendario_listar` e `calendario_salvar`. Ele fala com `POST /api/agente/:tool`, só de 127.0.0.1, com um token por tarefa guardado na memória (`issueJobToken`), que só alcança o cliente da tarefa. O funcionário não dispensa o tunning; só uma pessoa, pela tela.

## Papéis

`office_members.role`: `dono`, `adm`, `membro`, `convidado`. `requireFinance` (dono e ADM) protege transações; métricas de dinheiro, mensalidades e a atividade do financeiro saem zeradas ou ocultas para os outros. `requireWorker` barra o convidado em toda escrita e em tudo que aciona a IA.
