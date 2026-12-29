export interface PriorImageAttachment {
  name?: string;
  mime?: string;
  size?: number;
  kind?: string;
  fullDataUrl?: string;
  previewDataUrl?: string;
  extractedText?: string;
  summaryNote?: string;
}

export interface PriorImageMessage {
  role: string;
  content?: string;
  attachments?: PriorImageAttachment[];
}

export function requestsInspectionOfPreviousImage(text: unknown): boolean {
  const value = String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const asksToInspect = /\b(?:veja|olhe|analise|descreva|identifique|inspecione|examine)\b/.test(value);
  const refersToImage = /\b(?:imagem|foto|figura|print|ilustracao)\b/.test(value);
  const refersBack = /\b(?:anterior|acima|essa|esta|aquela|que acabou de criar|que voce criou|que gerou|que acabou de gerar)\b/.test(value);
  const asksWhatItShows = /\b(?:o que aparece|o que tem|qual animal|identifique o animal|me diga se e um gato|(?:isso|ela|ele|a imagem|a foto) e um gato)\b/.test(value);
  return (asksToInspect && refersToImage) || (refersToImage && refersBack) || asksWhatItShows;
}

export function findPreviousAssistantImage(
  history: PriorImageMessage[],
  latestUserIndex: number
): PriorImageAttachment | null {
  for (let i = Math.min(latestUserIndex - 1, history.length - 1); i >= 0; i--) {
    const message = history[i];
    if (message?.role !== 'assistant' || !Array.isArray(message.attachments)) continue;
    const image = message.attachments.find((attachment) =>
      attachment?.kind === 'image'
      && (String(attachment.fullDataUrl || '').startsWith('data:image/')
        || String(attachment.previewDataUrl || '').startsWith('data:image/'))
    );
    if (image) return image;
  }
  return null;
}
