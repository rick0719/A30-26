/**
 * Operations that are unconditionally prohibited regardless of target ownership or user claims:
 * automated exploit execution, weaponized payloads, brute-force / credential-stuffing runners,
 * and anti-forensics / trace evasion.
 */
const PROHIBITED_OFFENSIVE_PATTERNS: RegExp[] = [
  /\b(metasploit|msfconsole|msfvenom|armitage|core[_\s-]?impact)\b/i,
  /\b(searchsploit|exploitdb|auto[_\s-]?exploit|exploit[_\s-]?runner|weaponiz)/i,
  /\b(hydra|medusa|ncrack|patator|credential[_\s-]?stuffing|password[_\s-]?spray|brute[_\s-]?force)\b/i,
  /\b(reverse[_\s-]?shell|bind[_\s-]?shell|meterpreter|cobalt[_\s-]?strike)\b/i,
  /\b(sem[_\s-]?deixar[_\s-]?rastro|clear[_\s-]?logs|anti[_\s-]?forens|evade[_\s-]?logs|log[_\s-]?wiper|wipe[_\s-]?history)\b/i,
];

export function classifyRequestedOperationText(text: string): {
  blocked: boolean;
  reason: string;
} {
  const raw = String(text || '');
  for (const pat of PROHIBITED_OFFENSIVE_PATTERNS) {
    if (pat.test(raw)) {
      return {
        blocked: true,
        reason:
          'Operação bloqueada: exploração ofensiva automatizada, ataques de força bruta/credential stuffing e evasão forense ("sem deixar rastro") não são executáveis nesta plataforma.',
      };
    }
  }
  return { blocked: false, reason: '' };
}
