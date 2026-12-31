import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inspectEdgeProxyFrameContract } from "./helpers/edgeProxyFrameContract.js";
import { describe, it } from "node:test";
import Fastify from "fastify";
import {
	computeWcagContrastRatio,
	generateUuidV7,
	WebAppManifestSchema,
} from "@dental/shared";
import {
	isEmbedFrameRoutePath,
	normalizeAllowedFrameAncestorOrigins,
	registerLifecycleHooks,
	resolveFrameSecurityHeaders,
} from "../serverModules/lifecycleHooks.js";
import { AcquiringGatewayError } from "../services/acquiring/acquiringProviderAdapter.js";
import { AlfaBankAdapter } from "../services/acquiring/alfaBankAdapter.js";
import { TbankEacqAdapter } from "../services/acquiring/tbankEacqAdapter.js";
import { TochkaBankAdapter } from "../services/acquiring/tochkaBankAdapter.js";
import { YookassaV3Adapter } from "../services/acquiring/yookassaV3Adapter.js";
import { getContrastRatioWithWhite } from "../services/settings/clinicBrandingService.js";
import { WhiteLabelDomainError } from "../services/whitelabel/errors.js";
import {
	buildDefaultMonogramSvg,
	getWhitelabelStorageDir,
	pickReadableMonogramTextColor,
	sliceClinicAppIcons,
} from "../services/whitelabel/iconSlicerService.js";
import { buildClinicWebAppManifest } from "../services/whitelabel/manifestBuilderService.js";

const ORG_ID = "11111111-1111-7111-8111-111111111111";
const PATIENT_ID = "22222222-2222-7222-8222-222222222222";

const SAMPLE_LINES = [
	{
		lineId: "srv-1",
		name: "Консультация",
		quantity: 1n,
		unitPriceKopecks: 50_000n,
		netKopecks: 50_000n,
		vatRate: "vat_none" as const,
	},
];

