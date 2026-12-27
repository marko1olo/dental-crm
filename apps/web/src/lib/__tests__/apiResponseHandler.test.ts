import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import {
	applyApiFieldErrors,
	extractApiFieldErrors,
	formatScopedOperationError,
	handleApiResponse,
	HttpResponseError,
	parseJsonResponse,
	readJsonPayloadStrict,
	safeParseApiFieldErrors,
} from "../apiResponseHandler.js";
import {
	headersInitToRecord,
	stripForbiddenAdminSecret,
} from "../denteRequestHeaders.js";
import { headersInitToRecord as emrHeadersInitToRecord } from "../../services/emrApi.js";

describe("apiResponseHandler ValidationError & fieldErrors bridge", () => {
	it("extracts fieldErrors and issues from 400 ValidationError responses into HttpResponseError", async () => {
		const response = new Response(
			JSON.stringify({
				error: "ValidationError",
				message: "Форма отправлена с неверными или неполными полями.",
				fieldErrors: {
					"patient.phone": "Укажите корректный телефон",
					amountKopecks: "Сумма должна быть больше нуля",
				},
				issues: [
					{
						path: "patient.phone",
						code: "too_small",
						message: "Укажите корректный телефон",
					},
					{
						path: "amountKopecks",
						code: "too_small",
						message: "Сумма должна быть больше нуля",
					},
				],
			}),
			{
				status: 400,
				headers: { "Content-Type": "application/json" },
			},
		);

		let caught: unknown = null;
		try {
			await parseJsonResponse(response, z.object({ ok: z.boolean() }), "Не удалось сохранить");
		} catch (err: unknown) {
			caught = err;
		}

		assert.ok(caught instanceof HttpResponseError);
		assert.equal(caught.status, 400);
		assert.equal(caught.message, "Форма отправлена с неверными или неполными полями.");
		assert.deepEqual(extractApiFieldErrors(caught), {
			"patient.phone": "Укажите корректный телефон",
			amountKopecks: "Сумма должна быть больше нуля",
		});

		let applied: Record<string, string> = {};
		const didApply = applyApiFieldErrors(caught, (next) => {
			applied = next;
		});
		assert.equal(didApply, true);
		assert.equal(applied["patient.phone"], "Укажите корректный телефон");
	});

	it("falls back to issues array when fieldErrors map is absent and ignores prototype keys", async () => {
		const res = new Response(
			JSON.stringify({
				data: {
					issues: [
						{ path: "email", code: "invalid_string", message: "Некорректная почта" },
						{ path: "__proto__", code: "custom", message: "Игнорировать" },
					],
				},
			}),
			{ status: 422, headers: { "Content-Type": "application/json" } },
		);

		let caught: unknown = null;
		try {
			await handleApiResponse(res, "Ошибка проверки", z.object({}).passthrough());
		} catch (err: unknown) {
			caught = err;
		}

		assert.ok(caught instanceof HttpResponseError);
		assert.deepEqual(extractApiFieldErrors(caught), {
			email: "Некорректная почта",
		});
		assert.deepEqual(safeParseApiFieldErrors(null), {});
		assert.equal(
			applyApiFieldErrors(new Error("Сетевой сбой"), () => {
				throw new Error("Should not call setter when no fieldErrors");
			}),
			false,
		);
	});
});

