#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
A30 Browser AXTree Extractor
Extrai a arvore de acessibilidade (Accessibility Tree) da pagina ativa via CDP
ou fallback JS DOM, retornando uma representacao compacta com IDs, roles, nomes
e estados — economizando tokens e permitindo cliques sem screenshot.
"""
from __future__ import annotations

from dataclasses import dataclass, asdict
from typing import Any, Dict, List, Optional


INTERACTIVE_ROLES = {
    "button", "link", "textbox", "searchbox", "checkbox", "radio",
    "combobox", "listbox", "option", "menuitem", "tab", "switch",
    "slider", "spinbutton", "treeitem",
}

_JS_FALLBACK_AXTREE = r"""
(() => {
  const maxNodes = arguments[0] || 180;
  const interactiveOnly = Boolean(arguments[1]);
  const selectors = interactiveOnly
    ? 'a[href],button,input,textarea,select,[role],[contenteditable="true"]'
    : 'h1,h2,h3,a[href],button,input,textarea,select,label,nav,main,[role],[contenteditable="true"]';
  const els = Array.from(document.querySelectorAll(selectors));
  const out = [];
  let idx = 1;
  for (const el of els) {
    if (out.length >= maxNodes) break;
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width < 2 || rect.height < 2) {
      continue;
    }
    const tag = el.tagName.toLowerCase();
    const inputType = (el.getAttribute('type') || '').toLowerCase();
    const role = el.getAttribute('role') || (
      tag === 'a' ? 'link' :
      tag === 'button' ? 'button' :
      tag === 'select' ? 'combobox' :
      tag === 'textarea' ? 'textbox' :
      tag === 'input' ? (
        inputType === 'checkbox' ? 'checkbox' :
        inputType === 'radio' ? 'radio' :
        inputType === 'submit' || inputType === 'button' ? 'button' :
        inputType === 'search' ? 'searchbox' : 'textbox'
      ) :
      tag.match(/^h[1-6]$/) ? 'heading' : tag
    );
    const name = (
      el.getAttribute('aria-label') ||
      el.getAttribute('title') ||
      el.getAttribute('placeholder') ||
      (el.innerText || el.value || '').replace(/\s+/g, ' ').trim()
    ).slice(0, 120);
    if (!name && role !== 'textbox' && role !== 'searchbox') continue;
    const ref = 'ax' + idx++;
    el.setAttribute('data-a30-axref', ref);
    out.push({
      ref,
      role,
      name: inputType === 'password' ? '[campo senha]' : name,
      tag,
      type: inputType || undefined,
      disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
      checked: el.checked !== undefined ? Boolean(el.checked) : undefined,
      href: tag === 'a' ? (el.getAttribute('href') || '').slice(0, 160) : undefined,
      x: Math.round(rect.left + rect.width / 2),
      y: Math.round(rect.top + rect.height / 2),
      w: Math.round(rect.width),
      h: Math.round(rect.height),
      sensitive: inputType === 'password',
    });
  }
  return { url: location.href, title: document.title, nodes: out, source: 'js-fallback' };
})()
"""


@dataclass
class AXNode:
    ref: str
    role: str
    name: str
    x: int = 0
    y: int = 0
    w: int = 0
    h: int = 0
    disabled: bool = False
    checked: Optional[bool] = None
    sensitive: bool = False
    backend_dom_node_id: Optional[int] = None


def format_axtree_text(nodes: List[Dict[str, Any]], max_chars: int = 6000) -> str:
    """Converte a lista de nos em texto compacto ideal para LLMs."""
    lines: List[str] = []
    total = 0
    for n in nodes:
        ref = n.get("ref", "?")
        role = n.get("role", "node")
        name = str(n.get("name", "")).replace("\n", " ").strip()
        flags = []
        if n.get("disabled"):
            flags.append("disabled")
        if n.get("checked") is True:
            flags.append("checked")
        if n.get("sensitive"):
            flags.append("password")
        flag_str = f" [{','.join(flags)}]" if flags else ""
        line = f"[{ref}] {role}: \"{name}\"{flag_str} @({n.get('x', 0)},{n.get('y', 0)})"
        if total + len(line) + 1 > max_chars:
            lines.append("... (truncado)")
            break
        lines.append(line)
        total += len(line) + 1
    return "\n".join(lines)


def _extract_via_cdp(driver: Any, max_nodes: int, interactive_only: bool) -> Optional[Dict[str, Any]]:
    try:
        res = driver.execute_cdp_cmd("Accessibility.getFullAXTree", {})
        raw_nodes = res.get("nodes") or []
    except Exception:
        return None
    if not raw_nodes:
        return None

    nodes: List[Dict[str, Any]] = []
    idx = 1
    for rn in raw_nodes:
        if len(nodes) >= max_nodes:
            break
        if rn.get("ignored"):
            continue
        role_obj = rn.get("role") or {}
        role = str(role_obj.get("value", "")).lower()
        if interactive_only and role not in INTERACTIVE_ROLES:
            continue
        name_obj = rn.get("name") or {}
        name = str(name_obj.get("value", "")).strip()[:120]
        if not name and role not in INTERACTIVE_ROLES:
            continue
        props = {p.get("name"): (p.get("value") or {}).get("value") for p in (rn.get("properties") or [])}
        ref = f"ax{idx}"
        idx += 1
        nodes.append(
            asdict(
                AXNode(
                    ref=ref,
                    role=role or "node",
                    name=name,
                    disabled=bool(props.get("disabled", False)),
                    checked=bool(props["checked"]) if "checked" in props else None,
                    sensitive=bool(props.get("protected", False)),
                    backend_dom_node_id=rn.get("backendDOMNodeId"),
                )
            )
        )
    if not nodes:
        return None
    return {
        "url": getattr(driver, "current_url", ""),
        "title": getattr(driver, "title", ""),
        "nodes": nodes,
        "source": "cdp-axtree",
    }


def extract_axtree(
    driver: Any,
    max_nodes: int = 180,
    interactive_only: bool = True,
    prefer_js_coords: bool = True,
) -> Dict[str, Any]:
    """
    Extrai a AXTree do driver Selenium/CDP.
    Usa JS com coordenadas (data-a30-axref) por padrao para clique direto por ref,
    ou CDP Accessibility.getFullAXTree quando solicitado/disponivel.
    """
    payload: Optional[Dict[str, Any]] = None
    if not prefer_js_coords:
        payload = _extract_via_cdp(driver, max_nodes, interactive_only)
    if payload is None:
        try:
            payload = driver.execute_script(_JS_FALLBACK_AXTREE, max_nodes, interactive_only)
        except Exception as exc:
            payload = _extract_via_cdp(driver, max_nodes, interactive_only)
            if payload is None:
                return {"ok": False, "error": str(exc), "nodes": [], "text": "", "count": 0}

    nodes = payload.get("nodes") or []
    unlabeled_icons = sum(
        1 for n in nodes if n.get("role") in ("button", "link") and not str(n.get("name", "")).strip()
    )
    return {
        "ok": True,
        "url": payload.get("url", ""),
        "title": payload.get("title", ""),
        "source": payload.get("source", "unknown"),
        "count": len(nodes),
        "needs_screenshot": unlabeled_icons > 0 or len(nodes) == 0,
        "nodes": nodes,
        "text": format_axtree_text(nodes),
    }


def click_axref(driver: Any, ref: str) -> Dict[str, Any]:
    """Clica em um elemento previamente indexado com data-a30-axref."""
    safe_ref = "".join(ch for ch in str(ref) if ch.isalnum() or ch in ("-", "_"))
    if not safe_ref:
        return {"ok": False, "error": "Referencia AX invalida."}
    try:
        res = driver.execute_script(
            """
            const el = document.querySelector('[data-a30-axref="' + arguments[0] + '"]');
            if (!el) return { ok: false, error: 'Elemento nao encontrado (re-extraia a AXTree).' };
            el.scrollIntoView({ block: 'center', inline: 'center' });
            el.click();
            return { ok: true, tag: el.tagName.toLowerCase(), text: (el.innerText || '').slice(0, 80) };
            """,
            safe_ref,
        )
        return res if isinstance(res, dict) else {"ok": False, "error": "Resposta inesperada."}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}
