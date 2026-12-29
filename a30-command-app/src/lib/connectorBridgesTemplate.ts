export const WHATSAPP_BRIDGE_PACKAGE_JSON = `{
  "name": "a30-whatsapp-bridge",
  "version": "1.1.0",
  "type": "module",
  "private": true,
  "dependencies": {
    "@whiskeysockets/baileys": "^7.1.0",
    "pino": "^9.6.0",
    "qrcode": "^1.5.4"
  }
}
`;

export const WHATSAPP_BRIDGE_MJS = `#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import pino from 'pino';
import QRCode from 'qrcode';
import * as BaileysPkg from '@whiskeysockets/baileys';

const baileysMod =
  BaileysPkg.default && typeof BaileysPkg.default === 'object' ? BaileysPkg.default : BaileysPkg;
const makeWASocket =
  typeof BaileysPkg.default === 'function'
    ? BaileysPkg.default
    : typeof baileysMod.default === 'function'
      ? baileysMod.default
      : baileysMod.makeWASocket;
const {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
} = baileysMod;

const PORT = Number(process.env.A30_WA_PORT || 8781);
const BRIDGE_VERSION = '2.4.0';
const BASE_DIR = path.join(os.homedir(), 'agente_a30', 'bridges', 'whatsapp');
const AUTH_DIR = path.join(BASE_DIR, 'auth_info');
const STORE_PATH = path.join(BASE_DIR, 'history_store.json');
const MAX_MESSAGES = 1200;
fs.mkdirSync(AUTH_DIR, { recursive: true });

let INSTALLED_BAILEYS_VERSION = 'unknown';
try {
  const pkgJsonPath = path.join(BASE_DIR, 'node_modules', '@whiskeysockets', 'baileys', 'package.json');
  if (fs.existsSync(pkgJsonPath)) {
    INSTALLED_BAILEYS_VERSION = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')).version || 'unknown';
  }
} catch {}

process.on('unhandledRejection', (err) => {
  console.error('[A30-WA] unhandledRejection:', err?.message || err);
});
process.on('uncaughtException', (err) => {
  console.error('[A30-WA] uncaughtException:', err?.message || err);
});

const logger = pino({ level: 'warn' });

const state = {
  connState: 'connecting', // 'connecting' | 'qr' | 'connected' | 'stopped' | 'error'
  connected: false,
  qrCodeDataUrl: '',
  qrUpdatedAt: 0,
  pairingCode: '',
  readyForPair: false,
  consecutiveFailures: 0,
  waWebVersion: '',
  phoneNumber: '',
  myLid: '',
  pushName: '',
  lastError: '',
  messages: [],
  chats: {},
  contacts: {},
  groups: {},
  lidToPn: {},
  pnToLid: {},
  groupsSyncedAt: 0,
  sock: null,
  starting: false,
  reconnectTimer: null,
};

let saveTimer = null;
let credsSaveChain = Promise.resolve();

function normalizeBaseJid(jid) {
  if (!jid) return '';
  const str = String(jid).trim();
  const atIdx = str.indexOf('@');
  if (atIdx < 0) return str;
  const userPart = str.slice(0, atIdx).split(':')[0];
  const domainPart = str.slice(atIdx + 1);
  return \`\${userPart}@\${domainPart}\`;
}

function isPlaceholderName(name, jid) {
  if (!name) return true;
  const trimmed = String(name).trim();
  if (!trimmed) return true;
  const low = trimmed.toLowerCase();
  if (low === 'você' || low === 'you' || low === 'desconhecido') return true;
  const userDigits = String(jid || '').split('@')[0].split(':')[0];
  const digitsOnly = trimmed.replace(/[^0-9]/g, '');
  if (userDigits && trimmed === userDigits) return true;
  if (userDigits && digitsOnly && digitsOnly === userDigits) return true;
  if (trimmed.startsWith('Contato WA (')) return true;
  return false;
}

function linkLidAndPn(lidRaw, pnRaw) {
  const lid = normalizeBaseJid(lidRaw);
  const pn = normalizeBaseJid(pnRaw);
  if (lid && pn && lid.endsWith('@lid') && pn.endsWith('@s.whatsapp.net')) {
    state.lidToPn[lid] = pn;
    state.pnToLid[pn] = lid;
    const cLid = state.contacts[lid] || {};
    const cPn = state.contacts[pn] || {};
    const merged = {
      ...cLid,
      ...cPn,
      id: pn,
      lid,
      name: cPn.name || cLid.name || '',
      verifiedName: cPn.verifiedName || cLid.verifiedName || '',
      notify: cPn.notify || cLid.notify || '',
    };
    state.contacts[pn] = merged;
    state.contacts[lid] = merged;
  }
}

function resolveCanonicalJid(jidRaw) {
  const base = normalizeBaseJid(jidRaw);
  if (!base) return '';
  if (base.endsWith('@lid') && state.lidToPn[base]) {
    return state.lidToPn[base];
  }
  return base;
}

function formatPhoneFallback(jidRaw) {
  const canonical = resolveCanonicalJid(jidRaw);
  if (!canonical) return 'Desconhecido';
  const [user, domain] = canonical.split('@');
  if (domain === 'g.us') return \`Grupo (\${user.slice(-6)})\`;
  if (domain === 'lid') return \`Contato WA (\${user.slice(-6)})\`;
  const digits = user.replace(/[^0-9]/g, '');
  if (digits.startsWith('55') && digits.length >= 12) {
    const ddd = digits.slice(2, 4);
    const num = digits.slice(4);
    if (num.length === 9) return \`+55 (\${ddd}) \${num.slice(0, 5)}-\${num.slice(5)}\`;
    if (num.length === 8) return \`+55 (\${ddd}) \${num.slice(0, 4)}-\${num.slice(4)}\`;
  }
  return digits ? \`+\${digits}\` : canonical;
}

function upsertContact(c) {
  if (!c) return;
  const rawId = normalizeBaseJid(c.id || c.jid || '');
  const rawLid = normalizeBaseJid(c.lid || (rawId.endsWith('@lid') ? rawId : ''));
  const rawPn = normalizeBaseJid(
    c.phoneNumber
      ? String(c.phoneNumber).includes('@')
        ? c.phoneNumber
        : \`\${String(c.phoneNumber).replace(/[^0-9]/g, '')}@s.whatsapp.net\`
      : c.pn || (rawId.endsWith('@s.whatsapp.net') ? rawId : '')
  );

  if (rawLid && rawPn) {
    linkLidAndPn(rawLid, rawPn);
  }

  const keys = [rawId, rawPn, rawLid].filter(Boolean);
  for (const k of keys) {
    const prev = state.contacts[k] || {};
    const next = {
      ...prev,
      id: rawPn || prev.id || k,
      lid: rawLid || prev.lid || undefined,
      name: !isPlaceholderName(c.name, k) ? String(c.name).trim() : prev.name || '',
      verifiedName: !isPlaceholderName(c.verifiedName, k) ? String(c.verifiedName).trim() : prev.verifiedName || '',
      notify: !isPlaceholderName(c.notify || c.pushName, k)
        ? String(c.notify || c.pushName).trim()
        : prev.notify || '',
    };
    state.contacts[k] = next;
    const canon = resolveCanonicalJid(k);
    if (state.chats[k] && (next.name || next.verifiedName || next.notify)) {
      state.chats[k].name = next.name || next.verifiedName || next.notify;
    }
    if (canon !== k && state.chats[canon] && (next.name || next.verifiedName || next.notify)) {
      state.chats[canon].name = next.name || next.verifiedName || next.notify;
    }
  }
}

function loadHistoryStore() {
  try {
    if (!fs.existsSync(STORE_PATH)) return;
    const raw = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
    if (Array.isArray(raw.messages)) state.messages = raw.messages.slice(0, MAX_MESSAGES);
    if (raw.chats && typeof raw.chats === 'object') state.chats = raw.chats;
    if (raw.contacts && typeof raw.contacts === 'object') state.contacts = raw.contacts;
    if (raw.groups && typeof raw.groups === 'object') state.groups = raw.groups;
    if (raw.lidToPn && typeof raw.lidToPn === 'object') state.lidToPn = raw.lidToPn;
    if (raw.pnToLid && typeof raw.pnToLid === 'object') state.pnToLid = raw.pnToLid;
  } catch {}
}

function scheduleSaveStore() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      let mediaKept = 0;
      const trimmedMessages = state.messages.slice(0, MAX_MESSAGES).map((m) => {
        if (m.mediaBase64) {
          mediaKept += 1;
          if (mediaKept > 60) {
            const copy = { ...m };
            delete copy.mediaBase64;
            return copy;
          }
        }
        return m;
      });
      const payload = {
        contacts: state.contacts,
        chats: state.chats,
        groups: state.groups,
        lidToPn: state.lidToPn,
        pnToLid: state.pnToLid,
        messages: trimmedMessages,
      };
      fs.writeFileSync(STORE_PATH, JSON.stringify(payload), 'utf8');
    } catch {}
  }, 1200);
}

loadHistoryStore();

function resolveContactName(jidRaw, fallbackPushName) {
  if (!jidRaw) return fallbackPushName || 'Desconhecido';
  const base = normalizeBaseJid(jidRaw);
  const canon = resolveCanonicalJid(base);
  const linkedLid = state.pnToLid[canon] || '';

  if (canon.endsWith('@g.us')) {
    const grp = state.groups[canon];
    if (grp?.subject) return String(grp.subject);
    const ch = state.chats[canon];
    if (ch?.name && !isPlaceholderName(ch.name, canon)) return String(ch.name);
    return formatPhoneFallback(canon);
  }

  for (const key of [canon, base, linkedLid].filter(Boolean)) {
    const c = state.contacts[key];
    if (c) {
      if (c.name && !isPlaceholderName(c.name, key)) return String(c.name);
      if (c.verifiedName && !isPlaceholderName(c.verifiedName, key)) return String(c.verifiedName);
      if (c.notify && !isPlaceholderName(c.notify, key)) return String(c.notify);
    }
  }

  if (fallbackPushName && !isPlaceholderName(fallbackPushName, canon)) {
    return String(fallbackPushName).trim();
  }

  for (const key of [canon, base, linkedLid].filter(Boolean)) {
    const ch = state.chats[key];
    if (ch?.name && !isPlaceholderName(ch.name, key)) return String(ch.name);
  }

  return formatPhoneFallback(canon);
}

function upsertChatSummary(jidRaw, tsMs, preview, isUnreadIncrement, nameHint) {
  const jid = resolveCanonicalJid(jidRaw);
  if (!jid || jid === 'status@broadcast' || jid.endsWith('@broadcast')) return;
  const isGroup = jid.endsWith('@g.us');
  const existing = state.chats[jid] || {
    jid,
    name: resolveContactName(jid, isGroup ? undefined : nameHint),
    isGroup,
    unreadCount: 0,
    lastTimestamp: 0,
    lastMessagePreview: '',
  };
  existing.isGroup = isGroup;
  const resolved = resolveContactName(jid, isGroup ? undefined : nameHint || existing.name);
  if (resolved) existing.name = resolved;
  if (tsMs && tsMs >= (existing.lastTimestamp || 0)) {
    existing.lastTimestamp = tsMs;
    if (preview) existing.lastMessagePreview = String(preview).slice(0, 140);
  }
  if (isUnreadIncrement) {
    existing.unreadCount = (existing.unreadCount || 0) + 1;
  }
  state.chats[jid] = existing;
}

function enrichMessageForRead(m) {
  const threadJid = resolveCanonicalJid(m.threadId || m.senderAddress || '');
  const isGroup = threadJid.endsWith('@g.us');
  const participantJid = resolveCanonicalJid(m.participantJid || m.senderAddress || threadJid);
  const groupSubject = isGroup ? resolveContactName(threadJid) : undefined;
  const chatName = resolveContactName(threadJid);
  let senderDisplay = m.sender;
  if (m.fromMe) {
    senderDisplay = \`Você → \${chatName}\`;
  } else if (participantJid) {
    const personName = resolveContactName(participantJid, m.rawPushName || m.sender);
    senderDisplay = personName;
  }
  return {
    ...m,
    threadId: threadJid || m.threadId,
    sender: senderDisplay,
    chatName,
    isGroup,
    groupSubject,
    sourceLabel: isGroup ? \`Grupo WhatsApp · \${groupSubject}\` : 'WhatsApp Pessoal',
  };
}

function addMessage(entry) {
  const existingIdx = state.messages.findIndex((m) => m.externalId === entry.externalId);
  if (existingIdx >= 0) {
    const prev = state.messages[existingIdx];
    state.messages[existingIdx] = {
      ...prev,
      ...entry,
      mediaBase64: entry.mediaBase64 || prev.mediaBase64,
    };
  } else {
    state.messages.push(entry);
    state.messages.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    if (state.messages.length > MAX_MESSAGES) {
      state.messages.length = MAX_MESSAGES;
    }
  }
  const nameHintForChat = entry.isGroup ? undefined : entry.rawPushName || entry.sender;
  upsertChatSummary(entry.threadId, entry.timestamp, entry.preview, Boolean(entry.unread && !entry.fromMe), nameHintForChat);
  scheduleSaveStore();
}

function extractTextFromMsgObj(rawObj) {
  if (!rawObj) return '';
  const inner =
    rawObj.ephemeralMessage?.message ||
    rawObj.viewOnceMessage?.message ||
    rawObj.viewOnceMessageV2?.message ||
    rawObj.documentWithCaptionMessage?.message ||
    rawObj;
  if (inner.conversation) return inner.conversation;
  if (inner.extendedTextMessage?.text) return inner.extendedTextMessage.text;
  if (inner.imageMessage) return inner.imageMessage.caption || '[Foto]';
  if (inner.audioMessage) return '[Áudio]';
  if (inner.videoMessage) return inner.videoMessage.caption || '[Vídeo]';
  if (inner.documentMessage) return inner.documentMessage.caption || \`[Documento: \${inner.documentMessage.fileName || 'arquivo'}]\`;
  return '';
}

async function normalizeWaMessage(msg, sock, allowMediaDownload, unreadFlag) {
  if (!msg || !msg.message) return null;
  const rawRemote = String(msg.key?.remoteJid || '');
  if (!rawRemote || rawRemote === 'status@broadcast' || rawRemote.endsWith('@broadcast')) return null;

  if (msg.key?.remoteJidAlt) {
    if (rawRemote.endsWith('@lid')) linkLidAndPn(rawRemote, msg.key.remoteJidAlt);
    else if (String(msg.key.remoteJidAlt).endsWith('@lid')) linkLidAndPn(msg.key.remoteJidAlt, rawRemote);
  }
  if (msg.key?.participant && msg.key?.participantAlt) {
    const p = String(msg.key.participant);
    const pa = String(msg.key.participantAlt);
    if (p.endsWith('@lid')) linkLidAndPn(p, pa);
    else if (pa.endsWith('@lid')) linkLidAndPn(pa, p);
  }

  const remoteJid = resolveCanonicalJid(rawRemote);
  const isGroup = remoteJid.endsWith('@g.us');

  const inner =
    msg.message.ephemeralMessage?.message ||
    msg.message.viewOnceMessage?.message ||
    msg.message.viewOnceMessageV2?.message ||
    msg.message.documentWithCaptionMessage?.message ||
    msg.message;

  const contextInfo =
    inner.extendedTextMessage?.contextInfo ||
    inner.imageMessage?.contextInfo ||
    inner.audioMessage?.contextInfo ||
    inner.videoMessage?.contextInfo ||
    inner.documentMessage?.contextInfo ||
    null;

  const quotedSnippet = contextInfo?.quotedMessage
    ? extractTextFromMsgObj(contextInfo.quotedMessage).slice(0, 120)
    : '';

  let textBody = '';
  let mediaType = 'none';
  let mediaMime = '';
  let mediaBase64 = '';
  let mediaFileName = '';

  if (inner.conversation) {
    textBody = inner.conversation;
  } else if (inner.extendedTextMessage?.text) {
    textBody = inner.extendedTextMessage.text;
  } else if (inner.imageMessage) {
    mediaType = 'image';
    mediaMime = inner.imageMessage.mimetype || 'image/jpeg';
    textBody = inner.imageMessage.caption || '[Foto no WhatsApp]';
    const size = Number(inner.imageMessage.fileLength || 0);
    if (allowMediaDownload && sock && size <= 4_500_000) {
      try {
        const buf = await downloadMediaMessage(msg, 'buffer', {}, { logger, reuploadRequest: sock.updateMediaMessage });
        if (buf && buf.length <= 4_500_000) {
          mediaBase64 = buf.toString('base64');
        }
      } catch {}
    }
  } else if (inner.audioMessage) {
    mediaType = 'audio';
    mediaMime = inner.audioMessage.mimetype || 'audio/ogg';
    const secs = Number(inner.audioMessage.seconds || 0);
    textBody = \`[Áudio de voz (\${secs}s)]\`;
    const size = Number(inner.audioMessage.fileLength || 0);
    if (allowMediaDownload && sock && size <= 6_000_000) {
      try {
        const buf = await downloadMediaMessage(msg, 'buffer', {}, { logger, reuploadRequest: sock.updateMediaMessage });
        if (buf && buf.length <= 6_000_000) {
          mediaBase64 = buf.toString('base64');
        }
      } catch {}
    }
  } else if (inner.documentMessage) {
    mediaType = 'document';
    mediaMime = inner.documentMessage.mimetype || 'application/octet-stream';
    mediaFileName = inner.documentMessage.fileName || 'documento';
    textBody = inner.documentMessage.caption || \`[Documento: \${mediaFileName}]\`;
    const size = Number(inner.documentMessage.fileLength || 0);
    if (allowMediaDownload && sock && size <= 4_500_000) {
      try {
        const buf = await downloadMediaMessage(msg, 'buffer', {}, { logger, reuploadRequest: sock.updateMediaMessage });
        if (buf && buf.length <= 4_500_000) {
          mediaBase64 = buf.toString('base64');
        }
      } catch {}
    }
  } else if (inner.videoMessage) {
    mediaType = 'video';
    mediaMime = inner.videoMessage.mimetype || 'video/mp4';
    const secs = Number(inner.videoMessage.seconds || 0);
    textBody = inner.videoMessage.caption || \`[Vídeo no WhatsApp (\${secs}s)]\`;
    const size = Number(inner.videoMessage.fileLength || 0);
    if (allowMediaDownload && sock && size <= 6_000_000) {
      try {
        const buf = await downloadMediaMessage(msg, 'buffer', {}, { logger, reuploadRequest: sock.updateMediaMessage });
        if (buf && buf.length <= 6_000_000) {
          mediaBase64 = buf.toString('base64');
        }
      } catch {}
    }
  } else if (inner.stickerMessage) {
    mediaType = 'image';
    mediaMime = inner.stickerMessage.mimetype || 'image/webp';
    textBody = '[Figurinha]';
    const size = Number(inner.stickerMessage.fileLength || 0);
    if (allowMediaDownload && sock && size <= 1_200_000) {
      try {
        const buf = await downloadMediaMessage(msg, 'buffer', {}, { logger, reuploadRequest: sock.updateMediaMessage });
        if (buf && buf.length <= 1_200_000) {
          mediaBase64 = buf.toString('base64');
        }
      } catch {}
    }
  } else if (inner.locationMessage || inner.liveLocationMessage) {
    const loc = inner.locationMessage || inner.liveLocationMessage;
    const locLabel = [loc.name, loc.address].filter(Boolean).join(' - ');
    textBody = \`[Localização: \${locLabel || 'Mapa'} (\${loc.degreesLatitude}, \${loc.degreesLongitude})]\`;
  } else if (inner.contactMessage) {
    textBody = \`[Contato compartilhado: \${inner.contactMessage.displayName || 'Contato'}]\`;
  } else if (inner.contactsArrayMessage) {
    const names = (inner.contactsArrayMessage.contacts || []).map((c) => c.displayName).filter(Boolean).join(', ');
    textBody = \`[Contatos compartilhados: \${names || 'Lista'}]\`;
  } else if (inner.pollCreationMessage || inner.pollCreationMessageV3) {
    const poll = inner.pollCreationMessage || inner.pollCreationMessageV3;
    const opts = (poll.options || []).map((o) => o.optionName).filter(Boolean).join(' | ');
    textBody = \`[Enquete: \${poll.name || 'Pesquisa'}\${opts ? \` — Opções: \${opts}\` : ''}]\`;
  } else if (inner.reactionMessage) {
    return null;
  } else {
    return null;
  }

  const fromMe = Boolean(msg.key?.fromMe);
  const rawParticipant = String(msg.key?.participant || rawRemote);
  const participantJid = resolveCanonicalJid(rawParticipant);
  const pushNameClean = !fromMe && msg.pushName && !isPlaceholderName(msg.pushName, participantJid)
    ? String(msg.pushName).trim()
    : '';

  if (pushNameClean && participantJid && !participantJid.endsWith('@g.us')) {
    upsertContact({ id: participantJid, notify: pushNameClean });
  }

  const senderName = fromMe
    ? \`Você → \${resolveContactName(remoteJid)}\`
    : resolveContactName(participantJid, pushNameClean);
  const groupSubject = isGroup ? resolveContactName(remoteJid) : undefined;
  const tsRaw = Number(msg.messageTimestamp || Math.floor(Date.now() / 1000));
  const tsMs = tsRaw > 1e12 ? tsRaw : tsRaw * 1000;

  return {
    id: \`wa-\${msg.key?.id || tsMs}\`,
    channel: 'whatsapp',
    externalId: String(msg.key?.id || \`\${remoteJid}-\${tsRaw}\`),
    threadId: remoteJid,
    participantJid,
    rawPushName: pushNameClean || undefined,
    sender: senderName,
    senderAddress: remoteJid,
    preview: textBody.slice(0, 140),
    body: textBody,
    replyingTo: quotedSnippet || undefined,
    timestamp: tsMs,
    unread: Boolean(unreadFlag && !fromMe),
    fromMe,
    isGroup,
    groupSubject,
    chatName: resolveContactName(remoteJid),
    mediaType,
    mediaMime: mediaMime || undefined,
    mediaBase64: mediaBase64 || undefined,
    mediaFileName: mediaFileName || undefined,
    sourceLabel: isGroup ? \`Grupo WhatsApp · \${groupSubject}\` : 'WhatsApp Pessoal',
  };
}

function storeGroupMetadata(g) {
  if (!g || !g.id) return null;
  const gid = normalizeBaseJid(g.id);
  const myPn = normalizeBaseJid(state.sock?.user?.id || (state.phoneNumber ? \`\${state.phoneNumber}@s.whatsapp.net\` : ''));
  const myLid = normalizeBaseJid(state.sock?.user?.lid || state.myLid || '');

  const rawParticipants = Array.isArray(g.participants) ? g.participants : [];
  let myRole = 'member';
  const participants = [];

  for (const p of rawParticipants) {
    const pid = normalizeBaseJid(p.id || '');
    const plid = normalizeBaseJid(p.lid || (pid.endsWith('@lid') ? pid : ''));
    const ppn = normalizeBaseJid(p.phoneNumber || (pid.endsWith('@s.whatsapp.net') ? pid : ''));
    if (plid && ppn) linkLidAndPn(plid, ppn);
    const canonical = resolveCanonicalJid(ppn || pid);
    if ((myPn && canonical === myPn) || (myLid && (pid === myLid || plid === myLid))) {
      myRole = p.admin === 'superadmin' ? 'superadmin' : p.admin === 'admin' ? 'admin' : 'member';
    }
    participants.push({
      jid: canonical || pid,
      name: resolveContactName(canonical || pid),
      admin: p.admin || null,
    });
  }

  const record = {
    jid: gid,
    subject: g.subject || state.groups[gid]?.subject || resolveContactName(gid),
    desc: g.desc || '',
    size: Number(g.size || rawParticipants.length || state.groups[gid]?.size || 0),
    announce: Boolean(g.announce),
    restrict: Boolean(g.restrict),
    isCommunity: Boolean(g.isCommunity),
    creation: Number(g.creation || 0) * 1000 || undefined,
    myRole,
    participants,
  };
  state.groups[gid] = record;

  const existingChat = state.chats[gid] || {
    jid: gid,
    name: record.subject,
    isGroup: true,
    unreadCount: 0,
    lastTimestamp: 0,
    lastMessagePreview: '',
  };
  existingChat.name = record.subject;
  existingChat.isGroup = true;
  existingChat.groupSize = record.size;
  state.chats[gid] = existingChat;
  return record;
}

async function syncGroupsMetadata() {
  if (!state.sock || !state.connected) return [];
  try {
    const map = await state.sock.groupFetchAllParticipating();
    const list = [];
    if (map && typeof map === 'object') {
      for (const g of Object.values(map)) {
        const rec = storeGroupMetadata(g);
        if (rec) list.push(rec);
      }
      state.groupsSyncedAt = Date.now();
      scheduleSaveStore();
      console.log(\`[A30-WA] Grupos sincronizados: \${list.length}\`);
    }
    return list;
  } catch (err) {
    console.error('[A30-WA] Falha ao sincronizar grupos:', err?.message || err);
    return Object.values(state.groups);
  }
}

function clearAuthFilesOnly() {
  try {
    fs.rmSync(AUTH_DIR, { recursive: true, force: true });
    fs.mkdirSync(AUTH_DIR, { recursive: true });
  } catch {}
}

function scheduleReconnect(delayMs) {
  if (state.reconnectTimer) {
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = null;
  }
  state.reconnectTimer = setTimeout(() => {
    state.reconnectTimer = null;
    startSocket();
  }, delayMs);
}

async function startSocket() {
  if (state.starting) return;
  state.starting = true;
  try {
    if (state.reconnectTimer) {
      clearTimeout(state.reconnectTimer);
      state.reconnectTimer = null;
    }
    if (state.sock) {
      try { state.sock.ev.removeAllListeners(); } catch {}
      try { state.sock.end?.(undefined); } catch {}
      state.sock = null;
    }

    state.connState = 'connecting';
    state.readyForPair = false;
    await credsSaveChain.catch(() => {});
    console.log(\`[A30-WA] Iniciando socket Baileys v\${INSTALLED_BAILEYS_VERSION} (Node \${process.version})...\`);
    if (typeof makeWASocket !== 'function') {
      throw new Error('Falha ao carregar funcao makeWASocket do Baileys');
    }
    const { state: authState, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    let version;
    try {
      const fetchFn =
        typeof fetchLatestWaWebVersion === 'function'
          ? fetchLatestWaWebVersion
          : typeof fetchLatestBaileysVersion === 'function'
            ? fetchLatestBaileysVersion
            : null;
      if (fetchFn) {
        const latest = await Promise.race([
          fetchFn(),
          new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 7000)),
        ]);
        if (Array.isArray(latest?.version) && latest?.isLatest !== false) {
          version = latest.version;
          state.waWebVersion = version.join('.');
          console.log('[A30-WA] Versão WhatsApp Web:', state.waWebVersion);
        } else {
          console.log('[A30-WA] Usando versão embutida do Baileys 7.1 (fetch WA Web não retornou isLatest).');
        }
      }
    } catch {
      version = undefined;
    }

    const useAltBrowser = state.consecutiveFailures % 2 === 1;
    const browserTuple = useAltBrowser
      ? (Browsers && typeof Browsers.windows === 'function'
          ? Browsers.windows('Chrome')
          : ['Windows', 'Chrome', '10.0.22631'])
      : (Browsers && typeof Browsers.macOS === 'function'
          ? Browsers.macOS('Chrome')
          : ['Mac OS', 'Chrome', '14.4.1']);

    const authConfig =
      typeof makeCacheableSignalKeyStore === 'function'
        ? {
            creds: authState.creds,
            keys: makeCacheableSignalKeyStore(authState.keys, logger),
          }
        : authState;

    const sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: authConfig,
      logger,
      printQRInTerminal: false,
      browser: browserTuple,
      countryCode: 'BR',
      syncFullHistory: false,
      markOnlineOnConnect: false,
      qrTimeout: 45000,
      connectTimeoutMs: 45000,
      defaultQueryTimeoutMs: 60000,
    });
    state.sock = sock;
    setTimeout(() => {
      if (state.sock === sock) state.readyForPair = true;
    }, 1800);

    sock.ev.on('creds.update', () => {
      credsSaveChain = credsSaveChain
        .then(() => saveCreds())
        .catch((err) => {
          console.error('[A30-WA] Erro ao salvar creds:', err?.message || err);
        });
    });

    sock.ev.on('contacts.upsert', (contacts) => {
      if (!Array.isArray(contacts)) return;
      for (const c of contacts) upsertContact(c);
      scheduleSaveStore();
    });

    sock.ev.on('contacts.update', (contacts) => {
      if (!Array.isArray(contacts)) return;
      for (const c of contacts) upsertContact(c);
      scheduleSaveStore();
    });

    sock.ev.on('chats.upsert', (chats) => {
      if (!Array.isArray(chats)) return;
      for (const ch of chats) {
        if (!ch?.id || ch.id === 'status@broadcast' || String(ch.id).endsWith('@broadcast')) continue;
        const jid = resolveCanonicalJid(ch.id);
        const tsRaw = Number(ch.conversationTimestamp || 0);
        const tsMs = tsRaw ? (tsRaw > 1e12 ? tsRaw : tsRaw * 1000) : 0;
        const cur = state.chats[jid] || { jid, unreadCount: 0, lastTimestamp: 0, lastMessagePreview: '' };
        const cleanChName = ch.name && !isPlaceholderName(ch.name, jid) ? String(ch.name).trim() : '';
        if (cleanChName && !jid.endsWith('@g.us')) {
          upsertContact({ id: jid, name: cleanChName });
        }
        state.chats[jid] = {
          ...cur,
          isGroup: jid.endsWith('@g.us'),
          name: cleanChName || resolveContactName(jid, cur.name),
          unreadCount: typeof ch.unreadCount === 'number' ? ch.unreadCount : cur.unreadCount,
          lastTimestamp: Math.max(cur.lastTimestamp || 0, tsMs),
        };
      }
      scheduleSaveStore();
    });

    sock.ev.on('chats.update', (updates) => {
      if (!Array.isArray(updates)) return;
      for (const u of updates) {
        if (!u?.id) continue;
        const jid = resolveCanonicalJid(u.id);
        const cur = state.chats[jid] || { jid, name: resolveContactName(jid), isGroup: jid.endsWith('@g.us'), unreadCount: 0, lastTimestamp: 0, lastMessagePreview: '' };
        if (u.name && !isPlaceholderName(u.name, jid)) {
          cur.name = String(u.name).trim();
          if (!jid.endsWith('@g.us')) upsertContact({ id: jid, name: cur.name });
        }
        if (typeof u.unreadCount === 'number') cur.unreadCount = u.unreadCount;
        if (u.conversationTimestamp) {
          const tsRaw = Number(u.conversationTimestamp);
          cur.lastTimestamp = Math.max(cur.lastTimestamp || 0, tsRaw > 1e12 ? tsRaw : tsRaw * 1000);
        }
        state.chats[jid] = cur;
      }
      scheduleSaveStore();
    });

    sock.ev.on('groups.upsert', (groups) => {
      if (!Array.isArray(groups)) return;
      for (const g of groups) storeGroupMetadata(g);
      scheduleSaveStore();
    });

    sock.ev.on('groups.update', (updates) => {
      if (!Array.isArray(updates)) return;
      for (const u of updates) {
        if (!u?.id) continue;
        const gid = normalizeBaseJid(u.id);
        const cur = state.groups[gid] || { jid: gid, participants: [] };
        state.groups[gid] = {
          ...cur,
          ...(u.subject ? { subject: u.subject } : {}),
          ...(u.desc !== undefined ? { desc: u.desc } : {}),
          ...(u.announce !== undefined ? { announce: u.announce } : {}),
        };
        if (u.subject && state.chats[gid]) {
          state.chats[gid].name = u.subject;
        }
      }
      scheduleSaveStore();
    });

    sock.ev.on('group-participants.update', () => {
      syncGroupsMetadata();
    });

    sock.ev.on('messaging-history.set', async ({ chats, contacts, messages }) => {
      try {
        if (Array.isArray(contacts)) {
          for (const c of contacts) upsertContact(c);
        }
        if (Array.isArray(chats)) {
          for (const ch of chats) {
            if (!ch?.id || ch.id === 'status@broadcast' || String(ch.id).endsWith('@broadcast')) continue;
            const jid = resolveCanonicalJid(ch.id);
            const tsRaw = Number(ch.conversationTimestamp || 0);
            const tsMs = tsRaw ? (tsRaw > 1e12 ? tsRaw : tsRaw * 1000) : 0;
            const cur = state.chats[jid] || { jid, unreadCount: 0, lastTimestamp: 0, lastMessagePreview: '' };
            const cleanChName = ch.name && !isPlaceholderName(ch.name, jid) ? String(ch.name).trim() : '';
            if (cleanChName && !jid.endsWith('@g.us')) {
              upsertContact({ id: jid, name: cleanChName });
            }
            state.chats[jid] = {
              ...cur,
              isGroup: jid.endsWith('@g.us'),
              name: cleanChName || resolveContactName(jid, cur.name),
              unreadCount: typeof ch.unreadCount === 'number' ? ch.unreadCount : cur.unreadCount,
              lastTimestamp: Math.max(cur.lastTimestamp || 0, tsMs),
            };
          }
        }
        if (Array.isArray(messages)) {
          console.log(\`[A30-WA] Histórico recebido: \${messages.length} mensagens, \${chats?.length || 0} conversas, \${contacts?.length || 0} contatos.\`);
          for (const rawMsg of messages.slice(-600)) {
            const entry = await normalizeWaMessage(rawMsg, sock, false, false);
            if (entry) addMessage(entry);
          }
        }
        scheduleSaveStore();
      } catch {}
    });

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr, isNewLogin } = update;
      if (isNewLogin) {
        console.log('[A30-WA] Novo pareamento recebido (isNewLogin=true), aguardando reinício 515...');
        state.qrCodeDataUrl = '';
        state.connState = 'connecting';
      }
      if (qr) {
        console.log('[A30-WA] QR Code gerado e pronto para leitura.');
        state.connState = 'qr';
        state.connected = false;
        state.readyForPair = true;
        state.consecutiveFailures = 0;
        state.lastError = '';
        try {
          state.qrCodeDataUrl = await QRCode.toDataURL(qr, { width: 280, margin: 1 });
          state.qrUpdatedAt = Date.now();
        } catch (qrErr) {
          state.qrCodeDataUrl = '';
          state.qrUpdatedAt = 0;
          state.lastError = qrErr?.message || 'Erro ao gerar imagem QR';
        }
      }
      if (connection === 'open') {
        console.log('[A30-WA] WhatsApp conectado com sucesso!');
        state.connState = 'connected';
        state.connected = true;
        state.qrCodeDataUrl = '';
        state.qrUpdatedAt = 0;
        state.pairingCode = '';
        state.lastError = '';
        state.consecutiveFailures = 0;
        const me = sock.user || {};
        state.phoneNumber = String(me.id || '').split(':')[0].split('@')[0];
        state.myLid = normalizeBaseJid(me.lid || '');
        state.pushName = String(me.name || '');
        if (state.phoneNumber && state.myLid) {
          linkLidAndPn(state.myLid, \`\${state.phoneNumber}@s.whatsapp.net\`);
        }
        syncGroupsMetadata();
      } else if (connection === 'close') {
        state.connected = false;
        state.readyForPair = false;
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const errMsg = lastDisconnect?.error?.message || 'Conexão WhatsApp encerrada';
        console.log(\`[A30-WA] Conexão fechada (code=\${statusCode ?? 'none'}): \${errMsg}\`);

        if (statusCode === DisconnectReason.restartRequired || statusCode === 515) {
          state.qrCodeDataUrl = '';
          state.connState = 'connecting';
          state.lastError = '';
          await credsSaveChain.catch(() => {});
          scheduleReconnect(900);
          return;
        }

        // Nunca deixar QR expirado de um socket fechado na tela
        state.qrCodeDataUrl = '';
        state.qrUpdatedAt = 0;
        state.consecutiveFailures += 1;
        state.lastError = statusCode ? \`(\${statusCode}) \${errMsg}\` : errMsg;

        const isAuthInvalid =
          statusCode === DisconnectReason.loggedOut ||
          statusCode === DisconnectReason.badSession ||
          statusCode === 401 ||
          statusCode === 403 ||
          (!authState?.creds?.registered && statusCode === 405);

        if (isAuthInvalid) {
          state.pairingCode = '';
          clearAuthFilesOnly();
          if (state.consecutiveFailures >= 5) {
            state.connState = 'error';
            state.lastError = \`Falha repetida ao autenticar no WhatsApp (\${statusCode || 'erro'}). Clique em "Limpar Sessão & Novo QR" para tentar novamente.\`;
            return;
          }
          state.connState = 'connecting';
          scheduleReconnect(1600);
        } else if (statusCode === DisconnectReason.connectionReplaced || statusCode === 440) {
          state.connState = 'error';
          state.lastError = 'Sessão substituída em outro processo (440). Clique em Limpar Sessão & Novo QR.';
        } else {
          if (state.consecutiveFailures >= 6) {
            state.connState = 'error';
            return;
          }
          state.connState = 'connecting';
          scheduleReconnect(3000);
        }
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (!Array.isArray(messages)) return;
      const isNotify = type === 'notify';
      const nowMs = Date.now();
      for (const msg of messages) {
        try {
          const tsRaw = Number(msg?.messageTimestamp || 0);
          const tsMs = tsRaw ? (tsRaw > 1e12 ? tsRaw : tsRaw * 1000) : nowMs;
          const isRecentAppend = type === 'append' && !msg?.key?.fromMe && nowMs - tsMs < 15 * 60_000;
          const isLive = isNotify || isRecentAppend;
          const entry = await normalizeWaMessage(msg, sock, isLive, isLive);
          if (entry) {
            if (isLive && !entry.fromMe) {
              entry.receivedAt = nowMs;
            }
            addMessage(entry);
          }
        } catch {}
      }
    });
  } catch (err) {
    state.connState = 'error';
    state.lastError = err?.message || String(err);
    scheduleReconnect(5000);
  } finally {
    state.starting = false;
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 2_000_000) reject(new Error('Payload too large'));
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, code, data) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', \`http://127.0.0.1:\${PORT}\`);
    if (req.method === 'GET' && url.pathname === '/status') {
      return sendJson(res, 200, {
        bridgeInstalled: true,
        bridgeRunning: true,
        bridgeVersion: BRIDGE_VERSION,
        connected: state.connected,
        state: state.connState,
        qrCodeDataUrl: state.qrCodeDataUrl || undefined,
        qrUpdatedAt: state.qrUpdatedAt || undefined,
        pairingCode: state.pairingCode || undefined,
        baileysVersion: INSTALLED_BAILEYS_VERSION,
        waWebVersion: state.waWebVersion || undefined,
        phoneNumber: state.phoneNumber || undefined,
        pushName: state.pushName || undefined,
        lastError: state.lastError || undefined,
        messageCount: state.messages.length,
        historyCount: state.messages.length,
        chatCount: Object.keys(state.chats).length,
        groupCount: Object.keys(state.groups).length,
        contactCount: Object.keys(state.contacts).length,
      });
    }
    if (req.method === 'GET' && url.pathname === '/groups') {
      const refresh = url.searchParams.get('refresh') === '1';
      const includeParticipants = url.searchParams.get('includeParticipants') === '1';
      const limit = Math.min(Number(url.searchParams.get('limit') || 60), 150);
      const q = String(url.searchParams.get('search') || '').trim().toLowerCase();
      if (state.connected && (refresh || Object.keys(state.groups).length === 0)) {
        await syncGroupsMetadata();
      }
      let list = Object.values(state.groups).map((g) => {
        const resolvedParticipants = includeParticipants
          ? (g.participants || []).slice(0, 60).map((p) => ({
              jid: p.jid,
              name: resolveContactName(p.jid, p.name),
              admin: p.admin,
            }))
          : undefined;
        const chatMeta = state.chats[g.jid];
        return {
          jid: g.jid,
          subject: g.subject,
          desc: g.desc || undefined,
          size: g.size || (g.participants || []).length || 0,
          myRole: g.myRole || 'member',
          announce: Boolean(g.announce),
          isCommunity: Boolean(g.isCommunity),
          lastMessagePreview: chatMeta?.lastMessagePreview || undefined,
          lastTimestamp: chatMeta?.lastTimestamp || 0,
          ...(resolvedParticipants ? { participants: resolvedParticipants } : {}),
        };
      });
      if (q) {
        list = list.filter(
          (g) =>
            String(g.subject || '').toLowerCase().includes(q) ||
            String(g.desc || '').toLowerCase().includes(q) ||
            String(g.jid || '').toLowerCase().includes(q)
        );
      }
      list.sort((a, b) => (b.lastTimestamp || 0) - (a.lastTimestamp || 0) || a.subject.localeCompare(b.subject));
      return sendJson(res, 200, {
        groups: list.slice(0, limit),
        total: list.length,
        syncedAt: state.groupsSyncedAt,
      });
    }
    if (req.method === 'GET' && url.pathname === '/contacts') {
      const limit = Math.min(Number(url.searchParams.get('limit') || 60), 200);
      const q = String(url.searchParams.get('search') || '').trim().toLowerCase();
      const seen = new Set();
      let list = [];
      for (const [k, c] of Object.entries(state.contacts)) {
        const canon = resolveCanonicalJid(c.id || k);
        if (!canon || canon.endsWith('@g.us') || seen.has(canon)) continue;
        seen.add(canon);
        const resolved = resolveContactName(canon);
        const phone = canon.endsWith('@s.whatsapp.net') ? formatPhoneFallback(canon) : '';
        list.push({
          jid: canon,
          phone,
          name: resolved,
          savedName: c.name || undefined,
          pushName: c.notify || undefined,
          verifiedName: c.verifiedName || undefined,
        });
      }
      if (q) {
        list = list.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            c.jid.toLowerCase().includes(q) ||
            c.phone.toLowerCase().includes(q)
        );
      }
      list.sort((a, b) => a.name.localeCompare(b.name));
      return sendJson(res, 200, { contacts: list.slice(0, limit), total: list.length });
    }
    if (req.method === 'GET' && url.pathname === '/chats') {
      const limit = Math.min(Number(url.searchParams.get('limit') || 50), 120);
      const q = String(url.searchParams.get('search') || '').trim().toLowerCase();
      const countsByJid = {};
      for (const m of state.messages) {
        const canon = resolveCanonicalJid(m.threadId);
        countsByJid[canon] = (countsByJid[canon] || 0) + 1;
      }
      const dedup = new Map();
      for (const ch of Object.values(state.chats)) {
        const canon = resolveCanonicalJid(ch.jid);
        if (!canon || canon === 'status@broadcast' || canon.endsWith('@broadcast')) continue;
        const isGroup = canon.endsWith('@g.us');
        const grp = isGroup ? state.groups[canon] : undefined;
        const prev = dedup.get(canon);
        const merged = {
          jid: canon,
          name: resolveContactName(canon, isGroup ? undefined : ch.name),
          isGroup,
          ...(grp ? { groupSize: grp.size, myRole: grp.myRole } : {}),
          unreadCount: (prev?.unreadCount || 0) + (ch.unreadCount || 0),
          lastTimestamp: Math.max(prev?.lastTimestamp || 0, ch.lastTimestamp || 0),
          lastMessagePreview:
            (ch.lastTimestamp || 0) >= (prev?.lastTimestamp || 0)
              ? ch.lastMessagePreview || prev?.lastMessagePreview || ''
              : prev?.lastMessagePreview || '',
          storedMessages: countsByJid[canon] || 0,
        };
        dedup.set(canon, merged);
      }
      let list = Array.from(dedup.values());
      if (q) {
        list = list.filter(
          (c) =>
            String(c.name || '').toLowerCase().includes(q) ||
            String(c.jid || '').toLowerCase().includes(q) ||
            String(c.lastMessagePreview || '').toLowerCase().includes(q)
        );
      }
      list.sort((a, b) => (b.lastTimestamp || 0) - (a.lastTimestamp || 0));
      return sendJson(res, 200, { chats: list.slice(0, limit), total: list.length });
    }
    if (req.method === 'GET' && url.pathname === '/messages') {
      const limit = Math.min(Number(url.searchParams.get('limit') || 60), 250);
      const includeFromMe = url.searchParams.get('includeFromMe') === '1';
      const jidFilter = String(url.searchParams.get('jid') || '').trim().toLowerCase();
      const q = String(url.searchParams.get('query') || '').trim().toLowerCase();
      let enriched = state.messages.map(enrichMessageForRead);
      if (!includeFromMe) {
        enriched = enriched.filter((m) => !m.fromMe);
      }
      if (jidFilter) {
        enriched = enriched.filter(
          (m) =>
            String(m.threadId || '').toLowerCase().includes(jidFilter) ||
            String(m.chatName || '').toLowerCase().includes(jidFilter) ||
            String(m.groupSubject || '').toLowerCase().includes(jidFilter) ||
            String(m.sender || '').toLowerCase().includes(jidFilter)
        );
      }
      if (q) {
        enriched = enriched.filter(
          (m) =>
            String(m.body || '').toLowerCase().includes(q) ||
            String(m.sender || '').toLowerCase().includes(q) ||
            String(m.chatName || '').toLowerCase().includes(q) ||
            String(m.sourceLabel || '').toLowerCase().includes(q)
        );
      }
      return sendJson(res, 200, { messages: enriched.slice(0, limit), totalStored: state.messages.length });
    }
    if (req.method === 'POST' && url.pathname === '/contacts/merge') {
      const body = await readJsonBody(req);
      const list = Array.isArray(body.contacts) ? body.contacts : [];
      let mergedCount = 0;
      for (const item of list.slice(0, 800)) {
        const name = String(item?.name || '').trim();
        let digits = String(item?.phone || item?.digits || '').replace(/[^0-9]/g, '');
        if (!name || digits.length < 8) continue;
        if (digits.length === 10 || digits.length === 11) digits = \`55\${digits}\`;
        const pnJid = \`\${digits}@s.whatsapp.net\`;
        upsertContact({ id: pnJid, name });
        if (state.chats[pnJid]) {
          state.chats[pnJid].name = name;
        }
        mergedCount += 1;
      }
      if (mergedCount > 0) scheduleSaveStore();
      return sendJson(res, 200, { ok: true, mergedCount, totalContacts: Object.keys(state.contacts).length });
    }
    if (req.method === 'POST' && url.pathname === '/send') {
      if (!state.sock || !state.connected) {
        return sendJson(res, 409, { error: 'WhatsApp não está conectado no hospedeiro.' });
      }
      const body = await readJsonBody(req);
      let to = String(body.to || '').trim();
      const text = String(body.text || '').trim();
      if (!to || !text) {
        return sendJson(res, 400, { error: 'Campos to e text são obrigatórios.' });
      }
      if (!to.includes('@')) {
        let digits = to.replace(/[^0-9]/g, '');
        if (digits.length === 10 || digits.length === 11) {
          digits = \`55\${digits}\`;
        }
        if (digits.length >= 8) {
          let pnJid = \`\${digits}@s.whatsapp.net\`;
          if (typeof state.sock.onWhatsApp === 'function') {
            try {
              const check = await state.sock.onWhatsApp(digits);
              if (Array.isArray(check) && check[0]?.jid) {
                pnJid = check[0].jid;
              }
            } catch {}
          }
          to = pnJid;
        } else {
          const normQuery = to
            .normalize('NFD')
            .replace(/[\\u0300-\\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9\\s]/g, ' ')
            .replace(/\\s+/g, ' ')
            .trim();
          const tokens = normQuery.split(/\\s+/).filter((t) => t.length >= 2);
          const scoreLabel = (label) => {
            const norm = String(label || '')
              .normalize('NFD')
              .replace(/[\\u0300-\\u036f]/g, '')
              .toLowerCase()
              .replace(/[^a-z0-9\\s]/g, ' ')
              .replace(/\\s+/g, ' ')
              .trim();
            if (!norm) return 0;
            if (norm === normQuery) return 120;
            if (norm.includes(normQuery)) return 90;
            if (tokens.length === 0) return 0;
            const hits = tokens.filter((tk) => norm.includes(tk)).length;
            if (hits === tokens.length) return 75;
            if (hits > 0 && tokens.length >= 2) return hits * 25;
            return 0;
          };
          let bestJid = '';
          let bestScore = 0;
          for (const ch of Object.values(state.chats)) {
            const sc = scoreLabel(resolveContactName(ch.jid, ch.name));
            if (sc > bestScore) {
              bestScore = sc;
              bestJid = resolveCanonicalJid(ch.jid);
            }
          }
          for (const [k, c] of Object.entries(state.contacts)) {
            const canon = resolveCanonicalJid(c.id || k);
            const sc = scoreLabel(c.name || c.verifiedName || c.notify || resolveContactName(canon));
            if (sc > bestScore) {
              bestScore = sc;
              bestJid = canon;
            }
          }
          for (const m of state.messages) {
            if (m.fromMe) continue;
            const canon = resolveCanonicalJid(m.threadId || m.senderAddress || '');
            const sc = scoreLabel(m.sender || m.chatName || '');
            if (sc > bestScore) {
              bestScore = sc;
              bestJid = canon;
            }
          }
          if (!bestJid) {
            return sendJson(res, 400, { error: \`Contato ou número não encontrado: \${to}\` });
          }
          to = bestJid;
        }
      }
      let sent;
      try {
        sent = await state.sock.sendMessage(to, { text });
      } catch (sendErr) {
        const altJid =
          state.lidToPn[to] ||
          state.pnToLid[to] ||
          (to.endsWith('@lid') ? state.lidToPn[normalizeBaseJid(to)] : state.pnToLid[normalizeBaseJid(to)]);
        if (altJid && altJid !== to) {
          sent = await state.sock.sendMessage(altJid, { text });
          to = altJid;
        } else {
          throw sendErr;
        }
      }
      const canonicalTo = resolveCanonicalJid(to);
      for (const m of state.messages) {
        if (resolveCanonicalJid(m.threadId) === canonicalTo && !m.fromMe && m.unread) {
          m.unread = false;
        }
      }
      if (state.chats[canonicalTo]) {
        state.chats[canonicalTo].unreadCount = 0;
      }
      addMessage({
        id: \`wa-\${sent?.key?.id || Date.now()}\`,
        channel: 'whatsapp',
        externalId: String(sent?.key?.id || \`out-\${Date.now()}\`),
        threadId: canonicalTo,
        sender: \`Você → \${resolveContactName(canonicalTo)}\`,
        senderAddress: canonicalTo,
        preview: text.slice(0, 140),
        body: text,
        timestamp: Date.now(),
        unread: false,
        fromMe: true,
        isGroup: canonicalTo.endsWith('@g.us'),
        mediaType: 'none',
        sourceLabel: canonicalTo.endsWith('@g.us') ? \`Grupo WhatsApp · \${resolveContactName(canonicalTo)}\` : 'WhatsApp Pessoal',
      });
      return sendJson(res, 200, { ok: true, id: sent?.key?.id || '', resolvedTo: canonicalTo });
    }
    if (req.method === 'POST' && url.pathname === '/pairing-code') {
      if (state.connected) {
        return sendJson(res, 400, { error: 'WhatsApp já está conectado.' });
      }
      if (!state.sock || state.connState === 'error' || state.connState === 'stopped' || state.pairingCode) {
        state.consecutiveFailures = 0;
        state.pairingCode = '';
        clearAuthFilesOnly();
        startSocket();
      }
      for (let i = 0; i < 24 && (!state.sock || !state.readyForPair); i++) {
        await new Promise((r) => setTimeout(r, 400));
      }
      if (!state.sock) {
        return sendJson(res, 409, { error: 'Socket WhatsApp ainda inicializando. Aguarde alguns segundos e tente novamente.' });
      }
      const body = await readJsonBody(req);
      let digits = String(body.phone || '').replace(/[^0-9]/g, '');
      if (digits.length === 10 || digits.length === 11) {
        digits = \`55\${digits}\`;
      }
      if (digits.length < 11) {
        return sendJson(res, 400, { error: 'Informe o número completo com DDI + DDD (ex: 5511999999999).' });
      }
      try {
        const rawCode = await state.sock.requestPairingCode(digits);
        const formatted = String(rawCode || '').length === 8
          ? \`\${String(rawCode).slice(0, 4)}-\${String(rawCode).slice(4)}\`
          : String(rawCode || '');
        state.pairingCode = formatted;
        console.log('[A30-WA] Código de pareamento gerado com sucesso.');
        return sendJson(res, 200, { ok: true, code: formatted, phone: digits });
      } catch (pairErr) {
        const msg = pairErr?.message || String(pairErr);
        console.log(\`[A30-WA] Falha ao gerar código de pareamento: \${msg}\`);
        return sendJson(res, 400, {
          error: \`Falha ao gerar código de pareamento (\${msg}). Clique em "Limpar Sessão & Novo QR" e tente novamente.\`,
        });
      }
    }
    if (req.method === 'POST' && url.pathname === '/logout') {
      try {
        if (state.sock && state.connected) await state.sock.logout();
      } catch {}
      clearAuthFilesOnly();
      try {
        if (fs.existsSync(STORE_PATH)) fs.unlinkSync(STORE_PATH);
      } catch {}
      state.connected = false;
      state.connState = 'connecting';
      state.qrCodeDataUrl = '';
      state.pairingCode = '';
      state.lastError = '';
      state.messages = [];
      state.chats = {};
      state.groups = {};
      state.contacts = {};
      state.lidToPn = {};
      state.pnToLid = {};
      scheduleReconnect(500);
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/shutdown') {
      sendJson(res, 200, { ok: true });
      setTimeout(() => process.exit(0), 120);
      return;
    }
    sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    sendJson(res, 500, { error: err?.message || String(err) });
  }
});

server.on('error', (err) => {
  console.error(\`[A30-WA] Erro no servidor HTTP porta \${PORT}: \${err?.message || err}\`);
  process.exit(1);
});

const shutdownBridge = () => {
  try {
    server.close();
  } catch {}
  try {
    if (state.sock) state.sock.end(undefined);
  } catch {}
  process.exit(0);
};

process.on('SIGTERM', shutdownBridge);
process.on('SIGINT', shutdownBridge);

server.listen(PORT, '127.0.0.1', () => {
  console.log(\`[A30-WA] Bridge HTTP ouvindo em 127.0.0.1:\${PORT}\`);
  startSocket();
});
`;

