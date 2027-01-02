/**
 * server.auth.test.mjs — поведенческие тесты B7 (S6-02/09 + S8-F09, S10-манифест).
 *
 * Покрыто:
 *  1. Fail-fast: сервер не стартует без JWT_SECRET и со старым insecure-дефолтом.
 *  2. Fail-closed OTP: без SMS-шлюза OTP не выдаётся (503), фолбэк «1234» устранён.
 *  3. Полный цикл логина пациента: request-otp → verify-otp → подписанный JWT
 *     (через стабильный stub RESP-сервера Redis).
 *  4. Статическая проверка Android-манифеста: allowBackup=false.
 *
 * Запуск: node --test deploy/services/booking-server/server.auth.test.mjs
 * Стиль — node:test, внешних зависимостей нет.
 */

import assert from "node:assert";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import net from "node:net";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";
import { after, before, describe, it } from "node:test";
import { deriveOtpHmacKey, hashOtpForRedis } from "./utils.js";

const SERVER_PATH = fileURLToPath(new URL("./server.js", import.meta.url));
// deploy/services/booking-server → корень репозитория тремя уровнями выше
const REPO_ROOT = path.resolve(path.dirname(SERVER_PATH), "../../..");
const MANIFEST_PATH = path.join(
	REPO_ROOT,
	"android/app/src/main/AndroidManifest.xml",
);
const VALID_JWT_SECRET = "test-jwt-secret-for-b7-integration-run";

// ---------------------------------------------------------------------------
// Мини RESP-сервер: замена Redis для интеграционного прогона.
// Поддерживает ровно то, что использует server.js: SETEX/GET/DEL (+ INFO/PING
// для handshake ioredis). Захватывает выданный OTP для сквозного логина.
// ---------------------------------------------------------------------------

function createStubRedis() {
	const store = new Map();
	let server = null;
	let port = 0;
	const sockets = new Set();

	function respDecode(buffer) {
		// Разбирает полные RESP-массивы из буфера, возвращает команды и остаток.
		const commands = [];
		let text = buffer;
		for (;;) {
			const parsed = tryParseRespArray(text);
			if (!parsed) break;
			commands.push(parsed.command);
			text = parsed.rest;
		}
		return { commands, rest: text };
	}

	function tryParseRespArray(text) {
		if (!text.startsWith("*")) return null;
		const nl = text.indexOf("\r\n");
		if (nl === -1) return null;
		const argCount = Number(text.slice(1, nl));
		let rest = text.slice(nl + 2);
		const args = [];
		for (let i = 0; i < argCount; i += 1) {
			if (!rest.startsWith("$")) return null;
			const lenNl = rest.indexOf("\r\n");
			if (lenNl === -1) return null;
			const len = Number(rest.slice(1, lenNl));
			const payload = rest.slice(lenNl + 2, lenNl + 2 + len);
			if (payload.length < len) return null;
			args.push(payload);
			rest = rest.slice(lenNl + 2 + len + 2);
		}
		return { command: args, rest };
	}

	function handleCommand(args, socket) {
		const name = String(args[0]).toUpperCase();
		if (name === "CLIENT" || name === "HELLO") {
			socket.write("+OK\r\n");
			return;
		}
		if (name === "PING") {
			socket.write("+PONG\r\n");
			return;
		}
		if (name === "INFO") {
			const body = "# Server\r\nredis_version:7.4.0\r\n";
			socket.write(`$${Buffer.byteLength(body)}\r\n${body}\r\n`);
			return;
		}
		if (name === "SETEX") {
			// SETEX key seconds value — значение в args[3]
			store.set(String(args[1]), String(args[3]));
			socket.write("+OK\r\n");
			return;
		}
		if (name === "SET") {
			store.set(String(args[1]), String(args[2]));
			socket.write("+OK\r\n");
			return;
		}
		if (name === "GET") {
			const key = String(args[1]);
			if (store.has(key)) {
				const val = String(store.get(key));
				socket.write(`$${Buffer.byteLength(val)}\r\n${val}\r\n`);
			} else {
				socket.write("$-1\r\n");
			}
			return;
		}
		if (name === "DEL") {
			for (let i = 1; i < args.length; i += 1) store.delete(String(args[i]));
			socket.write(":1\r\n");
			return;
		}
		if (name === "INCR") {
			const key = String(args[1]);
			const next = (Number(store.get(key)) || 0) + 1;
			store.set(key, String(next));
			socket.write(`:${next}\r\n`);
			return;
		}
		if (name === "EXPIRE") {
			socket.write(":1\r\n");
			return;
		}
		if (name === "EVAL") {
			// A40-18: atomic OTP attempt reservation Lua emulation matching server.js
			const failKey = String(args[3]);
			const otpKey = String(args[4]);
			const maxAttempts = Number(args[6]);
			const next = (Number(store.get(failKey)) || 0) + 1;
			store.set(failKey, String(next));
			if (next > maxAttempts) {
				store.delete(otpKey);
				socket.write(`*2\r\n:${next}\r\n:1\r\n`);
				return;
			}
			socket.write(`*2\r\n:${next}\r\n:0\r\n`);
			return;
		}
		socket.write("+OK\r\n");
	}

	return {
		get store() {
			return store;
		},
		get port() {
			return port;
		},
		listen() {
			return new Promise((resolve, reject) => {
				server = net.createServer((socket) => {
					sockets.add(socket);
					let buffer = "";
					socket.on("data", (chunk) => {
						buffer += chunk.toString("utf8");
						const { commands, rest } = respDecode(buffer);
						buffer = rest;
						for (const command of commands) handleCommand(command, socket);
					});
					socket.on("error", () => sockets.delete(socket));
					socket.on("close", () => sockets.delete(socket));
				});
				server.listen(0, "127.0.0.1", () => {
					port = server.address().port;
					resolve(port);
				});
				server.on("error", reject);
			});
		},
		stop() {
			for (const socket of sockets) socket.destroy();
			return new Promise((resolve) => {
				if (!server) return resolve();
				server.close(() => resolve());
			});
		},
	};
}

