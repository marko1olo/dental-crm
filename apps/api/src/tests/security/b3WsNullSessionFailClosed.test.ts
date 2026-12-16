/**
 * b3WsNullSessionFailClosed.test.ts
 *
 * СЕКЬЮРИТИ-РЕГРЕССИЯ S15-02 (аудит art_Y8x8kMPJ): WEBSOCKET ПРОПУСКАЛ ПРОВЕРКУ
 * СЕССИИ ПРИ sessionId === null — «Обход отзыва сессии в реалтайм-канале».
 *
 * До фикса ветка AUTH-кадра сотрудника выполняла проверку активной сессии
 * в БД (users + staff_sessions) только при наличии клейма sessionId в токене
 * (websocket.ts: `if (activeSessionId && identity.userId)`). Токен без клейма
 * (или с sessionId === null) авторизовался по сокету вообще без обращения
 * к БД — отзыв/истечение/деактивация сотрудника не останавливали соединение.
 *
 * Требования приёмки (fail-closed):
 * 1. WS-подключение с sessionId === null, когда у сотрудника в БД
 *    зафиксирована активная сессия → ОТКЛОНЕНО (4401 invalid_session).
 * 2. WS-подключение с sessionId === null, чей staff-токен отозван
 *    в staff_sessions (совпадение по token_hash) → ОТКЛОНЕНО.
 * 3. Регресс: подключение с ВАЛИДНОЙ сессией (клейм sessionId совпадает
 *    с currentSessionId и активной записью staff_sessions) → ПРИНЯТО (AUTH_OK).
 *
 * Семантика совпадает с HTTP-контуром isStaffSessionActive: токен без клейма
 * sessionId принимается только пока у сотрудника в БД нет активной сессии.
 */

import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import type { FastifyInstance } from "fastify";
import WebSocket from "ws";
import { organizations, staffSessions, users } from "../../db/schema.js";
import { registerWebsocketRoutes } from "../../routes/websocket.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "b3-ws-null-session-test";

const ORG_ID = fixtureUuid(NAMESPACE, 1);
const DOCTOR_ID = fixtureUuid(NAMESPACE, 2);
// Активная сессия доктора, зафиксированная в users.current_session_id.
const ACTIVE_SESSION_KEY = "b3-active-session-key";

let app: FastifyInstance;
let serverPort = 0;
let clinicToken: string;
// Валидный токен: несёт клейм sessionId активной сессии.
let validSessionToken: string;
// Токен БЕЗ клейма sessionId → resolveIdentityFromTokens даёт sessionId === null.
let noSessionClaimToken: string;
let databaseReady = false;

function hashStaffToken(raw: string): string {
	return createHash("sha256").update(raw, "utf8").digest("hex");
}

type WsAuthOutcome = { outcome: "auth_ok" | number };

/**
 * Подключается к сокету, отправляет AUTH и ждёт AUTH_OK либо закрытия сокета.
 * Возвращает либо признак успешной авторизации, либо код закрытия (4401 и т.п.).
 */
function connectAndAuth(payload: Record<string, unknown>): Promise<WsAuthOutcome> {
	const wsUrl = `ws://127.0.0.1:${serverPort}/api/ws/schedule`;
	return new Promise<WsAuthOutcome>((resolve, reject) => {
		const client = new WebSocket(wsUrl);
		let settled = false;
		const done = (value: WsAuthOutcome) => {
			if (settled) return;
			settled = true;
			try {
				client.close();
			} catch {
				// сокет уже закрыт сервером
			}
			resolve(value);
		};
		client.on("open", () => {
			client.send(JSON.stringify({ type: "AUTH", payload }));
		});
		client.on("message", (raw) => {
			try {
				const msg = JSON.parse(raw.toString()) as { type?: string };
				if (msg.type === "AUTH_OK") done({ outcome: "auth_ok" });
			} catch (e) {
				reject(e);
			}
		});
		client.on("close", (code) => done({ outcome: code }));
		client.on("error", (err) => {
			// Ошибка соединения без ответа сервера трактуем как «не авторизован».
			done({ outcome: -1 });
			void err;
		});
		setTimeout(() => {
			if (!settled) {
				settled = true;
				try {
					client.terminate();
				} catch {
					// уже закрыт
				}
				reject(new Error("Timeout waiting for WebSocket AUTH result"));
			}
		}, 5000);
	});
}