export const TELEGRAM_PERSONAL_BRIDGE_PY = `#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Bridge Telegram Pessoal (Telethon + aiohttp) para A30 Command — Celular Hospedeiro
Escuta exclusivamente em 127.0.0.1:8782.
"""
import asyncio
import base64
import json
import os
from pathlib import Path
from typing import Optional

from aiohttp import web
from telethon import TelegramClient
from telethon.errors import SessionPasswordNeededError

PORT = int(os.environ.get("A30_TG_PORT", "8782"))
BASE_DIR = Path.home() / "agente_a30" / "bridges" / "telegram"
BASE_DIR.mkdir(parents=True, exist_ok=True)
CONFIG_PATH = BASE_DIR / "config.json"
SESSION_PATH = str(BASE_DIR / "telegram_personal")


class TelegramBridgeState:
    def __init__(self) -> None:
        self.client: Optional[TelegramClient] = None
        self.api_id: Optional[int] = None
        self.api_hash: str = ""
        self.phone: str = ""
        self.phone_code_hash: str = ""
        self.auth_step: str = "needs_config"  # needs_config | awaiting_code | awaiting_password | connected | error
        self.account_name: str = ""
        self.username: str = ""
        self.last_error: str = ""
        self.load_config()

    def load_config(self) -> None:
        if CONFIG_PATH.exists():
            try:
                data = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
                self.api_id = int(data["api_id"]) if data.get("api_id") else None
                self.api_hash = str(data.get("api_hash", "")).strip()
                self.phone = str(data.get("phone", "")).strip()
            except Exception:
                pass

    def save_config(self, api_id: int, api_hash: str, phone: str) -> None:
        self.api_id = api_id
        self.api_hash = api_hash
        self.phone = phone
        CONFIG_PATH.write_text(
            json.dumps({"api_id": api_id, "api_hash": api_hash, "phone": phone}, indent=2),
            encoding="utf-8",
        )
        try:
            os.chmod(CONFIG_PATH, 0o600)
        except Exception:
            pass

    async def ensure_client(self) -> Optional[TelegramClient]:
        if not self.api_id or not self.api_hash:
            self.auth_step = "needs_config"
            return None
        if self.client is None:
            self.client = TelegramClient(SESSION_PATH, self.api_id, self.api_hash)
        if not self.client.is_connected():
            await self.client.connect()
        if await self.client.is_user_authorized():
            me = await self.client.get_me()
            self.auth_step = "connected"
            self.account_name = " ".join(p for p in [getattr(me, "first_name", ""), getattr(me, "last_name", "")] if p).strip()
            self.username = getattr(me, "username", "") or ""
            self.last_error = ""
        elif self.auth_step == "needs_config":
            self.auth_step = "needs_config"
        return self.client


bridge = TelegramBridgeState()


def mask_phone(phone: str) -> str:
    if len(phone) <= 4:
        return phone
    return f"{phone[:4]}***{phone[-3:]}"


async def serialize_tg_msg(client: TelegramClient, msg, chat_name: str, chat_id: int, source_label: str, username: Optional[str], download_photo: bool = True):
    text = (msg.message or "").strip()
    media_type = "none"
    media_mime = None
    media_b64 = None
    if msg.photo:
        media_type = "image"
        media_mime = "image/jpeg"
        if not text:
            text = "[Foto no Telegram]"
        if download_photo:
            try:
                raw = await client.download_media(msg, file=bytes)
                if isinstance(raw, (bytes, bytearray)) and len(raw) <= 1_200_000:
                    media_b64 = base64.b64encode(raw).decode("ascii")
            except Exception:
                pass
    elif msg.voice or msg.audio:
        media_type = "audio"
        media_mime = "audio/ogg"
        if not text:
            text = "[Áudio no Telegram]"
    elif msg.document:
        media_type = "document"
        if not text:
            text = "[Documento no Telegram]"

    if not text:
        return None

    from_me = bool(getattr(msg, "out", False))
    sender_display = f"Você → {chat_name}" if from_me else chat_name
    return {
        "id": f"tg-{chat_id}-{msg.id}",
        "channel": "telegram",
        "externalId": str(msg.id),
        "threadId": str(chat_id),
        "sender": sender_display,
        "senderAddress": f"@{username}" if username else str(chat_id),
        "preview": text[:140],
        "body": text,
        "timestamp": int(msg.date.timestamp() * 1000) if msg.date else 0,
        "unread": False if from_me else bool(getattr(msg, "unread", False)),
        "fromMe": from_me,
        "mediaType": media_type,
        "mediaMime": media_mime,
        "mediaBase64": media_b64,
        "sourceLabel": source_label,
    }


async def handle_status(request: web.Request) -> web.Response:
    try:
        await bridge.ensure_client()
    except Exception as e:
        bridge.last_error = str(e)
    return web.json_response({
        "bridgeInstalled": True,
        "bridgeRunning": True,
        "connected": bridge.auth_step == "connected",
        "state": bridge.auth_step,
        "accountName": bridge.account_name or None,
        "username": bridge.username or None,
        "phoneMasked": mask_phone(bridge.phone) if bridge.phone else None,
        "hasApiConfig": bool(bridge.api_id and bridge.api_hash),
        "lastError": bridge.last_error or None,
    })


async def handle_auth_start(request: web.Request) -> web.Response:
    try:
        data = await request.json()
        api_id = int(data.get("apiId") or data.get("api_id") or 0)
        api_hash = str(data.get("apiHash") or data.get("api_hash") or "").strip()
        phone = str(data.get("phone") or "").strip()
        if not api_id or not api_hash or not phone:
            return web.json_response({"error": "Informe API ID, API Hash e Telefone (+55...)."}, status=400)

        if bridge.client is not None:
            try:
                await bridge.client.disconnect()
            except Exception:
                pass
            bridge.client = None

        bridge.save_config(api_id, api_hash, phone)
        client = await bridge.ensure_client()
        if client and await client.is_user_authorized():
            return web.json_response({"state": "connected", "connected": True})

        sent = await client.send_code_request(phone)
        bridge.phone_code_hash = sent.phone_code_hash
        bridge.auth_step = "awaiting_code"
        bridge.last_error = ""
        return web.json_response({"state": "awaiting_code", "connected": False})
    except Exception as e:
        bridge.auth_step = "error"
        bridge.last_error = str(e)
        return web.json_response({"error": str(e)}, status=500)


async def handle_auth_verify(request: web.Request) -> web.Response:
    try:
        data = await request.json()
        code = str(data.get("code") or "").strip()
        password = str(data.get("password") or "").strip()
        client = await bridge.ensure_client()
        if client is None:
            return web.json_response({"error": "Configure API ID e API Hash primeiro."}, status=400)

        try:
            if bridge.auth_step == "awaiting_password" and password:
                await client.sign_in(password=password)
            else:
                if not code:
                    return web.json_response({"error": "Informe o código recebido no Telegram."}, status=400)
                try:
                    await client.sign_in(
                        phone=bridge.phone,
                        code=code,
                        phone_code_hash=bridge.phone_code_hash or None,
                    )
                except SessionPasswordNeededError:
                    if password:
                        await client.sign_in(password=password)
                    else:
                        bridge.auth_step = "awaiting_password"
                        return web.json_response({"state": "awaiting_password", "connected": False})
        except SessionPasswordNeededError:
            bridge.auth_step = "awaiting_password"
            return web.json_response({"state": "awaiting_password", "connected": False})

        await bridge.ensure_client()
        return web.json_response({
            "state": bridge.auth_step,
            "connected": bridge.auth_step == "connected",
            "accountName": bridge.account_name,
            "username": bridge.username,
        })
    except Exception as e:
        bridge.last_error = str(e)
        return web.json_response({"error": str(e)}, status=400)


async def handle_dialogs(request: web.Request) -> web.Response:
    try:
        client = await bridge.ensure_client()
        if not client or not await client.is_user_authorized():
            return web.json_response({"dialogs": [], "error": "Telegram pessoal não autenticado."})
        limit = min(int(request.query.get("limit", "35")), 60)
        q = str(request.query.get("search", "")).strip().lower()
        dialogs_out = []
        async for dialog in client.iter_dialogs(limit=50):
            if dialog.archived:
                continue
            title = dialog.name or str(dialog.id)
            username = getattr(dialog.entity, "username", None)
            last_text = (dialog.message.message or "").strip() if dialog.message else ""
            if q and q not in title.lower() and (not username or q not in username.lower()) and q not in last_text.lower():
                continue
            dialogs_out.append({
                "id": str(dialog.id),
                "name": title,
                "username": f"@{username}" if username else None,
                "type": "user" if dialog.is_user else ("group" if dialog.is_group else "channel"),
                "unreadCount": dialog.unread_count,
                "lastMessage": last_text[:140],
                "timestamp": int(dialog.date.timestamp() * 1000) if dialog.date else 0,
            })
            if len(dialogs_out) >= limit:
                break
        return web.json_response({"dialogs": dialogs_out})
    except Exception as e:
        return web.json_response({"dialogs": [], "error": str(e)}, status=500)


async def handle_messages(request: web.Request) -> web.Response:
    try:
        client = await bridge.ensure_client()
        if not client or not await client.is_user_authorized():
            return web.json_response({"messages": [], "error": "Telegram pessoal não autenticado."})

        limit = min(int(request.query.get("limit", "30")), 80)
        target = str(request.query.get("target", "")).strip()
        query = str(request.query.get("query", "")).strip()
        collected = []

        if target:
            entity = None
            if target.lstrip("-").isdigit():
                entity = await client.get_entity(int(target))
            elif target.startswith("@") or target.lower() == "me":
                entity = await client.get_entity(target)
            else:
                q_low = target.lower()
                async for dialog in client.iter_dialogs(limit=40):
                    name = (dialog.name or "").lower()
                    uname = (getattr(dialog.entity, "username", None) or "").lower()
                    if q_low in name or (uname and q_low in uname):
                        entity = dialog.entity
                        break
            if entity is None:
                return web.json_response({"messages": [], "error": f"Conversa '{target}' não encontrada no Telegram."})

            chat_name = getattr(entity, "title", None) or " ".join(
                p for p in [getattr(entity, "first_name", ""), getattr(entity, "last_name", "")] if p
            ).strip() or target
            username = getattr(entity, "username", None)
            chat_id = getattr(entity, "id", 0)
            async for msg in client.iter_messages(entity, limit=limit, search=query or None):
                item = await serialize_tg_msg(client, msg, chat_name, chat_id, "Telegram Pessoal", username, download_photo=False)
                if item:
                    collected.append(item)
            return web.json_response({"messages": collected})

        if query:
            async for msg in client.iter_messages(None, limit=limit, search=query):
                chat = await msg.get_chat()
                chat_name = getattr(chat, "title", None) or " ".join(
                    p for p in [getattr(chat, "first_name", ""), getattr(chat, "last_name", "")] if p
                ).strip() or str(msg.chat_id)
                username = getattr(chat, "username", None)
                item = await serialize_tg_msg(client, msg, chat_name, msg.chat_id or 0, "Telegram Busca", username, download_photo=False)
                if item:
                    collected.append(item)
            return web.json_response({"messages": collected})

        async for dialog in client.iter_dialogs(limit=18):
            if dialog.archived:
                continue
            title = dialog.name or str(dialog.id)
            entity = dialog.entity
            username = getattr(entity, "username", None)
            source_label = "Telegram Pessoal" if dialog.is_user else ("Grupo Telegram" if dialog.is_group else "Canal Telegram")
            msg = dialog.message
            if not msg:
                continue
            item = await serialize_tg_msg(client, msg, title, dialog.id, source_label, username, download_photo=True)
            if item:
                item["unread"] = dialog.unread_count > 0
                collected.append(item)
            if len(collected) >= limit:
                break

        return web.json_response({"messages": collected})
    except Exception as e:
        return web.json_response({"messages": [], "error": str(e)}, status=500)


async def handle_send(request: web.Request) -> web.Response:
    try:
        client = await bridge.ensure_client()
        if not client or not await client.is_user_authorized():
            return web.json_response({"error": "Telegram pessoal não autenticado."}, status=409)
        data = await request.json()
        target = str(data.get("target") or "me").strip()
        text = str(data.get("text") or "").strip()
        reply_to = data.get("replyTo")
        if not text:
            return web.json_response({"error": "Texto da mensagem é obrigatório."}, status=400)

        resolved_target = target
        if target != "me" and (target.lstrip("-").isdigit()):
            resolved_target = int(target)
        kw = {}
        if reply_to and str(reply_to).isdigit():
            kw["reply_to"] = int(reply_to)
        sent = await client.send_message(resolved_target, text, **kw)
        return web.json_response({"ok": True, "id": sent.id})
    except Exception as e:
        return web.json_response({"error": str(e)}, status=500)


async def handle_logout(request: web.Request) -> web.Response:
    try:
        if bridge.client and await bridge.client.is_user_authorized():
            await bridge.client.log_out()
    except Exception:
        pass
    bridge.auth_step = "needs_config"
    bridge.account_name = ""
    bridge.username = ""
    return web.json_response({"ok": True})


async def handle_shutdown(request: web.Request) -> web.Response:
    asyncio.get_event_loop().call_later(0.15, os._exit, 0)
    return web.json_response({"ok": True})


async def init_app() -> web.Application:
    try:
        await bridge.ensure_client()
    except Exception as e:
        bridge.last_error = str(e)
    app = web.Application()
    app.router.add_get("/status", handle_status)
    app.router.add_post("/auth/start", handle_auth_start)
    app.router.add_post("/auth/verify", handle_auth_verify)
    app.router.add_get("/dialogs", handle_dialogs)
    app.router.add_get("/messages", handle_messages)
    app.router.add_post("/send", handle_send)
    app.router.add_post("/logout", handle_logout)
    app.router.add_post("/shutdown", handle_shutdown)
    return app


if __name__ == "__main__":
    web.run_app(init_app(), host="127.0.0.1", port=PORT)
`;
