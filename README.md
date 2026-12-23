<div align="center">

# 🏢 Office

### O escritório virtual onde seus funcionários de IA trabalham de verdade.

Ande por um escritório 3D, entre num cliente e abra uma **sessão** para cada demanda: um funcionário de IA com nome próprio<br/>
abre os brutos, monta o corte, renderiza e **levanta a mão ✋** quando precisa da sua aprovação. Várias sessões rodam juntas.

<br/>

![Licença MIT](https://img.shields.io/badge/licença-MIT-ff5c8a?style=for-the-badge)
![Node 22+](https://img.shields.io/badge/node-22%2B-7c5cff?style=for-the-badge&logo=node.js&logoColor=white)
![Claude Code](https://img.shields.io/badge/IA-Claude%20Code-d97757?style=for-the-badge)
![three.js](https://img.shields.io/badge/3D-three.js-22c3a6?style=for-the-badge&logo=three.js&logoColor=white)
![ffmpeg](https://img.shields.io/badge/vídeo-ffmpeg-3fa7ff?style=for-the-badge&logo=ffmpeg&logoColor=white)
![Local first](https://img.shields.io/badge/roda-100%25%20local-ffb020?style=for-the-badge)

<br/>

<img src="docs/img/escritorio-real.jpg" alt="Print real do escritório em pixel art isométrica: menu lateral, andar aberto com mesas, estúdio escuro, copa e minimapa (nomes da equipe borrados)" width="100%"/>

<img src="docs/img/modo-decorar.jpg" alt="Modo Decorar: catálogo de móveis na parte de baixo, com a peça escolhida seguindo o cursor sobre a grade do piso" width="100%"/>

</div>

---

<img src="docs/img/entrada.jpg" alt="Tela de entrada: formulário à esquerda e, à direita, objetos de escritório em arte ASCII cruzando a tela e deixando rastro" width="100%"/>

## ✨ Por que o Office existe

Escritórios virtuais como **Gather** e **SoWork** juntaram pessoas num espaço que parece um jogo.
Ferramentas de IA como o **Claude Code** já editam vídeo, criam arte, escrevem copy e mexem em arquivos.
Mas essas duas coisas ainda vivem em mundos separados.

**O Office junta as duas.** É um escritório navegável onde a equipe humana e os **funcionários de IA**
dividem o mesmo quadro de demandas, o mesmo calendário e as mesmas pastas de clientes. Cada funcionário é treinado
com **skills** e sabe usar as ferramentas do mercado (ffmpeg, Photoshop por script, Figma via MCP, pesquisa web...).

E roda **na sua máquina**: seus arquivos não saem dela, a equipe entra pela rede local ou por uma VPN privada e a IA usa a sua assinatura do Claude.

## 🎮 O que tem dentro

<table>
<tr>
<td width="50%" valign="top">

### 🗺️ Escritório 3D navegável
- **Pixel art isométrica** (padrão), inspirada nos mundos de pixel do Habbo e do Gather: câmera 2:1, contorno escuro, sombreamento em 3 tons, andar aberto de 54 × 36 m (só a sala de reunião e a ilha de vídeo começam com paredes; divisórias verdes e tapetes separam as outras áreas, que podem ser fechadas no modo Decorar), piso de tacos, carpetes e ladrilhos por área, paredes com papel de parede e janelas, avatares em blocos que andam, sentam e digitam e etiquetas de nome em pílula. Tudo desenhado por código, sem assets de terceiros
- **Modo Decorar** (<kbd>X</kbd> ou o botão Decorar), no espírito do catálogo de mobis do Habbo: dezenas de peças por categoria, inspiradas em escritórios de startup (madeira clara e vidro da Apple Park, cabines acústicas, armários coloridos e bicicletas do Google, arquibancada e neon do Nubank, horta e escada vermelha do iFood, cabanas, tijolinho e bar de cereais da Pixar) e no lado biofílico (árvores e jardins internos das Amazon Spheres: sofá orgânico curvo, banco com jardineira, divisória verde, plantas suspensas e quadro de musgo). A aba **Pisos** troca o piso de uma sala inteira: tábuas de carvalho ou nogueira, parquet, cimento queimado, porcelanato, granilite, ladrilho hidráulico, deck, grama, pedra, carpete em placas e xadrez, com prévia ao passar o mouse. Clique para selecionar, arraste para mover, <kbd>R</kbd> gira, troca de cor, duplicar, remover e desfazer (<kbd>Ctrl</kbd>+<kbd>Z</kbd>). A peça fica verde onde cabe e vermelha onde bloquearia uma porta, uma cadeira ou outro móvel; quadros, neons e revestimentos deslizam pelas paredes. A decoração é salva no servidor e aparece na hora para todo mundo do escritório
- Quatro temas de interface (botão de paleta no rodapé do menu ou `Ctrl+K` → "Tema"): **claro**, **escuro**, **ultradark** (preto puro) e **vidro** (glassmorphism). O mundo é sempre em pixel art; novas skins de mundo entram depois
- **WASD** ou clique para andar (como no Habbo: um cursor quadrado marca o ladrilho sob o mouse e o avatar vai até ele reto ou na diagonal, contornando paredes e móveis), **Shift** para correr, **1–7** para teletransportar
- **Ctrl+K**: vá para qualquer sala, painel, cliente, demanda ou funcionário
- Minimapa clicável, chat geral ou da sala, status (🎧 foco, ⛔ ocupado, 💤 ausente) e emotes
- **Ir até**: um clique no aviso, no mapa, na lista de quem está online ou no `Ctrl+K` leva você até a pessoa ou o funcionário que chamou
- **Mesa própria**: chegue perto de uma mesa livre e aperte **E**; **M** leva você de volta a ela, você entra no escritório já sentado e, quando sai, a plaquinha mostra que está fora
- **Tour guiado**: no primeiro acesso a gerente (Rafa) apresenta as salas, a equipe de IA, a sua mesa, os atalhos e como delegar a primeira demanda; refaça quando quiser pelo `Ctrl+K` → "Tour do escritório"
- **Mini-mapa ao vivo** flutuando sobre as páginas: você vê o escritório enquanto trabalha nas demandas
- Chegue perto de um móvel e aperte **E**: o quadro abre as demandas, o cofre abre o financeiro e a TV abre o estúdio de vídeo

</td>
<td width="50%" valign="top">

### 🤖 Funcionários de IA
- **Um funcionário = uma sessão do Claude Code headless, sempre de um cliente.** Ele ganha um nome de uma lista de 50 (Ravi, Zoe, Sabrina, Luna, Nico…), o selo **IA** e trabalha só naquele cliente, na pasta dele, com o `CLAUDE.md` do cliente e **todas** as skills da casa. Não há funcionário por função: design, vídeo e copy usam o mesmo perfil, porque todos teriam as mesmas skills
- **GPT Codex** está em **Cliente → Nova sessão → Assistente**. Claude vem selecionado. Para trabalhar com GPT, instale e conecte o Codex CLI na máquina do Office. A sessão usa a fila de demandas e a Mesa para aprovações, lê as skills originais, executa scripts de produção e grava entregas versionadas na pasta do cliente. No Windows, scripts rodam no sandbox do Codex. O Chrome usa a ponte do Claude Code quando instalada e pede a escolha da máquina. As consultas criadas na versão 0.15.53 continuam disponíveis na lista do cliente.
- **Sessões por demanda**: dentro do cliente você vê a lista de sessões abertas, cria uma **Nova sessão** com nome (e, se quiser, levando o resumo da anterior) e várias rodam ao mesmo tempo. No mapa aparece **um avatar por cliente**, não um por sessão
- **Memória do cliente**: uma sessão não vê a conversa da outra; o que passa entre elas é o `CLAUDE.md` do cliente. Correção que vale além da peça ("essa cliente não usa vermelho") vai para a memória na hora, e **arquivar** uma sessão grava antes a memória e um resumo em `DOCUMENTOS\CONVERSAS`
- **Funcionários fixos da agência**: só a gerente (Rafa) e a prospecção (Nina, que monta listas de leads para a SDR)
- **Ajudante com permissão**: quando uma parte pode andar em paralelo, o funcionário pede um ajudante (tarefa e motivo); qualquer pessoa da equipe aprova na conversa ou na Mesa. Ele trabalha em sessão própria, devolve o resumo para quem pediu e é arquivado ao terminar. No máximo 50 funcionários ativos e 2 ajudantes por cliente
- **Virada de mês**: no começo do mês o titular escreve a passagem de bastão (`PASSAGEM AAAA-MM.md` nos documentos do cliente) e outro funcionário assume lendo ela
- **No mapa**, o funcionário trabalha na sala do tipo de trabalho, digita ⌨️ e ganha anel amarelo quando precisa de você; parado, espera na copa
- **Equipe** na barra lateral: pessoas (selo Humano, com conversa direta entre elas) e funcionários de IA (selo IA e o cliente), com o contador `IA n/50`
- A **revisão pela IA** (aprovação configurável por cliente) é uma função do sistema, sem nome: lê as peças sem o histórico de quem fez
- Você responde pelo chat e ele **continua a mesma sessão**; mensagens enviadas com ele trabalhando entram juntas quando ele termina a parte atual
- **Vários clientes ao mesmo tempo**: cada cliente tem a própria conversa, e até `OFFICE_MAX_JOBS` tarefas (padrão 4) rodam juntas. Só o que disputa a máquina espera a vez: vídeo renderiza um por vez e o **Chrome** (tunning, downloads) é de um cliente por vez. O resto do design dos outros clientes segue em paralelo, e quem está esperando vê o motivo no chat
- Comandos destrutivos ficam **sempre bloqueados**, e o custo de cada tarefa aparece em US$
- **Skills por um caminho só**: o funcionário sugere aprendizados, você aprova na Mesa, um curador (que só lê) propõe a troca exata na skill e você vê o antes e o depois. Só ao apertar **Aplicar** o Office grava e registra no git das skills
- **Ferramentas criativas por MCP**: PhotoCraft, VectorCraft, FilmCraft e OfficeCLI, conforme o jeito de trabalhar (design, vídeo, copy, gestão), sempre presos às pastas do escritório

</td>
</tr>
<tr>
<td valign="top">

### 🗂️ Gestão de demandas
- Kanban: Backlog → A fazer → Em produção → Aprovação → Entregue
- Cliente, tipo, prioridade, prazo e responsável (pessoa **ou** IA)
- **Cronômetro** por demanda (▶/⏸) que alimenta as horas por cliente
- **🤖 Delegar**: escolha o funcionário, e o briefing e a pasta do cliente vão juntos
- **Andamento**: produção → aprovação → pronto para agendar. A produção é uma etapa só, na conversa do cliente, sem trocar de sessão nem perder contexto
- **Aprovação por cliente**: uma pessoa (Aprovar / Pedir ajustes) ou o gerente de IA, que confere a peça com o
  briefing e devolve para ajuste até duas vezes antes de chamar alguém
- **Mesa do diretor de arte**: as peças de cada etapa e versão (pauta, copy, arte v1, v2…) com prévia de imagem,
  vídeo e texto; arraste sobre a imagem para marcar uma área e dizer o que mudar ali. Cada ajuste vira uma versão
  nova, gravada ao lado da anterior (`-v2`, `-v3`), sem sobrescrever nada
- **Publicação**: a peça aprovada ganha data, redes e legenda (puxada da seção "Legenda" da copy). O Office põe o
  post no calendário, grava o pacote em `PUBLICAR\<data> <peça>\POST.md` na pasta do cliente, avisa na hora de
  postar e fecha o ciclo com "Marcar como publicado"
- **Processos da casa**: a demanda segue um método validado (arte de feed, Reels, story, tratamento de fotos, roteiro). O
  funcionário abre dentro da pasta do cliente, usa a skill e continua na mesma conversa a cada decisão e ajuste.
- **Do seu jeito**: crie salas novas (com vidro, por exemplo), contrate mais funcionários a partir dos modelos e mude nome e
  aparência de qualquer avatar: pele, cabelo, barba, óculos e roupa.
- **Paredes e pisos**: no modo Decorar, cada parede pode ser removida ou virar vidro, vidro fumê, branca, preta, concreto ou
  madeira, por trecho ou na sala inteira, inclusive as salas padrão do andar aberto, que já têm as divisas e as portas previstas.
  Em **Desenhar** e **Apagar**, a parede vira pedaços de meio metro: arraste pelo chão para criar uma divisória solta, um "L"
  ou meia parede no meio do salão, ou para abrir só um vão. As paredes de fora do prédio trocam de acabamento, mas não somem. Os pisos ganharam vidro, branco e preto polidos, mármore preto, microcimento e resina.
- **Moodboards**: um por nicho, da biblioteca `REFERENCIAS`, e um por cliente, das pastas de referência dele, cada um com as
  cores e a tipografia da marca. Aparecem em cavaletes no estúdio de design e dão início a uma arte com a referência escolhida.
- **Mesa de trabalho**: o que está esperando você, peça por peça, com os caminhos reais de cada arquivo. Você responde,
  marca áreas na imagem, comenta um tempo do vídeo e aprova, sem procurar nas pastas. Se você editar uma peça à mão, a mesa
  nota e oferece usar como versão atual.
- **Aprovar e entregar**: na Mesa, cada peça do calendário tem a trilha de etapas e um botão que copia os finais para a
  pasta do mês do cliente no Drive, com o nome padrão `NN - LL Formato – Tema` (ordem de postagem primeiro, lâmina só no carrossel, sem data), confere o SHA-256 e devolve o
  link do Drive para mandar à social media. Reentregar guarda a versão anterior em `_versoes`, fora da pasta que o cliente vê.
- **Envio ao Drive**: um botão na demanda aprovada copia as peças para a pasta do cliente no Google Drive para
  computador. Na estrutura nova, a arte e o vídeo aprovados vão para a pasta do mês (o que o cliente vê) e o PSD para
  `ARQUIVOS – CLIENTE\PROJETOS`; na antiga, a mesma estrutura da pasta local. Você escolhe a pasta e os arquivos; nada é apagado nem sobrescrito lá.
- **Pastas do cliente**: duas estruturas convivem. A nova separa `REDES SOCIAIS` (identidade visual e uma pasta por mês,
  `2026-11 Novembro – Cliente`, com os posts, o PDF de legendas, `VÍDEOS – Mês` para Reels e capas e `ENSAIOS – Mês`) de `ARQUIVOS – CLIENTE` (trabalhos,
  documentos, projetos, referências, brutos por captação, banco e músicas), que só a equipe vê. A antiga (DOCUMENTOS,
  FOTOS e VIDEOS) continua funcionando. Os nomes vêm de `.claude/skills/_global/pastas.json`, o mesmo mapa que as skills usam.
- **Squads**: com `.claude/skills/_global/squads.json` (cada squad com nome, social media, design/produção e a lista de
  clientes com a pasta de cada um), a lista de Clientes vem agrupada por squad, com filtro, e cada cliente mostra o dele.
  Sem o arquivo, a lista fica como sempre.
- **Gestão do mês**: um checklist por cliente e mês com as etapas que o squad acompanha, e um organizador que liga as
  peças da pasta do mês às datas do calendário. Arraste uma peça de um dia para outro ou de volta para fora do calendário;
  o Office propõe os nomes no padrão e a renomeação pode ser desfeita.
- **Arquivo dos clientes**: um armário por cliente na redação; clicar abre a pasta dele por grupo, com busca e
  prévia de imagem, vídeo, áudio, PDF e texto. Editar um PDF vira uma tarefa para o funcionário com o PdfCraft

### 🧾 Clientes
- **Tela do cliente** com topo enxuto e abas (Conversa, Histórico, Briefing, Demandas, Arquivos). A barra lateral recolhe para só ícones (<kbd>Ctrl</kbd>+<kbd>B</kbd>) e a lista de clientes vira uma coluna estreita.
- **Conversa com coluna de sessões**: à esquerda as sessões abertas do cliente (renomear, arquivar, nova sessão), à direita a conversa da escolhida. Pedidos, correções e aprovações seguem na mesma sessão. Digite `/` para os comandos, que são as skills do escritório (`/start-conteudo`). Cada mensagem mostra quem pediu.
- **Mensagens com o funcionário trabalhando entram na fila**: várias seguidas se juntam e ele recebe todas quando termina a parte em que está, sem perder o que fez. Para cortar na hora, o menu de envio tem **Parar e corrigir agora**.
- **Abrir a pasta** do cliente vai direto à pasta dele no Drive (ou à local, se não houver).
- **Histórico**: a aba lista as conversas arquivadas do Office e as que você abriu no terminal (Claude Code) na pasta do cliente. Leia qualquer uma e retome como sessão nova, no Office.
- **Demanda pelo mapa**: chegue perto de um funcionário e aperte <kbd>E</kbd>, ou use **Nova demanda** no topo. Escolha cliente, pedido, processo, prazo e quem faz, e a sessão do cliente já começa.
- **Importar da pasta** lista o que já existe em `CLIENTES\` e ainda não é cliente no Office, sem criar, mover nem renomear nada lá. Atalhos para o Drive e pastas antigas com o mesmo nome da pasta do Drive não viram cliente repetido. Opcionalmente, o gerente lê cada pasta e preenche um rascunho do briefing para a equipe conferir.
- **Cliente novo** cria a pasta no padrão da casa (`CLIENTES\<NOME>` com REDES SOCIAIS e ARQUIVOS – NOME); só cria
  as pastas que faltam, nada é movido nem apagado
- **Entrevista de briefing**: o gerente de IA lê a pasta, pergunta o que falta pelo chat, grava o `BRIEFING.md`
  e sugere as primeiras demandas
- **Índice de arquivos**: ensaio, logos, identidade visual, brutos, referências e editados, com miniaturas

</td>
<td valign="top">

### 💰 Contador e métricas
- MRR, receita, despesas, resultado do mês, valores a receber
- Fluxo de caixa de 6 meses e horas gastas por cliente
- **Custo de IA** do mês, somado das sessões do Claude Code
- Demandas atrasadas e entregues no mês
- O botão **"Pedir análise ao gerente"** manda os números reais para o Rafa, que devolve margem, inadimplência e ações

</td>
</tr>
<tr>
<td valign="top">

### 📅 Calendário
- **Calendário de conteúdo** de cada cliente, ligado à demanda que o produz: dia, formato, tema, número e legenda de cada post
- Cada peça mostra a etapa (referência > composição > tunning > conferência > aprovado > Drive > postado), e o funcionário atualiza sozinho enquanto produz, pelo servidor MCP do Office
- **O tunning faz parte do design**: arte sem tunning não é aprovada, a não ser que uma pessoa decida que fica sem
- "3 de 8 prontas · 1 no tunning" no quadro e no calendário
- O dia mostra a miniatura de cada peça. Clicar abre o post num **modal grande**: a peça à esquerda (lâmina por lâmina no carrossel, vídeo com player) e os campos à direita, com **Peça no Drive**, **Pasta do mês no Drive** e copiar os links
- Mês inteiro com reuniões, gravações e entregas
- Os prazos das demandas aparecem no dia com ⏰
- A lista de próximos eventos fica sempre à vista

</td>
<td valign="top">

### 👥 Multi-escritório e multiusuário
- Crie **quantos escritórios quiser**, cada um com a própria pasta raiz e os próprios funcionários
- **Papéis**: dono; **ADM** (CEO e comercial), que também vê o financeiro; membro, que pede trabalho à IA; convidado, que só acompanha. Financeiro, mensalidades e métricas de dinheiro são só do dono e do ADM
- Convide a equipe com um **código**: quem estiver na mesma rede abre `http://SEU-IP:4747`; quem estiver em outro lugar entra pela VPN
- Presença em tempo real, e você vê os colegas andando pelo escritório

</td>
</tr>
</table>

### Produção de mídia na sessão GPT

**Importar arquivo local** na conversa aceita um arquivo escolhido no computador, inclusive o MP4 no temporário de outra sessão. O anexo recebe uma referência `importados` exclusiva da sessão. O GPT usa `copiar_para_local` para levá-lo ao temporário da demanda. A mesma ferramenta copia pastas inteiras do Drive e devolve o caminho local, a quantidade de arquivos e os bytes copiados. Em operações demoradas, peça execução em segundo plano e acompanhe o ID com `consultar_operacao` ou `cancelar_operacao` durante a execução.

**Exportar a capa** usa o `layout.html` gerado pela skill. Informe a pasta, o caminho relativo do HTML, o nome da saída com extensão PNG ou JPG e as dimensões finais em pixels. Fotos, fontes e marcas precisam estar nas pastas autorizadas da demanda. A ferramenta abre um Chrome ou Edge local com perfil temporário, grava a imagem e devolve uma miniatura. Para conferir um JPG revelado, use `prever_foto`.

**Renderizar o MP4** preserva o áudio original por padrão na ferramenta GPT. Se a timeline contém faixas de áudio separadas, escolha `keepAudio` explicitamente em cada clipe de vídeo. Use uma entrada em `audio` para cada arquivo de música, voz ou efeito que precise de revisão independente. Cada faixa aceita `ganhoDb` (−96 a +12 dB) ou `volume` linear. Um MP4 já mixado exige acesso às faixas originais para ajustar só a música. O resultado inclui as faixas de áudio, a duração, o pico e o loudness integrado medido em LUFS. Confira o aviso de saída muda antes de entregar.

Exemplo de timeline para preservar a fala do vídeo, reduzir a música em 6 dB e aplicar uma sobreposição centralizada com fade. Os caminhos de entrada são relativos ao JSON. Chame `renderizar_video` com a pasta da timeline, `timeline: "edicao.json"` e `saida: "final_v2.mp4"`.

```json
{
  "width": 1080, "height": 1920, "fps": 30,
  "video": [{ "id": "fala", "src": "voz-e-imagem.mp4", "out": 8, "keepAudio": true }],
  "audio": [{ "id": "musica", "src": "trilha.wav", "start": 0, "out": 8, "ganhoDb": -6, "fadeOut": 1 }],
  "overlays": [{ "id": "marca", "src": "marca.png", "start": 0, "end": 3, "x": 0.5, "y": 0.5, "width": 0.4, "fade": 0.3 }]
}
```

Antes de abrir o WhatsApp, `conferir_anexos` confere a leitura dos arquivos e soma seus tamanhos. A ponte do navegador e a conta do WhatsApp da máquina escolhida determinam se o envio pode prosseguir.

## 🎬 Engine de vídeo com timeline

<img src="docs/img/estudio-video.jpg" alt="Estúdio de vídeo: prévia vertical, inspetor de clipe e trilhas de vídeo, legendas, sobreposições e áudio" width="100%"/>

A engine do Office descreve uma edição inteira num **JSON**, e é esse JSON que liga humanos e IA:

- A **UI** edita a timeline: arrastar para cortar, mover legendas, trocar transições, ajustar a cor
- A **IA** escreve o mesmo JSON e manda renderizar pela CLI
- O **ffmpeg** renderiza tudo num único `filter_complex`, com progresso em tempo real

```jsonc
{
  "name": "reels-depoimento",
  "width": 1080, "height": 1920, "fps": 30,
  "video": [
    { "id": "a", "src": "../BRUTOS/take1.mp4", "in": 2.4, "out": 6.1, "keepAudio": true, "zoom": { "from": 1, "to": 1.12 } },
    { "id": "b", "src": "../BRUTOS/broll.mp4", "in": 0, "out": 3, "speed": 1.5, "transition": { "type": "flash", "duration": 0.3 } },
    { "id": "c", "src": "../BRUTOS/take2.mp4", "in": 1, "out": 4, "reverse": true, "transition": { "type": "whip-esquerda", "duration": 0.3 } }
  ],
  "audio":    [{ "id": "m", "src": "../MUSICAS/trilha.mp3", "volume": 0.3, "fadeIn": 0.5, "fadeOut": 1.5 }],
  "overlays": [{ "id": "logo", "src": "../../DOCUMENTOS/LOGOS/logo.png", "start": 8, "end": 10, "y": 0.85, "width": 0.35 }],
  "captions": { "style": "rezzu", "items": [{ "start": 0.2, "end": 1.6, "text": "Isso mudou meu negócio" }] },
  "output":   { "voiceOnly": true }
}
```

```bash
npx tsx packages/video-engine/src/cli.ts timeline.json saida.mp4             # render final
npx tsx packages/video-engine/src/cli.ts legendas timeline.json              # legendas com o Whisper
npx tsx packages/video-engine/src/cli.ts previa timeline.json previa.mp4     # prévia rápida em 540p
npx tsx packages/video-engine/src/cli.ts exportar timeline.json otio         # otio | fcp7 | mlt | srt
```

| Recurso | Detalhe |
|---|---|
| Transições estilo CapCut | `corte` `fade` `fadeblack` `flash` `blur` `zoom` `whip-esquerda` `whip-direita` `slide-cima` `slide-baixo` `circulo` `pixel` `radial` `dissolve` |
| Clipes | in/out, velocidade 0,1×–8× (com áudio acompanhando), reverse, zoom suave, brilho, contraste, saturação e gama |
| Legendas | `rezzu` (caixa alta com contorno), `classica`, `karaoke` (palavra acende) e `caixa` |
| Legendas automáticas | [whisper.cpp](https://github.com/ggml-org/whisper.cpp) com o modelo large-v3-turbo e o Silero VAD, **nesta máquina**: tempo por palavra, quebra em pausa e pontuação, direto na faixa de legendas (instale em **Ajustes → Ferramentas criativas**) |
| Prévia rápida | o mesmo render em 540p com encoder ultrarrápido, para conferir cortes e legendas antes do final |
| Exportar | [OpenTimelineIO](https://opentimeline.io) (Kdenlive, DaVinci), XML FCP7 (Premiere, DaVinci), MLT ([Shotcut](https://shotcut.org)) e SRT (CapCut): cortes, velocidade, transições como dissolve, trilhas e imagens |
| Ilha ao vivo | apps do FilmCraft, EffectCraft e SoundCraft abertos pelos funcionários aparecem em **Na ilha agora**, no estúdio, e na TV da ilha de vídeo, no mapa |
| Áudio | voz dos clipes no ponto exato, trilhas com fade, mixagem com limitador |
| Saída | MP4 H.264, opcionalmente também a versão **só voz**. **Nunca sobrescreve** (`_v1`, `_v2`...) e o `.timeline.json` fica ao lado |

## 🧠 Como um funcionário de IA trabalha

<img src="docs/img/sessoes-cliente.jpg" alt="Tela do cliente: lista de clientes, coluna de sessões com Nova sessão e a conversa da sessão escolhida com o funcionário de IA (nomes e conversa borrados)" width="100%"/>

<sub>Print real do app; nomes de clientes, da equipe e a conversa estão borrados.</sub>

```mermaid
sequenceDiagram
  participant Você
  participant Office
  participant Claude as Claude Code (headless)
  participant Pasta as Pasta do cliente
  Você->>Office: Nova sessão "Reels do depoimento" no cliente
  Office->>Claude: claude -p --output-format stream-json (cwd = pasta do cliente)
  Claude->>Pasta: lê CLAUDE.md (memória do cliente), skills, brutos e referências
  Claude-->>Office: ⌨️ ferramentas e mensagens em tempo real
  Claude-->>Office: "Escolhi estes 3 takes" + [[AGUARDANDO_APROVACAO]]
  Office-->>Você: ✋ o funcionário precisa de você
  Você->>Office: "Aprovado, pode seguir"
  Office->>Claude: --resume (mesma sessão)
  Claude->>Pasta: timeline.json → office-render → reels_v1.mp4
  Office-->>Você: ✅ demanda vai para "Aprovação"
```

Os perfis são **arquivos Markdown** em [`agents/`](agents/): `sessao.md` (o trabalho de cliente), `gerente.md` e
`prospeccao.md`, mais as regras que valem para todos em `_regras-da-casa.md`. Para um perfil novo, copie um arquivo,
escreva a persona e liste as skills e as ferramentas permitidas.

### ⚡ Contexto e custo

- **Só o necessário em cada sessão**: o funcionário roda com `--strict-mcp-config` e recebe apenas os servidores MCP do
  Office. Os que estão instalados na máquina ou na conta (Notion, Drive, engenharia reversa…) não entram, porque a lista de
  ferramentas deles pesava milhares de tokens e era reenviada a cada passo.
- **Ferramentas sob demanda**: servidores pesados ficam numa lista (`apps/server/src/agents/ondemand.ts`) e só ligam no
  pedido que os cita pelo nome, com a configuração do Claude Code da máquina. Hoje: o REA (engenharia reversa), com
  "usa o REA para analisar esse app".
- **Conversa cheia é resumida e segue**, como no terminal: ao passar de 200 mil tokens o Claude Code compacta e o trabalho
  continua. Você troca de sessão quando quiser.
- **Skills leves**: em toda sessão entra só o nome e a descrição de cada skill; o conteúdo carrega quando o pedido precisa.
  Skill de fora entra como texto, nunca com hook que rode a cada passo.

### 🧰 Ferramentas criativas (MCP)

Programas open source que os funcionários operam por MCP, sem interface ou **ao vivo**, com o app aberto na tela:

| Ferramenta | No lugar do | Para | O que faz | Ao vivo |
|---|---|---|---|---|
| [PhotoCraft](https://github.com/storytold/photocraft) | Photoshop | design | Imagens e PSD com camadas, máscaras, ajustes e exportação | ✅ |
| [VectorCraft](https://github.com/storytold/vectorcraft) | Illustrator | design | SVG, PDF e `.ai`: logos, ícones e layouts | ✅ |
| [LightCraft](https://github.com/storytold/lightcraft) | Lightroom | foto | Tratamento de foto sem tocar no original, presets, exportação em lote | ✅ |
| [DesignCraft](https://github.com/storytold/designcraft) | InDesign | design | Diagramação: carrosséis, materiais e PDF | ✅ |
| [FilmCraft](https://github.com/storytold/filmcraft) | Premiere | vídeo | Edição de vídeo: sequência, cortes, cor, mixagem, legendas e exportação | ✅ |
| [EffectCraft](https://github.com/storytold/effectcraft) | After Effects | vídeo | Motion graphics, títulos e legendas animadas | ✅ |
| [SoundCraft](https://github.com/storytold/soundcraft) | Pro Tools | vídeo | Áudio: limpar voz, mixar trilha, loudness | ✅ |
| [PdfCraft](https://github.com/storytold/pdfcraft) | Acrobat | documentos | Ler, anotar, juntar, dividir e preencher PDF | |
| [OfficeCLI](https://github.com/iOfficeAI/OfficeCLI) | Word, Excel e PowerPoint | documentos | Cria e edita DOCX, XLSX e PPTX | |

- Em **Ajustes → Ferramentas criativas** o dono do escritório vê o que está instalado e clica em **Instalar**: o Office baixa o
  release oficial do GitHub, **confere o SHA256 publicado** e guarda em `%LOCALAPPDATA%\Office\tools\<ferramenta>\<versão>`
  (outras plataformas: `~/.office/tools`, ou qualquer pasta no `PATH`; `OFFICE_TOOLS_DIR` muda o lugar).
- Cada tarefa sobe só os servidores do funcionário (`--mcp-config`), com leitura nas pastas do escritório e gravação **só
  na pasta raiz**. Nada é registrado na configuração global do Claude Code.
- No painel do funcionário dá para **ligar e desligar** cada ferramenta. No modelo `.md`, a lista fica em `mcp: [...]`.

#### 🔴 Modo ao vivo: a IA trabalha no app de verdade

Com **ao vivo** ligado (padrão: PhotoCraft e FilmCraft), a tarefa abre o app na tela do computador que roda o
Office, com um canal de controle local e um token novo por sessão, e o servidor MCP vira uma **ponte para a janela**. É o
diretor de arte e o estagiário: a IA edita, você assiste e pega o mouse quando quiser.

- **Espelho no Office**: o painel do funcionário mostra a tela do app, atualizada a cada segundo, com **Ampliar**,
  **Assumir** (traz a janela para a frente) e **Fechar app**. Quem está em outra máquina da rede assiste pelo espelho.
- **No mapa**: o monitor da mesa do funcionário e a TV da ilha de vídeo mostram a edição em andamento; clicar abre o painel.
- Quando a tarefa para, o app **continua aberto** com o arquivo, esperando a sua revisão. Responder no chat retoma na
  mesma janela.
- No máximo `OFFICE_LIVE_MAX` apps abertos ao mesmo tempo (padrão 2). Passou disso, a ferramenta roda sem janela.
- No modelo `.md`, a lista fica em `live: [...]`.

## 🖥️ App de Windows

O jeito mais completo de usar o Office é o **app de Windows**: o mesmo escritório, só que nativo.

- **Janela imersiva**, sem moldura de navegador, com **F11** para tela cheia
- Fica na **bandeja**, perto do relógio, pode **iniciar com o Windows** e abre com **Ctrl+Shift+O** de qualquer lugar
- **Notificações do Windows** quando um funcionário de IA precisa de você ou termina, e o ícone da bandeja fica laranja enquanto houver aprovação pendente
- **Seletor de pastas nativo** do Windows
- **Abrir e mostrar no Explorer** os vídeos renderizados e a pasta do escritório
- O servidor roda dentro do app: **a equipe continua entrando pelo navegador** em `http://SEU-IP:4747`
- Atualização automática pelos releases do GitHub

Baixe o `Office-Setup-x.y.z.exe` em [Releases](https://github.com/mucio-miranda/office/releases) ou gere o instalador você mesmo:

```bash
npm install
npm run desktop:dist     # gera apps/desktop/release/Office-Setup-<versão>.exe
npm run desktop          # ou abre o app em modo de desenvolvimento
```

## 🚀 Começando (versão web)

**Você precisa de:** [Node.js 22.13+](https://nodejs.org) · [ffmpeg](https://ffmpeg.org) no PATH (`winget install ffmpeg`) ·
[Claude Code](https://claude.com/claude-code) instalado e logado (`npm i -g @anthropic-ai/claude-code`).

```bash
git clone https://github.com/mucio-miranda/office.git
cd office
npm install
npm start            # compila a UI e sobe tudo em http://localhost:4747
```

Abra o navegador, **crie a primeira conta** (nome e senha) e **crie um escritório**, escolhendo (navegando, sem digitar)
a pasta onde ficam os seus clientes. Se essa pasta tiver um `CLAUDE.md` e `.claude/skills`, os funcionários já chegam
sabendo trabalhar do seu jeito.

A raiz é a pasta da agência (com o `CLAUDE.md` e os clientes), nunca a `.claude\skills`: o Office recusa essa escolha.
Se o material mora no **Google Drive para computador**, com atalhos no caminho antigo, o Office segue os atalhos e libera
sozinho a pasta do Drive e as pastas do `env` do `.claude/settings.json` (temporários, por exemplo), e já define a pasta do
Drive para as entregas.

**As skills são de cada escritório**, não do Office: ao criar o escritório você escolhe de onde elas vêm (a pasta
`.claude/skills` que já existe, outra pasta para importar ou nenhuma) e, se quiser, o endereço de um repositório git
**seu** para guardar uma cópia. O histórico local fica sempre ligado, para toda mudança poder ser desfeita. Tudo isso
também se ajusta depois, em **Ajustes > Skills do escritório**.

**Esqueceu o nome ou a senha?** No computador que roda o Office, a tela de entrada lista as contas que existem; clique na
sua e use **Esqueci a senha**, que ali troca sem código.

Para desenvolver: `npm run dev` (UI com hot reload em `:5173`).

<details>
<summary><b>⌨️ Atalhos</b></summary>

| Tecla | Ação |
|---|---|
| `W A S D` / setas | andar (Shift corre) |
| clique no chão | ir até lá, desviando dos obstáculos |
| botão direito (ou `Espaço`) + arrastar | **modo drone**: sobrevoa o escritório sem mover o personagem (o botão do meio do mouse também arrasta) |
| dois dedos no touchpad | move a câmera para os lados e para cima/baixo, como no Figma (o personagem fica parado) |
| `N` / `L` | abre a Mesa de trabalho / os Moodboards |
| pinça no touchpad / roda do mouse | zoom (`Shift` + roda move para os lados) |
| `X` | modo Decorar |
| `Esc` | volta a câmera para você (ou fecha o painel) |
| `M` | ir para a sua mesa (sem mesa, leva até uma livre) |
| `E` | interagir com o que está perto |
| `1`–`7` | teletransportar para uma sala |
| `K` `B` `C` `F` `V` `G` `H` | clientes · tasks · calendário · financeiro · vídeo · equipe · atividade |
| `Ctrl+K` | busca rápida |
| `T` / `Enter` | conversar |
| `[` `]` | girar a câmera |
| roda do mouse | zoom |
| `Esc` | fechar painel |

</details>

<details>
<summary><b>⚙️ Configuração (variáveis de ambiente)</b></summary>

| Variável | Padrão | Para quê |
|---|---|---|
| `PORT` | `4747` | porta do servidor |
| `HOST` | `0.0.0.0` | use `127.0.0.1` para só esta máquina |
| `OFFICE_DATA` | `./data` | onde fica o banco |
| `OFFICE_MAX_JOBS` | `4` | quantas tarefas dos funcionários de IA rodam ao mesmo tempo |
| `OFFICE_LIVE_MAX` | `2` | quantos apps criativos ficam abertos ao vivo ao mesmo tempo |
| `CLAUDE_BIN` | autodetectado | caminho do executável do Claude Code |
| `FFMPEG_BIN` / `FFPROBE_BIN` | `ffmpeg` / `ffprobe` | caminhos do ffmpeg |

</details>

<details>
<summary><b>🔒 Segurança</b></summary>

- Os funcionários rodam com `--permission-mode acceptEdits` e uma lista de ferramentas por funcionário.
- **Sempre negados**: `rm`, `del`, `rmdir`, `mv`, `move`, `ren`, `Remove-Item`, `Move-Item`, `Rename-Item`, `git push`,
  lixeira e compartilhamento do Google Drive e exclusão no Notion. Editar as skills da pasta raiz também é negado: o funcionário usa, não altera, e sugere melhorias num bloco `Aprendizados:` no resumo.
- Uma pasta extra que sumiu, como um HD desconectado, não impede a tarefa de começar: fica de fora, com um aviso no chat.
- O navegador de arquivos e o servidor de mídia só enxergam a pasta raiz do escritório e as pastas extras que você liberou.
- Renders nunca sobrescrevem arquivos.
- Conta nova só com o **código de convite** (no computador do Office, também por **Criar conta nova**; um nome digitado errado não cria conta), e toda conta tem senha de pelo menos 8 caracteres. Tentativas erradas bloqueiam
  por 15 minutos, as sessões valem 30 dias e o banco guarda só o hash delas.
- Só o dono mexe em pastas, permissões dos funcionários, convite, backup e contas. **Todo membro pode pedir tarefas aos
  funcionários de IA, que rodam no computador do escritório: convide só quem é de confiança.**
- **Não exponha a porta na internet**, nem com túnel público ou proxy aberto. Para quem está em outro lugar, use a VPN privada
  ou o Cloudflare Tunnel com o Access na frente (veja abaixo). Pelo túnel, o Office reconhece o acesso como de fora (pelos
  cabeçalhos do Cloudflare, que ninguém de fora tira), exige o login do Access, recusa endereço não configurado e marca o cookie como `Secure`.

</details>

<details>
<summary><b>Acesso de fora</b></summary>

O Office roda no computador do escritório, que precisa estar ligado e com o Office aberto. Para colegas em outros lugares,
recomendamos o [NetBird](https://netbird.io), uma VPN open source com plano gratuito para equipes pequenas:

1. Crie uma conta no NetBird e instale o programa no computador do escritório.
2. Convide cada colega para a mesma rede; cada um instala o NetBird no próprio computador.
3. Em **Ajustes**, o Office mostra o endereço `http://100.x.x.x:4747`. O colega abre esse endereço no navegador e entra com
   o código de convite. O tráfego vai criptografado pela VPN.

Se o endereço não abrir, confira se o Firewall do Windows libera o Office na rede da VPN.

**Sem instalar nada nos colegas: Cloudflare Tunnel + Access.** Um endereço como `https://office.suaagencia.com`, com login
Google na frente, e o Office continua no computador do escritório (nenhuma porta aberta no roteador):

1. Domínio no Cloudflare (plano grátis). Pode ser um domínio só para isso, para não mexer no DNS do site.
2. Zero Trust > Access > Applications: aplicação *self-hosted* para `office.suaagencia.com`, com política que libera só os
   e-mails da equipe e login Google.
3. No computador do escritório: `winget install Cloudflare.cloudflared`, `cloudflared tunnel login`,
   `cloudflared tunnel create office`, `cloudflared tunnel route dns office office.suaagencia.com` e um `config.yml` com
   `ingress: [{hostname: office.suaagencia.com, service: http://localhost:4747}, {service: http_status:404}]`.
   Para rodar sempre: `cloudflared service install`.
4. Crie `acesso-externo.json` na pasta de dados do Office (menu **Abrir pasta de dados**):
   `{ "hosts": ["office.suaagencia.com"], "exigirAccess": true }`. Vale em segundos, sem reiniciar.

O endereço aparece em **Ajustes**, e cada pessoa ainda entra com o convite e a própria senha do Office.

</details>

<details>
<summary><b>Backup e restauração</b></summary>

O Office copia o banco uma vez por dia enquanto está aberto e guarda os 14 últimos em `dados\backups`. Em **Ajustes > Backup
do banco** você vê o último, faz um na hora e pode escolher uma pasta para a segunda cópia, com um arquivo por dia da semana.
O backup cobre demandas, clientes, financeiro e contas, não os arquivos dos clientes. Ele traz dados financeiros: escolha uma
pasta só sua, não uma compartilhada.

Para restaurar: saia do Office pela bandeja, guarde `office.db`, `office.db-wal` e `office.db-shm` em outro lugar (no Windows,
em `%APPDATA%\Office\data`), copie o backup escolhido para essa pasta com o nome `office.db` e abra o Office de novo.

</details>

## 🏗️ Arquitetura

```
apps/server            Fastify + WebSocket + SQLite (node:sqlite) + runtime dos agentes
                       (fila, servidor MCP `office` e gancho que dá a vez do Chrome)
apps/web               React 19 + three.js (react-three-fiber) + zustand
apps/desktop           app de Windows (Electron) com o servidor dentro
packages/shared        tipos e protocolo em tempo real
packages/video-engine  timeline JSON → ffmpeg (biblioteca + CLI)
agents/                funcionários de IA em Markdown
```

Detalhes em [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). A pesquisa de mercado (Gather, SoWork, Pixel Agents,
AI Town, OpenCut...) está em [`docs/RESEARCH.md`](docs/RESEARCH.md).

## 🗺️ Roadmap

- [x] Escritório 3D, multi-escritório, presença na LAN
- [x] Login seguro, acesso de fora por VPN privada ou Cloudflare Tunnel com login Google, e backup diário do banco
- [x] Processos da casa na pasta do cliente, sessão contínua por peça e mesa de trabalho
- [x] Trabalho em andamento no HD com as peças na mesa, e skills protegidas contra edição pelos funcionários
- [x] Moodboards por nicho e por cliente, no painel e no estúdio de design
- [x] Salas e funcionários novos, avatares personalizados, paredes removíveis e de vidro, pisos modernos
- [x] Demandas, calendário, financeiro e métricas
- [x] Funcionários de IA com Claude Code e aprovação
- [x] Engine de vídeo com timeline
- [x] Visual minimalista (estilo Paperclip) e seletor de pastas navegável
- [x] App de Windows, modo drone, "Ir até" e mini-mapa ao vivo
- [x] Mesa própria por pessoa
- [x] Tour guiado no primeiro acesso
- [x] Funcionários usando PhotoCraft, VectorCraft, FilmCraft e OfficeCLI via MCP
- [x] Suíte Craft completa e modo ao vivo (a IA opera o app aberto, a equipe assiste e assume)
- [x] Ilha de edição ao vivo, legendas com Whisper, prévia rápida e exportação para OTIO, Premiere, Shotcut e SRT
- [x] Mundo em pixel art isométrica
- [x] Modo Decorar com catálogo de móveis, salvo para o escritório todo
- [x] Visual detalhado em pixel art 1:1 (contorno na cor do material, assoalho e lambri de 32 px por metro, folhagem arredondada) e pisos por sala
- [x] Cliente novo com briefing, esteira de demandas entre funcionários e aprovação configurável
- [x] Mesa do diretor de arte (versões e ajustes marcados na imagem) e agendamento da publicação com pacote e calendário
- [x] Arquivo dos clientes no mapa: um armário por cliente na redação, com prévia dos documentos
- [x] Envio do trabalho aprovado para o Drive, com um botão e a pasta escolhida
- [ ] Publicação automática com Postiz
- [ ] Sons do mundo, editor de planta e vários andares
- [ ] Voz e vídeo por proximidade
- [ ] Google Calendar, Notion e Trello
- [x] Papéis com financeiro só do ADM, demanda pelo mapa, sessões do terminal no Office, calendário de conteúdo preenchido pelo agente e skills alteradas só pela Mesa
- [x] Servidor MCP do Office (calendário de conteúdo)
- [x] Paredes em pedaços de meio metro: desenhar e apagar arrastando pelo chão, pintar por trecho
- [ ] Salas com tamanho ajustável (arrastar a divisa) e juntar salas
- [x] Paredes: 12 acabamentos com textura (reboco, tijolinho, concreto, azulejo, ripado, verde, terracota, vidro, fumê...), padrão do escritório e padrão próprio para as divisórias entre salas (ex.: tudo em vidro), em Decorar > Paredes ou Ctrl+K
- [x] Temas da interface: claro, escuro, ultradark (preto puro) e vidro (glassmorphism); o mundo fica só em pixel art, à espera de novas skins
- [x] Moodboards editáveis: buscar, adicionar (arquivo, link ou arrastando), remover para `_apagados` (fora do alcance das skills) e pedir novas ao agente; tipografia própria por nicho
- [x] Skills de cada escritório no setup inicial (importação, histórico local e repositório próprio) e entrada sem ficar preso
- [x] Escritório aberto, squads, tela do cliente com abas e barras recolhíveis
- [x] Aprovar e entregar na Mesa (pasta do mês com nome padrão e link do Drive) e gestão do mês do squad
- [x] Calendário com a peça à vista e os links do Drive; mensagens que se juntam em vez de interromper
- [x] Vários clientes em paralelo, com o Chrome dado a um cliente por vez
- [x] Funcionário = sessão de um cliente ou projeto (nomes, titular, ajudante com permissão, virada de mês), Equipe com humanos e IA e conversa direta entre pessoas
- [x] Página Posts para a social media (semana, mês, agendar, postado em POSTADOS e conferência no Instagram)
- [ ] Ponte do terminal para o Office (o trabalho feito no Claude Code aparece no calendário)
- [ ] Cards de opções, conferência automática e PDF de legendas por demanda
- [ ] Office como SaaS: servidor na nuvem, banco central, Drive pela API e o PC da agência como trabalhador

Lista completa em [`docs/ROADMAP.md`](docs/ROADMAP.md).

## 🤝 Contribua

O Office nasceu numa agência de marketing para resolver um problema real:
coordenar pessoas e IA no mesmo fluxo. Ele é **open source** para evoluir com quem tem o mesmo problema.

Funcionários novos, móveis, transições, integrações, traduções: tudo é bem-vindo. Comece pelo [`CONTRIBUTING.md`](CONTRIBUTING.md).

## 🙏 Inspirações

[Gather](https://gather.town) e [SoWork](https://sowork.com) pela experiência de escritório virtual ·
[Paperclip](https://github.com/paperclipai/paperclip) pela estética e pela tela de entrada ·
[Pixel Agents](https://github.com/pablodelucca/pixel-agents) e [Claude-Office](https://github.com/W17ant/Claude-Office)
pela ideia de dar corpo aos agentes do Claude Code · [AI Town](https://github.com/a16z-infra/ai-town) pelo mundo
compartilhado entre agentes · [OpenCut](https://github.com/OpenCut-app/OpenCut), Motion Canvas e Revideo pela edição de vídeo programável.

## 📄 Licença

[MIT](LICENSE). Use, modifique, venda, só mantenha o aviso de copyright.

<div align="center"><br/><sub>Feito com ☕, ffmpeg e Claude no Brasil 🇧🇷</sub></div>
