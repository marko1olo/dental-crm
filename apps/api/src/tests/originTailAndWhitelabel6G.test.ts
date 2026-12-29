import assert from "node:assert/strict";
import { randomBytes, randomInt } from "node:crypto";
import { Writable } from "node:stream";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import pino from "pino";
import {
	DEFAULT_CLINIC_MOBILE_APP_BACKGROUND_COLOR,
	DEFAULT_CLINIC_MOBILE_APP_THEME_COLOR,
} from "@dental/shared";
import {
	bonusTransactions,
	clinicMobileApps,
	denteTelegramBotConfigs,
	denteWhatsappBotConfigs,
	organizations,
	patientReferralCodes,
	patients,
	users,
} from "../db/schema.js";
import { bindServerLogger } from "../observability/logger.js";
import { registerLoyaltyLedgerRoutes } from "../routes/loyaltyModules/loyaltyLedgerRoutes.js";
import { registerLoyaltyReferralRoutes } from "../routes/loyaltyModules/loyaltyReferralRoutes.js";
import { registerTelegramWebhookRoutes } from "../routes/telegram/webhookIngress.js";
import { registerConnectionHubRoutes } from "../routes/whatsappModules/connectionHubRoutes.js";
import { registerWhiteLabelRoutes } from "../routes/whitelabel/whitelabelRoutes.js";
import { authTokenSecret } from "../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../security/identity.js";
import { WhatsappConnectionHubService } from "../services/messaging/whatsappConnectionHub.js";
import { purgeClinicIconsForSlug } from "../services/whitelabel/index.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const NS = `originTail6G-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
const ORG_ID = fixtureUuid(NS, 1);
const EMPTY_WL_ORG_ID = fixtureUuid(NS, 2);
const FOREIGN_ORG_ID = fixtureUuid(NS, 3);
const OWNER_ID = fixtureUuid(NS, 4);
const FOREIGN_USER_ID = fixtureUuid(NS, 5);
const PATIENT_ID = fixtureUuid(NS, 6);
const PATIENT_NO_CODE_ID = fixtureUuid(NS, 7);
const BOT_CONFIG_ID = `bot-ot6g-${ORG_ID.slice(0, 8)}`;
const WEBHOOK_SECRET = "synthetic-ot6g-tg-webhook-secret-9988";
const SLUG_PRIMARY = `ot6g-p-${ORG_ID.slice(9, 13)}`;
const SLUG_FRESH = `ot6g-f-${EMPTY_WL_ORG_ID.slice(9, 13)}`;

const ENV_KEYS = [
	"NODE_ENV",
	"DENTE_PUBLIC_ORIGIN",
	"PUBLIC_APP_ORIGIN",
	"PUBLIC_APP_URL",
	"APP_URL",
	"APP_BASE_URL",
	"DENTE_ALLOWED_PUBLIC_ORIGINS",
	"WEB_ORIGIN",
	"TRUST_PROXY",
	"DENTE_TRUST_PROXY",
	"DENTE_TELEGRAM_WEBHOOK_SECRET",
] as const;

type EnvKey = (typeof ENV_KEYS)[number];

function snapshotEnv(): Partial<Record<EnvKey, string | undefined>> {
	const out: Partial<Record<EnvKey, string | undefined>> = {};
	for (const k of ENV_KEYS) {
		out[k] = process.env[k];
	}
	return out;
}

function clearOriginEnv(): void {
	for (const k of ENV_KEYS) {
		if (k !== "DENTE_TELEGRAM_WEBHOOK_SECRET") {
			delete process.env[k];
		}
	}
}

