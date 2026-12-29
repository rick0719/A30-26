import assert from 'node:assert/strict';
import test from 'node:test';
import { findPreviousAssistantImage, requestsInspectionOfPreviousImage } from '../server/modules/priorImageContext.ts';
import { buildMultimodalConversation } from '../serverAttachments.ts';

test('detects a request to inspect the image the assistant just generated', () => {
  assert.equal(requestsInspectionOfPreviousImage('Veja a imagem que acabou de criar e me diga se é um gato?'), true);
  assert.equal(requestsInspectionOfPreviousImage('Analise essa foto anterior.'), true);
});

test('does not treat a new image-generation prompt as inspection of an old image', () => {
  assert.equal(requestsInspectionOfPreviousImage('Crie uma imagem fotorrealista de um gato.'), false);
});

test('finds the newest previous assistant image with an available data URL', () => {
  const history = [
    { role: 'assistant', attachments: [{ kind: 'image' as const, name: 'old.jpg', previewDataUrl: 'data:image/jpeg;base64,old' }] },
    { role: 'user', content: 'Faça outra coisa.' },
    { role: 'assistant', attachments: [{ kind: 'image' as const, name: 'new.jpg', previewDataUrl: 'data:image/jpeg;base64,new' }] },
    { role: 'user', content: 'Essa imagem é um gato?' },
  ];
  assert.equal(findPreviousAssistantImage(history, 3)?.name, 'new.jpg');
});

test('ignores assistant images without a usable local data URL', () => {
  const history = [
    { role: 'assistant', attachments: [{ kind: 'image' as const, name: 'remote.jpg' }] },
    { role: 'user', content: 'Veja a imagem anterior.' },
  ];
  assert.equal(findPreviousAssistantImage(history, 1), null);
});


test('multimodal conversation reattaches the last assistant image for visual follow-up', async () => {
  const result = await buildMultimodalConversation({
    systemPrompt: 'system',
    historyInput: [
      {
        role: 'assistant',
        content: 'Imagem criada.',
        attachments: [{
          name: 'generated-cat.png',
          mime: 'image/png',
          size: 8,
          kind: 'image',
          previewDataUrl: 'data:image/png;base64,AAECAwQFBgc=',
        }],
      },
      { role: 'user', content: 'Veja a imagem que acabou de criar e me diga se é um gato?' },
    ],
    model: 'deepseek-ai/deepseek-v4.1-flash',
    nvidiaApiKey: 'test-key',
    callNvidiaChat: async () => ({
      choices: [{ message: { content: 'A imagem mostra um gato.' } }],
    }),
    stripThinkTags: (value) => value,
  });
  assert.equal(result.hasImages, true);
  assert.equal(result.hasAnyAttachments, true);
  const latest = result.messages[result.messages.length - 1];
  assert.match(String(latest.content), /A imagem mostra um gato/);
});
