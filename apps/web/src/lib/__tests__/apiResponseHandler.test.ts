import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import {
	applyApiFieldErrors,
	extractApiFieldErrors,
	handleApiResponse,
	HttpResponseError,
	parseJsonResponse,
	safeParseApiFieldErrors,
} from "../apiResponseHandler.js";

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
