import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import jwt from "jsonwebtoken";
import { createBookingServer } from "./server.js";
import { hashOtpForRedis } from "./utils.js";

const JWT_SECRET = "b544-booking-jwt-secret-0123456789abcdef";
const RELAY_SECRET = "b544-booking-relay-secret-0123456789abcdef";
const LAB_API_TOKEN = "b544-booking-lab-api-token-distinct-9876543210";

function createAtomicFakeRedis() {
	const store = new Map();
	let otpGets = 0;
	let evalCalls = 0;
	return {
		status: "ready",
		store,
		get otpGets() {
			return otpGets;
		},
		get evalCalls() {
			return evalCalls;
		},
		async get(key) {
			if (key.startsWith("dente:otp:") && !key.startsWith("dente:otp:fail:")) {
				otpGets += 1;
				// Simulate async latency so a non-atomic GET-before-INCR would race!
				await new Promise((r) => setTimeout(r, 15));
			}
			return store.get(key) ?? null;
		},
		async setex(key, _ttl, val) {
			store.set(key, String(val));
			return "OK";
		},
		async del(key) {
			store.delete(key);
			return 1;
		},
		async eval(script, _numKeys, failKey, otpKey, windowSec, maxAttempts) {
			evalCalls += 1;
			assert.equal(script.includes('redis.call("INCR"'), true);
			assert.equal(script.includes('redis.call("EXPIRE"'), true);
			assert.ok(Number(windowSec) === 300);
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

describe("Batch544 Audit40 A40-18 — booking-server atomic Redis Lua OTP & separate LAB_API_TOKEN", () => {
	it("reserves OTP attempts atomically via Redis Lua before reading OTP (prevents parallel TOCTOU brute-force)", async () => {
		const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b544-otp-"));
		const fakeRedis = createAtomicFakeRedis();
		const phone = "+79995551234";
		const clean = phone.replace(/\D/g, "");
		fakeRedis.store.set(`dente:otp:${clean}`, hashOtpForRedis(clean, "847291", { jwtSecret: JWT_SECRET }));

		const server = await createBookingServer({
			jwtSecret: JWT_SECRET,
			relaySecret: RELAY_SECRET,
			labApiToken: LAB_API_TOKEN,
			redisClient: fakeRedis,
			dataDir,
			flushIntervalMs: 0,
		});
		try {
			const responses = await Promise.all(
				Array.from({ length: 12 }, (_, idx) =>
					server.app.inject({
						method: "POST",
						url: "/api/portal/auth/verify-otp",
						payload: { phone, code: String(100000 + idx) },
					}),
				),
			);
			const status400 = responses.filter((r) => r.statusCode === 400).length;
			const status429 = responses.filter((r) => r.statusCode === 429).length;
			assert.equal(fakeRedis.evalCalls, 12);
			assert.equal(status400, 5);
			assert.equal(status429, 7);
			assert.equal(fakeRedis.otpGets, 5, "Only strictly 5 parallel attempts may compare against stored OTP");
			assert.equal(fakeRedis.store.get(`dente:otp:${clean}`), undefined, "OTP must be purged after lockout");
		} finally {
			await server.close();
			fs.rmSync(dataDir, { recursive: true, force: true });
		}
	});

	it("rejects RELAY_SECRET for /api/lab/*, rejects LAB_API_TOKEN === RELAY_SECRET at boot, and accepts distinct LAB_API_TOKEN & lab JWT", async () => {
		const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b544-lab-"));
		await assert.rejects(
			() =>
				createBookingServer({
					jwtSecret: JWT_SECRET,
					relaySecret: RELAY_SECRET,
					labApiToken: RELAY_SECRET,
					dataDir,
					flushIntervalMs: 0,
					redisUrl: "",
				}),
			/LAB_API_TOKEN must be distinct from RELAY_SECRET/,
		);

		const server = await createBookingServer({
			jwtSecret: JWT_SECRET,
			relaySecret: RELAY_SECRET,
			labApiToken: LAB_API_TOKEN,
			dataDir,
			flushIntervalMs: 0,
			redisUrl: "",
		});
		try {
			const withRelaySecret = await server.app.inject({
				method: "GET",
				url: "/api/lab/orders",
				headers: { Authorization: `Bearer ${RELAY_SECRET}` },
			});
			assert.equal(withRelaySecret.statusCode, 401);

			const withLabToken = await server.app.inject({
				method: "GET",
				url: "/api/lab/orders",
				headers: { Authorization: `Bearer ${LAB_API_TOKEN}` },
			});
			// Passes auth and reaches fail-closed 503 because relay lab path is unconfigured
			assert.equal(withLabToken.statusCode, 503);

			const labJwt = jwt.sign({ role: "lab", labId: "lab-b544", jti: "b544-lab-jti" }, JWT_SECRET, {
				algorithm: "HS256",
				issuer: "dente-booking-server",
				audience: "dente-portal",
			});
			const withLabJwt = await server.app.inject({
				method: "GET",
				url: "/api/lab/orders",
				headers: { Authorization: `Bearer ${labJwt}` },
			});
			assert.equal(withLabJwt.statusCode, 503);
		} finally {
			await server.close();
			fs.rmSync(dataDir, { recursive: true, force: true });
		}
	});
});
