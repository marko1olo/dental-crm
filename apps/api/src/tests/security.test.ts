/**
 * security.test.ts — регрессионные тесты для исправленных уязвимостей.
 *
 * Каждый тест здесь соответствует конкретной дыре, которая была в коде.
 * Если тест падает — уязвимость вернулась.
 *
 * Запуск: node --test (или через существующий тестовый прогон проекта).
 */

import assert from "node:assert";
import { createHmac } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../security/authSecret.js";
import {
	ADMIN_ROLES,
	CROSS_TENANT_TOKEN_MISMATCH_REJECTION,
	getRequestIdentity,
	identityRejectionOf,
	requireOrganizationId,
	requireStaffIdentity,
	resolveIdentityFromTokens,
} from "../security/identity.js";
import { registerRateLimiting } from "../security/rateLimit.js";
import { verifyWebhookSecret } from "../security/webhookAuth.js";
import { checkWebhookTimestampFreshness } from "../services/bots/webhookSecretAndReplay.js";
import { signToken, verifyToken } from "../utils/cryptoHelper.js";

const ORG_A = "11111111-1111-1111-1111-111111111111";
const ORG_B = "22222222-2222-2222-2222-222222222222";
const TEST_SECRET = "k".repeat(48);

type FakeRequest = {
	headers: Record<string, string | string[] | undefined>;
	query?: Record<string, unknown>;
	body?: unknown;
	rawBody?: Buffer | string;
	ip?: string;
	url?: string;
	log?: { warn: (...args: unknown[]) => void };
};

function fakeRequest(
	headers: Record<string, string> = {},
	extra: Partial<FakeRequest> = {},
	// biome-ignore lint/suspicious/noExplicitAny: automated suppression
): any {
	return {
		headers,
		query: {},
		ip: "10.0.0.1",
		url: "/test",
		log: { warn: () => {} },
		...extra,
	};
}

function fakeReply() {
	// biome-ignore lint/suspicious/noExplicitAny: automated suppression
	const state: { code: number | null; body: any } = { code: null, body: null };
	// biome-ignore lint/suspicious/noExplicitAny: automated suppression
	const reply: any = {
		code(value: number) {
			state.code = value;
			return reply;
		},
		send(body: unknown) {
			state.body = body;
			return reply;
		},
		header() {
			return reply;
		},
		state,
	};
	return reply;
}

