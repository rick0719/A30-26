#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
A30 Python MCP Bridge (JSON-RPC 2.0)
Permite expor ferramentas locais do host Windows (AXTree, OCR, App Tracker,
Pilot Kill-Switch, Voice ID) no formato padrao Model Context Protocol (MCP).
"""
from __future__ import annotations

from typing import Any, Callable, Dict, List


MCP_PROTOCOL_VERSION = "2024-11-05"


class LocalMCPServer:
    def __init__(self, name: str = "a30-host-mcp", version: str = "1.0.0") -> None:
        self.name = name
        self.version = version
        self._tools: Dict[str, Dict[str, Any]] = {}

    def register(self, name: str, description: str, input_schema: Dict[str, Any], handler: Callable[[Dict[str, Any]], Any]) -> None:
        self._tools[name] = {
            "name": name,
            "description": description,
            "inputSchema": input_schema,
            "handler": handler,
        }

    def handle_rpc(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        req_id = payload.get("id")
        method = str(payload.get("method", ""))
        params = payload.get("params") or {}

        if method == "initialize":
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "protocolVersion": MCP_PROTOCOL_VERSION,
                    "serverInfo": {"name": self.name, "version": self.version},
                    "capabilities": {"tools": {}},
                },
            }

        if method == "tools/list":
            tools: List[Dict[str, Any]] = [
                {
                    "name": t["name"],
                    "description": t["description"],
                    "inputSchema": t["inputSchema"],
                }
                for t in self._tools.values()
            ]
            return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": tools}}

        if method == "tools/call":
            tname = str(params.get("name", ""))
            args = params.get("arguments") or {}
            tool = self._tools.get(tname)
            if not tool:
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {"code": -32601, "message": f"Tool MCP nao encontrada: {tname}"},
                }
            try:
                out = tool["handler"](args)
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "content": [{"type": "text", "text": str(out)}],
                        "isError": False,
                    },
                }
            except Exception as exc:
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "content": [{"type": "text", "text": f"Erro: {exc}"}],
                        "isError": True,
                    },
                }

        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "error": {"code": -32601, "message": f"Metodo MCP nao suportado: {method}"},
        }
