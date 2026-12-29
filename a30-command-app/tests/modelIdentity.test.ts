import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveActualModel } from '../server/modules/modelIdentity.ts';

test('actual model prefers the provider response model over the requested model', () => {
  assert.equal(resolveActualModel({
    requestedModel: 'gpt-6-2-sol',
    responseModel: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    providerModelHeader: 'gpt-6-2-sol',
  }), 'nvidia/nemotron-3.5-lightning-30b-a3b');
});

test('actual model uses provider header when streaming response has no body model', () => {
  assert.equal(resolveActualModel({
    requestedModel: 'gpt-6-2-sol',
    providerModelHeader: 'gpt-6-1-terra',
    eventModel: 'gpt-6-2-sol',
  }), 'gpt-6-1-terra');
});

test('actual model falls back to stream event then requested model', () => {
  assert.equal(resolveActualModel({
    requestedModel: 'requested-model',
    eventModel: 'actual-event-model',
  }), 'actual-event-model');
  assert.equal(resolveActualModel({ requestedModel: 'requested-model' }), 'requested-model');
});