test("B3 / S15-02: WS fail-closed при sessionId===null — проверка сессии не пропускается", async (suite) => {
	before(async () => {
		try {
			await purgeFixtureOrganizations([ORG_ID]);
		} catch (e) {
			console.warn("[B3 Before] Purge warning:", e);
		}

		app = createTenantTestApp();
		await registerWebsocketRoutes(app);
		await app.ready();
		await app.listen({ port: 0, host: "127.0.0.1" });
		const addr = app.server.address();
		serverPort = typeof addr === "object" && addr ? addr.port : 0;

		const secret = authTokenSecret();

		clinicToken = signToken(
			{
				organizationId: ORG_ID,
				type: "clinic",
			},
			secret,
		);

		// Валидный токен: клейм sessionId указывает на активную сессию в БД.
		validSessionToken = signToken(
			{
				organizationId: ORG_ID,
				userId: DOCTOR_ID,
				role: "doctor",
				sessionId: ACTIVE_SESSION_KEY,
			},
			secret,
		);

		// Токен без клейма sessionId: identity.sessionId === null.
		noSessionClaimToken = signToken(
			{
				organizationId: ORG_ID,
				userId: DOCTOR_ID,
				role: "doctor",
			},
			secret,
		);

		try {
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: ORG_ID,
						name: "Клиника B3 WS Fail-Closed",
					})
					.onConflictDoNothing();

				await tx
					.insert(users)
					.values({
						id: DOCTOR_ID,
						organizationId: ORG_ID,
						role: "doctor",
						isActive: true,
						fullName: "Д-р B3 Сессиин С.С.",
						currentSessionId: ACTIVE_SESSION_KEY,
					})
					.onConflictDoNothing();

				await tx
					.insert(staffSessions)
					.values([
						{
							organizationId: ORG_ID,
							userId: DOCTOR_ID,
							sessionKey: ACTIVE_SESSION_KEY,
							tokenHash: hashStaffToken(validSessionToken),
							expiresAt: new Date(Date.now() + 3600 * 1000),
						},
						{
							organizationId: ORG_ID,
							userId: DOCTOR_ID,
							sessionKey: "b3-revoked-session-key",
							// Хэш именно БЕЗклеймового токена: сценарий отзыва сессии,
							// чей staff-токен не несёт клейма sessionId.
							tokenHash: hashStaffToken(noSessionClaimToken),
							expiresAt: new Date(Date.now() + 3600 * 1000),
							revokedAt: new Date(),
							revokedReason: "user_logout",
						},
					])
					.onConflictDoNothing();
			});
			databaseReady = Boolean(serverPort);
		} catch (e) {
			if (!isDatabaseUnavailable(e)) throw e;
		}
	});

	after(async () => {
		if (app) await app.close();
		try {
			await purgeFixtureOrganizations([ORG_ID]);
		} catch (e) {
			console.warn("[B3 After] Purge warning:", e);
		}
	});

	await suite.test("1. Регресс: валидная сессия (sessionId совпадает с БД) → AUTH_OK", async (t) => {
		if (!databaseReady || !serverPort) return t.skip("Сервер или БД недоступны");

		const result = await connectAndAuth({
			clinicToken,
			staffToken: validSessionToken,
		});

		assert.equal(
			result.outcome,
			"auth_ok",
			"Подключение с валидной активной сессией обязано авторизоваться",
		);
	});

	await suite.test("2. sessionId===null при активной сессии в БД → отклонено (fail-closed)", async (t) => {
		if (!databaseReady || !serverPort) return t.skip("Сервер или БД недоступны");

		const result = await connectAndAuth({
			clinicToken,
			staffToken: noSessionClaimToken,
		});

		assert.equal(
			result.outcome,
			4401,
			"Подключение без валидной сессии (токен без клейма sessionId при зафиксированной активной сессии) обязано быть отклонено кодом 4401",
		);
	});

	await suite.test("3. sessionId===null при отозванном staff-токене (token_hash) → отклонено", async (t) => {
		if (!databaseReady || !serverPort) return t.skip("Сервер или БД недоступны");

		// Отдельный токен без клейма sessionId, чей хэш совпадает с отозванной записью.
		// В фикстуре это тот же noSessionClaimToken (его token_hash записан отозванным).
		const result = await connectAndAuth({
			clinicToken,
			staffToken: noSessionClaimToken,
		});

		assert.equal(
			result.outcome,
			4401,
			"Подключение с отозванным staff-токеном обязано быть отклонено даже без клейма sessionId",
		);
	});
});
