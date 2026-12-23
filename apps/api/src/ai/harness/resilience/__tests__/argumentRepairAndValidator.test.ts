import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import {
	classifyToolError,
	damerauLevenshteinDistance,
	findDidYouMeanTools,
	redactPreviewPii,
	repairJsonString,
	validateAndFormatToolCall,
} from "../argumentRepairAndValidator.js";

describe("repairJsonString", () => {
	it("passes valid JSON untouched with wasRepaired=false", () => {
		const res = repairJsonString('{"patientId":"p-1","toothNumber":36}');
		assert.equal(res.error, undefined);
		assert.equal(res.wasRepaired, false);
		assert.deepEqual(res.repairs, []);
		assert.deepEqual(res.parsed, { patientId: "p-1", toothNumber: 36 });
	});

	it("repairs markdown code fence with json label", () => {
		const res = repairJsonString('```json\n{"patientId": "p-42", "note": "кариес"}\n```');
		assert.equal(res.error, undefined);
		assert.equal(res.wasRepaired, true);
		assert.ok(res.repairs.includes("stripped_markdown_fence"));
		assert.deepEqual(res.parsed, { patientId: "p-42", note: "кариес" });
	});

	it("repairs trailing commas in objects and arrays", () => {
		const res = repairJsonString('{"teeth":[16, 26,], "ok": true,}');
		assert.equal(res.error, undefined);
		assert.equal(res.wasRepaired, true);
		assert.ok(res.repairs.includes("removed_trailing_comma"));
		assert.deepEqual(res.parsed, { teeth: [16, 26], ok: true });
	});

	it("repairs single quotes while preserving apostrophe inside single-quoted string", () => {
		const res = repairJsonString("{'name': 'O'Brien', 'city': 'Москва'}");
		assert.equal(res.error, undefined);
		assert.equal(res.wasRepaired, true);
		assert.ok(res.repairs.includes("normalized_quotes"));
		assert.deepEqual(res.parsed, { name: "O'Brien", city: "Москва" });
	});

	it("quotes unquoted object keys", () => {
		const res = repairJsonString('{toothNumber: 46, state: "caries"}');
		assert.equal(res.error, undefined);
		assert.equal(res.wasRepaired, true);
		assert.ok(res.repairs.includes("quoted_object_key"));
		assert.deepEqual(res.parsed, { toothNumber: 46, state: "caries" });
	});

	it("normalizes Python True, False, None and JS undefined outside strings", () => {
		const res = repairJsonString('{"active": True, "archived": False, "note": None, "extra": undefined}');
		assert.equal(res.error, undefined);
		assert.equal(res.wasRepaired, true);
		assert.ok(res.repairs.includes("normalized_python_literal"));
		assert.deepEqual(res.parsed, { active: true, archived: false, note: null, extra: null });
	});

	it("closes truncated brackets when ending after a completed string value", () => {
		const res = repairJsonString('{"note": "осмотр", "tags": ["срочно"');
		assert.equal(res.error, undefined);
		assert.equal(res.wasRepaired, true);
		assert.ok(res.repairs.includes("closed_truncated_brackets"));
		assert.deepEqual(res.parsed, { note: "осмотр", tags: ["срочно"] });
	});

	it("escapes unescaped inner quotes inside string values", () => {
		const res = repairJsonString('{"note": "пациент сказал "больно" при накусывании"}');
		assert.equal(res.error, undefined);
		assert.equal(res.wasRepaired, true);
		assert.ok(res.repairs.includes("escaped_inner_quote"));
		assert.deepEqual(res.parsed, { note: 'пациент сказал "больно" при накусывании' });
	});

	it("escapes raw newlines and tabs inside string values", () => {
		const res = repairJsonString('{"note": "строка 1\nстрока 2\tок"}');
		assert.equal(res.error, undefined);
		assert.equal(res.wasRepaired, true);
		assert.ok(res.repairs.includes("escaped_control_chars"));
		assert.deepEqual(res.parsed, { note: "строка 1\nстрока 2\tок" });
	});

	it("strips line and block comments outside strings and leading/trailing chatter", () => {
		const res = repairJsonString('Вот аргументы:\n{\n// коммент\n"a": 1 /* блок */, "b": 2}\nГотово.');
		assert.equal(res.error, undefined);
		assert.equal(res.wasRepaired, true);
		assert.ok(res.repairs.includes("stripped_leading_text"));
		assert.ok(res.repairs.includes("stripped_trailing_text"));
		assert.ok(res.repairs.includes("removed_comment"));
		assert.deepEqual(res.parsed, { a: 1, b: 2 });
	});

	it("MINE-1: never corrupts URLs, single quotes, or Python words inside strings", () => {
		const raw = '{"url": "https://clinic.example.ru/study//1", "quote": "он сказал \'ок\'", "text": "True False None"}';
		const res = repairJsonString(raw);
		assert.equal(res.error, undefined);
		assert.deepEqual(res.parsed, {
			url: "https://clinic.example.ru/study//1",
			quote: "он сказал 'ок'",
			text: "True False None",
		});
	});

	it("MINE-1: rejects truncated numeric money field instead of fabricating closing brace", () => {
		const truncatedMoney = repairJsonString('{"invoiceId": "inv-1", "amountKopecks": 1500');
		assert.ok(truncatedMoney.error);
		assert.equal("parsed" in truncatedMoney, false);

		const truncatedWithSpace = repairJsonString('{"amountKopecks": 1500   ');
		assert.ok(truncatedWithSpace.error);
		assert.equal("parsed" in truncatedWithSpace, false);

		const truncatedTooth = repairJsonString('{"toothNumber": 3');
		assert.ok(truncatedTooth.error);
		assert.equal("parsed" in truncatedTooth, false);
	});

	it("rejects dangling colon, NaN/Infinity, and garbage without substituting {}", () => {
		const dangling = repairJsonString('{"patientId":');
		assert.ok(dangling.error);
		assert.equal("parsed" in dangling, false);

		const nanRes = repairJsonString('{"totalKopecks": NaN}');
		assert.ok(nanRes.error);
		assert.equal("parsed" in nanRes, false);

		const garbage = repairJsonString("2+2");
		assert.ok(garbage.error);
		assert.equal("parsed" in garbage, false);

		const empty = repairJsonString("   ");
		assert.ok(empty.error);
		assert.equal("parsed" in empty, false);
	});
});

