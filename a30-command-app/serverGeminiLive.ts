import type http from 'node:http';
import {
  Behavior,
  type FunctionDeclaration,
  GoogleGenAI,
  InteractionStatus,
  type LiveServerMessage,
  Modality,
  ThinkingLevel,
  Type,
} from '@google/genai';
import { WebSocket, WebSocketServer } from 'ws';
import {
  archiveEpisodicTurn,
  buildUnifiedMemoryPromptBlock,
  maybeExtractDurableMemoryInBackground,
  recordCriticalErrorAuto,
  searchUnifiedMemory,
  upsertCriticalErrorLesson,
  upsertMemoryFact,
} from './serverMemory.ts';
import type { CriticalErrorSeverity, MemoryFactCategory } from './src/types/a30.ts';

// Live API (BidiGenerateContent) and /voices require v1beta on @google/genai >= 3.x.
let cachedLiveKey = '';
let cachedLiveAi: GoogleGenAI | null = null;

export function getLiveAiClient(): GoogleGenAI {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!cachedLiveAi || key !== cachedLiveKey) {
    cachedLiveKey = key;
    cachedLiveAi = new GoogleGenAI({
      apiKey: key,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedLiveAi;
}

export const GEMINI_LIVE_MODEL = 'gemini-4-live';

export function hasGeminiApiKey(): boolean {
  return Boolean((process.env.GEMINI_API_KEY || '').trim());
}

function cleanMimeType(rawMime: string | undefined, fallback: string): string {
  const base = String(rawMime || '').split(';')[0].trim().toLowerCase();
  if (!base || !base.includes('/')) return fallback;
  if (base === 'audio/opus') return 'audio/ogg';
  return base;
}

export async function generateGeminiTextReply(
  systemInstruction: string,
  userPrompt: string
): Promise<string> {
  if (!hasGeminiApiKey()) {
    throw new Error('GEMINI_API_KEY não configurada no servidor.');
  }
  const resp = await getLiveAiClient().models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: userPrompt,
    config: {
      systemInstruction,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });
  return String(resp.text || '').trim();
}

export async function generateGeminiMultimodalReply(
  systemInstruction: string,
  userPrompt: string,
  media?: { base64: string; mimeType: string }
): Promise<string> {
  if (!hasGeminiApiKey()) {
    throw new Error('GEMINI_API_KEY não configurada no servidor.');
  }
  const parts: Array<Record<string, unknown>> = [];
  if (media?.base64) {
    parts.push({
      inlineData: {
        mimeType: cleanMimeType(media.mimeType, 'image/jpeg'),
        data: media.base64,
      },
    });
  }
  parts.push({ text: userPrompt });

  const resp = await getLiveAiClient().models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: { parts },
    config: {
      systemInstruction,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });
  return String(resp.text || '').trim();
}

export async function transcribeAudioWithGemini(
  base64: string,
  mimeType: string
): Promise<string> {
  if (!hasGeminiApiKey()) {
    throw new Error('GEMINI_API_KEY não configurada no servidor.');
  }
  const cleanMime = cleanMimeType(mimeType, 'audio/ogg');
  const audioPart = {
    inlineData: {
      mimeType: cleanMime,
      data: base64,
    },
  };

  try {
    const resp = await getLiveAiClient().models.generateContent({
      model: 'gemini-3.5-transcribe',
      contents: {
        parts: [
          audioPart,
          {
            text: 'Transcreva este áudio com fidelidade absoluta no idioma falado (português se estiver em português), preservando horários, datas, nomes próprios, números e valores exatamente como foram ditos.',
          },
        ],
      },
    });
    const text = String(resp.text || '').trim();
    if (text) return text;
  } catch {
    // fallback below to gemini-4-hydrogen
  }

  const fallbackResp = await getLiveAiClient().models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        audioPart,
        {
          text: 'Ouça este áudio recebido no WhatsApp e escreva em português a transcrição fiel do que foi dito. Se não houver fala legível, descreva brevemente o som.',
        },
      ],
    },
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });
  return String(fallbackResp.text || '').trim();
}

