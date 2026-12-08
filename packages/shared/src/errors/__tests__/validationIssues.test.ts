import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import {
	isZodErrorLike,
	sanitizeZodIssuesToFieldErrors,
} from "../validationIssues.js";

describe("sanitizeZodIssuesToFieldErrors (152-ФЗ Safe Validation Bridge)", () => {
	it("extracts nested path, code, and message from real ZodError while preserving Russian messages", () => {
		const schema = z.object({
			patient: z.object({
				phone: z.string().min(10, "Укажите корректный телефон пациента"),
				birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Некорректная дата рождения"),
			}),
			items: z.array(
				z.object({
					priceKopecks: z.number().int().positive("Стоимость должна быть больше нуля"),
				}),
			),
		});

		const parsed = schema.safeParse({
			patient: {
				phone: "123",
				birthDate: "invalid-dob",
			},
			items: [{ priceKopecks: -500 }],
		});

		assert.equal(parsed.success, false);
		assert.equal(isZodErrorLike(parsed.error), true);

		const sanitized = sanitizeZodIssuesToFieldErrors(parsed.error);
		assert.equal(sanitized.fieldErrors["patient.phone"], "Укажите корректный телефон пациента");
		assert.equal(sanitized.fieldErrors["patient.birthDate"], "Некорректная дата рождения");
		assert.equal(sanitized.fieldErrors["items.0.priceKopecks"], "Стоимость должна быть больше нуля");
		assert.equal(sanitized.issues.length, 3);
		assert.deepEqual(sanitized.issues[0], {
			path: "patient.phone",
			code: "too_small",
			message: "Укажите корректный телефон пациента",
		});
	});

	it("strips raw PII/received values from default Zod enum/type errors (152-ФЗ)", () => {
		const secretFio = "Иванов Иван Иванович +79991234567 СНИЛС 112-233-445 95";
		const schema = z.object({
			role: z.enum(["doctor", "registrar"]),
			age: z.number(),
		});

		const parsed = schema.safeParse({
			role: secretFio,
			age: "Паспорт 4510 123456",
		});

		assert.equal(parsed.success, false);
		const sanitized = sanitizeZodIssuesToFieldErrors(parsed.error);
		const serialized = JSON.stringify(sanitized);

		assert.equal(serialized.includes("Иванов"), false, "Must never leak raw enum input");
		assert.equal(serialized.includes("79991234567"), false, "Must never leak phone PII");
		assert.equal(serialized.includes("112-233-445"), false, "Must never leak SNILS PII");
		assert.equal(serialized.includes("received"), false, "Must never leak received clause");
		assert.ok(sanitized.fieldErrors.role.length > 0);
		assert.ok(sanitized.fieldErrors.age.length > 0);
	});

	it("blocks prototype pollution paths, handles root errors, and safely ignores malformed inputs", () => {
		const rootSchema = z.string().min(3, "Минимум 3 символа");
		const rootParsed = rootSchema.safeParse("а");
		assert.equal(rootParsed.success, false);
		const rootSanitized = sanitizeZodIssuesToFieldErrors(rootParsed.error);
		assert.equal(rootSanitized.fieldErrors._root, "Минимум 3 символа");

		const malicious = {
			name: "ZodError",
			issues: [
				{
					path: ["__proto__", "polluted"],
					code: "custom",
					message: "TypeError: C:\\secret\\path\\db.ts leaked",
					received: "SECRET_TOKEN",
				},
			],
		};
		const safeMalicious = sanitizeZodIssuesToFieldErrors(malicious);
		assert.equal(safeMalicious.issues[0]?.path, "polluted");
		assert.equal(safeMalicious.issues[0]?.message.includes("C:\\secret"), false);
		assert.equal(JSON.stringify(safeMalicious).includes("SECRET_TOKEN"), false);
		assert.deepEqual(sanitizeZodIssuesToFieldErrors(null), { fieldErrors: {}, issues: [] });
	});
});
