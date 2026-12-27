import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import sax from "sax";
import { generateUuidV7 } from "@dental/shared";
import { validateSafeSignatureSvg } from "../routes/portal/types.js";
import {
	AcquiringGatewayError,
} from "../services/acquiring/acquiringProviderAdapter.js";
import {
	AcquiringCurrencyUnsupportedError,
	KaspiPayAdapter,
} from "../services/acquiring/kaspiPayAdapter.js";
import {
	createSignatureRecord,
	validateSignaturePng,
} from "../services/portalBudget/pepSignatureEngine.js";
import {
	DEFAULT_MAX_RASTER_SIGNATURE_LENGTH,
	DEFAULT_MAX_SIGNATURE_SVG_LENGTH,
	sanitizeConsentSignatureSvg,
} from "./signatureSvgSanitize.js";

const LEGIT_SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 80" width="200" height="80"><g><path d="M10 60 C 30 10, 60 90, 90 40" fill="none" stroke="#1e293b" stroke-width="2.5" stroke-linecap="round"/><line x1="10" y1="70" x2="190" y2="70" stroke="#94a3b8"/><polyline points="10,20 30,30 50,15"/></g></svg>';

const LEGIT_PORTAL_SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 340 90" width="340" height="90"><rect width="100%" height="100%" fill="#f0fdf4" stroke="#16a34a" stroke-width="1.5" stroke-dasharray="4,4" rx="8"/><image href="data:image/png;base64,iVBORw0KGgo=" x="12" y="10" width="140" height="70" preserveAspectRatio="xMidYMid meet"/><text x="165" y="32" font-family="sans-serif" font-size="11" font-weight="bold" fill="#15803d">ПОДПИСЬ ПАЦИЕНТА</text></svg>';

test("sanitizeConsentSignatureSvg: пустой ввод проходит как undefined", () => {
	assert.deepEqual(sanitizeConsentSignatureSvg(undefined), { ok: true, value: undefined });
	assert.deepEqual(sanitizeConsentSignatureSvg(null), { ok: true, value: undefined });
	assert.deepEqual(sanitizeConsentSignatureSvg("   "), { ok: true, value: undefined });
});

test("sanitizeConsentSignatureSvg: отклоняет <script>, <img>, <foreignObject>, <use>, <animate>, <style>, <a>", () => {
	const payloads = [
		`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><img onerror="alert(1)"/></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div>xss</div></foreignObject></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><iframe src="https://evil.example"></iframe></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><object data="x"></object></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><embed src="x"/></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><use xlink:href="#evil"/></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><animate attributeName="x" from="0" to="10"/></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><set attributeName="fill" to="red"/></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><filter id="f"></filter></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><style>path{fill:url(https://evil.example/x)}</style></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)"><path d="M0 0"/></a></svg>`,
	];
	for (const payload of payloads) {
		const res = sanitizeConsentSignatureSvg(payload);
		assert.equal(res.ok, false, `Must reject: ${payload}`);
	}
});

test("sanitizeConsentSignatureSvg: отклоняет on*, style=url(...), javascript:, entity-obfuscation и чужие href", () => {
	const payloads = [
		`<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><path d="M0 0"/></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0" onclick="alert(1)"/></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/png;base64,iVBORw0KGgo=" onerror="alert(1)"/></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0" style="background:url(javascript:alert(1))"/></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0" fill="url(https://evil.example/x#a)"/></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0" stroke="expression(alert(1))"/></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><image href="javascript:alert(1)"/></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><image href="java&#x09;script:alert(1)"/></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><image href="&#x6a;avascript:alert(1)"/></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><image href="vbscript:msgbox(1)"/></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/x.png"/></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="/></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><image href="#local"/></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg" href="data:image/png;base64,iVBORw0KGgo="></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0" xlink:href="data:image/png;base64,iVBORw0KGgo="/></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0" fill="java\tscript:alert(1)"/></svg>`,
	];
	for (const payload of payloads) {
		const res = sanitizeConsentSignatureSvg(payload);
		assert.equal(res.ok, false, `Must reject: ${payload}`);
	}
});