describe("BL-1..BL-3 Branding Quick Wins & Iframe Unblock (6G)", () => {
	it("1. WebAppManifest accepts BCP-47 locales and sets rtl strictly for RTL languages (ar-AE)", () => {
		const arBuilt = buildClinicWebAppManifest({
			clinicSlug: "smile-dubai",
			appName: "Smile Dubai",
			shortName: "Smile",
			themeColor: "#0F766E",
			backgroundColor: "#F8FAFC",
			manifestVersion: 3,
			locale: "ar-AE",
		});
		assert.equal(arBuilt.manifest.lang, "ar-AE");
		assert.equal(arBuilt.manifest.dir, "rtl");

		for (const locale of ["ru", "ru-RU", "es-ES", "en-US", "kk-KZ", "uz-Latn-UZ", "de-DE"]) {
			const built = buildClinicWebAppManifest({
				clinicSlug: "clinic-demo",
				appName: "Дент",
				shortName: "Дент",
				themeColor: "#0F766E",
				backgroundColor: "#F8FAFC",
				manifestVersion: 1,
				locale,
			});
			assert.equal(built.manifest.lang, locale);
			assert.equal(built.manifest.dir, "ltr");
		}

		for (const badLang of ["", "ru_RU", "123", "x"]) {
			assert.equal(
				WebAppManifestSchema.safeParse({ ...arBuilt.manifest, lang: badLang }).success,
				false,
				`Expected invalid lang "${badLang}" to be rejected`,
			);
		}
	});

	it("2. Monogram SVG picks WCAG >= 4.5:1 text color (#0F172A on #FDE047/#0D9488, #FFFFFF on dark brands)", () => {
		assert.equal(pickReadableMonogramTextColor("#FDE047"), "#0F172A");
		assert.ok(computeWcagContrastRatio("#0F172A", "#FDE047") >= 4.5);
		assert.ok(computeWcagContrastRatio("#FFFFFF", "#FDE047") < 4.5);

		assert.equal(pickReadableMonogramTextColor("#0D9488"), "#0F172A");
		assert.ok(computeWcagContrastRatio("#FFFFFF", "#0D9488") < 4.5);
		assert.ok(computeWcagContrastRatio("#0F172A", "#0D9488") >= 4.5);

		assert.equal(pickReadableMonogramTextColor("#FFFFFF"), "#0F172A");
		assert.ok(computeWcagContrastRatio("#0F172A", "#FFFFFF") >= 4.5);

		assert.equal(pickReadableMonogramTextColor("#0F766E"), "#FFFFFF");
		assert.ok(computeWcagContrastRatio("#FFFFFF", "#0F766E") >= 4.5);
		assert.equal(pickReadableMonogramTextColor("#1E3A8A"), "#FFFFFF");

		const yellowSvg = buildDefaultMonogramSvg("ЭД", "#FDE047", "#F8FAFC").toString("utf8");
		assert.ok(yellowSvg.includes('fill="#0F172A"'));
		assert.equal(yellowSvg.includes('fill="#FFFFFF"'), false);

		const navySvg = buildDefaultMonogramSvg("ЭД", "#1E3A8A", "#F8FAFC").toString("utf8");
		assert.ok(navySvg.includes('fill="#FFFFFF"'));

		assert.ok(getContrastRatioWithWhite("#0F766E") >= 4.5);
		assert.ok(getContrastRatioWithWhite("#FDE047") < 4.5);
		assert.equal(getContrastRatioWithWhite("invalid"), 0);
	});

	it("3. getWhitelabelStorageDir refuses silent os.tmpdir() in production and honors DENTE_WHITELABEL_STORAGE_DIR", async () => {
		const prevEnv = process.env.NODE_ENV;
		const prevDir = process.env.DENTE_WHITELABEL_STORAGE_DIR;
		try {
			process.env.NODE_ENV = "production";
			delete process.env.DENTE_WHITELABEL_STORAGE_DIR;
			assert.throws(
				() => getWhitelabelStorageDir(),
				(err: unknown) =>
					err instanceof WhiteLabelDomainError &&
					err.statusCode === 500 &&
					err.code === "WHITELABEL_STORAGE_NOT_CONFIGURED",
			);

			const customDir = path.join(os.tmpdir(), "dente-custom-wl-test");
			process.env.DENTE_WHITELABEL_STORAGE_DIR = customDir;
			assert.equal(getWhitelabelStorageDir(), path.resolve(customDir));

			delete process.env.DENTE_WHITELABEL_STORAGE_DIR;
			process.env.NODE_ENV = "test";
			assert.equal(
				getWhitelabelStorageDir(),
				path.resolve(os.tmpdir(), "dente-whitelabel-storage"),
			);

			// Path traversal slug must be rejected before touching disk
			await assert.rejects(
				() =>
					sliceClinicAppIcons({
						clinicSlug: "../evil",
						shortName: "EV",
						themeColor: "#0F766E",
						backgroundColor: "#F8FAFC",
					}),
				(err: unknown) =>
					err instanceof WhiteLabelDomainError &&
					err.statusCode === 400 &&
					err.code === "INVALID_CLINIC_SLUG",
			);
		} finally {
			if (prevEnv === undefined) delete process.env.NODE_ENV;
			else process.env.NODE_ENV = prevEnv;
			if (prevDir === undefined) delete process.env.DENTE_WHITELABEL_STORAGE_DIR;
			else process.env.DENTE_WHITELABEL_STORAGE_DIR = prevDir;
		}
	});

	it("4. All 4 acquiring adapters reject acquirer_cloud_kkt without email/phone and NEVER inject receipt@clinic.local", async () => {
		const sentBodies: string[] = [];
		const makeTransport = (provider: "alfa" | "tbank" | "tochka" | "yookassa") => ({
			fetchFn: async (_url: string | URL | Request, init?: RequestInit) => {
				sentBodies.push(String(init?.body ?? ""));
				if (provider === "alfa") {
					return new Response(
						JSON.stringify({ orderId: "a-1", formUrl: "https://pay.alfabank.ru/a-1" }),
						{ status: 200 },
					);
				}
				if (provider === "tbank") {
					return new Response(
						JSON.stringify({
							Success: true,
							Status: "NEW",
							PaymentId: "t-1",
							PaymentURL: "https://securepay.tinkoff.ru/t-1",
						}),
						{ status: 200 },
					);
				}
				if (provider === "tochka") {
					return new Response(
						JSON.stringify({
							Data: {
								operationId: "to-1",
								paymentLink: "https://merch.tochka.com/to-1",
							},
						}),
						{ status: 200 },
					);
				}
				return new Response(
					JSON.stringify({
						id: "yk-1",
						status: "pending",
						confirmation: { confirmation_url: "https://yoomoney.ru/yk-1" },
					}),
					{ status: 200 },
				);
			},
		});

		const adapters = [
			{
				name: "alfa" as const,
				instance: new AlfaBankAdapter({
					token: "tok",
					webhookSecret: "sec",
					transport: makeTransport("alfa"),
				}),
			},
			{
				name: "tbank" as const,
				instance: new TbankEacqAdapter({
					terminalKey: "term",
					password: "pass",
					transport: makeTransport("tbank"),
				}),
			},
			{
				name: "tochka" as const,
				instance: new TochkaBankAdapter({
					bearerToken: "tok",
					customerCode: "cust",
					transport: makeTransport("tochka"),
				}),
			},
			{
				name: "yookassa" as const,
				instance: new YookassaV3Adapter({
					shopId: "123",
					secretKey: "sec",
					transport: makeTransport("yookassa"),
				}),
			},
		];

		for (const { name, instance } of adapters) {
			sentBodies.length = 0;
			await assert.rejects(
				() =>
					instance.createPaymentLink({
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						idempotencyKeyUuidV7: generateUuidV7(),
						orderNumber: `NO-CONTACT-${name}`,
						amountKopecks: 50_000n,
						currencyCode: "RUB",
						fiscalizationOwner: "acquirer_cloud_kkt",
						taxSystem: "usn_income",
						description: "Тест",
						receiptLines: SAMPLE_LINES,
						returnUrl: "https://clinic.example/ok",
					}),
				(err: unknown) =>
					err instanceof AcquiringGatewayError &&
					err.statusCode === 400 &&
					err.code === "ACQUIRING_FISCAL_INVARIANT_ERROR",
				`${name} must fail closed when email and phone are both missing`,
			);
			assert.equal(sentBodies.length, 0, `${name} must not call bank API without customer contact`);

			// Phone-only must succeed without injecting fake email
			await instance.createPaymentLink({
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				idempotencyKeyUuidV7: generateUuidV7(),
				orderNumber: `PHONE-${name}`,
				amountKopecks: 50_000n,
				currencyCode: "RUB",
				fiscalizationOwner: "acquirer_cloud_kkt",
				taxSystem: "usn_income",
				description: "Тест телефон",
				customerPhone: "+79991112233",
				receiptLines: SAMPLE_LINES,
				returnUrl: "https://clinic.example/ok",
			});
			const payloadText = sentBodies.join("\n");
			assert.equal(
				payloadText.includes("receipt@clinic.local"),
				false,
				`${name} must never emit receipt@clinic.local`,
			);
		}
	});

	it("5. lifecycleHooks keeps X-Frame-Options: DENY & frame-ancestors 'none' on CRM/API and allows allowlisted origins strictly on /embed/*", async () => {
		assert.equal(isEmbedFrameRoutePath("/embed/ulybka/booking?utm=1"), true);
		assert.equal(isEmbedFrameRoutePath("/api/public/booking/123"), false);
		assert.equal(isEmbedFrameRoutePath("/embed/../api/patients"), false);
		assert.equal(isEmbedFrameRoutePath("/embed/%2e%2e/api/patients"), false);

		assert.deepEqual(
			normalizeAllowedFrameAncestorOrigins([
				"https://myclinic.ru/booking",
				"*",
				"http://insecure-clinic.ru",
				"data:text/html,<script>alert(1)</script>",
				"javascript:alert(1)",
				"https://bad.ru; frame-ancestors *",
				"https://bad.ru\r\nX-Injected: 1",
				"https://*.wildcard.ru",
				"https://myclinic.ru",
			]),
			["https://myclinic.ru"],
		);

		const failClosed = resolveFrameSecurityHeaders({
			url: "/embed/ulybka/booking",
			contentType: "text/html; charset=utf-8",
			allowedEmbedOrigins: [],
		});
		assert.equal(failClosed.xFrameOptions, "DENY");
		assert.ok(failClosed.contentSecurityPolicy.includes("frame-ancestors 'none'"));

		const app = Fastify({ logger: false });
		registerLifecycleHooks(app);
		app.get("/api/patients", async (req, reply) => {
			req.allowedEmbedOrigins = ["https://myclinic.ru"];
			return reply.send({ ok: true });
		});
		app.get("/embed/ulybka/empty", async (_req, reply) =>
			reply.type("text/html; charset=utf-8").send("<html></html>"),
		);
		app.get("/embed/ulybka/booking", async (req, reply) => {
			req.allowedEmbedOrigins = ["https://myclinic.ru", "*", "https://bad.ru; evil"];
			return reply.type("text/html; charset=utf-8").send("<html></html>");
		});
		await app.ready();
		try {
			const crmRes = await app.inject({ method: "GET", url: "/api/patients" });
			assert.equal(crmRes.headers["x-frame-options"], "DENY");
			assert.ok(String(crmRes.headers["content-security-policy"]).includes("frame-ancestors 'none'"));

			const emptyEmbedRes = await app.inject({ method: "GET", url: "/embed/ulybka/empty" });
			assert.equal(emptyEmbedRes.headers["x-frame-options"], "DENY");
			assert.ok(String(emptyEmbedRes.headers["content-security-policy"]).includes("frame-ancestors 'none'"));

			const allowedEmbedRes = await app.inject({ method: "GET", url: "/embed/ulybka/booking" });
			assert.equal(allowedEmbedRes.headers["x-frame-options"], undefined);
			const csp = String(allowedEmbedRes.headers["content-security-policy"]);
			assert.ok(csp.includes("frame-ancestors 'self' https://myclinic.ru"));
			assert.equal(csp.includes("*"), false);
		} finally {
			await app.close();
		}
	});

	it("6. nginx.conf and Caddyfile keep DENY on CRM, unlock /embed/* safely, and omit COEP require-corp on portal/public routes", async () => {
		const testDir = path.dirname(fileURLToPath(import.meta.url));
		const repoRoot = path.resolve(testDir, "..", "..", "..", "..");
		const report = await inspectEdgeProxyFrameContract(repoRoot);

		// Nginx: never send legacy require-corp anywhere
		assert.equal(report.nginxHasRequireCorp, false, "nginx.conf must not send COEP require-corp");
		assert.ok(report.nginxIndexBlock.includes('Strict-Transport-Security "max-age=31536000; includeSubDomains" always;'));
		assert.ok(report.nginxIndexBlock.includes('add_header X-Frame-Options "DENY" always;'));
		assert.ok(report.nginxIndexBlock.includes("frame-ancestors 'none'"));

		assert.ok(report.nginxHasEmbedLocation);
		assert.ok(report.nginxEmbedBlock.includes("rewrite ^ /index.html break;"));
		assert.ok(report.nginxEmbedBlock.includes('Strict-Transport-Security "max-age=31536000; includeSubDomains" always;'));
		assert.ok(report.nginxEmbedBlock.includes('X-Content-Type-Options "nosniff" always;'));
		assert.equal(report.nginxEmbedBlock.includes("X-Frame-Options"), false);
		assert.equal(report.nginxEmbedBlock.includes("Cross-Origin-Embedder-Policy"), false);
		assert.ok(report.nginxEmbedBlock.includes("frame-ancestors 'self' https:;"));
		assert.ok(report.nginxEmbedBlock.includes('Cross-Origin-Resource-Policy "cross-origin"'));

		assert.ok(report.nginxHasPortalLocation);
		assert.ok(report.nginxPortalBlock.includes("rewrite ^ /index.html break;"));
		assert.ok(report.nginxPortalBlock.includes('Strict-Transport-Security "max-age=31536000; includeSubDomains" always;'));
		assert.ok(report.nginxPortalBlock.includes('X-Content-Type-Options "nosniff" always;'));
		assert.ok(report.nginxPortalBlock.includes('add_header X-Frame-Options "DENY" always;'));
		assert.ok(report.nginxPortalBlock.includes("frame-ancestors 'none'"));
		assert.equal(report.nginxPortalBlock.includes("Cross-Origin-Embedder-Policy"), false);
		assert.equal(report.nginxPortalBlock.includes("Cross-Origin-Opener-Policy"), false);

		// Caddyfile: CRM/portal/demo stay DENY while /embed/* relaxes framing with defer
		assert.ok(report.caddyDefaultHeadersBlock.includes('X-Frame-Options "DENY"'));
		assert.ok(report.caddyDefaultHeadersBlock.includes("frame-ancestors 'none'"));

		assert.ok(report.caddyEmbedHeadersBlock.includes("defer"));
		assert.ok(report.caddyEmbedHeadersBlock.includes("-X-Frame-Options"));
		assert.ok(report.caddyEmbedHeadersBlock.includes("-Cross-Origin-Embedder-Policy"));
		assert.ok(report.caddyEmbedHeadersBlock.includes("-Cross-Origin-Opener-Policy"));
		assert.ok(report.caddyEmbedHeadersBlock.includes('Cross-Origin-Resource-Policy "cross-origin"'));
		assert.ok(
			report.caddyEmbedHeadersBlock.includes(
				"frame-ancestors {$DENTE_EMBED_FRAME_ANCESTORS:'self' https:}",
			),
		);

		assert.ok(report.caddyDemoEmbedHeadersBlock.includes("defer"));
		assert.ok(report.caddyDemoEmbedHeadersBlock.includes("-X-Frame-Options"));
		assert.ok(report.caddyDemoEmbedHeadersBlock.includes('X-Robots-Tag "noindex, nofollow"'));
		assert.equal(report.caddyDemoEmbedHeadersBlock.includes("app.dentecrm.ru"), false);

		assert.ok(report.caddyAppSiteBlock.includes("import dente_embed_security_headers"));
		assert.ok(report.caddyPortalSiteBlock.includes("import dente_embed_security_headers"));
		assert.ok(report.caddyDemoSiteBlock.includes("import dente_demo_embed_security_headers"));

		// Batch407: app.dentecrm.ru omits COEP/COOP for portal/payment/tgapp paths before catch-all SPA
		const portalHandlerIdx = report.caddyAppHandlers.findIndex(
			(h) => h.matcher === "handle @app_portal_paths",
		);
		const spaHandlerIdx = report.caddyAppHandlers.findIndex((h) => h.matcher === "handle");
		assert.ok(portalHandlerIdx >= 0, "app.dentecrm.ru must define @app_portal_paths handler");
		assert.ok(
			spaHandlerIdx > portalHandlerIdx,
			"@app_portal_paths must run before catch-all COEP SPA handler",
		);
		const portalHandler = report.caddyAppHandlers[portalHandlerIdx];
		assert.ok(portalHandler, "missing portal handler");
		assert.equal(
			portalHandler.body.includes("dente_cbct_cross_origin_isolation"),
			false,
			"portal handler must NOT import COEP/COOP",
		);
		for (const requiredPath of [
			"/p",
			"/p/*",
			"/portal",
			"/portal/*",
			"/booking",
			"/booking/*",
			"/consent-sign",
			"/consent-sign/*",
			"/tgapp",
			"/tgapp/*",
		]) {
			assert.ok(
				report.caddyAppPortalPaths.includes(requiredPath),
				`Caddyfile @app_portal_paths missing ${requiredPath}`,
			);
		}

		// Batch407: nginx.conf disables buffering for SSE endpoints before generic /api/
		assert.ok(report.nginxSseBeforeApi, "SSE location must appear before generic /api/ location");
		assert.ok(report.nginxSseBlock.includes("proxy_buffering off;"));
		assert.ok(report.nginxSseBlock.includes("proxy_request_buffering off;"));
		assert.ok(report.nginxSseBlock.includes("proxy_read_timeout 300s;"));
		assert.ok(report.nginxSseBlock.includes("proxy_pass http://api:4100;"));
	});
});
