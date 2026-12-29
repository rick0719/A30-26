export interface ActualModelIdentityInput {
  requestedModel: string;
  responseModel?: string | null;
  providerModelHeader?: string | null;
  eventModel?: string | null;
}

export function resolveActualModel(input: ActualModelIdentityInput): string {
  const candidates = [input.responseModel, input.providerModelHeader, input.eventModel, input.requestedModel];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return 'unknown';
}