test("sanitizeConsentSignatureSvg: отклоняет DTD/ENTITY/PI/CDATA, битый XML, trailing junk и переполнение", () => {
	assert.equal(
		sanitizeConsentSignatureSvg(`<!DOCTYPE svg [<!ENTITY x "1">]><svg>&x;</svg>`).ok,
		false,
	);
	assert.equal(
		sanitizeConsentSignatureSvg(`<?xml-stylesheet type="text/xsl" href="evil.xsl"?><svg></svg>`).ok,
		false,
	);
	assert.equal(
		sanitizeConsentSignatureSvg(`<svg><![CDATA[<script>alert(1)</script>]]></svg>`).ok,
		false,
	);
	assert.equal(
		sanitizeConsentSignatureSvg(`<svg><path d="M0 0"></svg></path>`).ok,
		false,
	);
	const unclosedBadXml = `<svg xmlns="http://www.w3.org/2000/svg"><g><path d="M0 0"/></svg>`;
	const unclosedRes = sanitizeConsentSignatureSvg(unclosedBadXml);
	assert.equal(unclosedRes.ok, false);
	if (!unclosedRes.ok) {
		assert.equal(unclosedRes.message.includes("<svg"), false);
	}
	assert.equal(
		sanitizeConsentSignatureSvg(`<svg><path d="M0 0"/></svg><script>alert(1)</script>`).ok,
		false,
	);
	assert.equal(
		sanitizeConsentSignatureSvg(`<svg><path d="M0 0">`).ok,
		false,
	);
	const hugeSvg = `<svg xmlns="http://www.w3.org/2000/svg"><path d="${"M0 0 ".repeat(Math.ceil((DEFAULT_MAX_SIGNATURE_SVG_LENGTH + 1) / 4))}"/></svg>`;
	assert.equal(sanitizeConsentSignatureSvg(hugeSvg).ok, false);
	const over128Kb = `<svg xmlns="http://www.w3.org/2000/svg"><path d="${"M1 1".repeat(33_000)}"/></svg>`;
	assert.ok(over128Kb.length > 128 * 1024);
	assert.equal(sanitizeConsentSignatureSvg(over128Kb).ok, false);
	const animateHref = `<svg xmlns="http://www.w3.org/2000/svg"><animate attributeName="href" values="javascript:alert(1)"/></svg>`;
	assert.equal(sanitizeConsentSignatureSvg(animateHref).ok, false);
	const hugeRaster = `data:image/png;base64,${"A".repeat(DEFAULT_MAX_RASTER_SIGNATURE_LENGTH)}`;
	assert.equal(sanitizeConsentSignatureSvg(hugeRaster).ok, false);
});

test("sanitizeConsentSignatureSvg: сохраняет валидный SVG байт-в-байт и безопасно оборачивает PNG", () => {
	assert.deepEqual(sanitizeConsentSignatureSvg(LEGIT_SVG), { ok: true, value: LEGIT_SVG });
	assert.deepEqual(sanitizeConsentSignatureSvg(LEGIT_PORTAL_SVG), { ok: true, value: LEGIT_PORTAL_SVG });

	const wrapped = sanitizeConsentSignatureSvg("data:image/png;base64,iVBORw0KGgo=");
	assert.equal(wrapped.ok, true);
	if (wrapped.ok) {
		assert.ok(wrapped.value?.startsWith("<svg"));
		assert.ok(wrapped.value?.includes("data:image/png;base64,iVBORw0KGgo="));
	}

	assert.equal(sanitizeConsentSignatureSvg("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=").ok, false);
	assert.equal(sanitizeConsentSignatureSvg("data:image/png;base64,!!!not-base64!!!").ok, false);
});

test("validateSafeSignatureSvg (portal SSOT) запрещает <image> и data:-строки", () => {
	assert.equal(validateSafeSignatureSvg(LEGIT_SVG).valid, true);
	assert.equal(validateSafeSignatureSvg(LEGIT_PORTAL_SVG).valid, false);
	assert.equal(validateSafeSignatureSvg("data:image/png;base64,iVBORw0KGgo=").valid, false);
	assert.equal(
		validateSafeSignatureSvg(`<svg xmlns="http://www.w3.org/2000/svg"><animate attributeName="x"/></svg>`).valid,
		false,
	);
});

test("pepSignatureEngine: отклоняет XSS внутри data:image/svg+xml;base64 и в signatureSvg", () => {
	const evilAnimatedSvg = Buffer.from(
		`<svg xmlns="http://www.w3.org/2000/svg"><animate attributeName="x" from="0" to="1"/></svg>`,
		"utf8",
	).toString("base64");
	assert.equal(
		validateSignaturePng(`data:image/svg+xml;base64,${evilAnimatedSvg}`).valid,
		false,
	);
	assert.throws(
		() =>
			createSignatureRecord({
				signaturePng: "data:image/png;base64,iVBORw0KGgo=",
				signatureSvg: `<svg xmlns="http://www.w3.org/2000/svg"><use xlink:href="#x"/></svg>`,
				signedByName: "Тест",
				clientIp: "127.0.0.1",
				ipHash: "abc",
				signedAtIso: "2026-12-27T12:00:00.000Z",
				documentHash: "a".repeat(64),
			}),
		/InvalidSignatureSvg/,
	);
});

