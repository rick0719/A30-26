# A30 PolicyGate — guia de edição

O painel de regras operacionais fica em serverSecurity/policyGate.ts, no objeto POLICY_GATE_CONFIG.

## Efeitos
- allow: a operação pode prosseguir sem uma pergunta extra.
- ask: o OpenCode/A30 solicita confirmação conforme o mecanismo de permissões.
- deny: a ferramenta não fica disponível.

## Campos editáveis
| Campo | O que controla |
|---|---|
| profileName | Nome do perfil |
| defaultToolEffect | Efeito padrão das ferramentas comuns |
| defaultAllowedActions | Ferramentas padrão de leitura, edição, terminal, pesquisa e MCP |
| askFor.externalDirectory | Confirmação para sair do workspace |
| askFor.environmentSecrets | Confirmação ao ler arquivos .env |
| askFor.destructiveShellCommands | Confirmação para comandos de alto impacto no sistema/disco |
| askFor.forceGitOperations | Confirmação para operações Git destrutivas |
| askFor.highImpactTools | Aprovação humana para ferramentas de alto risco |
| deniedTools | Ferramentas indisponíveis |
| destructiveShellPatterns | Padrões de comandos que pedem confirmação |
| forceGitPatterns | Padrões Git que pedem confirmação |
| prohibitedOperationPatterns | Operações que o classificador não autoriza |
| highRiskTools / mediumRiskTools | Classificação de impacto das ferramentas A30 |
| sandboxBlockedPatterns / sandboxWarningPatterns | Auditoria estática antes do sandbox |
| mcpReadOnlyTools | Ferramentas disponíveis ao roteador interno somente-leitura |
| mcpAllowedProtocols | Protocolos aceitos para endpoints MCP |
| mcpBlockedHosts / mcpBlockedHostPatterns | Destinos locais/privados/metadata não acessíveis pelo cliente MCP |
| approvalTimeoutMs / maxPendingApprovals | Prazo e limite da fila de aprovações |

## Módulos que consultam o PolicyGate
- Gambiarra/OpenCode: permissões da sessão e classificação do prompt completo.
- Agentes A30: escopo, risco, autorização e fila de aprovações.
- Sandbox: padrões de bloqueio e avisos.
- MCP: catálogo somente-leitura, classificação de chamadas e validação de endpoints externos.
- Rotas OpenCode/Gambiarra: avaliação do prompt antes de encaminhar ao runtime.

## Limites de infraestrutura
Autenticação de sessão, origem loopback e confinamento físico do caminho do workspace continuam nos módulos de transporte/arquivo. São invariantes de isolamento, não permissões de ferramentas. Aprovações configuradas em workflows continuam no Workflow Engine, pois fazem parte da lógica do fluxo.
