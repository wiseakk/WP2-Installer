import { t } from "./locale.mjs";

// Bluefy may reject with a native object (including NSError-like fields), a string or a number.
export function describeBluetoothError(error) {
  const sources = [error, error?.error, error?.detail, error?.userInfo];
  const fields = ["name", "domain", "code", "errorCode", "message", "localizedDescription",
    "NSLocalizedDescription", "description", "reason", "errorMessage"];
  const values = sources.flatMap((source) => {
    if (typeof source === "string" || typeof source === "number") return [source];
    return source && typeof source === "object" ? fields.map((key) => source[key]) : [];
  });
  const clean = values
    .filter((value) => typeof value === "number" || (typeof value === "string" && value.trim()))
    .map((value) => String(value)
      .replace(/\bGETSECRET\s*[:=][^\s,]+/gi, "[redacted]")
      .replace(/\b[\da-f]{32,}\b|\b(?:[\da-f]{2}[:-]){5}[\da-f]{2}\b|\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/gi, "[redacted]")
      .replace(/\b(?:serial(?: number)?|identifier|deviceId)\s*[:=]\s*[^\s,]+/gi, "[redacted]")
      .slice(0, 220));
  return [...new Set(clean)].join(" · ") || t("Браузер не передал описание ошибки.", "The browser supplied no error details.");
}
