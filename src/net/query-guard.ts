/** Stops private words from leaving this computer inside a search. */
import { AppError } from "../contracts/errors.ts";

export interface PrivateTerms {
  /** Identity names and ids. The full name, or any distinctive word in it, is private. */
  names: readonly string[];
  /** Canon notes and project titles. Any run of three words is private, or the whole of a two-word phrase. */
  phrases: readonly string[];
}

const words = (text: string): string[] => text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

const COMMON = new Set(["the", "and", "for", "with", "von", "van"]);

/** True when consecutive words spell the target, so "ju niper" and "juni-per" still match "Juniper". */
function hasRun(tokens: readonly string[], target: string): boolean {
  if (target === "") return false;
  return tokens.some((_, start) => {
    let spelled = "";
    for (let i = start; i < tokens.length && spelled.length < target.length; i++) spelled += tokens[i];
    return spelled === target;
  });
}

export function assertGenericQuery(query: string, terms: PrivateTerms): string {
  const text = query.normalize("NFKC").replace(/\s+/g, " ").trim();
  const refuse: (why: string) => never = (why) => { throw new AppError("QUERY_PRIVATE", `This search was not sent. ${why}`, 422); };
  if (text.length > 80) refuse("Keep online searches under 80 characters.");
  if (/[\p{C}]/u.test(text)) refuse("It contains control characters.");
  if (/[\\/@]|~|\b\w+:\/\/|\.(png|jpe?g|webp|json|psd|md)\b/i.test(text)) refuse("It looks like a file path, address or email.");
  if (/\b[0-9a-f]{16,}\b/i.test(text)) refuse("It looks like a checksum or key.");

  const tokens = words(text);
  for (const name of terms.names) {
    const parts = words(name);
    if (hasRun(tokens, parts.join("")) || parts.some((part) => part.length >= 3 && !COMMON.has(part) && hasRun(tokens, part))) {
      refuse("It contains a name from your private vault. Use a general description.");
    }
  }
  const line = ` ${tokens.join(" ")} `;
  for (const phrase of terms.phrases) {
    const parts = words(phrase);
    const run = Math.min(3, parts.length);
    if (run < 2) continue;
    for (let i = 0; i + run <= parts.length; i++) {
      if (line.includes(` ${parts.slice(i, i + run).join(" ")} `)) refuse("It repeats private notes or a project title. Use a general description.");
    }
  }
  return text;
}