describe("validateAndFormatToolCall & helpers", () => {
	const knownTools = [
		"patient_search",
		"get_patient_emr_and_odontogram",
		"update_tooth_status",
		"get_schedule_overview",
		"crm_discover",
		"crm_call",
	];

	it("returns UNKNOWN_TOOL with top-3 Damerau-Levenshtein suggestions", () => {
		assert.equal(damerauLevenshteinDistance("paitent_search", "patient_search"), 1);
		const suggestions = findDidYouMeanTools("paitent_serch", knownTools, 3);
		assert.equal(suggestions[0], "patient_search");
		assert.ok(suggestions.length <= 3);

		const outcome = validateAndFormatToolCall({
			toolName: "get_patient",
			rawArguments: '{"query":"Иванов"}',
			knownTools,
		});
		assert.equal(outcome.ok, false);
		if (!outcome.ok) {
			assert.equal(outcome.rejection.code, "UNKNOWN_TOOL");
			assert.equal(outcome.rejection.retryable, true);
			assert.ok((outcome.rejection.didYouMean ?? []).length >= 1);
			assert.ok((outcome.rejection.didYouMean ?? []).length <= 3);
		}
	});

	it("rejects JSON arrays and primitives when an object is expected", () => {
		for (const raw of ["[1,2,3]", "42", '"hello"', "null"]) {
			const res = validateAndFormatToolCall({
				toolName: "patient_search",
				rawArguments: raw,
				knownTools,
			});
			assert.equal(res.ok, false);
			if (!res.ok) {
				assert.equal(res.rejection.code, "MALFORMED_TOOL_ARGUMENTS");
				assert.equal(res.rejection.retryable, true);
			}
		}
	});

	it("caps Zod .strict() validation issues to 5 and attaches crm_call actionSignature", () => {
		const strictSchema = z
			.object({
				domain: z.literal("billing"),
				action: z.literal("create_invoice"),
				patientId: z.string().min(5),
				amountKopecks: z.number().int().positive(),
				currency: z.enum(["RUB"]),
				visitId: z.string().min(5),
				comment: z.string().min(2),
			})
			.strict();

		const outcome = validateAndFormatToolCall({
			toolName: "crm_call",
			rawArguments: JSON.stringify({
				domain: "billing",
				action: "create_invoice",
				patientId: "1",
				amountKopecks: -5,
				currency: "USD",
				visitId: "x",
				comment: "",
				extraField: true,
			}),
			knownTools,
			schema: strictSchema,
			crmActionSignatures: {
				"billing.create_invoice": "crm_call({ domain:'billing', action:'create_invoice', patientId:string, amountKopecks:int>0 })",
			},
		});

		assert.equal(outcome.ok, false);
		if (!outcome.ok) {
			assert.equal(outcome.rejection.code, "INVALID_TOOL_ARGS");
			assert.equal(outcome.rejection.issues?.length, 5);
			assert.ok(outcome.rejection.actionSignature?.includes("domain:'billing', action:'create_invoice'"));
			assert.ok(outcome.rejection.retryHint.includes("domain:'billing', action:'create_invoice'"));
			const currencyIssue = outcome.rejection.issues?.find((i) => i.field === "currency");
			assert.deepEqual(currencyIssue?.allowedValues, ["RUB"]);
		}
	});

	it("redacts phones, email, SNILS, passport and stack traces in rawPreview", () => {
		const dirty =
			"Пациент +7 999 123-45-67 test@clinic.ru СНИЛС 123-456-789 00 паспорт 4512 123456\n    at foo (bar.ts:10:2) " +
			"x".repeat(220);
		const preview = redactPreviewPii(dirty, 160);
		assert.ok(preview.length <= 160);
		assert.equal(preview.includes("999 123-45-67"), false);
		assert.equal(preview.includes("test@clinic.ru"), false);
		assert.equal(preview.includes("123-456-789 00"), false);
		assert.equal(preview.includes("4512 123456"), false);
		assert.equal(preview.includes("at foo"), false);
	});

	it("classifies non-retryable security/budget errors accurately", () => {
		const nonRetryableInputs: Array<string | number> = [
			403,
			"FORBIDDEN_ROLE",
			"DESKTOP_DENIED",
			"TAINT_LOCKED",
			"BUDGET_EXCEEDED",
			"DUPLICATE_MUTATION_BLOCKED",
			"DOOM_LOOP_BREAKER",
			"ABORTED",
			"SKIPPED",
			"HOOK_BLOCKED",
		];
		for (const input of nonRetryableInputs) {
			assert.equal(classifyToolError(input).retryable, false, `expected retryable=false for ${String(input)}`);
		}
		for (const input of ["MALFORMED_TOOL_ARGUMENTS", "INVALID_TOOL_ARGS", "UNKNOWN_TOOL", 409, 422, 503]) {
			assert.equal(classifyToolError(input).retryable, true, `expected retryable=true for ${String(input)}`);
		}
	});

	it("handles jsonrepair exotic cases (JSONP wrapper, string concatenation) while keeping MINE-1 numeric truncation rejected", () => {
		const jsonp = repairJsonString('callback({"toothNumber": 36, "state": "caries"})');
		assert.equal(jsonp.error, undefined);
		assert.deepEqual(jsonp.parsed, { toothNumber: 36, state: "caries" });

		const concat = repairJsonString('{"note": "Зуб 36: " + "глубокий кариес"}');
		assert.equal(concat.error, undefined);
		assert.deepEqual(concat.parsed, { note: "Зуб 36: глубокий кариес" });

		// MINE-1 guard MUST still reject truncated numeric values even with jsonrepair backing
		const mine1Amount = repairJsonString('{"amountKopecks": 150');
		assert.ok(mine1Amount.error && mine1Amount.error.length > 0);
		assert.equal(mine1Amount.parsed, undefined);

		// Structured rejection exposes errorCode, invalidFields, and hint alongside code/retryHint
		const badArgs = validateAndFormatToolCall({
			toolName: "update_tooth_status",
			rawArguments: '{"amountKopecks": 150',
		});
		assert.equal(badArgs.ok, false);
		if (!badArgs.ok) {
			assert.equal(badArgs.rejection.errorCode, "MALFORMED_TOOL_ARGUMENTS");
			assert.deepEqual(badArgs.rejection.invalidFields, ["arguments"]);
			assert.ok(typeof badArgs.rejection.hint === "string" && badArgs.rejection.hint.length > 0);
		}
	});
});
