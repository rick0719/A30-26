import { buildTimeContext } from './timeContext.ts';

export function timeContextSafe(timezone?: string) {
  return buildTimeContext({ timezone });
}
