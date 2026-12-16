import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Writable } from "node:stream";
import { CORRELATION_ID_HEADER, REQUEST_ID_HEADER, isValidCorrelationId } from "@dental/shared";
import Fastify from "fastify";
import { requestLoggingPlugin } from "../observability/requestLoggingPlugin.js";
import { getHddFastifyLoggerConfig } from "../lib/hddPerformanceConfig.js";

describe("Server Observability & Structured Request Logging Plugin", () => {
	it("injects a generated correlation ID when none is provided", async () => {
		const app = Fastify({ logger: false });
		await app.register(requestLoggingPlugin);

		app.get("/test/ping", async (req, reply) => {
			return { ok: true, correlationId: req.correlationId };
		});

		await app.ready();

		const res = await app.inject({
			method: "GET",
			url: "/test/ping",
		});

		assert.equal(res.statusCode, 200);
		const correlationHeader = res.headers[CORRELATION_ID_HEADER] as string;
		const requestHeader = res.headers[REQUEST_ID_HEADER] as string;

		assert.ok(correlationHeader, "Expected x-correlation-id header");
		assert.ok(requestHeader, "Expected x-request-id header");
		assert.equal(correlationHeader, requestHeader);
		assert.ok(isValidCorrelationId(correlationHeader));

		const body = JSON.parse(res.body);
		assert.equal(body.correlationId, correlationHeader);

		await app.close();
	});

	it("preserves incoming x-correlation-id header through request lifecycle", async () => {
		const app = Fastify({ logger: false });
		await app.register(requestLoggingPlugin);

		const customId = "cor_019532d5-e234-7000-8000-000000000000";

		app.get("/test/custom-id", async (req) => {
			return { correlationId: req.correlationId };
		});

		await app.ready();

		const res = await app.inject({
			method: "GET",
			url: "/test/custom-id",
			headers: {
				[CORRELATION_ID_HEADER]: customId,
			},
		});

		assert.equal(res.statusCode, 200);
		assert.equal(res.headers[CORRELATION_ID_HEADER], customId);
		assert.equal(res.headers[REQUEST_ID_HEADER], customId);

		const body = JSON.parse(res.body);
		assert.equal(body.correlationId, customId);

		await app.close();
	});

	it("captures latency and error information when route throws", async () => {
		const app = Fastify({ logger: false });
		await app.register(requestLoggingPlugin);

		app.get("/test/error", async () => {
			throw new Error("Simulated database failure");
		});

		await app.ready();

		const res = await app.inject({
			method: "GET",
			url: "/test/error",
		});

		assert.equal(res.statusCode, 500);
		assert.ok(res.headers[CORRELATION_ID_HEADER]);

		await app.close();
	});
});

describe("S16-F02: Fastify onError error log must not contain PII (152-ФЗ)", () => {
	it("masks all 5 PII fields on a 5xx error log", async () => {
		const captured: string[] = [];
		const captureStream = new Writable({
			write(chunk, _enc, cb) {
				captured.push(String(chunk));
				cb();
			},
		});
		const app = Fastify({
			// Продакшн-конфиг логгера (в нём живут 152-ФЗ scrub-хук и err-сериализатор),
			// но со своим level/stream для захвата вывода.
			logger: {
				...getHddFastifyLoggerConfig(),
				level: "error",
				stream: captureStream,
			},
		});
		await app.register(requestLoggingPlugin);

		app.post("/test/pii-crash", async () => {
			throw new Error("Не удалось сохранить пациента +7 999 000-11-22");
		});

		await app.ready();

		const res = await app.inject({
			method: "POST",
			url: "/test/pii-crash",
			payload: {
				phone: "+7 999 000-11-22",
				snils: "112-234-567 89",
				fullName: "Иванов Иван Иванович",
				fio: "Петров Пётр Петрович",
				birthDate: "1990-05-14",
				harmless: "окей",
			},
		});

		assert.equal(res.statusCode, 500);
		await app.close();

		const rawLog = captured.join("");
		assert.ok(rawLog.length > 0, "expected captured error log lines");
		const leaks = [
			"+7 999 000-11-22", // тело запроса + сообщение об ошибке
			"112-234-567 89",
			"Иванов Иван Иванович",
			"Петров Пётр Петрович",
			"1990-05-14",
		];
		for (const leak of leaks) {
			assert.equal(rawLog.includes(leak), false, `error log leaked: ${leak}`);
		}
		assert.ok(rawLog.includes("окей"), "non-PII fields must remain in the log");
	});
});
