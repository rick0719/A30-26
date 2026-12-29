# A30 Engineering Methodology (Superpowers adaptation)

## Purpose

A30 now exposes an A30-native, read-only engineering playbook layer adapted from
[obra/superpowers](https://github.com/obra/superpowers), an agentic skills framework
and software-development methodology. The upstream project is MIT-licensed; this
integration is an adaptation of its workflow concepts, not a vendored copy of its
runtime or assistant-specific installer.

Upstream attribution: obra/superpowers — https://github.com/obra/superpowers

## Integration model

- `server/modules/superpowersMethodology.ts` contains deterministic playbooks.
- `server/modules/mcpEngine.ts` registers the playbooks as local MCP tools.
- `server/modules/superAgentBrain.ts` tells the main agent when to consult them.
- Existing A30 tools remain responsible for file access, patching, sandboxing,
  testing, Graphify queries, and execution.
- This layer is advisory and read-only: it does not edit files, run shell commands,
  create Git branches/worktrees, approve actions, commit, push, or deploy.

## MCP tools

| Tool | Purpose |
| --- | --- |
| `a30_superpowers_status` | Lists methodology stages and guardrails. |
| `a30_superpowers_playbook` | Returns the detailed playbook for a stage. |
| `a30_superpowers_plan_template` | Creates a structured, non-executing implementation plan. |

Call them through the existing `chamar_mcp` brain tool.

## Stages

1. `brainstorming` — problem framing, acceptance criteria, alternatives.
2. `planning` — repository inspection, Graphify impact, task breakdown and rollback.
3. `worktree` — isolate changes; use a Git worktree only when a Git repository exists.
4. `tdd` — failing regression test, minimal fix, focused test, refactor.
5. `debugging` — reproduce, gather evidence, test hypotheses, fix root cause.
6. `verification` — targeted tests, typecheck/lint, full suite, build and smoke tests.
7. `code_review` — inspect complete diff, security, contracts, dependencies and risks.
8. `finishing` — report evidence, limitations, changed files and approval-gated next steps.

## Recommended A30 engineering sequence

For a non-trivial code task:

1. Brainstorm and agree on expected behavior.
2. Inspect the existing implementation and tests.
3. Query Graphify for architecture and impact (read-only).
4. Produce a small implementation plan and identify rollback.
5. Isolate the change. Preserve pre-existing modifications.
6. Add/adjust regression tests before implementation where practical.
7. Implement in small steps using existing A30 code and sandbox facilities.
8. Run verification and inspect the complete diff.
9. Report only observed results and obtain approval for commit/deploy/external actions.

## Security boundary

Playbooks are not authorization. They do not bypass PolicyGate, session scope,
sandbox controls, or human approval. Read-only methodology tools cannot authorize
or execute mutations. The presence of a PolicyGate module is not proof that every
legacy execution path is guarded; enforcement coverage must be audited separately
before claiming platform-wide protection.

## Validation

The module has automated tests for stage enumeration, input validation, defensive
copies, plan boundaries, and MCP registration/callability. The project test suite
and production build must still be run after changes to verify the deployed app.
