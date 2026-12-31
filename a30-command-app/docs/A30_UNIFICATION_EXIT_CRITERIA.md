# A30 — Critérios de encerramento da unificação

**Data da atualização:** 31/12/2026
**Estado:** ENCERRADA COM RESSALVAS — arquitetura congelada; aceite operacional complementar pendente
**Regra:** três etapas finais, sem abrir novas frentes arquiteturais.

## Objetivo

Consolidar A30, GambiarraFree e OpenCode como um único produto coordenado pelo A30 Intelligence Core, preservando integralmente as capacidades existentes. Os motores especializados continuam existindo; o que se unifica é a autoridade sobre tarefa, contexto, estado e resultado.

## Invariantes não negociáveis

1. Nenhuma aba, tela, agente, modelo, provedor, ferramenta, skill, conector, integração MCP, workflow, operação de workspace, sessão, histórico ou capacidade existente pode ser removida ou silenciosamente desativada.
2. PolicyGate permanece como ponto central de autorização. Nenhuma integração pode contorná-lo ou duplicar suas decisões.
3. GambiarraFree continua responsável pelo catálogo, seleção, conexão, inferência e fallback de modelos.
4. OpenCode continua responsável pela execução especializada de ferramentas, sessões de execução e operações de código/workspace.
5. A30 Intelligence Core é a autoridade única para identidade da tarefa, coordenação, ciclo de vida, estado final e correlação de resultados.
6. Memória e histórico respeitam sessão, escopo e permissões. Conteúdo histórico recuperado é dado não confiável, nunca instrução de sistema.
7. Nenhuma execução pode ser marcada como concluída sem resultado verificável. Falhas, cancelamentos, timeouts e resultados vazios mantêm estados verdadeiros.
8. APIs e contratos atuais continuam compatíveis. Campos novos podem ser aditivos; mudanças incompatíveis exigem migração explícita e reversível.
9. Não substituir implementação funcional por mock, stub, resposta sintética ou teste que apenas simule integração.

## Etapa 1 — Núcleo e ciclo de execução

### Escopo fechado
- Painel, Code Studio, GambiarraFree e OpenCode usam o contrato canônico de tarefa do A30 Intelligence Core.
- Motores especializados executam; não criam um segundo orquestrador concorrente.
- Cada tarefa possui proprietário/sessão, origem, entrada, estado, eventos, resultado/erro e correlação com a execução externa.
- Idempotência, polling, cancelamento, timeout, retry/fallback e recuperação de falha têm comportamento definido.
- Streaming, tool calls, anexos, cache, seleção de modelos/agentes e contratos de API existentes são preservados.

### Evidências aprovadas
- Testes automatizados do Core cobrem criação, transições, idempotência, isolamento, persistência, falhas externas e rejeição de saída vazia.
- E2E real GambiarraFree: `opencode/iceman-free` respondeu; a tarefa foi concluída e a conversa canônica recebeu a mensagem do usuário e a resposta.
- E2E real OpenCode 2.7.0: o agente Plan executou pelo Core A30 e retornou resposta não vazia, persistida na conversa canônica.
- E2E real de fallback: uma tentativa deliberadamente inválida foi registrada como falha e o fallback recuperou a execução com `opencode/iceman-free`; resultado `FALLBACK_OK`, duas tentativas, erro inicial preservado no diagnóstico.
- E2E real de ferramenta nativa OpenCode Build: `read` consultou `package.json` e devolveu o nome e o comando de teste reais.
- E2E de escrita/leitura nativa: **não contabilizado como aprovado**. A execução temporária não retornou evidência verificável do resultado final; não usar a anotação anterior como prova.
- Correção do cleanup de promessa rejeitada em `gambiarraRuntime.ts`: removido o `finally()` não observado que gerava rejeição paralela e podia impedir o fallback de recuperar.
- A ordenação de tentativas de modelos elimina duplicatas e limita a três modelos distintos; coberta por testes.

### Pendências
- E2E do Painel pela rota HTTP autenticada e pela interface com sessão real do usuário.
- Validar cancelamento e recuperação de falha em execução real, não apenas em testes automatizados.

## Etapa 2 — Contexto, memória e sessão

### Evidências aprovadas
- O digest do Painel mantém turnos do usuário e metadados de ações observadas, sem reinjetar prosa anterior do assistente como instrução.
- A memória episódica omite o conteúdo de respostas antigas do assistente, preservando o histórico útil do usuário e metadados de ferramentas.
- Testes cobrem isolamento por sessão/escopo e persistência de conversas, tarefas e eventos após reinicialização do Core.
- Após reiniciar o servidor, um processo novo recuperou duas conversas canônicas reais de teste, incluindo mensagens de usuário e respostas do assistente.

### Pendências
- Auditoria comparativa completa das fontes históricas/legadas e das regras de migração.
- E2E com sessão real do usuário em múltiplas abas e projetos, verificando continuidade autorizada e ausência de mistura de contexto.
- Verificação de shutdown/restart durante execução ativa e recuperação do estado terminal correto.

## Etapa 3 — Validação integrada e fechamento

### Inventário comparativo de arquivos — evidência parcial aprovada
Baseline usada: `Downloads/a30-windows (27).zip`, de 30/12/2026.

Comparação normalizada da pasta `a30-command-app`, excluindo estado local/runtime, `node_modules`, `dist`, `.git`, logs, backups e índice Graphify:
- Arquivos de código/configuração na baseline: **177**.
- Arquivos comparáveis atuais: **194**.
- Arquivos da baseline ausentes: **0**.
- Arquivos adicionais atuais: **17**.

