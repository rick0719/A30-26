/**
 * A30 Local Time Context
 * Injeta data, hora local e fuso horario do usuario nos prompts para evitar
 * confusoes com timestamps UTC vindos de Gmail, Google Calendar e logs.
 */

export interface TimeContextSnapshot {
  timezone: string;
  locale: string;
  isoUtc: string;
  localFormatted: string;
  weekday: string;
  offsetLabel: string;
  promptBlock: string;
}

export function buildTimeContext(opts?: {
  timezone?: string;
  locale?: string;
  now?: Date;
}): TimeContextSnapshot {
  const now = opts?.now || new Date();
  const locale = opts?.locale || 'pt-BR';
  const timezone =
    opts?.timezone ||
    process.env.A30_TIMEZONE ||
    Intl.DateTimeFormat().resolvedOptions().timeZone ||
    'America/Sao_Paulo';

  let localFormatted = now.toISOString();
  let weekday = '';
  let offsetLabel = 'UTC';

  try {
    localFormatted = new Intl.DateTimeFormat(locale, {
      timeZone: timezone,
      dateStyle: 'full',
      timeStyle: 'medium',
    }).format(now);
    weekday = new Intl.DateTimeFormat(locale, { timeZone: timezone, weekday: 'long' }).format(now);
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      timeZoneName: 'shortOffset',
    }).formatToParts(now);
    offsetLabel = parts.find((p) => p.type === 'timeZoneName')?.value || timezone;
  } catch {
    localFormatted = now.toLocaleString(locale);
  }

  const promptBlock = [
    `[CONTEXTO TEMPORAL LOCAL]`,
    `Data/hora local: ${localFormatted}`,
    `Fuso horario: ${timezone} (${offsetLabel})`,
    `UTC de referencia: ${now.toISOString()}`,
    `Ao ler horarios UTC de e-mails, agenda ou logs, converta sempre para ${timezone}.`,
  ].join('\n');

  return {
    timezone,
    locale,
    isoUtc: now.toISOString(),
    localFormatted,
    weekday,
    offsetLabel,
    promptBlock,
  };
}