test("PR #771: android network_security_config.xml валиден, без user-CA вне debug-overrides и без голого <domain>local</domain>", () => {
	const xmlPath = path.resolve(
		process.cwd(),
		"../../android/app/src/main/res/xml/network_security_config.xml",
	);
	const resolvedPath = fs.existsSync(xmlPath)
		? xmlPath
		: path.resolve(process.cwd(), "android/app/src/main/res/xml/network_security_config.xml");
	const xmlContent = fs.readFileSync(resolvedPath, "utf8");

	const parser = sax.parser(true, {});
	const userCertInDebugOnly: boolean[] = [];
	const domains: Array<{ text: string; cleartext: string | undefined }> = [];
	let baseConfigCleartext: string | undefined;
	let lanConfigCleartext: string | undefined;
	let currentDomainConfigCleartext: string | undefined;
	let collectingDomain = false;
	let currentDomainText = "";
	let debugOverridesDepth = 0;
	let parseError: string | null = null;

	parser.onopentag = (node) => {
		const name = node.name.toLowerCase();
		if (name === "base-config") {
			baseConfigCleartext = String(node.attributes.cleartextTrafficPermitted ?? "");
		}
		if (name === "domain-config") {
			currentDomainConfigCleartext = String(node.attributes.cleartextTrafficPermitted ?? "");
		}
		if (name === "debug-overrides") {
			debugOverridesDepth += 1;
		}
		if (name === "certificates" && String(node.attributes.src ?? "") === "user") {
			userCertInDebugOnly.push(debugOverridesDepth > 0);
		}
		if (name === "domain") {
			collectingDomain = true;
			currentDomainText = "";
		}
	};
	parser.ontext = (txt) => {
		if (collectingDomain) currentDomainText += txt;
	};
	parser.onclosetag = (tagName) => {
		const name = tagName.toLowerCase();
		if (name === "domain") {
			const trimmedDomain = currentDomainText.trim().toLowerCase();
			domains.push({ text: trimmedDomain, cleartext: currentDomainConfigCleartext });
			if (trimmedDomain === "lan.dentecrm.ru") {
				lanConfigCleartext = currentDomainConfigCleartext;
			}
			collectingDomain = false;
		}
		if (name === "domain-config") {
			currentDomainConfigCleartext = undefined;
		}
		if (name === "debug-overrides" && debugOverridesDepth > 0) {
			debugOverridesDepth -= 1;
		}
	};
	parser.onerror = (err) => {
		parseError = err.message;
	};
	parser.write(xmlContent).close();

	assert.equal(parseError, null, `Invalid XML: ${parseError}`);
	assert.equal(baseConfigCleartext, "false", "base-config must forbid cleartext traffic");
	assert.equal(lanConfigCleartext, "false", "lan.dentecrm.ru must forbid cleartext traffic");
	assert.equal(userCertInDebugOnly.length, 1, "expected exactly 1 user-CA trust anchor (inside debug-overrides)");
	assert.deepEqual(userCertInDebugOnly, [true], "user CAs forbidden outside debug-overrides");
	assert.equal(
		domains.some((d) => d.text === "local"),
		false,
		"bare <domain>local</domain> must be removed",
	);
});

test("PR #789: KaspiPayAdapter отклоняет не-KZT валюту с ACQUIRING_CURRENCY_UNSUPPORTED без HTTP-вызова", async () => {
	let fetchCalls = 0;
	let sentCurrency: unknown;
	const adapter = new KaspiPayAdapter({
		apiKey: "test-key",
		merchantId: "merchant-1",
		webhookSecret: "test-secret",
		transport: {
			fetchFn: async (_url, init) => {
				fetchCalls += 1;
				const parsed = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
				sentCurrency = parsed.currency;
				return new Response(
					JSON.stringify({
						data: {
							qrPaymentId: "kp-kzt-1",
							paymentUrl: "https://kaspi.kz/pay/kp-kzt-1",
							status: "QRTokenCreated",
						},
					}),
					{ status: 200 },
				);
			},
		},
	});

	for (const unsupported of ["RUB", "USD", "EUR"] as const) {
		await assert.rejects(
			() =>
				adapter.createPaymentLink({
					organizationId: generateUuidV7(),
					patientId: generateUuidV7(),
					idempotencyKeyUuidV7: generateUuidV7(),
					orderNumber: `ORD-${unsupported}`,
					amountKopecks: 150_000n,
					currencyCode: unsupported,
					fiscalizationOwner: "local_kkt",
					taxSystem: "usn_income",
					description: "Оплата лечения",
					receiptLines: [],
					returnUrl: "https://clinic.kz/ok",
				}),
			(err: unknown) =>
				err instanceof AcquiringCurrencyUnsupportedError &&
				err instanceof AcquiringGatewayError &&
				err.code === "ACQUIRING_CURRENCY_UNSUPPORTED" &&
				err.statusCode === 400 &&
				err.currencyCode === unsupported,
		);
	}
	assert.equal(fetchCalls, 0, "Unsupported currency must fail BEFORE any HTTP call");

	const okOrder = await adapter.createPaymentLink({
		organizationId: generateUuidV7(),
		patientId: generateUuidV7(),
		idempotencyKeyUuidV7: generateUuidV7(),
		orderNumber: "ORD-KZT",
		amountKopecks: 250_000n,
		currencyCode: "KZT",
		fiscalizationOwner: "local_kkt",
		taxSystem: "usn_income",
		description: "Оплата лечения",
		receiptLines: [],
		returnUrl: "https://clinic.kz/ok",
	});
	assert.equal(fetchCalls, 1);
	assert.equal(sentCurrency, "KZT");
	assert.equal(okOrder.providerPaymentId, "kp-kzt-1");
});