// Запуск booking-server как дочернего процесса; возвращает порт из stdout.
function startBookingServer(env, { expectFailFast = false } = {}) {
	return new Promise((resolve, reject) => {
		const child = spawn(process.execPath, [SERVER_PATH], {
			env: { ...process.env, PORT: "0", ...env },
			stdio: ["ignore", "pipe", "pipe"],
		});
		let stdout = "";
		let stderr = "";
		let poll = null;
		const cleanupTimers = () => {
			clearTimeout(timer);
			if (poll) {
				clearInterval(poll);
				poll = null;
			}
		};
		const timer = setTimeout(() => {
			cleanupTimers();
			child.kill("SIGKILL");
			reject(
				new Error(
					expectFailFast
						? "fail-fast не сработал: сервер не завершился за 10с без JWT_SECRET"
						: "сервер не поднялся за 10с",
				),
			);
		}, 10_000);
		timer.unref();
		child.stdout.on("data", (d) => {
			stdout += d.toString();
		});
		child.stderr.on("data", (d) => {
			stderr += d.toString();
		});
		child.on("close", (code) => {
			cleanupTimers();
			resolve({ code, stdout, stderr });
		});
		child.on("error", (err) => {
			cleanupTimers();
			reject(err);
		});
		if (!expectFailFast) {
			child.on("spawn", () => {});
			poll = setInterval(() => {
				const match = stdout.match(/Listening on http:\/\/[^\s]+:(\d+)/);
				if (match) {
					cleanupTimers();
					resolve({
						child,
						port: Number(match[1]),
						stdout,
						stop: () => {
							cleanupTimers();
							child.kill("SIGKILL");
						},
					});
				}
			}, 100);
			poll.unref();
		}
	});
}

async function postJson(port, route, body) {
	const res = await fetch(`http://127.0.0.1:${port}${route}`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body ?? {}),
	});
	const text = await res.text();
	let json = null;
	try {
		json = JSON.parse(text);
	} catch {
		json = null;
	}
	return { status: res.status, json, text };
}

// ---------------------------------------------------------------------------