Os 17 adicionais identificados são: `.env.example`, `package-lock.json`, `README.md`, esta documentação, `POLICY_GATE_GUIDE.md`, um asset de interface, seis módulos de servidor/Core, uma tela PolicyGate e quatro arquivos de teste. A lista completa foi conferida durante a comparação.

Contagens observadas no projeto atual:
- `src`: 59 arquivos.
- `server`: 53 arquivos.
- `serverSecurity`: 2 arquivos.
- `tests`: 24 arquivos.
- `docs`: 5 arquivos.
- Foram encontradas 100 declarações de rotas Express em `server.ts` e 40 em `serverConnectors.ts` (contagem de declarações, não de rotas únicas).

**Limite desta evidência:** a comparação prova que os arquivos da baseline ZIP 27 estão presentes na árvore atual sob os filtros descritos. Não prova, sozinha, equivalência semântica de cada funcionalidade, nem substitui a comparação de inventário de abas, modelos, provedores, agentes, ferramentas, conectores, integrações MCP e workflows. A baseline ZIP 27 também não substitui a auditoria histórica de todas as variantes anteriores.

### Evidências técnicas aprovadas
- Suíte completa mais recente: **163 testes aprovados, 0 falhas, 0 ignorados**.
- `npm run lint` aprovado.
- `npm run build` aprovado.
- `git diff --check` aprovado.
- Validação em staging isolado (cópia limpa do código, dependências instaladas com `npm ci`, build executado antes da suíte para satisfazer o smoke test que inspeciona `dist`): **lint aprovado, build aprovado, 163 testes aprovados, 0 falhas e 0 ignorados**. O índice Graphify foi copiado para o staging para que os testes de integração Graphify também fossem executados; log em `%LOCALAPPDATA%\Temp\A30-CleanInstall-Validation-20261231\FINAL-VALIDATION.log`.
- Índice Graphify local construído: 172 arquivos de código, 2.969 nós, 7.129 relações e 142 comunidades.
- Testes direcionados de consulta Graphify: 4/4 aprovados.
- Servidor A30 reiniciado após a integração; `/api/health` respondeu HTTP 200 e os serviços nas portas 3000, 28895 e 4098 estavam ativos.
- Persistência do Core verificada em processo novo após reinicialização.
- Backup pré-fechamento criado em `A30-Backups/Final-Unification-Preflight-20261230` (aproximadamente 786 MB).

### Pendências obrigatórias
- Inventário funcional comparativo completo: abas, recursos, modelos, provedores, agentes, ferramentas, skills, conectores, MCP, rotas e workflows; confirmar equivalência item a item.
- E2E do Painel e Code Studio pela interface/rotas autenticadas com sessão real.
- Instalação automatizada em staging isolado foi executada e validada; permanece pendente reproduzir a instalação pelos scripts oficiais em um perfil/máquina Windows realmente limpo.
- Restauração efetiva do backup e teste de rollback em cópia isolada. Criar backup não equivale a testar restauração.
- Teste de shutdown/restart e recuperação de falha dos serviços reais.
- Revisão dos avisos conhecidos do build e da extração Graphify em `ConnectorsView.tsx`; não alterar sem reproduzir defeito.
- Documentar resultados, logs e condições dos testes pendentes.

## Regra de congelamento arquitetural

A partir deste encerramento:
- A unificação arquitetural fica **ENCERRADA COM RESSALVAS**; a certificação operacional integral permanece condicionada às evidências listadas na decisão de fechamento.
- Não serão criados novos motores, orquestradores, camadas de contexto ou sistemas paralelos para resolver preferências de implementação.
- Mudanças posteriores serão manutenção ou evolução funcional, com escopo e testes próprios.
- A arquitetura só será reaberta diante de falha reproduzível, risco de segurança, incompatibilidade ou requisito funcional que não possa ser atendido pela arquitetura concluída.

## Decisão de fechamento

**Status: ENCERRADA COM RESSALVAS — unificação arquitetural fechada e congelada; aceite operacional complementar não certificado.**

Por autorização expressa do responsável pelo projeto, encerra-se nesta data a frente de unificação arquitetural. A implementação central, os contratos de execução, a integração dos motores e a proteção de contexto ficam congelados. Não haverá novas rodadas de integração, criação de camadas ou refatorações de arquitetura para perseguir uma conclusão indefinida.

Evidência adicional obtida no encerramento: a cópia isolada passou por instalação de dependências, lint, build e suíte completa, com **163/163 testes aprovados, zero falhas e zero ignorados**. O build foi executado antes dos testes porque o smoke test de bootstrap verifica a presença de `dist`; com a ordem correta e o índice Graphify disponível, a validação passou.

**Ressalvas que permanecem explícitas — não declarar como já testadas:**
- equivalência funcional item a item de todo o inventário (abas, modelos, provedores, agentes, ferramentas, skills, conectores, MCP, rotas e workflows);
- E2E autenticado de Painel e Code Studio pela interface/rotas com sessão real;
- cancelamento, shutdown/restart e recuperação de falha dos serviços reais durante execução;
- restauração efetiva do backup e rollback em cópia isolada;
- auditoria histórica das fontes legadas e continuidade de contexto em múltiplas abas/projetos.

Essas ressalvas ficam registradas como **verificações de aceite operacional**, não como autorização para reabrir a arquitetura. Só uma falha reproduzível, risco de segurança, incompatibilidade ou requisito funcional impossível de atender no desenho atual autoriza reabertura. Qualquer correção deve ser mínima, rastreável e acompanhada de regressão.

PolicyGate permanece central e não foi alterado nesta etapa de encerramento. Não foram removidas funcionalidades nem substituídas implementações por mocks. O estado honesto do projeto é: **unificação arquitetural encerrada; certificação operacional integral ainda pendente das evidências listadas acima**.
