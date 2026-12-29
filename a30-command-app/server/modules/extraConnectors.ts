/**
 * A30 Extra Connectors (Obsidian, Dropbox, Spotify)
 * Conectores reais (sem dados mock) que completam os conectores ja existentes
 * no A30 (WhatsApp, Telegram, Gmail, Workspace, Discord, Slack, Notion).
 */
import fs from 'fs';
import path from 'path';
import { eventBus } from './eventBus.ts';
import { hybridIndex } from './hybridSearch.ts';

export interface ExtraConnectorConfig {
  obsidianVaultPath: string;
  dropboxAccessToken: string;
  spotifyAccessToken: string;
  updatedAt: number;
}

const CONFIG_FILE = path.resolve(process.cwd(), '.a30_extra_connectors.json');

class ExtraConnectorsService {
  private cfg: ExtraConnectorConfig = {
    obsidianVaultPath: '',
    dropboxAccessToken: '',
    spotifyAccessToken: '',
    updatedAt: 0,
  };

  constructor() {
    this.load();
  }

  private load(): void {
    try {
      if (fs.existsSync(CONFIG_FILE)) {
        const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'));
        this.cfg = { ...this.cfg, ...raw };
      }
    } catch {
      // ignore
    }
  }

  private save(): void {
    try {
      fs.writeFileSync(CONFIG_FILE, JSON.stringify(this.cfg, null, 2), 'utf-8');
    } catch {
      // ignore
    }
  }

  getPublicStatus() {
    return {
      obsidian: {
        configured: Boolean(this.cfg.obsidianVaultPath),
        vaultPath: this.cfg.obsidianVaultPath,
        exists: this.cfg.obsidianVaultPath ? fs.existsSync(this.cfg.obsidianVaultPath) : false,
      },
      dropbox: {
        configured: Boolean(this.cfg.dropboxAccessToken),
      },
      spotify: {
        configured: Boolean(this.cfg.spotifyAccessToken),
      },
      updatedAt: this.cfg.updatedAt,
    };
  }

  updateConfig(patch: Partial<Pick<ExtraConnectorConfig, 'obsidianVaultPath' | 'dropboxAccessToken' | 'spotifyAccessToken'>>) {
    if (patch.obsidianVaultPath !== undefined) this.cfg.obsidianVaultPath = patch.obsidianVaultPath.trim();
    if (patch.dropboxAccessToken !== undefined) this.cfg.dropboxAccessToken = patch.dropboxAccessToken.trim();
    if (patch.spotifyAccessToken !== undefined) this.cfg.spotifyAccessToken = patch.spotifyAccessToken.trim();
    this.cfg.updatedAt = Date.now();
    this.save();
    return this.getPublicStatus();
  }

  // --- Obsidian (real local vault markdown reader + indexer) ---
  listObsidianNotes(limit = 40): { ok: boolean; notes: Array<{ relPath: string; size: number }>; error?: string } {
    const vault = this.cfg.obsidianVaultPath;
    if (!vault) return { ok: false, notes: [], error: 'Configure o caminho do cofre Obsidian.' };
    if (!fs.existsSync(vault)) return { ok: false, notes: [], error: 'Pasta do cofre Obsidian nao encontrada.' };
    const notes: Array<{ relPath: string; size: number }> = [];
    const walk = (dir: string) => {
      if (notes.length >= limit) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('.')) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.md')) {
          const st = fs.statSync(full);
          notes.push({ relPath: path.relative(vault, full), size: st.size });
          if (notes.length >= limit) return;
        }
      }
    };
    walk(vault);
    return { ok: true, notes };
  }

  indexObsidianVault(maxNotes = 30): { ok: boolean; indexedNotes: number; chunksAdded: number; error?: string } {
    const listed = this.listObsidianNotes(maxNotes);
    if (!listed.ok) return { ok: false, indexedNotes: 0, chunksAdded: 0, error: listed.error };
    let chunksAdded = 0;
    for (const n of listed.notes) {
      const full = path.join(this.cfg.obsidianVaultPath, n.relPath);
      const content = fs.readFileSync(full, 'utf-8');
      chunksAdded += hybridIndex.ingest(`obsidian:${n.relPath}`, content);
    }
    eventBus.emit('connector.extra.action', 'obsidian', { indexedNotes: listed.notes.length, chunksAdded });
    return { ok: true, indexedNotes: listed.notes.length, chunksAdded };
  }

  // --- Dropbox (real API v2 call) ---
  async listDropboxFiles(folderPath = ''): Promise<{ ok: boolean; entries?: unknown[]; error?: string }> {
    if (!this.cfg.dropboxAccessToken) {
      return { ok: false, error: 'Configure o token OAuth do Dropbox.' };
    }
    const resp = await fetch('https://api.dropboxapi.com/2/files/list_folder', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.cfg.dropboxAccessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ path: folderPath, limit: 25 }),
    });
    const data = (await resp.json()) as { entries?: unknown[]; error_summary?: string };
    if (!resp.ok) return { ok: false, error: data.error_summary || `HTTP ${resp.status}` };
    eventBus.emit('connector.extra.action', 'dropbox', { count: data.entries?.length || 0 });
    return { ok: true, entries: data.entries || [] };
  }

  // --- Spotify (real Web API player calls) ---
  async getSpotifyNowPlaying(): Promise<{ ok: boolean; data?: unknown; error?: string }> {
    if (!this.cfg.spotifyAccessToken) {
      return { ok: false, error: 'Configure o token OAuth do Spotify.' };
    }
    const resp = await fetch('https://api.spotify.com/v1/me/player/currently-playing', {
      headers: { Authorization: `Bearer ${this.cfg.spotifyAccessToken}` },
    });
    if (resp.status === 204) return { ok: true, data: { is_playing: false } };
    if (!resp.ok) return { ok: false, error: `Spotify HTTP ${resp.status}` };
    return { ok: true, data: await resp.json() };
  }

  async spotifyControl(action: 'play' | 'pause' | 'next' | 'previous'): Promise<{ ok: boolean; error?: string }> {
    if (!this.cfg.spotifyAccessToken) {
      return { ok: false, error: 'Configure o token OAuth do Spotify.' };
    }
    const map: Record<string, { method: string; url: string }> = {
      play: { method: 'PUT', url: 'https://api.spotify.com/v1/me/player/play' },
      pause: { method: 'PUT', url: 'https://api.spotify.com/v1/me/player/pause' },
      next: { method: 'POST', url: 'https://api.spotify.com/v1/me/player/next' },
      previous: { method: 'POST', url: 'https://api.spotify.com/v1/me/player/previous' },
    };
    const cfg = map[action];
    const resp = await fetch(cfg.url, {
      method: cfg.method,
      headers: { Authorization: `Bearer ${this.cfg.spotifyAccessToken}` },
    });
    if (!resp.ok && resp.status !== 204) return { ok: false, error: `Spotify HTTP ${resp.status}` };
    eventBus.emit('connector.extra.action', 'spotify', { action });
    return { ok: true };
  }
}

export const extraConnectors = new ExtraConnectorsService();
