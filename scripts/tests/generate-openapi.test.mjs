#!/usr/bin/env node
/**
 * scripts/tests/generate-openapi.test.mjs — Юнит-тесты конвертеров Zod → JSON Schema
 * в scripts/generate-openapi.mjs (домен S01: API-маршруты и OpenAPI-контур).
 *
 * Воспроизводит находку S01-F-02 (красный → зелёный):
 *  - cleanInternalSchemaFlags в HEAD до фикса превращал КАЖДУЮ строку схемы
 *    ("type": "string", значения enum, элементы required) в {} — 2603 деградировавших
 *    узла в openapi.generated.json, валидатор при этом рапортовал «0 warnings».
 *  - zodRuntimeToJsonSchema молча возвращал {} для ZodTuple/ZodBigInt/ZodUnknown и
 *    прочих необработанных typeName — тихая деградация вместо fail-loud.
 *
 * Запуск: node --test scripts/tests/generate-openapi.test.mjs
 */

import assert from "node:assert/strict";
import test from "node:test";
import {
	cleanInternalSchemaFlags,
	zodRuntimeDegradations,
	zodRuntimeToJsonSchema,
} from "../generate-openapi.mjs";

/** Минимальный стаб Zod-схемы: как в рантайме zod@3 (_def.typeName). */
function fakeZod(typeName, def = {}) {
	return { _def: { typeName, ...def } };
}

test("cleanInternalSchemaFlags сохраняет строковые листья схемы (регресс S01-F-02)", () => {
	const schema = {
		type: "object",
		properties: {
			noteKind: { type: "string", enum: ["debit_note", "credit_note"] },
			cashBoxId: { type: "string" },
		},
		required: ["noteKind", "cashBoxId"],
		additionalProperties: false,
	};
	const cleaned = cleanInternalSchemaFlags(schema);
	assert.deepEqual(cleaned, schema, "валидная схема обязана пройти очистку без потерь");
});

test("cleanInternalSchemaFlags срезает только x-optional и не трогает примитивы в массивах", () => {
	const cleaned = cleanInternalSchemaFlags({
		type: ["string", "null"],
		enum: ["a", "b"],
		required: ["x"],
		nested: [{ type: "string", "x-optional": true }, "primitive"],
	});
	assert.deepEqual(cleaned, {
		type: ["string", "null"],
		enum: ["a", "b"],
		required: ["x"],
		nested: [{ type: "string" }, "primitive"],
	});
});

test("cleanInternalSchemaFlags пропускает примитивы на входе как есть", () => {
	assert.equal(cleanInternalSchemaFlags("string"), "string");
	assert.equal(cleanInternalSchemaFlags(42), 42);
	assert.equal(cleanInternalSchemaFlags(null), null);
});

test("zodRuntimeToJsonSchema покрывает ранее деградировавшие typeName без {} (S01-F-02)", () => {
	zodRuntimeDegradations.length = 0;
	try {
		assert.deepEqual(zodRuntimeToJsonSchema(fakeZod("ZodBigInt")), { type: "integer" });
		assert.deepEqual(zodRuntimeToJsonSchema(fakeZod("ZodUnknown")), {});
		assert.deepEqual(zodRuntimeToJsonSchema(fakeZod("ZodAny")), {});
		assert.deepEqual(
			zodRuntimeToJsonSchema(fakeZod("ZodTuple", { items: [fakeZod("ZodString"), fakeZod("ZodNumber")] })),
			{ type: "array", prefixItems: [{ type: "string" }, { type: "number" }] },
		);
		assert.deepEqual(
			zodRuntimeToJsonSchema(fakeZod("ZodSet", { valueType: fakeZod("ZodString") })),
			{ type: "array", items: { type: "string" }, uniqueItems: true },
		);
		assert.deepEqual(
			zodRuntimeToJsonSchema(fakeZod("ZodLazy", { getter: () => fakeZod("ZodString") })),
			{ type: "string" },
		);
		assert.deepEqual(zodRuntimeToJsonSchema(fakeZod("ZodReadonly", { innerType: fakeZod("ZodBoolean") })), {
			type: "boolean",
		});
		assert.deepEqual(
			zodRuntimeToJsonSchema(fakeZod("ZodIntersection", { left: fakeZod("ZodString"), right: fakeZod("ZodNumber") })),
			{ allOf: [{ type: "string" }, { type: "number" }] },
		);
		assert.equal(zodRuntimeDegradations.length, 0, "ни один покрытый тип не должен попадать в леджер деградаций");
	} finally {
		zodRuntimeDegradations.length = 0;
	}
});

test("zodRuntimeToJsonSchema регистрирует необработанный typeName в леджер деградаций (fail-loud)", () => {
	zodRuntimeDegradations.length = 0;
	try {
		const degraded = zodRuntimeToJsonSchema(fakeZod("ZodSomewhereUnimplemented"), 0, "probe.schema");
		assert.deepEqual(degraded, {});
		assert.equal(zodRuntimeDegradations.length, 1);
		assert.match(zodRuntimeDegradations[0], /probe\.schema: unhandled typeName=ZodSomewhereUnimplemented/);
	} finally {
		zodRuntimeDegradations.length = 0;
	}
});

test("zodRuntimeToJsonSchema фиксирует guard miss (глубина > 12) в леджер", () => {
	zodRuntimeDegradations.length = 0;
	try {
		zodRuntimeToJsonSchema(fakeZod("ZodString"), 13, "deep.schema");
		assert.equal(zodRuntimeDegradations.length, 1);
		assert.match(zodRuntimeDegradations[0], /deep\.schema: guard miss .*depth=13/);
	} finally {
		zodRuntimeDegradations.length = 0;
	}
});

test("zodRuntimeToJsonSchema разворачивает ZodObject: свойства, required, strict", () => {
	zodRuntimeDegradations.length = 0;
	try {
		const shape = {
			name: fakeZod("ZodString"),
			age: { ...fakeZod("ZodNumber"), optional: undefined, _def: { typeName: "ZodOptional", innerType: fakeZod("ZodNumber") } },
		};
		const out = zodRuntimeToJsonSchema(fakeZod("ZodObject", { shape, unknownKeys: "strict" }));
		assert.equal(out.type, "object");
		assert.equal(out.properties.name.type, "string");
		assert.equal(out.properties.age["x-optional"], undefined, "x-optional вычищается из итоговой схемы");
		assert.deepEqual(out.required, ["name"], "опциональное поле не попадает в required");
		assert.equal(out.additionalProperties, false);
		assert.equal(zodRuntimeDegradations.length, 0);
	} finally {
		zodRuntimeDegradations.length = 0;
	}
});