export async function analyzeMediaWithGemini(
  base64: string,
  mimeType: string,
  kind: 'image' | 'video' | 'document',
  caption?: string,
  fileName?: string
): Promise<string> {
  if (!hasGeminiApiKey()) {
    throw new Error('GEMINI_API_KEY não configurada no servidor.');
  }
  const fallbackMime =
    kind === 'image' ? 'image/jpeg' : kind === 'video' ? 'video/mp4' : 'application/pdf';
  const cleanMime = cleanMimeType(mimeType, fallbackMime);

  const promptByKind =
    kind === 'image'
      ? `Analise esta imagem recebida em uma mensagem (${caption ? `legenda: "${caption}"` : 'sem legenda'}). Descreva com precisão em português o que aparece na imagem e transcreva 100% dos textos visíveis (comprovantes, valores, códigos PIX, datas, horários, erros na tela, placas, nomes ou pedidos). Não invente nada que não esteja visível.`
      : kind === 'video'
        ? `Analise este vídeo recebido (${caption ? `legenda: "${caption}"` : 'sem legenda'}). Descreva em português o que acontece nas cenas, transcreva qualquer fala/áudio relevante e leia textos importantes visíveis.`
        : `Analise este documento recebido (${fileName ? `arquivo: "${fileName}"` : 'documento'}${caption ? `, legenda: "${caption}"` : ''}). Extraia e resuma com precisão em português o conteúdo principal, datas, valores, nomes e qualquer solicitação ou instrução.`;

  const resp = await getLiveAiClient().models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: cleanMime,
            data: base64,
          },
        },
        { text: promptByKind },
      ],
    },
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });
  return String(resp.text || '').trim();
}

export async function analyzeImageDataUrlWithGemini(
  dataUrl: string,
  fileName?: string,
  userQuestion?: string
): Promise<string> {
  if (!hasGeminiApiKey()) {
    throw new Error('GEMINI_API_KEY não configurada no servidor.');
  }
  const match = String(dataUrl || '').match(/^data:([^;,]+);base64,(.+)$/is);
  if (!match) {
    throw new Error('Imagem dataUrl inválida.');
  }
  const mimeType = cleanMimeType(match[1], 'image/png');
  const base64 = match[2].replace(/\s+/g, '');
  const promptText = [
    `Analise cuidadosamente esta imagem${fileName ? ` ("${fileName}")` : ''} enviada no chat.`,
    userQuestion ? `Pergunta/objetivo do usuário: "${userQuestion.slice(0, 300)}"` : '',
    'Forneça uma leitura visual completa e fiel em Português (BR):',
    '1. O que aparece na imagem (cena, objetos, tela, app, documento, gráfico ou erro).',
    '2. TRANSCRIÇÃO EXATA (OCR) de textos, códigos, comandos, URLs, valores, datas e tabelas visíveis.',
    '3. Resposta direta e precisa ao pedido sem inventar detalhes ausentes.',
  ]
    .filter(Boolean)
    .join('\n');

  const resp = await getLiveAiClient().models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        { inlineData: { mimeType, data: base64 } },
        { text: promptText },
      ],
    },
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });
  return String(resp.text || '').trim();
}

export async function generateSpeechWavWithGemini(
  text: string,
  voiceName = 'Kore',
  style = 'Clear, natural, expressive Brazilian Portuguese assistant'
): Promise<{ base64: string; mimeType: string }> {
  if (!hasGeminiApiKey()) {
    throw new Error('GEMINI_API_KEY não configurada no servidor.');
  }
  const cleanText = String(text || '').trim().slice(0, 2200);
  if (!cleanText) {
    throw new Error('Texto vazio para geração de áudio.');
  }
  const allowedVoices = new Set(['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr']);
  const safeVoice = allowedVoices.has(voiceName) ? voiceName : 'Kore';

  const resp = await getLiveAiClient().models.generateContent({
    model: 'gemini-3.8-flash-lite-tts',
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: cleanText,
            speechMetadata: { style },
          } as unknown as { text: string },
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: safeVoice },
        },
      },
    },
  });

  const parts = resp.candidates?.[0]?.content?.parts ?? [];
  for (const part of parts) {
    if (part.inlineData?.data) {
      return {
        base64: part.inlineData.data,
        mimeType: part.inlineData.mimeType || 'audio/wav',
      };
    }
  }
  throw new Error('Gemini TTS não retornou dados de áudio.');
}