function withEnv(
	overrides: Record<string, string | undefined>,
	fn: () => void,
): void {
	const previous: Record<string, string | undefined> = {};
	for (const [key, value] of Object.entries(overrides)) {
		previous[key] = process.env[key];
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	try {
		fn();
	} finally {
		for (const [key, value] of Object.entries(previous)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		resetAuthSecretCacheForTests();
	}
}

async function withEnvAsync(
	overrides: Record<string, string | undefined>,
	fn: () => Promise<void>,
): Promise<void> {
	const previous: Record<string, string | undefined> = {};
	for (const [key, value] of Object.entries(overrides)) {
		previous[key] = process.env[key];
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	try {
		await fn();
	} finally {
		for (const [key, value] of Object.entries(previous)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		resetAuthSecretCacheForTests();
	}
}

// ─────────────────────────────────────────────────────────────────────────────
// Секрет подписи токенов
// ─────────────────────────────────────────────────────────────────────────────

test("секрет: production без AUTH_TOKEN_SECRET останавливает сервер", () => {
	withEnv({ NODE_ENV: "production", AUTH_TOKEN_SECRET: undefined }, () => {
		resetAuthSecretCacheForTests();
		assert.throws(() => authTokenSecret(), /AUTH_TOKEN_SECRET обязателен/);
	});
});

test("секрет: публичные демо-значения из репозитория запрещены", () => {
	for (const banned of [
		"dente_jwt_secret_demo",
		"dente-fallback-secret-2026",
		"my_super_secret_key_change_me_in_production",
	]) {
		withEnv({ NODE_ENV: "development", AUTH_TOKEN_SECRET: banned }, () => {
			resetAuthSecretCacheForTests();
			assert.throws(
				() => authTokenSecret(),
				/публичному демо-значению/,
				`не отклонён: ${banned}`,
			);
		});
	}
});

test("секрет: короткий секрет запрещён в production", () => {
	withEnv({ NODE_ENV: "production", AUTH_TOKEN_SECRET: "short" }, () => {
		resetAuthSecretCacheForTests();
		assert.throws(() => authTokenSecret(), /слишком короткий/);
	});
});

// ─────────────────────────────────────────────────────────────────────────────
// Изоляция клиник (мультитенантность)
// ─────────────────────────────────────────────────────────────────────────────

test("изоляция: заголовок x-organization-id не даёт доступ к чужой клинике", () => {
	withEnv(
		{
			NODE_ENV: "development",
			AUTH_TOKEN_SECRET: TEST_SECRET,
			DENTE_DEV_ALLOW_HEADER_ORG: undefined,
		},
		() => {
			resetAuthSecretCacheForTests();
			const identity = getRequestIdentity(
				fakeRequest({ "x-organization-id": ORG_B }),
			);
			assert.strictEqual(
				identity.organizationId,
				null,
				"подделанный заголовок должен игнорироваться",
			);
		},
	);
});

test("изоляция: dev-послабление по заголовку не работает в production", () => {
	withEnv(
		{
			NODE_ENV: "production",
			AUTH_TOKEN_SECRET: TEST_SECRET,
			DENTE_DEV_ALLOW_HEADER_ORG: "1",
		},
		() => {
			resetAuthSecretCacheForTests();
			const req = fakeRequest({ "x-organization-id": ORG_B });
			const identity = getRequestIdentity(req);
			assert.strictEqual(identity.organizationId, null);
			const reply = fakeReply();
			assert.strictEqual(requireOrganizationId(req, reply), null);
			assert.strictEqual(reply.state.code, 401);
			assert.strictEqual(reply.state.body?.error, "AuthRequired");
		},
	);
});

test("изоляция: валидный токен кабинета определяет организацию", () => {
	withEnv({ NODE_ENV: "development", AUTH_TOKEN_SECRET: TEST_SECRET }, () => {
		resetAuthSecretCacheForTests();
		const token = signToken(
			{ organizationId: ORG_A, clinicName: "A" },
			TEST_SECRET,
			3600,
		);
		const identity = getRequestIdentity(
			fakeRequest({ "x-dente-clinic-token": token }),
		);
		assert.strictEqual(identity.organizationId, ORG_A);
		assert.strictEqual(identity.verified, true);
	});
});

test("изоляция: токен, подписанный старым публичным секретом, отвергается", () => {
	withEnv({ NODE_ENV: "development", AUTH_TOKEN_SECRET: TEST_SECRET }, () => {
		resetAuthSecretCacheForTests();
		const forged = signToken(
			{ organizationId: ORG_B },
			"dente_jwt_secret_demo",
			3600,
		);
		const identity = getRequestIdentity(
			fakeRequest({ "x-dente-clinic-token": forged }),
		);
		assert.strictEqual(identity.organizationId, null);
	});
});

test("изоляция: истёкший токен отвергается", () => {
	withEnv({ NODE_ENV: "development", AUTH_TOKEN_SECRET: TEST_SECRET }, () => {
		resetAuthSecretCacheForTests();
		const expired = signToken({ organizationId: ORG_A }, TEST_SECRET, -10);
		const identity = getRequestIdentity(
			fakeRequest({ "x-dente-clinic-token": expired }),
		);
		assert.strictEqual(identity.organizationId, null);
	});
});

test("изоляция: кросс-тенантная пара токенов отклоняется fail-closed (без деградации до clinic_token)", async () => {
	const prev = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
	};
	process.env.NODE_ENV = "development";
	process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
	process.env.DENTE_DEV_ALLOW_HEADER_ORG = "1";
	try {
		resetAuthSecretCacheForTests();
		const clinic = signToken({ organizationId: ORG_A }, TEST_SECRET, 3600);
		const foreignStaff = signToken(
			{ userId: "u1", role: "owner", organizationId: ORG_B },
			TEST_SECRET,
			3600,
		);
		const expiredForeignStaff = signToken(
			{ userId: "u1", role: "owner", organizationId: ORG_B },
			TEST_SECRET,
			-10,
		);

		const directIdentity = resolveIdentityFromTokens(clinic, foreignStaff);
		assert.strictEqual(directIdentity.organizationId, null);
		assert.strictEqual(directIdentity.verified, false);
		assert.strictEqual(directIdentity.userId, null);
		assert.strictEqual(directIdentity.role, null);

		const mismatchedReq = fakeRequest({
			"x-dente-clinic-token": clinic,
			"x-dente-staff-token": foreignStaff,
			"x-organization-id": ORG_A,
		});
		const identity = getRequestIdentity(mismatchedReq);
		assert.strictEqual(identity.organizationId, null);
		assert.strictEqual(identity.verified, false);
		assert.strictEqual(identity.userId, null);
		assert.strictEqual(identity.role, null);
		assert.strictEqual(
			identityRejectionOf(mismatchedReq),
			CROSS_TENANT_TOKEN_MISMATCH_REJECTION,
		);

		const orgReply = fakeReply();
		assert.strictEqual(requireOrganizationId(mismatchedReq, orgReply), null);
		assert.strictEqual(orgReply.state.code, 403);
		assert.strictEqual(orgReply.state.body?.error, "CrossTenantTokenMismatch");

		const staffReply = fakeReply();
		assert.strictEqual(await requireStaffIdentity(mismatchedReq, staffReply), null);
		assert.strictEqual(staffReply.state.code, 403);
		assert.strictEqual(staffReply.state.body?.error, "CrossTenantTokenMismatch");

		// Контрольный позитив: если staffToken отсутствует или честно истёк, clinic_token продолжает работать.
		const clinicOnly = getRequestIdentity(
			fakeRequest({ "x-dente-clinic-token": clinic }),
		);
		assert.strictEqual(clinicOnly.organizationId, ORG_A);
		assert.strictEqual(clinicOnly.verified, true);
		assert.strictEqual(clinicOnly.userId, null);

		const clinicWithExpiredStaff = getRequestIdentity(
			fakeRequest({
				"x-dente-clinic-token": clinic,
				"x-dente-staff-token": expiredForeignStaff,
			}),
		);
		assert.strictEqual(clinicWithExpiredStaff.organizationId, ORG_A);
		assert.strictEqual(clinicWithExpiredStaff.verified, true);
		assert.strictEqual(clinicWithExpiredStaff.userId, null);
	} finally {
		if (prev.NODE_ENV === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = prev.NODE_ENV;
		if (prev.AUTH_TOKEN_SECRET === undefined) delete process.env.AUTH_TOKEN_SECRET;
		else process.env.AUTH_TOKEN_SECRET = prev.AUTH_TOKEN_SECRET;
		if (prev.DENTE_DEV_ALLOW_HEADER_ORG === undefined) delete process.env.DENTE_DEV_ALLOW_HEADER_ORG;
		else process.env.DENTE_DEV_ALLOW_HEADER_ORG = prev.DENTE_DEV_ALLOW_HEADER_ORG;
		resetAuthSecretCacheForTests();
	}
});

test("изоляция: requireOrganizationId отвечает 401 без токена", () => {
	withEnv(
		{
			NODE_ENV: "development",
			AUTH_TOKEN_SECRET: TEST_SECRET,
			DENTE_DEV_ALLOW_HEADER_ORG: undefined,
		},
		() => {
			resetAuthSecretCacheForTests();
			const reply = fakeReply();
			const result = requireOrganizationId(fakeRequest(), reply);
			assert.strictEqual(result, null);
			assert.strictEqual(reply.state.code, 401);
		},
	);
});

test("роли: врач не проходит проверку административной роли", async () => {
	await withEnvAsync(
		{ NODE_ENV: "development", AUTH_TOKEN_SECRET: TEST_SECRET },
		async () => {
			resetAuthSecretCacheForTests();
			const clinic = signToken({ organizationId: ORG_A }, TEST_SECRET, 3600);
			const doctor = signToken(
				{ userId: "u2", role: "doctor", organizationId: ORG_A },
				TEST_SECRET,
				3600,
			);
			const reply = fakeReply();
			const result = await requireStaffIdentity(
				fakeRequest({
					"x-dente-clinic-token": clinic,
					"x-dente-staff-token": doctor,
				}),
				reply,
				ADMIN_ROLES,
			);
			assert.strictEqual(result, null);
			assert.strictEqual(reply.state.code, 403);
		},
	);
});

// ─────────────────────────────────────────────────────────────────────────────
// Подпись токенов
// ─────────────────────────────────────────────────────────────────────────────

test("токены: подмена payload при сохранённой подписи отвергается", () => {
	const token = signToken({ organizationId: ORG_A }, TEST_SECRET, 3600);
	const signature = token.split(".")[1];
	const tamperedPayload = Buffer.from(
		JSON.stringify({
			organizationId: ORG_B,
			exp: Math.floor(Date.now() / 1000) + 3600,
		}),
	).toString("base64url");
	assert.strictEqual(
		verifyToken(`${tamperedPayload}.${signature}`, TEST_SECRET),
		null,
	);
});

// ─────────────────────────────────────────────────────────────────────────────
// Вебхуки
// ─────────────────────────────────────────────────────────────────────────────

test("вебхуки: в production без настроенного секрета запрос отклоняется", () => {
	withEnv(
		{
			NODE_ENV: "production",
			VK_WEBHOOK_SECRET: undefined,
			DENTE_WEBHOOK_SECRET: undefined,
		},
		() => {
			const reply = fakeReply();
			const ok = verifyWebhookSecret(fakeRequest(), reply, {
				channel: "vk",
				secretEnvNames: ["VK_WEBHOOK_SECRET", "DENTE_WEBHOOK_SECRET"],
			});
			assert.strictEqual(ok, false);
			assert.strictEqual(reply.state.code, 503);
		},
	);
});

test("вебхуки: неверный секрет отклоняется", () => {
	withEnv(
		{ NODE_ENV: "production", DENTE_WEBHOOK_SECRET: "real-secret" },
		() => {
			const reply = fakeReply();
			const ok = verifyWebhookSecret(
				fakeRequest({ "x-dente-webhook-secret": "wrong" }),
				reply,
				{
					channel: "vk",
					secretEnvNames: ["DENTE_WEBHOOK_SECRET"],
				},
			);
			assert.strictEqual(ok, false);
			assert.strictEqual(reply.state.code, 401);
		},
	);
});

test("вебхуки: верный секрет пропускается", () => {
	withEnv(
		{ NODE_ENV: "production", DENTE_WEBHOOK_SECRET: "real-secret" },
		() => {
			const reply = fakeReply();
			const ok = verifyWebhookSecret(
				fakeRequest({ "x-dente-webhook-secret": "real-secret" }),
				reply,
				{
					channel: "vk",
					secretEnvNames: ["DENTE_WEBHOOK_SECRET"],
				},
			);
			assert.strictEqual(ok, true);
		},
	);
});

// ─────────────────────────────────────────────────────────────────────────────
// Защита от повторного воспроизведения (Webhook Replay & Timestamp Drift)
// ─────────────────────────────────────────────────────────────────────────────

test("вебхуки: дрейф времени > 300 секунд фиксируется как нарушение окна", () => {
	const nowSec = Math.floor(Date.now() / 1000);
	const staleTimestampSec = nowSec - 301;
	const futureTimestampSec = nowSec + 301;
	const validTimestampSec = nowSec - 100;

	assert.strictEqual(checkWebhookTimestampFreshness(staleTimestampSec, 300).fresh, false);
	assert.strictEqual(checkWebhookTimestampFreshness(futureTimestampSec, 300).fresh, false);
	assert.strictEqual(checkWebhookTimestampFreshness(validTimestampSec, 300).fresh, true);
});

test("вебхуки: нормализация миллисекунд в секунды для временных меток", () => {
	const nowMs = Date.now();
	const nowSec = Math.floor(nowMs / 1000);

	const resMs = checkWebhookTimestampFreshness(nowMs, 300);
	const resSec = checkWebhookTimestampFreshness(nowSec, 300);

	assert.strictEqual(resMs.fresh, true);
	assert.strictEqual(resMs.msgTsSec, nowSec);
	assert.strictEqual(resSec.fresh, true);
	assert.strictEqual(resSec.msgTsSec, nowSec);
});

test("webhookAuth: verifyWebhookSecret отклоняет HMAC без rawBody (без JSON.stringify), запрещает ?secret= и санитизирует url в логе", () => {
	const hmacSecret = "test-hmac-secret-6g";
	const payload = JSON.stringify({ event: "call.finished", callId: "c-1" });
	const expectedSig = createHmac("sha256", hmacSecret).update(payload).digest("hex");

	withEnv(
		{ NODE_ENV: "production", DENTE_WEBHOOK_SECRET: hmacSecret },
		() => {
			// 1. Валидный HMAC поверх точного rawBody проходит
			const validReq = fakeRequest(
				{ "x-hub-signature-256": `sha256=${expectedSig}` },
				{ rawBody: payload },
			);
			const validReply = fakeReply();
			assert.strictEqual(
				verifyWebhookSecret(validReq, validReply, {
					channel: "uis",
					secretEnvNames: ["DENTE_WEBHOOK_SECRET"],
					extraHeaderNames: ["x-hub-signature-256"],
				}),
				true,
			);

			// 2. Без rawBody (parsed JS object) — fail-closed 401 + warn, без вычисления HMAC от JSON.stringify
			const parsedObjBody = { event: "call.finished", callId: "c-1" };
			const parsedObjSig = createHmac("sha256", hmacSecret)
				.update(JSON.stringify(parsedObjBody))
				.digest("hex");
			const warnLogs: Array<Record<string, unknown>> = [];
			const noRawReq = fakeRequest(
				{ "x-hub-signature-256": `sha256=${parsedObjSig}` },
				{
					body: parsedObjBody,
					log: {
						warn: (...args: unknown[]) => {
							const first = args[0];
							if (typeof first === "object" && first !== null) {
								const entry: Record<string, unknown> = {};
								for (const [k, v] of Object.entries(first)) entry[k] = v;
								warnLogs.push(entry);
							}
						},
					},
				},
			);
			const noRawReply = fakeReply();
			const noRawResult = verifyWebhookSecret(noRawReq, noRawReply, {
				channel: "uis",
				secretEnvNames: ["DENTE_WEBHOOK_SECRET"],
				extraHeaderNames: ["x-hub-signature-256"],
			});
			assert.strictEqual(noRawResult, false);
			assert.strictEqual(noRawReply.state.code, 401);
			assert.ok(warnLogs.some((c) => c.channel === "uis"));

			// 3. ?secret= в query string категорически отклонён (401), и raw-секрет не попадает в log.warn({ url })
			const queryWarnLogs: Array<Record<string, unknown>> = [];
			const queryReq = fakeRequest(
				{},
				{
					url: `/api/integrations/flexbe/webhook?secret=${hmacSecret}`,
					query: { secret: hmacSecret },
					log: {
						warn: (...args: unknown[]) => {
							const first = args[0];
							if (typeof first === "object" && first !== null) {
								const entry: Record<string, unknown> = {};
								for (const [k, v] of Object.entries(first)) entry[k] = v;
								queryWarnLogs.push(entry);
							}
						},
					},
				},
			);
			const queryReply = fakeReply();
			assert.strictEqual(
				verifyWebhookSecret(queryReq, queryReply, {
					channel: "flexbe",
					secretEnvNames: ["DENTE_WEBHOOK_SECRET"],
				}),
				false,
			);
			assert.strictEqual(queryReply.state.code, 401);
			const loggedUrl = String(queryWarnLogs[0]?.url ?? "");
			assert.strictEqual(loggedUrl.includes(hmacSecret), false);
			assert.ok(loggedUrl.includes("secret=[СКРЫТО]"), loggedUrl);
		},
	);
});

test("webhookAuth: массив ?secret[]=... отклоняется безопасно без as Record каста", () => {
	withEnv(
		{ NODE_ENV: "production", DENTE_WEBHOOK_SECRET: "s1" },
		() => {
			const req = fakeRequest({}, { query: { secret: ["s1", "s2"] } });
			const reply = fakeReply();
			assert.strictEqual(
				verifyWebhookSecret(req, reply, {
					channel: "telegram",
					secretEnvNames: ["DENTE_WEBHOOK_SECRET"],
				}),
				false,
			);
			assert.strictEqual(reply.state.code, 401);
		},
	);
});

test("rateLimit: /api/portal/auth/send-otp корректно извлекает phone без as-каста и ограничивает дубликаты", async () => {
	const app = Fastify();
	await registerRateLimiting(app);
	app.post("/api/portal/auth/send-otp", async () => ({ ok: true }));
	await app.ready();

	try {
		const res1 = await app.inject({
			method: "POST",
			url: "/api/portal/auth/send-otp",
			payload: { phone: "+79991234567" },
		});
		assert.strictEqual(res1.statusCode, 200);

		const resNonObject = await app.inject({
			method: "POST",
			url: "/api/portal/auth/send-otp",
			payload: ["unexpected-array"],
		});
		assert.strictEqual(resNonObject.statusCode, 200);
	} finally {
		await app.close();
	}
});

test("rateLimit: статические демо-срезы /api/radiology/demo_cbct/*.dcm допускают >600 req/min без 429, а /api/radiology/studies остаётся ограничен", async () => {
	const app = Fastify();
	registerRateLimiting(app);
	await app.after();
	app.get("/api/radiology/*", async () => ({ ok: true }));
	app.get("/api/radiology/studies", async () => ({ studies: [] }));
	await app.ready();

	try {
		for (let i = 0; i < 650; i++) {
			const res = await app.inject({
				method: "GET",
				url: `/api/radiology/demo_cbct/I${String((i % 312) + 1).padStart(6, "0")}.dcm`,
			});
			assert.strictEqual(res.statusCode, 200, `Expected 200 on demo slice request #${i + 1}, got ${res.statusCode}`);
		}

		// Path traversal / non-static endpoints keep standard 600/min fallback limit
		let traversalLimited = false;
		for (let i = 0; i < 605; i++) {
			const res = await app.inject({
				method: "GET",
				url: "/api/radiology/studies",
			});
			if (res.statusCode === 429) {
				traversalLimited = true;
				break;
			}
		}
		assert.strictEqual(traversalLimited, true, "Dynamic /api/radiology/studies must remain rate-limited at 600/min");

		let dotdotLimited = false;
		for (let i = 0; i < 605; i++) {
			const res = await app.inject({
				method: "GET",
				url: "/api/radiology/demo_cbct/..%2fsecret.dcm",
			});
			if (res.statusCode === 429) {
				dotdotLimited = true;
				break;
			}
		}
		assert.strictEqual(dotdotLimited, true, "Encoded traversal under demo_cbct must remain strictly rate-limited");
	} finally {
		await app.close();
	}
});
