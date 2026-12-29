# GambiarraFree + A30 Fusion — technical status

## Working base

- A30 source base: `a30-windows (26).zip`
- GambiarraFree package: version `6.0.0`
- Fusion workspace: `Documents\A30-GambiarraFusion\`
- Application: `A30-26\a30-command-app\`

The original GambiarraFree executable is distributed as a compiled binary. The supplied package does not include the GambiarraFree application source code. The fusion therefore integrates its supported local runtime through the Gambiarra CLI/API instead of modifying or reverse-engineering the executable.

## Implemented in this phase

1. Gambiarra runtime adapter in `server/modules/gambiarraRuntime.ts`.
   - Detects the installed `opencode-cli.exe` or an explicit `GAMBIARRA_CLI_PATH`.
   - Reads Gambiarra version, models, agents, skills, integrations and MCP status through its local API.
   - Creates and reuses a Gambiarra session linked to the authenticated A30 session.
   - Checks every prompt with the A30 `PolicyGate` before forwarding it.
   - Uses argument-array process execution; it does not invoke a shell or pass an auto-approval flag.

2. Authenticated A30 API routes:
   - `GET /api/gambiarra/status`
   - `GET /api/gambiarra/models`
   - `POST /api/gambiarra/prompt`

3. Gambiarra panel (initially placed in Connector Center; now moved to A30 Code Studio):
   - Shows runtime counts and active models.
   - Lists the safe, read-only Gambiarra agents available through the A30 bridge.
   - Sends a prompt to the Gambiarra runtime and displays its response.
   - Keeps the Gambiarra conversation associated with the active A30 session and agent.

4. Local A30 MCP bridge at `POST /api/mcp/gambiarra`.
   - Accepts loopback connections only.
   - Exposes 26 allowlisted, read-only A30 tools.
   - Includes LifeOS cross-source search, hybrid memory search, a live WhatsApp/Telegram connector snapshot, code graph, code intelligence, ECC status/audit, budget, traces, workflow listing and engineering playbooks.
   - Rejects tools outside the read-only allowlist. It does not expose shell execution, file writes, messaging sends or approval bypasses.

5. Gambiarra global MCP configuration:
   - Server name: `a30-command`
   - URL: `http://127.0.0.1:3000/api/mcp/gambiarra`
   - Gambiarra API reported the MCP connection as `connected`.

## Runtime inventory observed during verification

- GambiarraFree version: `6.0.0`
- Models returned by its API: 97
- Agents: 9
- Skills: 3
- Integrations/providers: 337
- Configured MCP servers: 1

These are counts observed during this verification, not guarantees that every provider or external account is authenticated.

## Build and tests

- Dependency conflict fixed: `esbuild` updated to `^0.28.0` to satisfy Vite 8.4.x peer requirements.
- `npm run lint`: passed.
- `npm run build`: passed.
- Initial baseline test run: 81 tests, 79 passed, 0 failed, 2 skipped. The latest run is recorded in the Update section below.
- `.env.example` restored because an existing smoke test required the GitHub OAuth placeholders.

## Remaining work — next fusion phase

- Add A30 connector action tools to Gambiarra through a dedicated approval bridge. Gmail, WhatsApp, Telegram and other mutations must continue to use A30's human approval flow; this phase intentionally exposes read-only MCP tools only.
- Map each connector action to its existing A30 session, host credentials and approval queue.
- Add integration tests for session lifecycle, model switching, permission prompts and connector approvals.
- A live text-generation smoke test was subsequently completed through the new provider adapter; see the Update section below.

## Local development

From this directory:

```powershell
cd .\a30-command-app
$env:PORT = '3000'
npm run dev
```

Open `http://127.0.0.1:3000`.

## Update — central AI provider and Code Workbench

1. Added `server/modules/gambiarraProvider.ts`.
   - Adapts A30 text-only chat completions to the Gambiarra local session API.
   - Chooses `GAMBIARRA_DEFAULT_MODEL` when configured; otherwise selects an active Gambiarra model (prefers DeepSeek V4.1 Flash Free when available).
   - Keeps provider credentials inside the Gambiarra runtime; A30 does not read or export provider keys.
   - Uses bounded conversation history and a stable session identity per A30 session/scope.
   - Marks the response as provider `gambiarra` and returns the actual model/session metadata.
   - Rejects multimodal payloads on this text-only adapter rather than silently dropping images or audio.