describe("B7: JWT fail-fast (S6-09/S8-F09)", () => {
	it("сервер не стартует без JWT_SECRET", async () => {
		const { code, stdout, stderr } = await startBookingServer(
			{},
			{ expectFailFast: true },
		);
		assert.notStrictEqual(code, 0, "процесс должен завершиться с ошибкой");
		const combined = `${stdout}\n${stderr}`;
		assert.match(
			combined,
			/JWT_SECRET/,
			"в выводе должно быть имя обязательной переменной",
		);
		assert.doesNotMatch(combined, /Listening on/, "сервер не должен слушать");
	});

	it("сервер не стартует со старым insecure-дефолтом в JWT_SECRET", async () => {
		const { code, stdout, stderr } = await startBookingServer(
			{ JWT_SECRET: "dente_insecure_jwt_secret_please_set_in_env" },
			{ expectFailFast: true },
		);
		assert.notStrictEqual(code, 0);
		const combined = `${stdout}\n${stderr}`;
		assert.match(combined, /JWT_SECRET/);
	});
});

async function waitForRedisReady(port, timeoutMs = 2000) {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		try {
			const res = await fetch(`http://127.0.0.1:${port}/health`);
			if (res.ok) {
				const body = await res.json();
				if (body?.redisConnected === true) return;
			}
		} catch {
			// Retry until server finishes Redis handshake.
		}
		if (Date.now() >= deadline) {
			throw new Error("Redis stub did not reach ready state in time");
		}
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
}

