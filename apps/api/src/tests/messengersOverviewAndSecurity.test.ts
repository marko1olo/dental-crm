import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import {
	denteMaxBotConfigs,
	denteTelegramAccountConfigs,
	denteTelegramBotConfigs,
	denteVkBotConfigs,
	denteVkUserAccounts,
	denteWhatsappBotConfigs,
	organizations,
	users,
} from "../db/schema.js";
import { createConnectionTestersRoutes } from "../routes/settingsV2/connectionTestersRoutes.js";
import { registerOmnichannelBotRoutes } from "../routes/omnichannelBots/index.js";
import { authTokenSecret } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import {
	BotTokenVaultAuthenticationError,
	BotTokenVaultError,
	OmnichannelTokenVault,
} from "../services/bots/OmnichannelTokenVault.js";
import { signToken } from "../utils/cryptoHelper.js";
import { registerRouteNotFoundHandler } from "../utils/routeNotFound.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const NAMESPACE = "msgOverviewTest";
const ORG_A = fixtureUuid(NAMESPACE, 1);
const ORG_B = fixtureUuid(NAMESPACE, 2);
const ADMIN_A = fixtureUuid(NAMESPACE, 10);
const ADMIN_B = fixtureUuid(NAMESPACE, 11);

describe("Omnichannel Messengers Overview & Token Security Master Hub", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let clinicTokenA = "";
	let clinicTokenB = "";
	let staffTokenA = "";
	let staffTokenB = "";
	let probedUrls: string[] = [];
	let fetchMode: "default" | "vk_error" = "default";

	const staffHeadersA = () => ({
		[CLINIC_TOKEN_HEADER]: clinicTokenA,
		[STAFF_TOKEN_HEADER]: staffTokenA,
	});
	const staffHeadersB = () => ({
		[CLINIC_TOKEN_HEADER]: clinicTokenB,
		[STAFF_TOKEN_HEADER]: staffTokenB,
	});

	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async () => {
			await db
				.insert(organizations)
				.values({
					id: ORG_A,
					name: "Клиника Омни ХАБ Тест A",
				})
				.onConflictDoNothing();
			await db
				.insert(users)
				.values({
					id: ADMIN_A,
					organizationId: ORG_A,
					fullName: "Админ Омни A",
					role: "admin",
					isActive: true,
				})
				.onConflictDoNothing();

			// Seed sample configs
			await db
				.insert(denteTelegramBotConfigs)
				.values({
					organizationId: ORG_A,
					botConfigId: "default",
					mode: "clinic_owned_bot",
					botUsername: "DenteTestBot",
					tokenSecretRef: OmnichannelTokenVault.encrypt("123456789:ABCdefGhIJKlmNoPQRsTUVwxyZ", ORG_A),
					isActive: true,
				})
				.onConflictDoNothing();

			await db
				.insert(denteWhatsappBotConfigs)
				.values({
					organizationId: ORG_A,
					provider: "cloud_api",
					phoneNumberId: "10987654321",
					wabaAccountId: "9876543210",
					accessToken: OmnichannelTokenVault.encrypt("EAABwzL1234567890MetaTokenSecret", ORG_A),
					isActive: true,
					isEnabled: true,
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(ORG_B, async () => {
			await db
				.insert(organizations)
				.values({
					id: ORG_B,
					name: "Клиника Омни ХАБ Тест B",
				})
				.onConflictDoNothing();
			await db
				.insert(users)
				.values({
					id: ADMIN_B,
					organizationId: ORG_B,
					fullName: "Админ Омни B",
					role: "admin",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		const secret = authTokenSecret();
		clinicTokenA = signToken({ organizationId: ORG_A }, secret);
		clinicTokenB = signToken({ organizationId: ORG_B }, secret);
		staffTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: { id: ADMIN_A, fullName: "Админ Омни A", role: "admin" },
			})
		).staffToken;
		staffTokenB = (
			await issueStaffSession({
				organizationId: ORG_B,
				user: { id: ADMIN_B, fullName: "Админ Омни B", role: "admin" },
			})
		).staffToken;

		const diFetch: typeof fetch = async (input) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			probedUrls.push(url);
			if (url.includes("api.telegram.org") && url.endsWith("/getMe")) {
				return new Response(
					JSON.stringify({ ok: true, result: { id: 123456, username: "DenteTestBot" } }),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			if (url.includes("graph.facebook.com")) {
				return new Response(
					JSON.stringify({ error: { message: "Invalid OAuth access token" } }),
					{ status: 401, headers: { "content-type": "application/json" } },
				);
			}
			if (url.includes("api.vk.com/method/users.get")) {
				if (fetchMode === "vk_error") {
					return new Response(
						JSON.stringify({ error: { error_code: 5, error_msg: "User authorization failed" } }),
						{ status: 200, headers: { "content-type": "application/json" } },
					);
				}
				return new Response(
					JSON.stringify({ response: [{ id: 777001, first_name: "Иван" }] }),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ ok: false }), { status: 404 });
		};

		app = createTenantTestApp();
		registerRouteNotFoundHandler(app);
		await registerOmnichannelBotRoutes(app);
		createConnectionTestersRoutes({ fetchFn: diFetch })(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(ADMIN_A, ORG_A);
		invalidateStaffSessionCache(ADMIN_B, ORG_B);
		await app?.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	// =========================================================================
	// 1. VAULT CRYPTOGRAPHY & TENANT ISOLATION INVARIANTS
	// =========================================================================
	test("VAULT: AES-256-GCM encryption with tenant AAD and isolation", () => {
		const rawSecret = "vk1.a.secretGroupToken99999";
		const encrypted = OmnichannelTokenVault.encrypt(rawSecret, ORG_A);

		assert.ok(encrypted.startsWith("enc:v1:"), "Должен иметь версионный префикс enc:v1:");
		assert.ok(!encrypted.includes(rawSecret), "Зашифрованная строка не должна содержать открытый токен");

		// Успешная дешифрация для той же организации
		const decrypted = OmnichannelTokenVault.decrypt(encrypted, ORG_A);
		assert.equal(decrypted, rawSecret, "Расшифрованный токен должен совпадать с исходным");

		// КРИТИЧЕСКИЙ ТЕСТ: попытка дешифровать чужой организацией обязана выбрасывать BotTokenVaultAuthenticationError
		assert.throws(
			() => {
				OmnichannelTokenVault.decrypt(encrypted, ORG_B);
			},
			(err: any) => err instanceof BotTokenVaultAuthenticationError,
			"Дешифрация под чужой организацией ORG_B должна падать с AuthTag mismatch",
		);
	});

	test("VAULT: Token masking protects sensitive credentials from leaking to UI", () => {
		const rawToken = "123456789:ABCdefGhIJKlmNoPQRsTUVwxyZ";
		const masked = OmnichannelTokenVault.maskToken(rawToken);
		assert.ok(masked.includes("****"), "Маскированный токен должен содержать ****");
		assert.ok(!masked.includes("ABCdef"), "Маскированный токен не должен раскрывать секретную часть");

		const encToken = OmnichannelTokenVault.encrypt(rawToken, ORG_A);
		const maskedEnc = OmnichannelTokenVault.maskToken(encToken);
		assert.equal(maskedEnc, "enc:v1:****...", "Зашифрованный токен должен маскироваться как enc:v1:****...");

		// Пустые значения
		assert.equal(OmnichannelTokenVault.maskToken(""), "");
		assert.equal(OmnichannelTokenVault.maskToken(null), "");
	});

	// =========================================================================
	// 2. FASTIFY API: GET /api/messengers/overview
	// =========================================================================
	test("API: GET /api/messengers/overview returns all 6 channels with valid statuses", async () => {

		const res = await app.inject({
			method: "GET",
			url: "/api/messengers/overview",
			headers: staffHeadersA(),
		});

		assert.equal(res.statusCode, 200, `Expected 200, got ${res.statusCode}: ${res.body}`);
		const body = JSON.parse(res.body);

		assert.ok(body.summary, "Ответ должен содержать summary");
		assert.equal(typeof body.summary.total, "number");
		assert.ok(body.summary.total >= 6, "Всего должно быть не менее 6 каналов");
		assert.ok(Array.isArray(body.channels), "Ответ должен содержать массив channels");

		// Проверяем наличие всех 6 обязательных каналов
		const expectedIds = ["tg_bot", "tg_account", "vk_group", "vk_account", "wa_phone", "wa_waba"];
		for (const id of expectedIds) {
			const found = body.channels.find((c: any) => c.id === id);
			assert.ok(found, `Канал ${id} должен присутствовать в overview`);
			assert.ok(
				["connected", "pending_qr", "unconfigured"].includes(found.status),
				`Недопустимый статус у канала ${id}: ${found.status}`,
			);
			assert.ok(found.title, `У канала ${id} должен быть title`);
			assert.ok(found.shortBadge, `У канала ${id} должен быть shortBadge`);

			// Проверка маскирования: ни один токен не должен содержать открытых длинных секретов
			if (found.tokenMasked) {
				assert.ok(
					found.tokenMasked.includes("****"),
					`Токен у ${id} не замаскирован: ${found.tokenMasked}`,
				);
			}
		}

		// TG Bot был засеян -> должен быть connected
		const tgBot = body.channels.find((c: any) => c.id === "tg_bot");
		assert.equal(tgBot.status, "connected", "TG Bot должен иметь статус connected");
		assert.equal(tgBot.statusColor, "green");

		// WA WABA был засеян -> должен быть connected
		const waWaba = body.channels.find((c: any) => c.id === "wa_waba");
		assert.equal(waWaba.status, "connected", "WA WABA должен иметь статус connected");
		assert.equal(waWaba.statusColor, "green");

		// MAX Мессенджер должен называться без «by 1C»
		const maxBot = body.channels.find((c: any) => c.id === "max_bot");
		assert.ok(maxBot, "Канал max_bot должен присутствовать в overview");
		assert.equal(maxBot.title, "MAX Мессенджер");
		assert.equal(maxBot.title.includes("1C"), false);
	});

	// =========================================================================
	// 3. FASTIFY API: CANONICAL POST /api/settings/v2/test-connection/:target
	// =========================================================================
	test("API: canonical test-connection probes legacy bot & account tables outside TX with BOLA isolation", async () => {

		probedUrls = [];
		fetchMode = "default";

		// 1. tg_bot из denteTelegramBotConfigs -> реальный getMe + @DenteTestBot + замаскированный endpointRedacted
		const resConnected = await app.inject({
			method: "POST",
			url: "/api/settings/v2/test-connection/messenger_telegram",
			headers: staffHeadersA(),
		});
		assert.equal(resConnected.statusCode, 200, resConnected.body);
		const bodyConn = JSON.parse(resConnected.body);
		assert.equal(bodyConn.ok, true);
		assert.equal(bodyConn.status, "ok");
		assert.ok(bodyConn.summaryRu.includes("@DenteTestBot"));
		assert.equal(bodyConn.technicalDetail?.endpointRedacted, "https://api.telegram.org/bot***/getMe");
		assert.ok(
			probedUrls.some((u) => u.includes("api.telegram.org/bot123456789%3AABCdefGhIJKlmNoPQRsTUVwxyZ/getMe") || u.includes("api.telegram.org/bot123456789:ABCdefGhIJKlmNoPQRsTUVwxyZ/getMe")),
			`Токен должен быть расшифрован из БД и передан в Telegram getMe: ${probedUrls.join(", ")}`,
		);

		// 2. wa_waba с невалидным токеном -> честная ошибка 401 от шлюза, без фейка ok:true
		const resInvalidToken = await app.inject({
			method: "POST",
			url: "/api/settings/v2/test-connection/messenger_wa_waba",
			headers: staffHeadersA(),
		});
		assert.equal(resInvalidToken.statusCode, 200, resInvalidToken.body);
		const bodyErr = JSON.parse(resInvalidToken.body);
		assert.equal(bodyErr.ok, false);
		assert.equal(bodyErr.status, "error");
		assert.ok(bodyErr.summaryRu.includes("Invalid OAuth access token"));

		// 3. vk_account не настроен -> not_configured
		const resVkUnconf = await app.inject({
			method: "POST",
			url: "/api/settings/v2/test-connection/messenger_vk_account",
			headers: staffHeadersA(),
		});
		assert.equal(resVkUnconf.statusCode, 200, resVkUnconf.body);
		const bodyVkUnconf = JSON.parse(resVkUnconf.body);
		assert.equal(bodyVkUnconf.ok, false);
		assert.equal(bodyVkUnconf.status, "not_configured");
		assert.ok(bodyVkUnconf.summaryRu.includes("еще не настроен"));

		// 4. tg_account: не настроен -> отсутствует MTProto env -> активен без клиента
		const prevApiId = process.env.TELEGRAM_API_ID;
		const prevApiHash = process.env.TELEGRAM_API_HASH;
		try {
			const resTgUnconf = await app.inject({
				method: "POST",
				url: "/api/settings/v2/test-connection/messenger_tg_account",
				headers: staffHeadersA(),
			});
			assert.equal(resTgUnconf.statusCode, 200, resTgUnconf.body);
			const tgUnconf = JSON.parse(resTgUnconf.body);
			assert.equal(tgUnconf.ok, false);
			assert.equal(tgUnconf.status, "not_configured");

			await withFixtureTenant(ORG_A, async () => {
				await db
					.insert(denteTelegramAccountConfigs)
					.values({
						organizationId: ORG_A,
						phone: "+79991112233",
						sessionStringEncrypted: OmnichannelTokenVault.encrypt("mtproto-session-test", ORG_A),
						isActive: true,
					})
					.onConflictDoNothing();
				await db
					.insert(denteVkUserAccounts)
					.values({
						organizationId: ORG_A,
						vkUserId: "777001",
						tokenSecretRef: OmnichannelTokenVault.encrypt("vk1.u.secretUserTokenA", ORG_A),
						isActive: true,
					})
					.onConflictDoNothing();
			});

			delete process.env.TELEGRAM_API_ID;
			delete process.env.TELEGRAM_API_HASH;
			const resTgNoEnv = await app.inject({
				method: "POST",
				url: "/api/settings/v2/test-connection/messenger_tg_account",
				headers: staffHeadersA(),
			});
			const tgNoEnv = JSON.parse(resTgNoEnv.body);
			assert.equal(tgNoEnv.ok, false);
			assert.equal(tgNoEnv.status, "error");
			assert.ok(tgNoEnv.summaryRu.includes("TELEGRAM_API_ID"));

			process.env.TELEGRAM_API_ID = "12345";
			process.env.TELEGRAM_API_HASH = "abcdef12345";
			const resTgNoClient = await app.inject({
				method: "POST",
				url: "/api/settings/v2/test-connection/messenger_tg_account",
				headers: staffHeadersA(),
			});
			const tgNoClient = JSON.parse(resTgNoClient.body);
			assert.equal(tgNoClient.ok, false);
			assert.equal(tgNoClient.status, "error");
			assert.ok(tgNoClient.summaryRu.includes("MTProto-клиента"));

			// 5. vk_account: успешная проверка + замаскированный endpointRedacted + ошибка VK API
			probedUrls = [];
			const resVkOk = await app.inject({
				method: "POST",
				url: "/api/settings/v2/test-connection/messenger_vk_account",
				headers: staffHeadersA(),
			});
			assert.equal(resVkOk.statusCode, 200, resVkOk.body);
			const vkOk = JSON.parse(resVkOk.body);
			assert.equal(vkOk.ok, true);
			assert.equal(vkOk.status, "ok");
			assert.equal(vkOk.technicalDetail?.endpointRedacted, "https://api.vk.com/method/users.get");
			assert.ok(
				probedUrls.some((u) => u.includes("api.vk.com/method/users.get") && u.includes("user_ids=777001")),
				`vk_account probe must call users.get with user_ids: ${probedUrls.join(", ")}`,
			);

			fetchMode = "vk_error";
			const resVkErr = await app.inject({
				method: "POST",
				url: "/api/settings/v2/test-connection/messenger_vk_account",
				headers: staffHeadersA(),
			});
			const vkErr = JSON.parse(resVkErr.body);
			assert.equal(vkErr.ok, false);
			assert.equal(vkErr.status, "error");
			assert.ok(vkErr.summaryRu.includes("User authorization failed"));

			// 6. BOLA: ORG_B НЕ видит tg_account и vk_account клиники ORG_A
			probedUrls = [];
			const resBolaTg = await app.inject({
				method: "POST",
				url: "/api/settings/v2/test-connection/messenger_tg_account",
				headers: staffHeadersB(),
			});
			const bolaTg = JSON.parse(resBolaTg.body);
			assert.equal(bolaTg.ok, false);
			assert.equal(bolaTg.status, "not_configured");

			const resBolaVk = await app.inject({
				method: "POST",
				url: "/api/settings/v2/test-connection/messenger_vk_account",
				headers: staffHeadersB(),
			});
			const bolaVk = JSON.parse(resBolaVk.body);
			assert.equal(bolaVk.ok, false);
			assert.equal(bolaVk.status, "not_configured");
			assert.equal(probedUrls.length, 0, "ORG_B не должна вызывать внешний API с токеном ORG_A");

			// 7. Зашифрованный токен чужого тенанта внутри ORG_B должен падать в error без утечки байтов токена
			await withFixtureTenant(ORG_B, async () => {
				await db
					.insert(denteVkUserAccounts)
					.values({
						organizationId: ORG_B,
						vkUserId: "888002",
						tokenSecretRef: OmnichannelTokenVault.encrypt("vk1.u.foreignSecretA", ORG_A),
						isActive: true,
					})
					.onConflictDoNothing();
			});
			const resVkDecryptFail = await app.inject({
				method: "POST",
				url: "/api/settings/v2/test-connection/messenger_vk_account",
				headers: staffHeadersB(),
			});
			const vkDecryptFail = JSON.parse(resVkDecryptFail.body);
			assert.equal(vkDecryptFail.ok, false);
			assert.equal(vkDecryptFail.status, "error");
			assert.ok(vkDecryptFail.summaryRu.includes("Не удалось расшифровать"));
			assert.equal(vkDecryptFail.summaryRu.includes("foreignSecretA"), false);

			// 8. Удалённый легаси-роут POST /api/messengers/test-connection должен отдавать 404
			const resRemovedLegacy = await app.inject({
				method: "POST",
				url: "/api/messengers/test-connection",
				headers: staffHeadersA(),
				payload: { channelId: "tg_bot" },
			});
			assert.equal(resRemovedLegacy.statusCode, 404);
		} finally {
			if (prevApiId === undefined) delete process.env.TELEGRAM_API_ID;
			else process.env.TELEGRAM_API_ID = prevApiId;
			if (prevApiHash === undefined) delete process.env.TELEGRAM_API_HASH;
			else process.env.TELEGRAM_API_HASH = prevApiHash;
		}
	});
});
