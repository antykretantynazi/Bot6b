import test from "node:test";
import assert from "node:assert/strict";
import { parsePanelCommand } from "../commandParser.js";
import { extractCaptchaLink, safeLink } from "../captchaLink.js";
import { makeReadyMatcher } from "../lobby.js";

test("parser accepts only supported panel commands", () => {
  assert.deepEqual(parsePanelCommand("/tpa Steve"), { ok: true, action: { type: "tpaSend", nick: "Steve" } });
  assert.equal(parsePanelCommand("/kill Steve").ok, false);
});

test("safeLink accepts only HTTPS URL without credentials", () => {
  assert.equal(safeLink("https://example.com/captcha"), "https://example.com/captcha");
  assert.equal(safeLink("http://example.com/captcha"), null);
  assert.equal(safeLink("https://user:pass@example.com/captcha"), null);
});

test("extractCaptchaLink finds HTTPS captcha link", () => {
  assert.equal(extractCaptchaLink("captcha: https://example.com/verify").url, "https://example.com/verify");
});

test("ready matcher ignores plain worker word outside prefix", () => {
  const m = makeReadyMatcher();
  assert.equal(m("You are playing on worker"), true);
  assert.equal(m("Steve says: worker"), false);
});