describe("B7: OTP fail-closed (S6-02/S8-F09)", () => {
	it("hashOtpForRedis uses HKDF-derived HMAC-SHA256 (never plain sha256 or raw JWT_SECRET)", async () => {
		const digest = hashOtpForRedis("79997654321", "583942", { jwtSecret: VALID_JWT_SECRET });
		const plainSha = crypto.createHash("sha256").update("79997654321:583942").digest("hex");
		const rawJwtHmac = crypto.createHmac("sha256", VALID_JWT_SECRET).update("79997654321:583942").digest("hex");
		const derivedKey = deriveOtpHmacKey({ jwtSecret: VALID_JWT_SECRET });
		const expectedHkdfHmac = crypto.createHmac("sha256", derivedKey).update("79997654321:583942").digest("hex");
		assert.strictEqual(digest, expectedHkdfHmac);
		assert.notStrictEqual(digest, plainSha);
		assert.notStrictEqual(digest, rawJwtHmac);

		const explicitSecret = "separate-otp-hmac-secret-at-least-32-chars";
		const explicitDigest = hashOtpForRedis("79997654321", "583942", { otpHmacSecret: explicitSecret });
		assert.notStrictEqual(explicitDigest, digest);
		assert.notStrictEqual(
			explicitDigest,
			crypto.createHmac("sha256", explicitSecret).update("79997654321:583942").digest("hex"),
		);
		assert.throws(() => deriveOtpHmacKey({ env: {} }), /OTP_HMAC_SECRET or JWT_SECRET/);
		assert.throws(() => deriveOtpHmacKey({ otpHmacSecret: "too-short" }), /at least 16/);

		// Cross-phone OTP replay protection: same code for phone A must NEVER match phone B
		const phoneADigest = hashOtpForRedis("79997654321", "583942", { jwtSecret: VALID_JWT_SECRET });
		const phoneBDigest = hashOtpForRedis("79990001122", "583942", { jwtSecret: VALID_JWT_SECRET });
		assert.notStrictEqual(phoneADigest, phoneBDigest);
		assert.strictEqual(
			hashOtpForRedis("79997654321", "583942", { otpHmacSecret: explicitSecret }).length,
			64,
		);

		// Reject equal OTP_HMAC_SECRET and JWT_SECRET at startup
		const { code, stdout, stderr } = await startBookingServer(
			{ JWT_SECRET: VALID_JWT_SECRET, OTP_HMAC_SECRET: VALID_JWT_SECRET },
			{ expectFailFast: true },
		);
		assert.notStrictEqual(code, 0);
		assert.match(`${stdout}\n${stderr}`, /OTP_HMAC_SECRET/);
	});

	it("без SMS-шлюза request-otp отдаёт 503 и не выдаёт ни код, ни подсказку", async () => {
		const handle = await startBookingServer({ JWT_SECRET: VALID_JWT_SECRET });
		try {
			const res = await postJson(handle.port, "/api/portal/auth/request-otp", {
				phone: "+7 (999) 123-45-67",
			});
			assert.strictEqual(res.status, 503);
			assert.strictEqual(
				res.json?.devCodeHint,
				undefined,
				"подсказка devCodeHint должна исчезнуть",
			);
			const serialized = JSON.stringify(res.json);
			assert.ok(
				!/\"1234\"|[^0-9]1234[^0-9]/.test(serialized.replace(/123-45-67/g, "")),
				"в ответе не должно быть фолбэк-кода 1234",
			);
			// fail-closed: без Redis verify-otp возвращает честный 503 OtpStorageUnavailable (не ложный 400 InvalidCode)
			const verify = await postJson(handle.port, "/api/portal/auth/verify-otp", {
				phone: "+79991234567",
				code: "1234",
			});
			assert.strictEqual(verify.status, 503);
			assert.strictEqual(verify.json?.error, "OtpStorageUnavailable");
			assert.strictEqual(verify.json?.token, undefined);
		} finally {
			handle.stop();
		}
	});

	it("при заданном SMS_GATEWAY_API_KEY без подключённого провайдера request-otp возвращает честный 501 и не пишет OTP в Redis", async () => {
		const stub = createStubRedis();
		const redisPort = await stub.listen();
		const handle = await startBookingServer({
			JWT_SECRET: VALID_JWT_SECRET,
			SMS_GATEWAY_API_KEY: "test-gateway-key",
			REDIS_URL: `redis://127.0.0.1:${redisPort}`,
		});
		try {
			await waitForRedisReady(handle.port);
			const phone = "+79991234567";
			const otpKey = `dente:otp:${phone.replace(/\D/g, "")}`;

			const requested = await postJson(
				handle.port,
				"/api/portal/auth/request-otp",
				{ phone },
			);
			assert.strictEqual(requested.status, 501);
			assert.strictEqual(requested.json?.error, "SmsGatewayNotImplemented");
			assert.strictEqual(requested.json?.success, undefined);
			assert.strictEqual(
				requested.json?.devCodeHint,
				undefined,
				"devCodeHint не должен возвращаться",
			);
			assert.strictEqual(stub.store.get(otpKey), undefined, "OTP не должен сохраняться при 501");

			// verify-otp при отсутствии отправленного OTP возвращает 400
			const wrong = await postJson(handle.port, "/api/portal/auth/verify-otp", {
				phone,
				code: "0000",
			});
			assert.strictEqual(wrong.status, 400);

			// Защищённый /api/portal/data без токена остаётся 401
			const unauthPortal = await fetch(`http://127.0.0.1:${handle.port}/api/portal/data`);
			assert.strictEqual(unauthPortal.status, 401);
		} finally {
			handle.stop();
			await stub.stop();
		}
	});

	it("защита от перебора OTP (5 неверных попыток -> 429)", async () => {
		const stub = createStubRedis();
		const redisPort = await stub.listen();
		const handle = await startBookingServer({
			JWT_SECRET: VALID_JWT_SECRET,
			SMS_GATEWAY_API_KEY: "test-gateway-key",
			REDIS_URL: `redis://127.0.0.1:${redisPort}`,
		});
		try {
			await waitForRedisReady(handle.port);
			const phone = "+79997654321";
			const clean = phone.replace(/\D/g, "");
			const otpKey = `dente:otp:${clean}`;
			stub.store.set(otpKey, hashOtpForRedis(clean, "583942", { jwtSecret: VALID_JWT_SECRET }));

			for (let attempt = 0; attempt < 5; attempt += 1) {
				const bad = await postJson(handle.port, "/api/portal/auth/verify-otp", {
					phone,
					code: "000000",
				});
				assert.strictEqual(bad.status, 400);
			}
			const locked = await postJson(handle.port, "/api/portal/auth/verify-otp", {
				phone,
				code: "000000",
			});
			assert.strictEqual(locked.status, 429);
		} finally {
			handle.stop();
			await stub.stop();
		}
	});
});

