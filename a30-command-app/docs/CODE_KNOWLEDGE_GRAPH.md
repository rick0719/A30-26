# A30 Code Knowledge Graph (Graphify)

## Purpose

Graphify is the local code-architecture index for A30 Command. It complements conversational memory and hybrid document search; it does not replace either. The graph is used to trace symbols, imports, calls, modules, and potential change impact before code edits.

## Runtime integration

The A30 MCP engine registers four read-only tools:

- `a30_code_graph_status` — index readiness, size, node/edge counts, and update time.
- `a30_code_graph_query` — scoped architecture and code relationship questions.
- `a30_code_graph_impact` — reverse dependency traversal for a symbol or file.
- `a30_code_graph_cycles` — circular file dependency report.

The SuperAgentBrain can invoke these through the existing `chamar_mcp` tool. No Graphify process is started on application boot. Queries use `execFile` with a fixed executable path and argument array (no shell), fixed project root, output/time limits, and bounded user input.

## Architecture UI

The workspace exposes an **Inteligência da Arquitetura** tab backed by authenticated `/api/code-graph/*` endpoints. It provides a bounded SVG overview of the highest-connectivity project symbols, local symbol/file search, selected-node details, Graphify natural-language queries, reverse-impact analysis, and dependency-cycle checks. The UI only reads the generated graph and invokes read-only Graphify commands; it does not edit source code or rebuild the index.

The preview API caps the response at 180 nodes and 320 edges, filters out dependency/vendor bundles, and returns project-relative paths only. The browser uses the existing A30 session cookie and bearer token through the shared API client.

## Privacy boundary

The index is code-only and generated locally. `.graphifyignore` explicitly excludes environment files, session/cache files, chat media, memory databases, local connector state, credentials, build outputs, dependencies, and generated Graphify artifacts. Do not remove these exclusions without reviewing the data classification first.

The Graphify Cloud MCP endpoint is not used. Semantic extraction of PDFs, images, and documents is intentionally disabled for this integration.

## Build and refresh

From the A30 Command project root:

```powershell
graphify extract . --code-only --no-cluster --out .
graphify cluster-only . --no-label --no-viz
```

After source changes, refresh incrementally:

```powershell
graphify update .
```

The graph and report are written to `graphify-out\graph.json` and `graphify-out\GRAPH_REPORT.md`. The HTML visualization can be generated separately with `graphify export html` if needed.

## Operational safeguards

- Queries are read-only and cannot modify source files.
- Rebuilding the index is an explicit maintenance operation, not an AI-triggered tool.
- A missing or invalid graph produces a clear not-ready/error response; it does not silently fall back to broad filesystem scanning.
- Graphify reports may contain file paths and symbol names; keep the generated directory local and excluded from source control.
- Rebuild after significant refactors so impact analysis does not use stale edges.
