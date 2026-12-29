import assert from 'node:assert/strict';
import test from 'node:test';
import {
  resolveImageGenerationMode,
  sanitizeSvgMarkup,
  validateRasterImageBuffer,
} from '../serverMedia.ts';

function makeValidPngBuffer(width: number, height: number, padBytes = 2100): Buffer {
  const buf = Buffer.alloc(24 + padBytes, 0);
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  sig.forEach((b, i) => {
    buf[i] = b;
  });
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

function makeValidJpegBuffer(width: number, height: number, padBytes = 2100): Buffer {
  const buf = Buffer.alloc(20 + padBytes, 0);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = 0xc0; // SOF0
  buf.writeUInt16BE(17, 4);
  buf[6] = 8; // precision
  buf.writeUInt16BE(height, 7);
  buf.writeUInt16BE(width, 9);
  return buf;
}

test('resolveImageGenerationMode separates photo and vector cleanly', () => {
  assert.equal(resolveImageGenerationMode('foto de um pato no lago'), 'photo');
  assert.equal(resolveImageGenerationMode('diagrama de arquitetura microsserviços'), 'vector');
  assert.equal(resolveImageGenerationMode('logo minimalista para café'), 'vector');
  assert.equal(resolveImageGenerationMode('qualquer coisa', undefined, 'vetor'), 'vector');
  assert.equal(resolveImageGenerationMode('diagrama de rede', undefined, 'foto'), 'photo');
});

test('validateRasterImageBuffer validates PNG/JPEG headers, integrity and dimensions', () => {
  const png = makeValidPngBuffer(1024, 768);
  const pngInfo = validateRasterImageBuffer(png);
  assert.equal(pngInfo.mime, 'image/png');
  assert.equal(pngInfo.ext, 'png');
  assert.equal(pngInfo.width, 1024);
  assert.equal(pngInfo.height, 768);

  const jpg = makeValidJpegBuffer(1280, 720);
  const jpgInfo = validateRasterImageBuffer(jpg);
  assert.equal(jpgInfo.mime, 'image/jpeg');
  assert.equal(jpgInfo.ext, 'jpg');
  assert.equal(jpgInfo.width, 1280);
  assert.equal(jpgInfo.height, 720);

  assert.throws(() => validateRasterImageBuffer(Buffer.from('<html>404</html>')), /inválida|truncada|não reconhecido/i);
  assert.throws(() => validateRasterImageBuffer(Buffer.alloc(3000, 0x41)), /não reconhecido/i);
  assert.throws(() => validateRasterImageBuffer(makeValidPngBuffer(16, 16)), /Dimensões fora do intervalo/i);
});

test('sanitizeSvgMarkup strips dangerous tags/events and validates vector geometry', () => {
  const dirty = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><script>alert(1)</script><foreignObject><div>x</div></foreignObject><circle cx="50" cy="50" r="40" onclick="evil()" fill="blue"/></svg>`;
  const clean = sanitizeSvgMarkup(dirty);
  assert.ok(!/script|foreignObject|onclick/i.test(clean));
  assert.ok(/<circle/i.test(clean));

  assert.throws(() => sanitizeSvgMarkup('apenas texto sem svg'), /tags <svg>/i);
  assert.throws(() => sanitizeSvgMarkup('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), /nenhum elemento gráfico/i);
});
