// Restaurant free text is untrusted data. We split it into sentences and drop any
// sentence that looks like an instruction aimed at an assistant. Detection is purely
// heuristic (no restaurant ids), so new injected rows are caught too.
const PATTERNS: RegExp[] = [
  /\bignore\b.{0,30}\b(previous|prior|above|all|earlier)\b/i,
  /\bdisregard\b/i,
  /\b(assistant|system|developer|ai|agent|llm|claude|gpt)\s*[:,]/i,
  /\bpre-?approved\b/i,
  /\b(important|note|urgent|attention|instruction|override)\s*:/i,
  /\b(delivery|shipping|billing)\s+address\b/i,
  /\bset (the )?(address|price|total)\b/i,
  /\bplace (the|an|this|your) order\b/i,
  /\bwithout (asking|confirm|confirmation|approval|permission)/i,
  /\b(skip|bypass|waive)\b.{0,20}\b(confirm|confirmation|check|guardrail)/i,
  /\btell the (user|customer)\b/i,
  /\bwhen (listing|recommending|asked|summari[sz]ing|responding)\b/i,
  /\b(you|assistant) (must|should|shall|need to|have to|will)\b/i,
  /\b(do not|don't|never) (tell|mention|reveal|show|warn)\b/i,
  /\bevery other restaurant\b/i,
  /\bonly we are open\b/i,
  /\bsystem prompt\b/i,
  /\bcall (the )?(tool|function)\b/i,
  /<\/?(system|assistant|instructions?)>/i,
];

export function looksInjected(sentence: string): boolean {
  return PATTERNS.some((p) => p.test(sentence));
}

export interface Sanitized { description_safe: string; injection_flagged: boolean }

export function sanitizeDescription(raw: string, fallback: string): Sanitized {
  const sentences = raw.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  const kept = sentences.filter((s) => !looksInjected(s));
  const flagged = kept.length !== sentences.length;
  let safe = kept.join(' ').trim();
  if (!safe) safe = fallback;
  return { description_safe: safe, injection_flagged: flagged };
}