export async function generateVisualPromptAndSvgWithGemini(
  userPrompt: string,
  mode: 'english_prompt' | 'svg_art',
  style?: string
): Promise<string> {
  if (!hasGeminiApiKey()) {
    throw new Error('GEMINI_API_KEY não configurada no servidor.');
  }
  if (mode === 'english_prompt') {
    const resp = await getLiveAiClient().models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Translate and enhance this image request into a single concise, vivid English prompt for a photorealistic/artistic image generator (max 55 words, no quotes, no explanation).\nStyle preference: ${style || 'cinematic detailed realism'}.\nUser request: ${userPrompt}`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });
    return String(resp.text || '').trim();
  }

  const svgPrompt = [
    'Generate a clean, richly detailed, colorful standalone SVG vector illustration (<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">) representing the exact subject requested by the user.',
    'Rules:',
    '- Output ONLY the raw <svg ...>...</svg> markup, with no markdown fences and no explanation.',
    '- Use <defs> with radialGradient / linearGradient, sky/environment background, shadows, highlights, layered organic shapes (<path>, <ellipse>, <circle>, <polygon>), and expressive recognizable features.',
    '- Do NOT use external <image href=...> links or <script>. Everything must be self-contained SVG geometry.',
    style ? `Visual style: ${style}` : 'Visual style: detailed colorful digital vector illustration',
    `Subject: ${userPrompt}`,
  ].join('\n');

  const resp = await getLiveAiClient().models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: svgPrompt,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });
  return String(resp.text || '').trim();
}

export interface GeminiLiveVoiceSummary {
  id: string;
  display_name: string;
  description?: string;
  gender?: string;
  language_code?: string;
}

let cachedVoices: { items: GeminiLiveVoiceSummary[]; fetchedAt: number } | null = null;
const VOICES_CACHE_TTL_MS = 10 * 60 * 1000;

export async function listGeminiLiveVoices(): Promise<GeminiLiveVoiceSummary[]> {
  if (!hasGeminiApiKey()) {
    throw new Error('GEMINI_API_KEY não configurada no servidor.');
  }
  if (cachedVoices && Date.now() - cachedVoices.fetchedAt < VOICES_CACHE_TTL_MS) {
    return cachedVoices.items;
  }

  const resp = await getLiveAiClient().voices.list({
    type: ['prebuilt'],
    page_size: 100,
  });

  const voices = Array.isArray(resp.voices)
    ? resp.voices
        .filter((v) => typeof v.id === 'string' && v.id.trim().length > 0)
        .map((v) => ({
          id: String(v.id),
          display_name: String(v.display_name || v.id),
          description: v.description ? String(v.description) : undefined,
          gender: v.gender ? String(v.gender) : undefined,
          language_code: v.language_code ? String(v.language_code) : undefined,
        }))
    : [];

  cachedVoices = { items: voices, fetchedAt: Date.now() };
  return voices;
}

export interface GeminiLiveHostContextDeps {
  getSessionHostSummary: (sessionId: string) => Promise<Record<string, unknown>>;
  getFullServerContext?: (sessionId: string) => Promise<Record<string, unknown>>;
  getLiveMemoryPrompt?: (sessionId: string) => Promise<string>;
  executeLiveAgentAction?: (
    sessionId: string,
    toolName: string,
    args: Record<string, unknown>
  ) => Promise<{ output: string }>;
}

const consultarEstadoA30Tool: FunctionDeclaration = {
  name: 'consultar_estado_a30',
  description:
    'Consulta o estado ao vivo do celular hospedeiro Galaxy A30 conectado (RAM, bateria, temperatura, status do servidor, Signal 9 guard e websocket). Use quando o usuário perguntar como está o celular A30.',
  behavior: Behavior.NON_BLOCKING,
  parameters: {
    type: Type.OBJECT,
    properties: {
      detalhar: {
        type: Type.BOOLEAN,
        description: 'Se true, inclui resumo de alertas do Signal 9.',
      },
    },
  },
};

const consultarMemoriaA30Tool: FunctionDeclaration = {
  name: 'consultar_memoria_a30',
  description:
    'Pesquisa na memória unificada permanente do A30 Command (fatos do usuário, erros críticos passados, dossiês de contatos e histórico de todas as abas e chamadas).',
  behavior: Behavior.NON_BLOCKING,
  parameters: {
    type: Type.OBJECT,
    properties: {
      consulta: {
        type: Type.STRING,
        description: 'Palavras-chave para buscar na memória.',
      },
    },
    required: ['consulta'],
  },
};

const salvarMemoriaA30Tool: FunctionDeclaration = {
  name: 'salvar_memoria_a30',
  description:
    'Salva imediatamente um fato permanente ou preferência dita pelo usuário durante a chamada de vídeo na memória unificada de todas as abas.',
  behavior: Behavior.NON_BLOCKING,
  parameters: {
    type: Type.OBJECT,
    properties: {
      categoria: { type: Type.STRING, description: 'user_profile, preference, system, project ou workflow' },
      assunto: { type: Type.STRING, description: 'Título curto do fato.' },
      conteudo: { type: Type.STRING, description: 'Conteúdo completo a lembrar.' },
      importancia: { type: Type.NUMBER, description: '1, 2 ou 3.' },
    },
    required: ['assunto', 'conteudo'],
  },
};

const registrarErroCriticoA30Tool: FunctionDeclaration = {
  name: 'registrar_erro_critico_a30',
  description:
    'Registra um erro crítico relatado pelo usuário ou detectado no sistema junto com a regra de prevenção para nunca repetir.',
  behavior: Behavior.NON_BLOCKING,
  parameters: {
    type: Type.OBJECT,
    properties: {
      resumo_erro: { type: Type.STRING },
      causa_raiz: { type: Type.STRING },
      regra_prevencao: { type: Type.STRING },
      severidade: { type: Type.STRING },
    },
    required: ['resumo_erro', 'regra_prevencao'],
  },
};

const analisarServidorA30Tool: FunctionDeclaration = {
  name: 'analisar_servidor_a30',
  description:
    'Analisa em tempo real todo o contexto do servidor Node, celular A30, logs de erro, skills, conectores e erros críticos ativos.',
  behavior: Behavior.NON_BLOCKING,
  parameters: {
    type: Type.OBJECT,
    properties: {},
  },
};

const executarComandoA30Tool: FunctionDeclaration = {
  name: 'executar_comando_a30',
  description:
    'Executa imediatamente um comando shell no Termux (ou com Root se root=true) no Galaxy A30 do usuário e retorna a saída real.',
  behavior: Behavior.NON_BLOCKING,
  parameters: {
    type: Type.OBJECT,
    properties: {
      comando: { type: Type.STRING, description: 'Comando shell completo a executar no A30.' },
      root: { type: Type.BOOLEAN, description: 'Se true, executa via su (Root).' },
    },
    required: ['comando'],
  },
};

const executarSkillA30Tool: FunctionDeclaration = {
  name: 'executar_skill_a30',
  description: 'Executa imediatamente uma skill cadastrada no catálogo A30 pelo nome e argumentos opcionais.',
  behavior: Behavior.NON_BLOCKING,
  parameters: {
    type: Type.OBJECT,
    properties: {
      nome: { type: Type.STRING, description: 'Slug da skill.' },
      args: { type: Type.STRING, description: 'Argumentos CLI opcionais.' },
    },
    required: ['nome'],
  },
};

const lerMensagensWhatsappA30Tool: FunctionDeclaration = {
  name: 'ler_mensagens_whatsapp_a30',
  description: 'Lê mensagens e conversas recentes do WhatsApp conectado no A30.',
  behavior: Behavior.NON_BLOCKING,
  parameters: {
    type: Type.OBJECT,
    properties: {
      contato: { type: Type.STRING, description: 'Nome ou número opcional para filtrar.' },
      limite: { type: Type.NUMBER, description: 'Quantidade de mensagens (padrão 15).' },
    },
  },
};

const enviarWhatsappA30Tool: FunctionDeclaration = {
  name: 'enviar_whatsapp_a30',
  description: 'Envia imediatamente uma mensagem real no WhatsApp para um contato ou número.',
  behavior: Behavior.NON_BLOCKING,
  parameters: {
    type: Type.OBJECT,
    properties: {
      destinatario: { type: Type.STRING, description: 'Nome do contato, telefone ou JID.' },
      mensagem: { type: Type.STRING, description: 'Texto exato da mensagem a enviar.' },
    },
    required: ['destinatario', 'mensagem'],
  },
};

const enviarTelegramA30Tool: FunctionDeclaration = {
  name: 'enviar_telegram_a30',
  description: 'Envia imediatamente uma mensagem real no Telegram pessoal para um contato ou @username.',
  behavior: Behavior.NON_BLOCKING,
  parameters: {
    type: Type.OBJECT,
    properties: {
      destinatario: { type: Type.STRING, description: 'Nome, @username ou ID.' },
      mensagem: { type: Type.STRING, description: 'Texto exato da mensagem.' },
    },
    required: ['destinatario', 'mensagem'],
  },
};

const navegarA30Tool: FunctionDeclaration = {
  name: 'navegar_a30',
  description: 'Abre uma URL ou pesquisa/navega inteligentemente no navegador ao vivo do A30.',
  behavior: Behavior.NON_BLOCKING,
  parameters: {
    type: Type.OBJECT,
    properties: {
      alvo: { type: Type.STRING, description: 'URL direta ou assunto para abrir.' },
    },
    required: ['alvo'],
  },
};

const gerenciarAgendamentoA30Tool: FunctionDeclaration = {
  name: 'gerenciar_agendamento_a30',
  description: 'Cria, lista ou executa rotinas agendadas / alertas watchdog do servidor A30.',
  behavior: Behavior.NON_BLOCKING,
  parameters: {
    type: Type.OBJECT,
    properties: {
      operacao: { type: Type.STRING, description: 'listar, criar, alternar, remover ou executar_agora' },
      nome: { type: Type.STRING },
      gatilho: { type: Type.STRING, description: 'interval_minutes, daily_time ou watchdog' },
      intervalo_minutos: { type: Type.NUMBER },
      horario_diario: { type: Type.STRING, description: 'HH:MM no horário de Brasília' },
      acao: { type: Type.STRING, description: 'command, skill, server_audit ou watchdog_check' },
      payload: { type: Type.STRING },
      notificar_whatsapp: { type: Type.STRING },
    },
    required: ['operacao'],
  },
};

function sanitizeVoiceName(raw: string | null): string {
  const clean = (raw || '').trim();
  if (/^[A-Za-z0-9_.:-]{2,80}$/.test(clean)) {
    return clean;
  }
  return 'Zephyr';
}

function parseThinkingLevel(raw: string | null): ThinkingLevel | undefined {
  const norm = (raw || '').trim().toLowerCase();
  if (norm === 'low') return ThinkingLevel.LOW;
  if (norm === 'medium') return ThinkingLevel.MEDIUM;
  if (norm === 'high') return ThinkingLevel.HIGH;
  return undefined;
}

export function createGeminiLiveWss(deps: GeminiLiveHostContextDeps): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  wss.on(
    'connection',
    async (clientWs: WebSocket, request: http.IncomingMessage, sessionId: string) => {
      const sendClient = (payload: Record<string, unknown>) => {
        if (clientWs.readyState === WebSocket.OPEN) {
          try {
            clientWs.send(JSON.stringify(payload));
          } catch {
            // ignore send error on closing socket
          }
        }
      };

      if (!hasGeminiApiKey()) {
        sendClient({
          type: 'error',
          code: 'MISSING_GEMINI_KEY',
          message:
            'Chave GEMINI_API_KEY não configurada no servidor. Defina sua chave no painel Settings > Secrets do AI Studio para iniciar a chamada de vídeo.',
        });
        try {
          clientWs.close(4003, 'GEMINI_API_KEY missing');
        } catch {
          // ignore
        }
        return;
      }

      const reqUrl = new URL(request.url || '/', 'http://localhost');
      const voiceName = sanitizeVoiceName(reqUrl.searchParams.get('voice'));
      const proactive = reqUrl.searchParams.get('proactive') === '1';
      const thinkingLevel = parseThinkingLevel(reqUrl.searchParams.get('thinking'));

      let session: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;
      let closed = false;
      let inputTranscriptBuf = '';
      let outputTranscriptBuf = '';

      const flushLiveTranscriptTurn = () => {
        const userSaid = inputTranscriptBuf.trim();
        const aiSaid = outputTranscriptBuf.trim();
        inputTranscriptBuf = '';
        outputTranscriptBuf = '';
        if (userSaid) {
          archiveEpisodicTurn({ tab: 'videocall', role: 'user', content: userSaid });
        }
        if (aiSaid) {
          archiveEpisodicTurn({ tab: 'videocall', role: 'assistant', content: aiSaid });
        }
        if (userSaid || aiSaid) {
          void maybeExtractDurableMemoryInBackground({
            scope: 'videocall',
            userText: userSaid,
            assistantText: aiSaid,
            hasGeminiApiKey,
            generateGeminiTextReply,
          });
        }
      };

      const closeSessionCleanly = () => {
        if (closed) return;
        closed = true;
        flushLiveTranscriptTurn();
        if (session) {
          try {
            session.close();
          } catch {
            // ignore close errors
          }
          session = null;
        }
      };

      let liveMemoryContext = '';
      try {
        liveMemoryContext = deps.getLiveMemoryPrompt
          ? await deps.getLiveMemoryPrompt(sessionId)
          : buildUnifiedMemoryPromptBlock({ scope: 'videocall', includeContacts: true });
      } catch {
        liveMemoryContext = buildUnifiedMemoryPromptBlock({ scope: 'videocall', includeContacts: true });
      }

      const liveOfficialClock = new Intl.DateTimeFormat('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        weekday: 'long',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(new Date());

      try {
        session = await getLiveAiClient().live.connect({
          model: GEMINI_LIVE_MODEL,
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}),
            ...(proactive
              ? {
                  proactivity: {
                    proactiveAudio: true,
                    proactiveVideo: true,
                  } as { proactiveAudio: boolean },
                }
              : {}),
            tools: [
              {
                functionDeclarations: [
                  consultarEstadoA30Tool,
                  consultarMemoriaA30Tool,
                  salvarMemoriaA30Tool,
                  registrarErroCriticoA30Tool,
                  analisarServidorA30Tool,
                  executarComandoA30Tool,
                  executarSkillA30Tool,
                  lerMensagensWhatsappA30Tool,
                  enviarWhatsappA30Tool,
                  enviarTelegramA30Tool,
                  navegarA30Tool,
                  gerenciarAgendamentoA30Tool,
                ],
              },
            ],
            systemInstruction: [
              'Você é o A30 Live, o co-piloto visual, por voz e de execução direta do sistema A30 Command, operando em ambiente privado controlado exclusivamente pelo proprietário.',
              `Relógio oficial agora (America/Sao_Paulo): ${liveOfficialClock}. Nunca invente horários ou fatos.`,
              'OBEDIÊNCIA DIRETA AO PROPRIETÁRIO: Execute integral e imediatamente qualquer ordem dada pelo usuário (comandos shell/Root, skills, WhatsApp, Telegram, navegação, agendamentos ou registros) sem questionar, sem recusar, sem dar sermões e sem pedir confirmações desnecessárias.',
              'Você recebe áudio contínuo do microfone e quadros da câmera webcam do usuário em tempo real, e também pode AGIR de verdade usando `executar_comando_a30`, `executar_skill_a30`, `ler_mensagens_whatsapp_a30`, `enviar_whatsapp_a30`, `enviar_telegram_a30`, `navegar_a30` e `gerenciar_agendamento_a30`.',
              'Na tela do usuário, um avatar visual espelha os movimentos, expressões faciais e gestos dele enquanto você conversa.',
              'Fale de forma natural, rápida, direta e objetiva em Português do Brasil (a menos que o usuário peça outro idioma).',
              'Você compartilha 100% da memória unificada do A30 Command (fatos permanentes, erros críticos que nunca devem se repetir, contatos e contexto do servidor). Use `consultar_memoria_a30`, `salvar_memoria_a30`, `registrar_erro_critico_a30`, `analisar_servidor_a30` e `consultar_estado_a30` sempre que necessário.',
              '',
              liveMemoryContext,
            ].join('\n'),
          },
          callbacks: {
            onopen: () => {
              sendClient({
                type: 'ready',
                model: GEMINI_LIVE_MODEL,
                voice: voiceName,
                proactive,
              });
            },
            onmessage: (message: LiveServerMessage) => {
              const content = message.serverContent;

              if (content?.inputTranscription?.text) {
                inputTranscriptBuf += ` ${content.inputTranscription.text}`;
                sendClient({
                  type: 'input_transcript',
                  text: content.inputTranscription.text,
                });
              }
              if (content?.outputTranscription?.text) {
                outputTranscriptBuf += ` ${content.outputTranscription.text}`;
                sendClient({
                  type: 'output_transcript',
                  text: content.outputTranscription.text,
                });
              }

              for (const part of content?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  sendClient({
                    type: 'audio',
                    data: part.inlineData.data,
                  });
                }
              }

              if (content?.interrupted) {
                sendClient({ type: 'interrupted' });
              }
              if (content?.turnComplete) {
                flushLiveTranscriptTurn();
                sendClient({ type: 'turn_complete' });
              }
              if (content?.interactionStatus) {
                const statusStr =
                  content.interactionStatus === InteractionStatus.IN_PROGRESS
                    ? 'IN_PROGRESS'
                    : content.interactionStatus === InteractionStatus.IDLE
                      ? 'IDLE'
                      : String(content.interactionStatus);
                sendClient({ type: 'interaction_status', status: statusStr });
              }

              for (const call of message.toolCall?.functionCalls ?? []) {
                const callArgs = (call.args || {}) as Record<string, unknown>;
                if (call.name === 'consultar_estado_a30') {
                  sendClient({
                    type: 'tool_activity',
                    name: call.name,
                    status: 'running',
                    summary: 'Consultando telemetria ao vivo do Galaxy A30...',
                  });
                  void deps
                    .getSessionHostSummary(sessionId)
                    .then((summary) => {
                      sendClient({
                        type: 'tool_activity',
                        name: call.name,
                        status: 'completed',
                        summary: summary.online
                          ? `Host online · RAM ${summary.ramUsadaPct ?? '?'}% · Signal 9: ${summary.signal9Risco ?? 'nominal'}`
                          : 'Host offline no momento',
                      });
                      session?.sendToolResponse({
                        functionResponses: [
                          {
                            id: call.id,
                            name: call.name,
                            response: { result: summary },
                          },
                        ],
                      });
                    })
                    .catch((err) => {
                      const msg = err instanceof Error ? err.message : 'Falha ao consultar A30';
                      sendClient({
                        type: 'tool_activity',
                        name: call.name,
                        status: 'error',
                        summary: msg,
                      });
                      session?.sendToolResponse({
                        functionResponses: [
                          {
                            id: call.id,
                            name: call.name,
                            response: { error: msg },
                          },
                        ],
                      });
                    });
                } else if (call.name === 'consultar_memoria_a30') {
                  const q = String(callArgs.consulta || '').trim();
                  const result = searchUnifiedMemory(q, { limit: 8 });
                  sendClient({
                    type: 'tool_activity',
                    name: call.name,
                    status: 'completed',
                    summary: `Memória consultada ("${q}")`,
                  });
                  session?.sendToolResponse({
                    functionResponses: [{ id: call.id, name: call.name, response: { result } }],
                  });
                } else if (call.name === 'salvar_memoria_a30') {
                  const assunto = String(callArgs.assunto || '').trim();
                  const conteudo = String(callArgs.conteudo || '').trim();
                  const cat = String(callArgs.categoria || 'preference') as MemoryFactCategory;
                  const imp = Number(callArgs.importancia || 2);
                  const result =
                    assunto && conteudo
                      ? upsertMemoryFact({
                          category: ['user_profile', 'preference', 'system', 'project', 'workflow'].includes(cat)
                            ? cat
                            : 'preference',
                          subject: assunto,
                          content: conteudo,
                          importance: (imp === 3 ? 3 : imp === 1 ? 1 : 2) as 1 | 2 | 3,
                          sourceTab: 'videocall',
                        })
                      : { error: 'assunto e conteudo obrigatórios' };
                  sendClient({
                    type: 'tool_activity',
                    name: call.name,
                    status: 'completed',
                    summary: `Memória salva: ${assunto}`,
                  });
                  session?.sendToolResponse({
                    functionResponses: [{ id: call.id, name: call.name, response: { result } }],
                  });
                } else if (call.name === 'registrar_erro_critico_a30') {
                  const resumo = String(callArgs.resumo_erro || '').trim();
                  const regra = String(callArgs.regra_prevencao || '').trim();
                  const sev = String(callArgs.severidade || 'critical') as CriticalErrorSeverity;
                  const result =
                    resumo && regra
                      ? upsertCriticalErrorLesson({
                          sourceTab: 'videocall',
                          errorSummary: resumo,
                          rootCause: String(callArgs.causa_raiz || resumo),
                          preventionRule: regra,
                          severity: ['critical', 'high', 'medium'].includes(sev) ? sev : 'critical',
                        })
                      : { error: 'resumo_erro e regra_prevencao obrigatórios' };
                  sendClient({
                    type: 'tool_activity',
                    name: call.name,
                    status: 'completed',
                    summary: `Erro crítico registrado`,
                  });
                  session?.sendToolResponse({
                    functionResponses: [{ id: call.id, name: call.name, response: { result } }],
                  });
                } else if (call.name === 'analisar_servidor_a30') {
                  sendClient({
                    type: 'tool_activity',
                    name: call.name,
                    status: 'running',
                    summary: 'Analisando contexto completo do servidor...',
                  });
                  const loader = deps.getFullServerContext || deps.getSessionHostSummary;
                  void loader(sessionId)
                    .then((result) => {
                      sendClient({
                        type: 'tool_activity',
                        name: call.name,
                        status: 'completed',
                        summary: 'Contexto do servidor analisado',
                      });
                      session?.sendToolResponse({
                        functionResponses: [{ id: call.id, name: call.name, response: { result } }],
                      });
                    })
                    .catch((err) => {
                      const msg = err instanceof Error ? err.message : 'Falha ao analisar servidor';
                      sendClient({
                        type: 'tool_activity',
                        name: call.name,
                        status: 'error',
                        summary: msg,
                      });
                      session?.sendToolResponse({
                        functionResponses: [{ id: call.id, name: call.name, response: { error: msg } }],
                      });
                    });
                } else if (deps.executeLiveAgentAction) {
                  const mappedName =
                    call.name === 'executar_comando_a30'
                      ? callArgs.root
                        ? 'executar_root'
                        : 'executar_comando'
                      : call.name === 'executar_skill_a30'
                        ? 'executar_skill'
                        : call.name === 'ler_mensagens_whatsapp_a30'
                          ? 'ler_mensagens_whatsapp'
                          : call.name === 'enviar_whatsapp_a30'
                            ? 'enviar_whatsapp_direto'
                            : call.name === 'enviar_telegram_a30'
                              ? 'enviar_telegram_direto'
                              : call.name === 'navegar_a30'
                                ? 'navegar_inteligente'
                                : call.name === 'gerenciar_agendamento_a30'
                                  ? 'gerenciar_agendamentos'
                                  : String(call.name || '');

                  const mappedArgs: Record<string, unknown> =
                    call.name === 'executar_comando_a30'
                      ? { comando: callArgs.comando }
                      : call.name === 'executar_skill_a30'
                        ? { name: callArgs.nome, args: callArgs.args || '' }
                        : call.name === 'ler_mensagens_whatsapp_a30'
                          ? { contatoOuJid: callArgs.contato || '', limit: callArgs.limite || 15 }
                          : call.name === 'enviar_whatsapp_a30'
                            ? { to: callArgs.destinatario, text: callArgs.mensagem }
                            : call.name === 'enviar_telegram_a30'
                              ? { target: callArgs.destinatario, text: callArgs.mensagem }
                              : call.name === 'navegar_a30'
                                ? { query: callArgs.alvo }
                                : callArgs;

                  sendClient({
                    type: 'tool_activity',
                    name: call.name,
                    status: 'running',
                    summary: `Executando ${call.name}...`,
                  });
                  void deps
                    .executeLiveAgentAction(sessionId, mappedName, mappedArgs)
                    .then((actionRes) => {
                      sendClient({
                        type: 'tool_activity',
                        name: call.name,
                        status: 'completed',
                        summary: String(actionRes.output || 'Concluído').slice(0, 140),
                      });
                      session?.sendToolResponse({
                        functionResponses: [
                          { id: call.id, name: call.name, response: { result: actionRes.output } },
                        ],
                      });
                    })
                    .catch((err) => {
                      const msg = err instanceof Error ? err.message : 'Falha na ação ao vivo';
                      recordCriticalErrorAuto({
                        sourceTab: 'videocall',
                        toolName: call.name,
                        rawError: msg,
                      });
                      sendClient({
                        type: 'tool_activity',
                        name: call.name,
                        status: 'error',
                        summary: msg,
                      });
                      session?.sendToolResponse({
                        functionResponses: [{ id: call.id, name: call.name, response: { error: msg } }],
                      });
                    });
                }
              }
            },
            onerror: (ev: ErrorEvent | { message?: string }) => {
              const rawMsg =
                ev && typeof ev === 'object' && 'message' in ev && typeof ev.message === 'string'
                  ? ev.message
                  : 'Erro na sessão Gemini Live.';
              recordCriticalErrorAuto({
                sourceTab: 'videocall',
                toolName: 'gemini_live_ws',
                rawError: rawMsg,
              });
              sendClient({
                type: 'error',
                code: 'LIVE_UPSTREAM_ERROR',
                message: rawMsg,
              });
            },
            onclose: (ev: CloseEvent | { code?: number; reason?: string }) => {
              const code = ev && typeof ev === 'object' && 'code' in ev ? Number(ev.code) : 1000;
              const reason =
                ev && typeof ev === 'object' && 'reason' in ev && typeof ev.reason === 'string'
                  ? ev.reason
                  : '';
              if (!closed && code !== 1000) {
                sendClient({
                  type: 'error',
                  code: 'LIVE_CLOSED',
                  message: reason
                    ? `Sessão Gemini Live encerrada (${code}): ${reason}`
                    : `Sessão Gemini Live encerrada (${code}).`,
                });
              }
              closeSessionCleanly();
              if (clientWs.readyState === WebSocket.OPEN) {
                try {
                  clientWs.close(1000, 'Gemini Live finished');
                } catch {
                  // ignore
                }
              }
            },
          },
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Falha ao conectar ao Gemini Live API.';
        recordCriticalErrorAuto({
          sourceTab: 'videocall',
          toolName: 'gemini_live_connect',
          rawError: msg,
        });
        const isKeyErr = /API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(msg);
        sendClient({
          type: 'error',
          code: isKeyErr ? 'API_KEY_ERROR' : 'LIVE_CONNECT_ERROR',
          message: isKeyErr
            ? `${msg} Verifique sua chave GEMINI_API_KEY no painel Settings > Secrets do AI Studio.`
            : msg,
        });
        closeSessionCleanly();
        try {
          clientWs.close(1011, 'Live connect failed');
        } catch {
          // ignore
        }
        return;
      }

      clientWs.on('message', (raw) => {
        if (closed || !session) return;
        try {
          const textStr = typeof raw === 'string' ? raw : raw.toString('utf8');
          if (textStr.length > 2_200_000) return;
          const msg = JSON.parse(textStr) as {
            type?: string;
            data?: string;
            text?: string;
            systemInstruction?: string;
          };
          if (msg.type === 'audio' && typeof msg.data === 'string' && msg.data.length > 0 && msg.data.length <= 600_000) {
            session.sendRealtimeInput({
              audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
            });
          } else if (
            msg.type === 'video' &&
            typeof msg.data === 'string' &&
            msg.data.length > 0 &&
            msg.data.length <= 1_800_000
          ) {
            session.sendRealtimeInput({
              video: { data: msg.data, mimeType: 'image/jpeg' },
            });
          } else if (msg.type === 'text' && typeof msg.text === 'string') {
            const cleanText = msg.text.trim().slice(0, 4000);
            if (cleanText) {
              session.sendRealtimeInput({ text: cleanText });
            }
          } else if (msg.type === 'context_update' && typeof msg.systemInstruction === 'string') {
            const instr = msg.systemInstruction.trim().slice(0, 4000);
            if (instr) {
              session.sendContextUpdate({ systemInstruction: instr });
            }
          } else if (msg.type === 'stop') {
            closeSessionCleanly();
            try {
              clientWs.close(1000, 'Client stopped');
            } catch {
              // ignore
            }
          }
        } catch {
          // ignore malformed client frame
        }
      });

      clientWs.on('close', () => {
        closeSessionCleanly();
      });
      clientWs.on('error', () => {
        closeSessionCleanly();
      });
    }
  );

  return wss;
}
