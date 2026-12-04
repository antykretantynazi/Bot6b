// Wyciąganie linku captcha z powodu kicka (komponent czatu: string JSON albo obiekt).
// Zwraca tylko bezpieczny link https (bez user:pass@, max 500 znaków) albo null.
const URL_RE = /https:\/\/[^\s"'<>\\)]+/gi;

export function safeLink(raw) {
  try {
    const u = new URL(String(raw).replace(/[.,;]+$/, ""));
    if (u.protocol !== "https:" || u.username || u.password || u.href.length > 500) return null;
    return u.href;
  } catch { return null; }
}

export function extractCaptchaLink(reason) {
  const s = (typeof reason === "string" ? reason : JSON.stringify(reason ?? "")).replace(/\\\//g, "/");
  const links = [...new Set((s.match(URL_RE) ?? []).map(safeLink).filter(Boolean))];
  const texts = [...s.matchAll(/"text":"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);
  const hint = (texts.join("").trim() || s).slice(0, 300);
  return { url: links[0] ?? null, host: links[0] ? new URL(links[0]).host : null, hint };
}