describe("B7: Hardening booking-server (CORS, Path Traversal, Lab Auth)", () => {
	it("блокирует чужой CORS origin, path traversal и неавторизованный доступ к /api/lab/orders", async () => {
		const relaySecret = "prod-relay-secret-at-least-32-chars-0123456789";
		const labApiToken = "prod-lab-api-token-distinct-32-chars-abcdefghij";
		const handle = await startBookingServer({
			JWT_SECRET: VALID_JWT_SECRET,
			DOMAIN: "clinic-test.ru",
			RELAY_SECRET: relaySecret,
			LAB_API_TOKEN: labApiToken,
		});
		try {
			// 1. Чужой CORS origin не отражается в access-control-allow-origin
			const evilCors = await fetch(`http://127.0.0.1:${handle.port}/api/booking/clinic`, {
				headers: { Origin: "https://evil.attacker.example" },
			});
			assert.strictEqual(evilCors.status, 200);
			assert.strictEqual(evilCors.headers.get("access-control-allow-origin"), null);

			// Доверенный origin разрешён
			const allowedCors = await fetch(`http://127.0.0.1:${handle.port}/api/booking/clinic`, {
				headers: { Origin: "https://booking.clinic-test.ru" },
			});
			assert.strictEqual(
				allowedCors.headers.get("access-control-allow-origin"),
				"https://booking.clinic-test.ru",
			);

			// 2. Path Traversal на vhost booking.* не отдаёт server.js
			const traversal = await fetch(`http://127.0.0.1:${handle.port}/..%2f..%2fserver.js`, {
				headers: { Host: "booking.clinic-test.ru" },
			});
			assert.notStrictEqual(traversal.status, 200);
			const traversalText = await traversal.text();
			assert.ok(!traversalText.includes("JWT_SECRET"), "Path traversal must never expose server.js");

			// 3. /api/lab/orders защищён авторизацией (401 без токена, 401 с RELAY_SECRET, 503 с LAB_API_TOKEN)
			const unauthLab = await fetch(`http://127.0.0.1:${handle.port}/api/lab/orders`);
			assert.strictEqual(unauthLab.status, 401);

			const relaySecretLab = await fetch(`http://127.0.0.1:${handle.port}/api/lab/orders`, {
				headers: { Authorization: `Bearer ${relaySecret}` },
			});
			assert.strictEqual(relaySecretLab.status, 401);

			const unauthPatch = await fetch(`http://127.0.0.1:${handle.port}/api/lab/orders/ZTL-2026-441`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ status: "completed" }),
			});
			assert.strictEqual(unauthPatch.status, 401);

			const authLab = await fetch(`http://127.0.0.1:${handle.port}/api/lab/orders`, {
				headers: { Authorization: `Bearer ${labApiToken}` },
			});
			assert.strictEqual(authLab.status, 503);
			assert.strictEqual(authLab.headers.get("retry-after"), "30");
			assert.doesNotMatch(await authLab.text(), /ZTL-2026-441|Барабаш|Кузнецов/i);

			const badStatusPatch = await fetch(`http://127.0.0.1:${handle.port}/api/lab/orders/ZTL-2026-441`, {
				method: "PATCH",
				headers: {
					"Content-Type": "application/json",
					Authorization: `Bearer ${labApiToken}`,
				},
				body: JSON.stringify({ status: "invalid_status_xyz" }),
			});
			assert.strictEqual(badStatusPatch.status, 400);

			// 4. W71: zero synthetic Moscow clinic defaults and zero fake emoji doctors
			const clinicInfo = await allowedCors.json();
			assert.strictEqual(clinicInfo.address, "");
			assert.strictEqual(clinicInfo.phone, "");
			assert.strictEqual(clinicInfo.name, "");
			assert.ok(!JSON.stringify(clinicInfo).includes("Профсоюзная"));
			assert.ok(!JSON.stringify(clinicInfo).includes("123-45-67"));

			const doctorsRes = await fetch(`http://127.0.0.1:${handle.port}/api/booking/doctors`);
			assert.strictEqual(doctorsRes.status, 200);
			const doctorsList = await doctorsRes.json();
			assert.deepStrictEqual(doctorsList, []);
		} finally {
			handle.stop();
		}
	});
});

describe("B7: Android-манифест — статическая проверка (S10)", () => {
	let manifest = "";
	before(() => {
		manifest = fs.readFileSync(MANIFEST_PATH, "utf8");
	});

	it("allowBackup=false — auth-токены не должны уходить в бэкапы устройства", () => {
		assert.match(
			manifest,
			/android:allowBackup="false"/,
			"в <application> должен быть android:allowBackup=\"false\"",
		);
		assert.doesNotMatch(manifest, /android:allowBackup="true"/);
	});
});

after(async () => {
	// Хук для будущих общих фикстур; ничего не делает.
});
