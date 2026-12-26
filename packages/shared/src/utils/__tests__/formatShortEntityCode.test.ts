import assert from "node:assert/strict";
import test from "node:test";
import { formatShortEntityCode, generateSecureUuid, generateUuidV7 } from "../idGenerators.js";

test("formatShortEntityCode: distinguishes UUIDv7 IDs sharing the 48-bit timestamp prefix", () => {
	const id1 = "01a00000-0000-7000-8000-000000000001";
	const id2 = "01a00000-0000-7000-8000-000000000002";

	assert.equal(formatShortEntityCode(id1, 8), "00000001");
	assert.equal(formatShortEntityCode(id2, 8), "00000002");
	assert.notEqual(formatShortEntityCode(id1, 8), formatShortEntityCode(id2, 8));

	assert.equal(formatShortEntityCode(id1, 6), "000001");
	assert.equal(formatShortEntityCode(id2, 6), "000002");
	assert.notEqual(formatShortEntityCode(id1, 6), formatShortEntityCode(id2, 6));

	assert.equal(formatShortEntityCode(id1, 4), "0001");
	assert.equal(formatShortEntityCode(id2, 4), "0002");
	assert.notEqual(formatShortEntityCode(id1, 4), formatShortEntityCode(id2, 4));
});

test("formatShortEntityCode: distinguishes UUIDv7 generated in the same millisecond", () => {
	const fixedTs = 1798274000000;
	const codes8 = new Set<string>();
	const codes6 = new Set<string>();
	for (let i = 0; i < 50; i++) {
		const id = generateUuidV7(fixedTs);
		codes8.add(formatShortEntityCode(id, 8));
		codes6.add(formatShortEntityCode(id, 6));
	}
	assert.equal(codes8.size, 50);
	assert.equal(codes6.size, 50);
});

test("formatShortEntityCode: returns empty string for empty, null, undefined, or whitespace", () => {
	assert.equal(formatShortEntityCode(""), "");
	assert.equal(formatShortEntityCode("   \t\n  "), "");
	assert.equal(formatShortEntityCode(null), "");
	assert.equal(formatShortEntityCode(undefined), "");
});

test("formatShortEntityCode: handles non-UUID and short IDs deterministically without losing identity", () => {
	assert.equal(formatShortEntityCode("ABC-12", 8), "ABC-12");
	assert.equal(formatShortEntityCode("abc-12", 8), "ABC-12");
	assert.equal(formatShortEntityCode("doc-pep-0000-0000-000000000003", 8), "00000003");
	assert.equal(formatShortEntityCode("abc-12", 4), "C-12");
	assert.equal(formatShortEntityCode("  xy  ", 8), "XY");
});

test("formatShortEntityCode: strips dashes on UUIDs, uppercases, and defaults length to 8", () => {
	const sampleUuid = "01a00000-1111-7222-8333-4444aabbccdd";
	assert.equal(formatShortEntityCode(sampleUuid), "AABBCCDD");
	assert.equal(formatShortEntityCode(`  ${sampleUuid.toUpperCase()}  `, 6), "BBCCDD");
	assert.equal(formatShortEntityCode(sampleUuid, 12), "4444AABBCCDD");
	assert.equal(formatShortEntityCode(sampleUuid, 0).length, 1);

	const v4 = generateSecureUuid();
	assert.equal(formatShortEntityCode(v4), v4.replace(/-/g, "").slice(-8).toUpperCase());
	assert.equal(formatShortEntityCode(v4, Number.NaN), v4.replace(/-/g, "").slice(-8).toUpperCase());
});

test("formatShortEntityCode: handles dash-only non-UUID safely without crashing", () => {
	assert.equal(formatShortEntityCode("---", 8), "---");
});
