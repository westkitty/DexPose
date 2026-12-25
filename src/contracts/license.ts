/** Conservative license classification. Pure module, shared with the browser. */
import type { LicenseStatus } from "./types.ts";

const RESTRICTION = /\bno\b[^.;]*\b(redistribut|resale|commercial)|not\s+(for\s+)?redistribut|non-?commercial|personal\s+(ai\s+)?(use|learning|reference)|\breference\s+only\b|no\s+derivatives/i;

/**
 * Any restriction wording wins over a permissive keyword. A real upstream source says
 * "Metadata CC0; images ... no redistribution", where matching on "CC0" alone would
 * wrongly bundle the images.
 */
export function classifyLicense(text: string | null | undefined): LicenseStatus {
  const value = (text ?? "").trim();
  if (value === "") return "unknown";
  if (RESTRICTION.test(value)) return "reference-only";
  if (/^(CC0(\s+1\.0)?|public domain)\b/i.test(value)) return "public-domain";
  if (/^CC[ -]BY([ -]SA)?([ -]\d\.\d)?\b/i.test(value) && !/\b(NC|ND)\b/i.test(value)) return "redistributable";
  if (/\bfree for\b/i.test(value)) return "reference-only";
  return "unknown";
}

export function mayRedistribute(status: LicenseStatus): boolean {
  return status === "public-domain" || status === "owned" || status === "redistributable";
}

export const LICENSE_LABELS: Record<LicenseStatus, string> = {
  "public-domain": "Public domain",
  "owned": "Owned",
  "redistributable": "Redistributable",
  "reference-only": "Reference only",
  "unknown": "Rights unknown",
};
