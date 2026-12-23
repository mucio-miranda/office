# Funcionários de IA (modelos)

Cada arquivo `.md` aqui é um **modelo de funcionário**. Quando você cria um escritório, o Office copia estes
modelos para o banco do escritório, e cada um vira um avatar sentado na sua sala.

- Quem é dono do escritório pode criar mais funcionários em Ajustes.
- **A função é só um rótulo do tipo de trabalho.** Todos têm as mesmas permissões e todas as skills, somadas a partir dos modelos, e o trabalho de um cliente segue numa conversa só, seja quem for o funcionário. Só a aprovação pela IA roda à parte, sem poder alterar nada.
- O **frontmatter** define nome, cargo, sala, cor, skills, ferramentas e permissões (`allowedTools`).
- `mcp` lista as **ferramentas criativas** do funcionário (`photocraft`, `vectorcraft`, `lightcraft`, `designcraft`,
  `filmcraft`, `effectcraft`, `soundcraft`, `pdfcraft`, `officecli`): quando estão instaladas, cada tarefa sobe esses
  servidores MCP com as pastas do escritório.
- `live` lista as que ele usa **ao vivo**: o app abre na tela da máquina do servidor, a IA opera a janela pela ponte MCP
  e a equipe assiste pelo espelho no Office (e pode pegar o mouse). A equipe liga e desliga isso no painel do funcionário.
- O **corpo** é a persona: o jeito de trabalhar, que entra como prompt de sistema do Claude Code.
- Os funcionários rodam com `claude -p` (headless) **dentro da pasta do cliente**, quando ela existe, como quem abre o
  Claude Code lá: vale a memória dessa pasta e, das pastas acima, o `CLAUDE.md` e as skills de `.claude/skills`. Sem
  cliente, rodam na pasta raiz do escritório. Eles usam as skills, mas não as alteram.

Placeholders disponíveis no corpo: `{{OFFICE_NAME}}`, `{{OFFICE_ROOT}}`, `{{OFFICE_RENDER}}` (comando da engine
de vídeo), `{{APPROVAL_MARKER}}`, `{{TODAY}}`.

Para criar um funcionário novo, copie um arquivo, troque o `slug` e mande um PR.
