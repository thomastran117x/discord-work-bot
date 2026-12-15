// Inspect only a bounded prefix. Never emit response bodies, cookies or arbitrary headers.
const PREFIX_BYTES = 8192;

async function prefix(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let remaining = PREFIX_BYTES;
  let text = "";
  try {
    while (remaining > 0) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value.subarray(0, remaining);
      text += decoder.decode(chunk, { stream: true });
      remaining -= chunk.byteLength;
    }
  } catch { /* Headers are still useful if the error body cannot be read. */ }
  finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  return text + decoder.decode();
}

function safeHeader(headers: Headers, name: string, pattern: RegExp): string | undefined {
  const value = headers.get(name)?.trim();
  return value && value.length <= 128 && pattern.test(value) ? value : undefined;
}

export async function inspectHttpResponse(response: Response, expectJson: boolean) {
  const h = response.headers;
  const contentType = safeHeader(h, "content-type", /^[\w.+-]+\/[\w.+-]+(?:\s*;|$)/)?.split(";")[0].trim().toLowerCase();
  const cfRay = safeHeader(h, "cf-ray", /^[a-f0-9]+(?:-[a-z]{3})?$/i);
  const cfMitigated = h.get("cf-mitigated")?.trim().toLowerCase() === "challenge" ? "challenge" : undefined;
  const cfErrorType = safeHeader(h, "cf-error-type", /^\d{3,5}$/);
  const cfErrorOrigin = safeHeader(h, "cf-error-origin", /^[a-z0-9_-]+$/i);
  const cloudflare = Boolean(cfRay || cfMitigated || cfErrorType || /^cloudflare$/i.test(h.get("server") ?? ""));
  const retryAfter = h.get("retry-after");
  const inspectBody = !response.ok || (expectJson && contentType === "text/html") || Boolean(cfMitigated);
  const body = inspectBody ? await prefix(response) : "";
  const challengeMarker = /\/cdn-cgi\/challenge-platform\/|_cf_chl_opt|<title>\s*Just a moment[.!…]*\s*<\/title>/i.test(body);
  const rateMarker = cloudflare && (cfErrorType === "1015" || /\b(?:error\s*(?:code\s*)?:?\s*1015|you are being rate limited)\b|["']error_code["']\s*:\s*1015\b/i.test(body));
  let classification = "http_error";
  let confidence = "unknown";
  let evidence = "http_status";
  if (cfMitigated) {
    classification = "cloudflare_challenge"; confidence = "confirmed"; evidence = "cf_mitigated";
  } else if (rateMarker) {
    classification = "cloudflare_rate_limit"; confidence = "high"; evidence = cfErrorType === "1015" ? "cf_error_type" : "rate_limit_marker";
  } else if (challengeMarker && (cloudflare || contentType === "text/html")) {
    classification = "suspected_cloudflare_challenge"; confidence = "suspected"; evidence = "challenge_body_marker";
  } else if (response.status === 429) {
    classification = retryAfter ? "rate_limit_likely" : "rate_limit_unknown";
    confidence = retryAfter ? "suspected" : "unknown";
    evidence = retryAfter ? "retry_after" : "http_429";
  } else if (response.status === 403) {
    classification = "access_denied";
  } else if (expectJson && contentType === "text/html" && response.ok) {
    classification = "unexpected_html";
  } else if (response.ok) {
    classification = "ok"; confidence = "confirmed";
  }
  return { classification, confidence, evidence, contentType, cfRay, cfMitigated, cfErrorType, cfErrorOrigin, cloudflare,
    retryAfterPresent: retryAfter !== null, bodyInspected: inspectBody };
}
