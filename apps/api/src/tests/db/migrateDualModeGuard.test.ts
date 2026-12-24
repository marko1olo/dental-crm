import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	ARCHIVE_CATCHUP_MIN_NUM,
	assertExistingDbCanRollForward,
} from "../../db/migrate.js";

// ROT-025 (audit 2026-12-15): a pre-squash ledger stopped below 0204 without
// the canonical baseline must fail fast instead of being silently marked as
// baseline-synced (which lost every table created only by 0205-0314).
describe("assertExistingDbCanRollForward (ROT-025 dual-mode guard)", () => {
	it("rejects ledger heads below the archive catch-up minimum without baseline", () => {
		for (const head of [0, 1, 100, ARCHIVE_CATCHUP_MIN_NUM - 1]) {
			assert.throws(
				() => assertExistingDbCanRollForward(head, false),
				/0204/,
				`head=${head} must fail fast`,
			);
		}
	});

	it("allows ledger heads at or above the archive catch-up minimum", () => {
		assert.strictEqual(ARCHIVE_CATCHUP_MIN_NUM, 204);
		assert.strictEqual(assertExistingDbCanRollForward(ARCHIVE_CATCHUP_MIN_NUM, false), undefined);
		assert.strictEqual(assertExistingDbCanRollForward(308, false), undefined);
		assert.strictEqual(assertExistingDbCanRollForward(346, false), undefined);
		assert.throws(
			() => assertExistingDbCanRollForward(ARCHIVE_CATCHUP_MIN_NUM - 1, false),
			/0204/,
		);
	});

	it("allows any head when the canonical baseline is already in the ledger", () => {
		assert.strictEqual(assertExistingDbCanRollForward(0, true), undefined);
		assert.strictEqual(assertExistingDbCanRollForward(42, true), undefined);
		assert.throws(
			() => assertExistingDbCanRollForward(42, false),
			/0204/,
		);
	});
});
