import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { createBookingServer, formatTelegramBookingText } from "./server.js";

const JWT_SECRET = "batch422-booking-jwt-secret-0123456789abcdef";

function createFakeRedis() {
	const store = new Map();
	return {
		status: "ready",
		store,
		async setex(key, _ttl, value) {
			store.set(key, String(value));
			return "OK";
		},
		async get(key) {
			return store.get(key) ?? null;
		},
		async del(key) {
			store.delete(key);
			return 1;
		},
		async incr(key) {
			const next = (Number(store.get(key)) || 0) + 1;
			store.set(key, String(next));
			return next;
		},
		async expire() {
			return 1;
		},
		async eval(_script, _numKeys, failKey, otpKey, _windowSec, maxAttempts) {
			const next = (Number(store.get(failKey)) || 0) + 1;
			store.set(failKey, String(next));
			if (next > Number(maxAttempts)) {
				store.delete(otpKey);
				return [next, 1];
			}
			return [next, 0];
		},
		async quit() {
			return "OK";
		},
		disconnect() {},
	};
}

describe("Batch422 Audit11 P0 — booking-server Telegram zero-PHI, honest 501 SMS, no otp-verify-fail reset", () => {
	it("sends strictly anonymized Telegram notification with bookingId and zero ФИО/phone/comment", async () => {
		const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b422-tg-"));
		const sentBodies = [];
		const server = await createBookingServer({
			jwtSecret: JWT_SECRET,
			telegramBotToken: "123456:synthetic-b422-token",
			telegramChatId: "-100999888",
			doctors: [{ id: "01945000-0000-7000-8000-000000000422", name: "Врач Тест", specialty: "Терапевт" }],
			dataDir,
			flushIntervalMs: 0,
			redisUrl: "",
			fetchImpl: async (url, init = {}) => {
				if (String(url).startsWith("https://api.telegram.org/")) {
					sentBodies.push(JSON.parse(String(init.body)));
					return new Response(JSON.stringify({ ok: true }), { status: 200 });
				}
				return new Response("offline", { status: 503 });
			},
		});
		try {
			const res = await server.app.inject({
				method: "POST",
				url: "/api/booking/book",
				payload: {
					patientName: "Секретный Пациент Тестов",
					phone: "+7 (999) 555-44-33",
					doctorId: "01945000-0000-7000-8000-000000000422",
					date: "2026-12-28",
					time: "16:15",
					comment: "Острая боль зуба 46",
				},
			});
			assert.equal(res.statusCode, 200);
			const bookingId = res.json().bookingId;
			assert.match(bookingId, /^DNT-20261228-\d{6}$/);

			// Wait briefly for fire-and-forget Telegram alert
			for (let i = 0; i < 40 && sentBodies.length === 0; i += 1) {
				await new Promise((r) => setTimeout(r, 15));
			}
			assert.equal(sentBodies.length, 1);
			const text = sentBodies[0].text;
			assert.equal(text.includes(bookingId), true);
			assert.equal(text.includes("Секретный"), false);
			assert.equal(text.includes("555"), false);
			assert.equal(text.includes("44-33"), false);
			assert.equal(text.includes("Острая боль"), false);

			const helperOut = formatTelegramBookingText(
				{ id: "DNT-1", patientName: "ФИО", phone: "79990001122", doctorName: "Врач", date: "2026-12-28", time: "10:00", comment: "Приват" },
				true,
			);
			assert.equal(helperOut.includes("ФИО"), false);
			assert.equal(helperOut.includes("79990001122"), false);
			assert.equal(helperOut.includes("Приват"), false);
			assert.equal(helperOut.includes("Врач"), false);
		} finally {
			await server.close();
			fs.rmSync(dataDir, { recursive: true, force: true });
		}
	});

	it("returns honest 501 when smsGatewayApiKey is set without a real SMS provider", async () => {
		const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b422-sms501-"));
		const fakeRedis = createFakeRedis();
		const server = await createBookingServer({
			jwtSecret: JWT_SECRET,
			smsGatewayApiKey: "configured-but-unwired-key",
			redisClient: fakeRedis,
			dataDir,
			flushIntervalMs: 0,
		});
		try {
			const res = await server.app.inject({
				method: "POST",
				url: "/api/portal/auth/request-otp",
				payload: { phone: "+79991112233" },
			});
			assert.equal(res.statusCode, 501);
			assert.equal(res.json().error, "SmsGatewayNotImplemented");
			assert.equal(fakeRedis.store.size, 0);
		} finally {
			await server.close();
			fs.rmSync(dataDir, { recursive: true, force: true });
		}
	});

	it("does NOT reset otp-verify-fail counter on request-otp and deletes OTP if smsSender fails", async () => {
		const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b422-otpfail-"));
		const fakeRedis = createFakeRedis();
		let failSend = false;
		const sent = [];
		const server = await createBookingServer({
			jwtSecret: JWT_SECRET,
			smsGatewayApiKey: "wired-test-key",
			redisClient: fakeRedis,
			smsSender: async ({ phone, code }) => {
				if (failSend) throw new Error("provider down");
				sent.push({ phone, code });
			},
			dataDir,
			flushIntervalMs: 0,
		});
		try {
			const phone = "+79992223344";
			const r1 = await server.app.inject({
				method: "POST",
				url: "/api/portal/auth/request-otp",
				payload: { phone },
			});
			assert.equal(r1.statusCode, 200);
			assert.equal(sent.length, 1);
			assert.notEqual(fakeRedis.store.get("dente:otp:79992223344"), sent[0].code, "OTP must be hashed in Redis");
			assert.match(fakeRedis.store.get("dente:otp:79992223344") ?? "", /^[0-9a-f]{64}$/);

			// Exhaust 5 failed verification attempts -> locked out
			for (let i = 0; i < 5; i += 1) {
				const bad = await server.app.inject({
					method: "POST",
					url: "/api/portal/auth/verify-otp",
					payload: { phone, code: "0000" },
				});
				assert.equal(bad.statusCode, 400);
			}
			const lockedBefore = await server.app.inject({
				method: "POST",
				url: "/api/portal/auth/verify-otp",
				payload: { phone, code: sent[0].code },
			});
			assert.equal(lockedBefore.statusCode, 429);

			// Calling request-otp again MUST NOT reset otp-verify-fail!
			const r2 = await server.app.inject({
				method: "POST",
				url: "/api/portal/auth/request-otp",
				payload: { phone },
			});
			assert.equal(r2.statusCode, 200);
			const lockedAfter = await server.app.inject({
				method: "POST",
				url: "/api/portal/auth/verify-otp",
				payload: { phone, code: sent[1].code },
			});
			assert.equal(lockedAfter.statusCode, 429);

			// Provider failure returns 502 and deletes stored OTP
			failSend = true;
			const rFail = await server.app.inject({
				method: "POST",
				url: "/api/portal/auth/request-otp",
				payload: { phone: "+79993334455" },
			});
			assert.equal(rFail.statusCode, 502);
			assert.equal(fakeRedis.store.get("dente:otp:79993334455"), undefined);
		} finally {
			await server.close();
			fs.rmSync(dataDir, { recursive: true, force: true });
		}
	});
});
