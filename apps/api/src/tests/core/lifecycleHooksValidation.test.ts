import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import {
	publicValidationErrorMessage,
	registerLifecycleHooks,
} from "../../serverModules/lifecycleHooks.js";

describe("lifecycleHooks Zod ValidationError -> sanitized fieldErrors (152-ФЗ)", () => {
	let app: FastifyInstance;

	before(async () => {
		process.env.AUTH_TOKEN_SECRET ??= "uk1-lifecycle-hooks-test-secret";
		app = Fastify({ logger: false });
		registerLifecycleHooks(app);

		const patientSchema = z.object({
			patient: z.object({
				phone: z.string().min(10, "Укажите телефон пациента"),
				role: z.enum(["patient", "representative"]),
			}),
			amountKopecks: z.number().int().positive("Сумма должна быть положительной"),
		});

		app.post("/probe/validate-patient", async (request) => {
			patientSchema.parse(request.body);
			return { ok: true };
		});

		await app.ready();
	});

	after(async () => {
		await app.close();
	});

	test("returns 400 ValidationError with sanitized fieldErrors/issues and zero raw PII leak", async () => {
		const rawPii = "Смирнова Анна Петровна +79165554433";
		const res = await app.inject({
			method: "POST",
			url: "/probe/validate-patient",
			payload: {
				patient: {
					phone: "123",
					role: rawPii,
				},
				amountKopecks: -100,
			},
		});

		assert.equal(res.statusCode, 400);
		assert.equal(res.body.includes("Смирнова"), false, "Must never echo raw enum PII");
		assert.equal(res.body.includes("79165554433"), false, "Must never echo raw phone PII");
		assert.equal(res.body.includes("received"), false, "Must never include Zod received suffix");

		const json = JSON.parse(res.body) as {
			error: string;
			message: string;
			fieldErrors: Record<string, string>;
			issues: Array<{ path: string; code: string; message: string }>;
		};

		assert.equal(json.error, "ValidationError");
		assert.equal(json.message, publicValidationErrorMessage);
		assert.equal(json.fieldErrors["patient.phone"], "Укажите телефон пациента");
		assert.equal(json.fieldErrors["amountKopecks"], "Сумма должна быть положительной");
		assert.ok(json.fieldErrors["patient.role"] && json.fieldErrors["patient.role"].length > 0);
		assert.equal(json.issues.length, 3);
	});
});
