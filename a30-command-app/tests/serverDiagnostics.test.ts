import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveSignal9Diagnostic } from '../server/modules/serverDiagnostics.ts';

test('live telemetry is authoritative and takes precedence over a critical cache', () => {
  const result = resolveSignal9Diagnostic(
    { signal9_guard: { risco: 'nominal', termux_subprocs: 4, bateria_whitelist: true } },
    { telemetrySummary: { signal9_guard: { risco: 'critico', termux_subprocs: 99 } } },
    9_999,
    10_000,
  );
  assert.equal(result.source, 'live');
  assert.equal(result.currentRisk, 'nominal');
  assert.equal(result.subprocesses, 4);
  assert.equal(result.lastKnownRisk, 'critico');
});

test('cached snapshot is explicitly historical and never becomes current risk', () => {
  const result = resolveSignal9Diagnostic(
    null,
    { telemetrySummary: { signal9_guard: { risco: 'atencao', termux_subprocs: 91 } } },
    9_000,
    10_000,
  );
  assert.equal(result.source, 'cached');
  assert.equal(result.currentRisk, 'desconhecido');
  assert.equal(result.lastKnownRisk, 'atencao');
  assert.equal(result.subprocesses, null);
  assert.equal(result.lastKnownSubprocesses, 91);
});

test('old cache is marked stale and not used as current telemetry', () => {
  const result = resolveSignal9Diagnostic(
    null,
    { telemetrySummary: { signal9_guard: { risco: 'critico' } } },
    1_000,
    600_000,
    300_000,
  );
  assert.equal(result.source, 'stale-cache');
  assert.equal(result.currentRisk, 'desconhecido');
  assert.equal(result.lastKnownRisk, 'critico');
});

test('missing live telemetry and cache produce unknown/unavailable status', () => {
  const result = resolveSignal9Diagnostic(null, null, undefined, 100_000);
  assert.equal(result.source, 'unavailable');
  assert.equal(result.currentRisk, 'desconhecido');
  assert.equal(result.lastKnownRisk, 'desconhecido');
});
