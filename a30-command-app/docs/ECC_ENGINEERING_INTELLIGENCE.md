# A30 ECC-inspired Engineering Intelligence

A30-native selective adaptation of ideas from [Everything Claude Code (ECC)](https://github.com/affaan-m/ECC).

## Integrated capabilities

- **Agent security audit** — read-only static checks over a bounded list of A30 MCP/configuration and agent source files. Detects invalid JSON, likely hard-coded credentials (without printing values), non-TLS MCP endpoints, broad permissions, executable hook indicators, and whether expected PolicyGate/MCP read-only boundaries are present.
- **Agent evaluation** — deterministic heuristic score based on task completion, tests, policy compliance, evidence and known regressions. It is a quality signal, not an authorization decision.
- **Continuous-learning proposals** — validates and formats candidate instincts/skills from explicit evidence. Proposals are not persisted or activated.
- **Research-first guidance** — A30 uses Graphify for architecture/impact and Superpowers for engineering stages; ECC adds quality/evaluation and security-surface practices.

## MCP tools

- `a30_ecc_status`
- `a30_ecc_security_audit`
- `a30_ecc_evaluate_agent`
- `a30_ecc_learning_proposal`

All four are registered in the local MCP engine. The internal deterministic router only exposes these through its read-only allowlist. The audit reads only enumerated files and makes no changes.

## Explicit boundaries

- This is **not** a full ECC installation, upstream AgentShield binary, or full AgentShield parity.
- No ECC install scripts, third-party hooks, shell hooks, remote agents or new runtime packages are installed or executed.
- The scanner does not claim to cover every A30 runtime execution path, external connector or host action. Runtime authorization remains the responsibility of the existing PolicyGate and human approval system.
- Findings are static indicators and require human review; false positives/negatives are possible.
- Learning proposals never mutate memory, skills or agent instructions automatically.
- No commit, push, deployment or service restart is performed by this integration.

## Validation

Run from the A30 app directory:

```powershell
npm run lint
npm test
npm run build
```
