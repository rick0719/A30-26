/**
 * Lightweight, zero-dependency request validation helpers for Express routes.
 */
export function requireNonEmptyString(
  value: unknown,
  label: string,
  maxLength = 600
): string {
  if (typeof value !== 'string') {
    throw new Error(`${label} deve ser texto.`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error(`${label} não pode ficar vazio.`);
  }
  if (trimmed.length > maxLength) {
    throw new Error(`${label} excede o limite de ${maxLength} caracteres.`);
  }
  return trimmed;
}

export function optionalClampedInt(
  value: unknown,
  fallback: number,
  min: number,
  max: number
): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(Math.max(Math.floor(num), min), max);
}