2. Integrated the adapter into A30's model call layer.
   - Ordinary, non-action requests in the main `/api/ai/agent` route now use Gambiarra as the default intelligence provider, even when legacy NVIDIA/Coarena keys are present.
   - Explicit execution/action requests continue to use the configured NVIDIA/Coarena tool-call path for compatibility while the A30 approval bridge is being built.
   - If no external provider key exists, the main route falls back to the read-only Gambiarra Plan agent; it does not pretend to execute A30 tools.
   - Text-only background calls with tools disabled also fall back to Gambiarra when no external key is configured.
   - This is a controlled first migration, not yet a complete replacement of every AI call in every A30 module.

3. Moved Gambiarra Code Workbench into the A30 Code Studio.
   - Model selector and native agent selector are now shown in the Code tab.
   - Added authenticated `GET /api/gambiarra/agents`.
   - The embedded A30 bridge currently exposes only Gambiarra `Plan` and `Explore` agents. Build/Commander and other write-capable agents are intentionally withheld until the A30 approval bridge can intercept their filesystem, shell and desktop actions.
   - Gambiarra's full model/agent/skill/integration inventory remains visible in runtime status; the Code Workbench sessions persist by A30 session and agent.

4. Live integration check:
   - Executed a real text-generation smoke test through `generateGambiarraCompletion`.
   - Gambiarra returned `OK` using `opencode/deepseek-v4.1-flash-free`; provider metadata and Gambiarra session ID were returned.
   - A30 dev server restarted on port 3000; local and Tailscale HTTP checks returned 200.
   - The unauthenticated agents endpoint correctly returned 401.

5. Latest validation:
   - `npm run lint`: passed.
   - `npm test`: 84 tests, 82 passed, 0 failed, 2 skipped (Graphify index not present).
   - `npm run build`: passed.
   - Existing Vite `__dirname`/native-loader warning remains non-fatal.

## Remaining work — full fusion

- Complete the A30 approval bridge for Gambiarra Build/Commander and write-capable tools. Until that exists, Code Workbench only exposes read-only agents.
- Route A30's tool-enabled core agent through Gambiarra while preserving A30 tool calls, PolicyGate, session scoping and human approvals. The current no-key core path is read-only.
- Migrate remaining AI-dependent modules that still require NVIDIA/Coarena/Gemini credentials, with per-capability handling for image/audio/video models.
- Integrate Gambiarra's complete code-generation workflow into the A30 Code Studio, including safe workspace mapping between the Windows runtime and the configured A30 host (Windows/Termux).
- Add end-to-end tests for no-key core chat, agent switching, permission prompts, approval/resume, workspace isolation and connector actions.

## Update — global Gambiarra model catalog and routing (2026-12-29)

1. Global model catalog:
   - A30 fetches the Gambiarra model catalog after session authentication and refreshes it every 60 seconds.
   - Only models marked enabled and active are selectable.
   - The selected model is shared in the application header across Dashboard, Browser, Code Studio, Skills, Connectors and YouTube Studio, and is persisted in session state.
   - Dashboard and Code Studio local selectors now use the same Gambiarra model catalog; Code Workbench panel shares the global selection.

2. Provider routing:
   - Added explicit model identity format `gambiarra::provider/model` so Gambiarra models cannot be confused with NVIDIA/Coarena model IDs.
   - Both streaming and non-streaming A30 chat adapters route text-only requests with that identity to the selected Gambiarra model.
   - The selected Gambiarra model is used by ordinary chat and text-generation calls in tabs that pass the shared model selection.
   - Requests requiring A30 tool execution continue to use the configured tool-capable action provider (default `minimaxai/minimax-m3.1-flash`) until the Gambiarra-to-A30 approval bridge supports tool calls. If no action provider is configured, the request stays in Gambiarra text-only mode and does not claim tool execution.
   - Multimodal image/audio/video calls are not silently sent to the text-only Gambiarra adapter.

3. Runtime availability and real response tests:
   - Gambiarra catalog returned 96 models, all 96 marked enabled and active at test time.
   - Executed real prompt/response tests through the Gambiarra runtime for six representative models:
     `opencode/deepseek-v4.1-flash-free`,
     `opencode/muse-ember-1.1-free`,
     `opencode/flint-v1.1-free`,
     `opencode/hy4-flash-free`,
     `opencode/iceman-free`,
     `ovhcloud/DeepSeek-V4.1-Flash-1017`.
   - All six returned the expected `MODELO_OK` response. Observed latency was approximately 3.4–10.7 seconds in this test. This validates these six models, not all 96.

4. Latest validation after the global catalog/routing changes:
   - `npm run lint`: passed.
   - `npm run build`: passed.
   - `npm test`: 85 tests, 83 passed, 0 failed, 2 skipped (Graphify local index absent).
   - Existing Vite native-loader/`__dirname` warning remains non-fatal.
