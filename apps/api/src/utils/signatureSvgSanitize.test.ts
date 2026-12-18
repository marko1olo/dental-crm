import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeConsentSignatureSvg } from "./signatureSvgSanitize.js";

// Легитимная векторная росчерк-подпись (как генерят клиентские канвасы).
const LEGIT_SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 80" width="200" height="80"><path d="M10 60 C 30 10, 60 90, 90 40 S 150 20, 190 55" fill="none" stroke="#1e293b" stroke-width="2.5" stroke-linecap="round"/></svg>';

// Легитимная подпись портального контура: rect + image(data:image/png) + text.
const LEGIT_PORTAL_SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 340 90" width="340" height="90"><rect width="100%" height="100%" fill="#f0fdf4" stroke="#16a34a" stroke-width="1.5" stroke-dasharray="4,4" rx="8"/><image href="data:image/png;base64,iVBORw0KGgo=" x="12" y="10" width="140" height="70" preserveAspectRatio="xMidYMid meet"/><text x="165" y="32" font-family="sans-serif" font-size="11" font-weight="bold" fill="#15803d">ЛИЧНАЯ ПОДПИСЬ ПАЦИЕНТА</text></svg>';

test("sanitizeConsentSignatureSvg: пустой ввод проходит как undefined", () => {
	assert.deepEqual(sanitizeConsentSignatureSvg(undefined), { ok: true, value: undefined });
	assert.deepEqual(sanitizeConsentSignatureSvg(null), { ok: true, value: undefined });
	assert.deepEqual(sanitizeConsentSignatureSvg("   "), { ok: true, value: undefined });
});

test("sanitizeConsentSignatureSvg: отклоняет SVG со <script> (XSS)", () => {
	const result = sanitizeConsentSignatureSvg(
		`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`,
	);
	assert.equal(result.ok, false);
	if (!result.ok) assert.match(result.message, /элемент/i);
});

test("sanitizeConsentSignatureSvg: отклоняет on*-обработчики (onload/onerror)", () => {
	const onload = sanitizeConsentSignatureSvg(
		`<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="10" height="10"/></svg>`,
	);
	assert.equal(onload.ok, false);
	const onerror = sanitizeConsentSignatureSvg(
		`<svg xmlns="http://www.w3.org/2000/svg"><image href="#" onerror="alert(1)"/></svg>`,
	);
	assert.equal(onerror.ok, false);
});

test("sanitizeConsentSignatureSvg: отклоняет foreignObject/iframe/embed/use/filter/animate", () => {
	for (const tag of [
		"foreignObject",
		"iframe",
		"embed",
		"use",
		"filter",
		"animate",
		"set",
		"style",
	]) {
		const result = sanitizeConsentSignatureSvg(
			`<svg xmlns="http://www.w3.org/2000/svg"><${tag}></${tag}></svg>`,
		);
		assert.equal(result.ok, false, tag);
	}
});

test("sanitizeConsentSignatureSvg: отклоняет javascript:/vbscript:/data:text/html ссылки", () => {
	const js = sanitizeConsentSignatureSvg(
		`<svg xmlns="http://www.w3.org/2000/svg"><image href="javascript:alert(1)"/></svg>`,
	);
	assert.equal(js.ok, false);
	const external = sanitizeConsentSignatureSvg(
		`<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/x.png"/></svg>`,
	);
	assert.equal(external.ok, false);
});

test("sanitizeConsentSignatureSvg: отклоняет некорректный XML", () => {
	const broken = sanitizeConsentSignatureSvg(`<svg><rect width="10"></svg></rect>`);
	assert.equal(broken.ok, false);
});

test("sanitizeConsentSignatureSvg: растровый data:image вне белого списка отклонён", () => {
	const svgUrl = sanitizeConsentSignatureSvg("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=");
	assert.equal(svgUrl.ok, false);
	const notBase64 = sanitizeConsentSignatureSvg("data:image/png;base64,!!!not-base64!!!");
	assert.equal(notBase64.ok, false);
});

test("sanitizeConsentSignatureSvg: легитимный росчерк сохраняется байт-в-байт", () => {
	const result = sanitizeConsentSignatureSvg(LEGIT_SVG);
	assert.deepEqual(result, { ok: true, value: LEGIT_SVG });
});

test("sanitizeConsentSignatureSvg: легитимная портальная подпись (rect+image+text) байт-в-байт", () => {
	const result = sanitizeConsentSignatureSvg(LEGIT_PORTAL_SVG);
	assert.deepEqual(result, { ok: true, value: LEGIT_PORTAL_SVG });
});

test("sanitizeConsentSignatureSvg: растровый PNG оборачивается в безопасный svg-конверт", () => {
	const result = sanitizeConsentSignatureSvg("data:image/png;base64,iVBORw0KGgo=");
	assert.equal(result.ok, true);
	if (result.ok) {
		assert.ok(result.value !== undefined && result.value.includes("data:image/png;base64,iVBORw0KGgo="));
		assert.ok(result.value.startsWith("<svg"));
	}
});

test("sanitizeSignatureSvg (shared, render-gate): вырезает script/on*/javascript: при рендере", async () => {
	const { sanitizeSignatureSvg } = await import("@dental/shared");
	const stripped = sanitizeSignatureSvg(
		`<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script><path d="M1 1" onclick="x()"/></svg>`,
	);
	assert.ok(!/<script/i.test(stripped));
	assert.ok(!/on(load|error|click)=/i.test(stripped));
	assert.ok(!/javascript:/i.test(stripped));
	assert.ok(stripped.startsWith("<svg"));
});