describe("denteRequestHeaders & apiResponseHandler SSOT helpers", () => {
	it("converts Headers, tuple arrays, and plain objects without mutating inputs or copying prototype keys", () => {
		const headersObj = new Headers({
			Accept: "application/json",
			"X-Trace-Id": "trace-1",
		});
		const fromHeaders = headersInitToRecord(headersObj);
		assert.deepEqual(fromHeaders, {
			accept: "application/json",
			"x-trace-id": "trace-1",
		});
		fromHeaders["x-extra"] = "mutated";
		assert.equal(headersObj.get("x-extra"), null);

		const tuples: [string, string][] = [
			["X-Custom", "value"],
			["__proto__", "polluted"],
			["constructor", "bad"],
		];
		const fromTuples = headersInitToRecord(tuples);
		assert.deepEqual(fromTuples, { "X-Custom": "value" });
		assert.equal(Object.prototype.hasOwnProperty.call(fromTuples, "__proto__"), false);
		assert.equal(tuples.length, 3);

		const plain: Record<string, string> = { Accept: "text/csv", "X-Env": "clinic" };
		const fromPlain = headersInitToRecord(plain);
		assert.deepEqual(fromPlain, plain);
		fromPlain["X-Env"] = "other";
		assert.equal(plain["X-Env"], "clinic");

		assert.deepEqual(headersInitToRecord(undefined), {});
		assert.equal(emrHeadersInitToRecord, headersInitToRecord);
		assert.deepEqual(emrHeadersInitToRecord([["X-Reexport", "ok"]]), { "X-Reexport": "ok" });
	});

	it("strips x-dente-admin-secret case-insensitively across every HeadersInit form without mutating source", () => {
		const h = new Headers({
			"X-Dente-Admin-Secret": "top-secret",
			Accept: "application/json",
		});
		const strippedHeaders = stripForbiddenAdminSecret(h);
		assert.deepEqual(strippedHeaders, { accept: "application/json" });
		assert.equal(h.get("X-Dente-Admin-Secret"), "top-secret");

		const tupleList: [string, string][] = [
			["x-dente-admin-secret", "lower-secret"],
			["X-DENTE-ADMIN-SECRET", "upper-secret"],
			["X-Dente-Admin-Secret", "mixed-secret"],
			["Idempotency-Key", "01950000-0000-7000-8000-000000000001"],
		];
		const strippedTuples = stripForbiddenAdminSecret(tupleList);
		assert.deepEqual(strippedTuples, {
			"Idempotency-Key": "01950000-0000-7000-8000-000000000001",
		});
		assert.equal(tupleList.length, 4);

		const plainSource: Record<string, string> = {
			"X-Dente-Admin-Secret": "mixed-secret",
			"x-dente-admin-secret": "lower-secret",
			Accept: "application/json",
		};
		const strippedPlain = stripForbiddenAdminSecret(plainSource);
		assert.deepEqual(strippedPlain, { Accept: "application/json" });
		assert.equal(plainSource["X-Dente-Admin-Secret"], "mixed-secret");
		assert.equal(plainSource["x-dente-admin-secret"], "lower-secret");
	});

	it("parses valid JSON and empty 204 bodies while rejecting malformed JSON and HTML 502 responses", async () => {
		const okRes = new Response(JSON.stringify({ ok: true, count: 3 }), {
			status: 200,
			headers: { "Content-Type": "application/json" },
		});
		assert.deepEqual(await readJsonPayloadStrict(okRes, "Не удалось загрузить"), {
			ok: true,
			count: 3,
		});

		const emptyRes = new Response(null, { status: 204 });
		assert.equal(await readJsonPayloadStrict(emptyRes, "Пустой ответ"), null);

		const empty200Res = new Response("   ", { status: 200 });
		assert.equal(await readJsonPayloadStrict(empty200Res, "Пустой 200"), null);

		const brokenJsonRes = new Response('{"ok":', {
			status: 200,
			headers: { "Content-Type": "application/json" },
		});
		await assert.rejects(
			() => readJsonPayloadStrict(brokenJsonRes, "Не удалось загрузить снимки"),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 200 &&
				err.message.includes("Не удалось загрузить снимки: некорректный JSON-ответ сервера"),
		);

		const html200Res = new Response("<!doctype html><html><body>SPA</body></html>", {
			status: 200,
			headers: { "Content-Type": "text/html" },
		});
		await assert.rejects(
			() => readJsonPayloadStrict(html200Res, "Не удалось загрузить карту"),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 200 &&
				err.message.includes("некорректный JSON-ответ сервера"),
		);

		const html502Res = new Response("<html><body>502 Bad Gateway</body></html>", {
			status: 502,
			headers: { "Content-Type": "text/html" },
		});
		await assert.rejects(
			() => readJsonPayloadStrict(html502Res, "Сервер недоступен"),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 502 &&
				err.message.includes("Сервер недоступен"),
		);

		const conflict409Res = new Response(JSON.stringify({ message: "Слот занят" }), {
			status: 409,
			headers: { "Content-Type": "application/json" },
		});
		await assert.rejects(
			() => readJsonPayloadStrict(conflict409Res, "Ошибка записи"),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 409 &&
				err.message === "Слот занят",
		);
	});

	it("formats scoped operation errors without leaking technical tokens and preserves domain copy", () => {
		assert.equal(
			formatScopedOperationError(409, { message: "Карта уже закрыта врачом." }, "Ошибка"),
			"Карта уже закрыта врачом.",
		);
		for (const leaky of [
			"SQLSTATE 42501 permission denied",
			"Invalid UUID syntax",
			"ECONNREFUSED 127.0.0.1:5432",
			"InternalServerError at db.ts",
			"Missing staff token",
			"HTTP 500 boom",
			"Unexpected JSON token",
		]) {
			assert.equal(
				formatScopedOperationError(
					404,
					{ message: leaky },
					"Ошибка загрузки",
					{ defaults: { notFound: "Пациент не найден." } },
				),
				"Пациент не найден.",
			);
		}
		assert.equal(
			formatScopedOperationError(
				403,
				null,
				"Ошибка",
				{ overrides: { 403: "Доступ только для старшего администратора." } },
			),
			"Доступ только для старшего администратора.",
		);
		assert.equal(
			formatScopedOperationError(
				429,
				null,
				"Ошибка",
				{ defaults: { rateLimited: "Достигнут лимит запросов. Повторите попытку позже." } },
			),
			"Достигнут лимит запросов. Повторите попытку позже.",
		);
		assert.equal(
			formatScopedOperationError(
				401,
				null,
				"Ошибка",
				{ defaults: { unauthorized: "Сессия завершена. Войдите в систему снова." } },
			),
			"Сессия завершена. Войдите в систему снова.",
		);
		assert.equal(
			formatScopedOperationError(503, null, "Не удалось сохранить карту"),
			"Не удалось сохранить карту. Данные не изменились — повторите попытку позже.",
		);
	});
});
