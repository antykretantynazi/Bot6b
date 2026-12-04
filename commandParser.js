// Pole komend w panelu: przyjmuje WYŁĄCZNIE "/tpa <nick>", "/tpy <nick>" i "/msg <nick> <tekst>".
// Zamienia je na strukturalne akcje; resztę odrzuca. Autoryzację i tak robi worker (guard + policy.json).
const CMD = /^\/(tpa|tpy)\s+([A-Za-z0-9_]{1,16})\s*$/i;

const MSG = /^\/msg\s+([A-Za-z0-9_]{1,16})\s+([^\r\n]{1,200})$/i;

export function parsePanelCommand(text) {
  const mm = MSG.exec(String(text ?? "").trim());
  if (mm) return { ok: true, action: { type: "msg", nick: mm[1], text: mm[2].trim() } };
  const m = CMD.exec(String(text ?? "").trim());
  if (!m) return { ok: false, error: "obsługiwane tylko: /tpa <nick>, /tpy <nick>, /msg <nick> <tekst>" };
  return { ok: true, action: { type: m[1].toLowerCase() === "tpa" ? "tpaSend" : "tpAccept", nick: m[2] } };
}