function restoreEnv(snap: Partial<Record<EnvKey, string | undefined>>): void {
	for (const k of ENV_KEYS) {
		const v = snap[k];
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
}

function readInlineKeyboard(body: unknown): Array<Array<Record<string, unknown>>> {
	if (!body || typeof body !== "object") return [];
	const markup = Reflect.get(body, "suggestedReplyMarkup");
	if (!markup || typeof markup !== "object") return [];
	const rows = Reflect.get(markup, "inline_keyboard");
	if (!Array.isArray(rows)) return [];
	return rows.filter(Array.isArray).map((row) =>
		row.filter((btn): btn is Record<string, unknown> => Boolean(btn && typeof btn === "object")),
	);
}

describe("Origin Tail, Whitelabel Color Preservation & Loyalty Ledger Staff Join (6G)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let ownerHeaders: Record<string, string>;
	let emptyWlOwnerHeaders: Record<string, string>;
	let savedEnv: Partial<Record<EnvKey, string | undefined>>;
	let prevAuthSecret: string | undefined;
	let prevEncKey: string | undefined;

	before(async () => {
		savedEnv = snapshotEnv();
		prevAuthSecret = process.env.AUTH_TOKEN_SECRET;
		prevEncKey = process.env.CLINIC_ENCRYPTION_KEY;
		process.env.AUTH_TOKEN_SECRET = "synthetic-ot6g-auth-secret-1234567890abcdef";
		process.env.CLINIC_ENCRYPTION_KEY = "synthetic-ot6g-clinic-enc-key-1234567890abcdef";
		process.env.DENTE_TELEGRAM_WEBHOOK_SECRET = WEBHOOK_SECRET;
		clearOriginEnv();

		await purgeFixtureOrganizations([ORG_ID, EMPTY_WL_ORG_ID, FOREIGN_ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Тест Оригин",
			});
			await tx.insert(users).values({
				id: OWNER_ID,
				organizationId: ORG_ID,
				fullName: "Владелец Клиники Тест",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values([
				{
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Главный Тест",
					phone: "+79990001010",
				},
				{
					id: PATIENT_NO_CODE_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Без Кода",
					phone: "+79990001011",
				},
			]);
			await tx.insert(denteTelegramBotConfigs).values({
				organizationId: ORG_ID,
				clinicId: null,
				botConfigId: BOT_CONFIG_ID,
				mode: "clinic_owned_bot",
				botUsername: "DenteOt6gTestBot",
				patientPortalBaseUrl: null,
				webhookSecretRef: WEBHOOK_SECRET,
				isActive: true,
			});
			await tx.insert(denteWhatsappBotConfigs).values({
				organizationId: ORG_ID,
				phoneNumberId: "109876500001",
				accessToken: "enc:v1:synthetic-wa-cipher",
				tokenSecretRef: "enc:v1:synthetic-wa-cipher",
				webhookVerifyToken: "verify-ot6g",
				isActive: true,
				isEnabled: true,
			});
			await tx.insert(bonusTransactions).values([
				{
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					amountPoints: "500.00",
					balanceAfterPoints: "500.00",
					type: "accrual",
					description: "Ручное начисление с автором",
					createdById: OWNER_ID,
					createdAt: new Date("2026-12-20T10:00:00.000Z"),
				},
				{
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					amountPoints: "100.00",
					balanceAfterPoints: "600.00",
					type: "accrual",
					description: "Историческое начисление без автора",
					createdById: null,
					createdAt: new Date("2026-12-21T10:00:00.000Z"),
				},
			]);
		});

		await withFixtureTenant(EMPTY_WL_ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: EMPTY_WL_ORG_ID,
				name: "Клиника Пустой Whitelabel",
			});
			await tx.insert(users).values({
				id: fixtureUuid(NS, 8),
				organizationId: EMPTY_WL_ORG_ID,
				fullName: "Владелец Пустой",
				role: "owner",
				isActive: true,
			});
		});

		await withFixtureTenant(FOREIGN_ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: FOREIGN_ORG_ID,
				name: "Чужая Клиника",
			});
			await tx.insert(users).values({
				id: FOREIGN_USER_ID,
				organizationId: FOREIGN_ORG_ID,
				fullName: "Чужой Сотрудник Секрет",
				role: "owner",
				isActive: true,
			});
		});

		const secret = authTokenSecret();
		ownerHeaders = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_ID }, secret, 3600),
			[STAFF_TOKEN_HEADER]: signToken(
				{ organizationId: ORG_ID, userId: OWNER_ID, role: "owner" },
				secret,
				3600,
			),
		};
		emptyWlOwnerHeaders = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: EMPTY_WL_ORG_ID }, secret, 3600),
			[STAFF_TOKEN_HEADER]: signToken(
				{ organizationId: EMPTY_WL_ORG_ID, userId: fixtureUuid(NS, 8), role: "owner" },
				secret,
				3600,
			),
		};

		app = createTenantTestApp();
		await registerLoyaltyReferralRoutes(app);
		await registerLoyaltyLedgerRoutes(app);
		await registerTelegramWebhookRoutes(app, { allowMissingWebhookSecret: false });
		await registerConnectionHubRoutes(app);
		await registerWhiteLabelRoutes(app);
		await app.ready();
	});

	after(async () => {
		clearOriginEnv();
		process.env.NODE_ENV = "test";
		if (app) await app.close();
		await purgeClinicIconsForSlug(SLUG_PRIMARY);
		await purgeClinicIconsForSlug(SLUG_FRESH);
		await purgeFixtureOrganizations([ORG_ID, EMPTY_WL_ORG_ID, FOREIGN_ORG_ID]);
		restoreEnv(savedEnv);
		if (prevAuthSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
		else process.env.AUTH_TOKEN_SECRET = prevAuthSecret;
		if (prevEncKey === undefined) delete process.env.CLINIC_ENCRYPTION_KEY;
		else process.env.CLINIC_ENCRYPTION_KEY = prevEncKey;
	});

	test("1. GET /api/referrals/my-code fails closed (500, no app.dente-crm.local, no DB insert) when unconfigured outside dev/test", async () => {
		for (const mode of ["production", "staging", undefined] as const) {
			clearOriginEnv();
			if (mode !== undefined) process.env.NODE_ENV = mode;

			const res = await app.inject({
				method: "GET",
				url: `/api/referrals/my-code/${PATIENT_NO_CODE_ID}`,
				headers: { ...ownerHeaders, host: "evil-phish.example" },
			});
			assert.equal(res.statusCode, 500, `Expected 500 for NODE_ENV=${String(mode)}: ${res.body}`);
			assert.equal(res.json().error, "PUBLIC_ORIGIN_NOT_CONFIGURED");
			assert.equal(res.body.includes("app.dente-crm.local"), false);
		}

		// Verify no referral code row was lazily inserted when origin check failed closed
		await withFixtureTenant(ORG_ID, async (tx) => {
			const rows = await tx
				.select()
				.from(patientReferralCodes)
				.where(
					and(
						eq(patientReferralCodes.organizationId, ORG_ID),
						eq(patientReferralCodes.patientId, PATIENT_NO_CODE_ID),
					),
				);
			assert.equal(rows.length, 0);
		});

		// Priority: DENTE_PUBLIC_ORIGIN beats lower keys; invalid higher key is skipped
		clearOriginEnv();
		process.env.NODE_ENV = "production";
		process.env.DENTE_PUBLIC_ORIGIN = "https://primary.clinic.example";
		process.env.PUBLIC_APP_ORIGIN = "https://secondary.clinic.example";
		process.env.PUBLIC_APP_URL = "https://tertiary.clinic.example";
		process.env.APP_URL = "https://quaternary.clinic.example";
		process.env.APP_BASE_URL = "https://legacy.clinic.example";

		const okRes = await app.inject({
			method: "GET",
			url: `/api/referrals/my-code/${PATIENT_NO_CODE_ID}`,
			headers: { ...ownerHeaders, host: "evil-phish.example" },
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		assert.ok(String(okRes.json().inviteUrl).startsWith("https://primary.clinic.example/invite/"));
		assert.equal(okRes.body.includes("app.dente-crm.local"), false);

		// Invalid credentialed DENTE_PUBLIC_ORIGIN is rejected; falls through to valid APP_URL
		clearOriginEnv();
		process.env.NODE_ENV = "production";
		process.env.DENTE_PUBLIC_ORIGIN = "https://user:secretpw@evil.example";
		process.env.APP_URL = "https://app-fallback.clinic.example";

		const fallbackRes = await app.inject({
			method: "GET",
			url: `/api/referrals/my-code/${PATIENT_NO_CODE_ID}`,
			headers: { ...ownerHeaders, host: "evil-phish.example" },
		});
		assert.equal(fallbackRes.statusCode, 200, fallbackRes.body);
		assert.ok(
			String(fallbackRes.json().inviteUrl).startsWith("https://app-fallback.clinic.example/invite/"),
		);

		// Explicit dev/test fallback still works without app.dente-crm.local
		clearOriginEnv();
		process.env.NODE_ENV = "test";
		const devRes = await app.inject({
			method: "GET",
			url: `/api/referrals/my-code/${PATIENT_NO_CODE_ID}`,
			headers: ownerHeaders,
		});
		assert.equal(devRes.statusCode, 200, devRes.body);
		assert.equal(devRes.body.includes("app.dente-crm.local"), false);
	});

	test("2. Telegram webhookIngress rejects broken/unsafe PUBLIC_APP_URL (incl. query-in-base & credentials) and follows canonical env priority", async () => {
		const secretMarker = "DO_NOT_LOG_WEBHOOK_CRED_42";
		const unsafeUrls = [
			`https://user:${secretMarker}@evil.example`,
			"javascript:alert(1)",
			"https://clinic.example/portal?q=1",
			"https://clinic.example#frag",
			"not-a-valid-url",
		];

		for (const badUrl of unsafeUrls) {
			clearOriginEnv();
			process.env.NODE_ENV = "production";
			process.env.PUBLIC_APP_URL = badUrl;

			const updateId = 900_000_000 + randomInt(1, 50_000_000);
			const chatId = 800_000_000 + randomInt(1, 50_000_000);
			const res = await app.inject({
				method: "POST",
				url: `/api/telegram/webhook/${ORG_ID}/${BOT_CONFIG_ID}`,
				headers: {
					"content-type": "application/json",
					"x-telegram-bot-api-secret-token": WEBHOOK_SECRET,
				},
				payload: {
					update_id: updateId,
					message: {
						message_id: updateId % 100000,
						chat: { id: chatId, type: "private" },
						from: { id: chatId, first_name: "Тест", last_name: "Вебхук" },
						text: `/start ref_${PATIENT_ID}`,
					},
				},
			});
			assert.equal(res.statusCode, 200, `Unexpected status for badUrl=${badUrl}: ${res.body}`);
			const body = res.json();
			assert.equal(body.action, "telegram_referral_start_handled");
			const buttons = readInlineKeyboard(body).flat();
			const webAppButtons = buttons.filter((b) => "web_app" in b);
			assert.equal(
				webAppButtons.length,
				0,
				`Unsafe PUBLIC_APP_URL "${badUrl}" must not emit web_app button, got: ${JSON.stringify(webAppButtons)}`,
			);
			assert.equal(res.body.includes(secretMarker), false);
		}

		// Canonical priority check: path on DENTE_PUBLIC_ORIGIN rejected -> PUBLIC_APP_ORIGIN wins over PUBLIC_APP_URL & APP_URL
		clearOriginEnv();
		process.env.NODE_ENV = "production";
		process.env.DENTE_PUBLIC_ORIGIN = "https://clinic.example/unexpected-path";
		process.env.PUBLIC_APP_ORIGIN = "https://origin-winner.clinic.example";
		process.env.PUBLIC_APP_URL = "https://url-loser.clinic.example";
		process.env.APP_URL = "https://app-loser.clinic.example";

		const prioUpdateId = 951_000_000 + randomInt(1, 10_000_000);
		const prioChatId = 851_000_000 + randomInt(1, 10_000_000);
		const prioRes = await app.inject({
			method: "POST",
			url: `/api/telegram/webhook/${ORG_ID}/${BOT_CONFIG_ID}`,
			headers: {
				"content-type": "application/json",
				"x-telegram-bot-api-secret-token": WEBHOOK_SECRET,
			},
			payload: {
				update_id: prioUpdateId,
				message: {
					message_id: 101,
					chat: { id: prioChatId, type: "private" },
					from: { id: prioChatId, first_name: "Приоритет" },
					text: `/start ref_${PATIENT_ID}`,
				},
			},
		});
		assert.equal(prioRes.statusCode, 200, prioRes.body);
		const prioButtons = readInlineKeyboard(prioRes.json()).flat();
		const prioWebApp = prioButtons.find((b) => "web_app" in b)?.web_app;
		assert.ok(prioWebApp && typeof prioWebApp === "object");
		assert.ok(
			String(Reflect.get(prioWebApp, "url")).startsWith(
				"https://origin-winner.clinic.example/#/portal/tgapp?org=",
			),
			`Expected PUBLIC_APP_ORIGIN winner, got: ${String(Reflect.get(prioWebApp, "url"))}`,
		);
	});

	test("3. WhatsApp getWabaStatus & GET /api/whatsapp/waba/status reject broken URLs, avoid Host poisoning, and follow env priority", async () => {
		const secretMarker = "DO_NOT_LOG_WA_CRED_77";
		const logLines: string[] = [];
		const sink = new Writable({
			write(chunk, _enc, cb) {
				logLines.push(Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk));
				cb();
			},
		});
		bindServerLogger(pino({ level: "debug" }, sink));
		try {
			for (const badUrl of [
				`https://admin:${secretMarker}@evil.example`,
				"javascript:alert(1)",
				"https://clinic.example?x=1",
				"https://clinic.example#hash",
				"not-a-url",
			]) {
				clearOriginEnv();
				process.env.NODE_ENV = "production";
				process.env.PUBLIC_APP_URL = badUrl;

				const status = await WhatsappConnectionHubService.getWabaStatus(ORG_ID, badUrl);
				assert.equal(
					status.webhookUrl,
					"/api/whatsapp/webhook",
					`Expected relative fallback for badUrl=${badUrl}, got ${status.webhookUrl}`,
				);
			}
			assert.equal(logLines.join("\n").includes(secretMarker), false);
		} finally {
			bindServerLogger(null);
		}

		// Canonical priority & subpath support for PUBLIC_APP_URL
		clearOriginEnv();
		process.env.NODE_ENV = "production";
		process.env.DENTE_PUBLIC_ORIGIN = "https://waba-primary.clinic.example";
		process.env.PUBLIC_APP_ORIGIN = "https://waba-secondary.clinic.example";
		process.env.PUBLIC_APP_URL = "https://waba-url.clinic.example";
		process.env.APP_URL = "https://waba-app.clinic.example";
		assert.equal(
			(await WhatsappConnectionHubService.getWabaStatus(ORG_ID)).webhookUrl,
			"https://waba-primary.clinic.example/api/whatsapp/webhook",
		);

		clearOriginEnv();
		process.env.NODE_ENV = "production";
		process.env.PUBLIC_APP_URL = "https://clinic.example/crm/";
		assert.equal(
			(await WhatsappConnectionHubService.getWabaStatus(ORG_ID)).webhookUrl,
			"https://clinic.example/crm/api/whatsapp/webhook",
		);

		// HTTP route in production: unconfigured + spoofed Host => relative URL (zero Host poisoning)
		clearOriginEnv();
		process.env.NODE_ENV = "production";
		const spoofRes = await app.inject({
			method: "GET",
			url: "/api/whatsapp/waba/status",
			headers: { ...ownerHeaders, host: "evil-host.example" },
		});
		assert.equal(spoofRes.statusCode, 200, spoofRes.body);
		assert.equal(spoofRes.json().webhookUrl, "/api/whatsapp/webhook");

		// HTTP route in production: DENTE_PUBLIC_ORIGIN beats spoofed Host header
		process.env.DENTE_PUBLIC_ORIGIN = "https://app.dentecrm.ru";
		const configuredRes = await app.inject({
			method: "GET",
			url: "/api/whatsapp/waba/status",
			headers: { ...ownerHeaders, host: "evil-host.example" },
		});
		assert.equal(configuredRes.statusCode, 200, configuredRes.body);
		assert.equal(
			configuredRes.json().webhookUrl,
			"https://app.dentecrm.ru/api/whatsapp/webhook",
		);
	});

	test("4. Whitelabel GET/PUT /api/settings/mobile-app uses shared defaults and preserves existing custom colors when omitted", async () => {
		clearOriginEnv();
		process.env.NODE_ENV = "test";
		// Unconfigured org returns shared default constants
		const initialGet = await app.inject({
			method: "GET",
			url: "/api/settings/mobile-app",
			headers: ownerHeaders,
		});
		assert.equal(initialGet.statusCode, 200, initialGet.body);
		assert.equal(initialGet.json().data.themeColor, DEFAULT_CLINIC_MOBILE_APP_THEME_COLOR);
		assert.equal(initialGet.json().data.backgroundColor, DEFAULT_CLINIC_MOBILE_APP_BACKGROUND_COLOR);

		// Fresh org PUT omitting colors initializes with shared defaults
		const freshPut = await app.inject({
			method: "PUT",
			url: "/api/settings/mobile-app",
			headers: emptyWlOwnerHeaders,
			payload: {
				clinicSlug: SLUG_FRESH,
				appName: "Клиника Дефолт",
				shortName: "Дефолт",
			},
		});
		assert.equal(freshPut.statusCode, 200, freshPut.body);
		assert.equal(freshPut.json().data.themeColor, DEFAULT_CLINIC_MOBILE_APP_THEME_COLOR);
		assert.equal(freshPut.json().data.backgroundColor, DEFAULT_CLINIC_MOBILE_APP_BACKGROUND_COLOR);

		// Primary org saves custom colors
		const customPut = await app.inject({
			method: "PUT",
			url: "/api/settings/mobile-app",
			headers: ownerHeaders,
			payload: {
				clinicSlug: SLUG_PRIMARY,
				appName: "Клиника Цвета",
				shortName: "Цвета",
				themeColor: "#112233",
				backgroundColor: "#DDEEFF",
			},
		});
		assert.equal(customPut.statusCode, 200, customPut.body);
		assert.equal(customPut.json().data.themeColor, "#112233");
		assert.equal(customPut.json().data.backgroundColor, "#DDEEFF");

		// Omitting both colors MUST preserve #112233 and #DDEEFF (not reset to defaults!)
		const omitBothPut = await app.inject({
			method: "PUT",
			url: "/api/settings/mobile-app",
			headers: ownerHeaders,
			payload: {
				clinicSlug: SLUG_PRIMARY,
				appName: "Клиника Цвета 2",
				shortName: "Цвета2",
			},
		});
		assert.equal(omitBothPut.statusCode, 200, omitBothPut.body);
		assert.equal(omitBothPut.json().data.appName, "Клиника Цвета 2");
		assert.equal(omitBothPut.json().data.themeColor, "#112233");
		assert.equal(omitBothPut.json().data.backgroundColor, "#DDEEFF");

		// Providing only themeColor updates themeColor and preserves backgroundColor
		const partialPut = await app.inject({
			method: "PUT",
			url: "/api/settings/mobile-app",
			headers: ownerHeaders,
			payload: {
				clinicSlug: SLUG_PRIMARY,
				appName: "Клиника Цвета 3",
				shortName: "Цвета3",
				themeColor: "#445566",
			},
		});
		assert.equal(partialPut.statusCode, 200, partialPut.body);
		assert.equal(partialPut.json().data.themeColor, "#445566");
		assert.equal(partialPut.json().data.backgroundColor, "#DDEEFF");

		// Verify DB directly as well
		await withFixtureTenant(ORG_ID, async (tx) => {
			const [dbRow] = await tx
				.select()
				.from(clinicMobileApps)
				.where(eq(clinicMobileApps.organizationId, ORG_ID))
				.limit(1);
			assert.ok(dbRow);
			assert.equal(dbRow.themeColor, "#445566");
			assert.equal(dbRow.backgroundColor, "#DDEEFF");
		});

		// Explicit default color DOES reset themeColor while keeping omitted backgroundColor
		const explicitResetPut = await app.inject({
			method: "PUT",
			url: "/api/settings/mobile-app",
			headers: ownerHeaders,
			payload: {
				clinicSlug: SLUG_PRIMARY,
				appName: "Клиника Цвета 4",
				shortName: "Цвета4",
				themeColor: DEFAULT_CLINIC_MOBILE_APP_THEME_COLOR,
			},
		});
		assert.equal(explicitResetPut.statusCode, 200, explicitResetPut.body);
		assert.equal(
			explicitResetPut.json().data.themeColor,
			DEFAULT_CLINIC_MOBILE_APP_THEME_COLOR,
		);
		assert.equal(explicitResetPut.json().data.backgroundColor, "#DDEEFF");
	});

	test("5. GET /api/loyalty/transactions/:patientId surfaces staffName via tenant-scoped LEFT JOIN users (0 DDL)", async () => {
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(bonusTransactions).values({
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				amountPoints: "25.00",
				balanceAfterPoints: "625.00",
				type: "accrual",
				description: "Кросс-тенантная ссылка на чужого сотрудника",
				createdById: FOREIGN_USER_ID,
				createdAt: new Date("2026-12-22T10:00:00.000Z"),
			});
		});

		const res = await app.inject({
			method: "GET",
			url: `/api/loyalty/transactions/${PATIENT_ID}`,
			headers: ownerHeaders,
		});
		assert.equal(res.statusCode, 200, res.body);
		assert.equal(res.body.includes("Чужой Сотрудник Секрет"), false);
		const rawBody: unknown = JSON.parse(res.body);
		assert.ok(rawBody && typeof rawBody === "object");
		const rawTxs = Reflect.get(rawBody, "transactions");
		assert.ok(Array.isArray(rawTxs));
		const txs = rawTxs.filter(
			(item): item is Record<string, unknown> => Boolean(item && typeof item === "object"),
		);
		const withAuthor = txs.find((t) => t.description === "Ручное начисление с автором");
		const withoutAuthor = txs.find((t) => t.description === "Историческое начисление без автора");
		const crossTenant = txs.find(
			(t) => t.description === "Кросс-тенантная ссылка на чужого сотрудника",
		);
		assert.ok(withAuthor);
		assert.ok(withoutAuthor);
		assert.ok(crossTenant);
		assert.equal(withAuthor.staffName, "Владелец Клиники Тест");
		assert.equal(withoutAuthor.staffName, null);
		assert.equal(crossTenant.staffName, null);
	});
});
