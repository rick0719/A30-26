export interface JsonSchemaLike {
  type?: string;
  enum?: unknown[];
  required?: string[];
  properties?: Record<string, JsonSchemaLike>;
  items?: JsonSchemaLike;
  additionalProperties?: boolean;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
}

export function validateToolArguments(value: unknown, schema: JsonSchemaLike, path = '$'): string[] {
  const errors: string[] = [];
  const type = schema.type;
  const valid =
    !type ||
    (type === 'object' && value !== null && typeof value === 'object' && !Array.isArray(value)) ||
    (type === 'array' && Array.isArray(value)) ||
    (type === 'string' && typeof value === 'string') ||
    (type === 'number' && typeof value === 'number' && Number.isFinite(value)) ||
    (type === 'integer' && typeof value === 'number' && Number.isInteger(value)) ||
    (type === 'boolean' && typeof value === 'boolean') ||
    (type === 'null' && value === null);
  if (!valid) return [`${path}: esperado ${type}, recebido ${value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value}`];
  if (schema.enum && !schema.enum.some((item) => Object.is(item, value))) errors.push(`${path}: valor fora do enum permitido`);
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(`${path}: tamanho menor que minLength`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) errors.push(`${path}: tamanho maior que maxLength`);
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${path}: abaixo do mínimo`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${path}: acima do máximo`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(`${path}: quantidade menor que minItems`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) errors.push(`${path}: quantidade maior que maxItems`);
    if (schema.items) value.forEach((item, index) => errors.push(...validateToolArguments(item, schema.items!, `${path}[${index}]`)));
  }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    for (const key of schema.required || []) {
      if (!(key in record)) errors.push(`${path}.${key}: campo obrigatório ausente`);
    }
    for (const [key, child] of Object.entries(record)) {
      const childSchema = schema.properties?.[key];
      if (childSchema) errors.push(...validateToolArguments(child, childSchema, `${path}.${key}`));
      else if (schema.additionalProperties === false) errors.push(`${path}.${key}: propriedade não permitida`);
    }
  }
  return errors;
}
