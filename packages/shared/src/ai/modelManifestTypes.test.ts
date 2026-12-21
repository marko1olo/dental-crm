import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	DEFAULT_STT_PACKAGES_2026,
	PENDING_RELEASE_SHA256,
	SttPackageManifestEntrySchema,
	isPendingReleaseSha256,
} from "./modelManifestTypes.js";

describe("modelManifestTypes — STT SHA-256 release honesty contract", () => {
	it("defines PENDING_RELEASE_SHA256 as 64 zeroes and rejects non-placeholder hashes", () => {
		assert.equal(PENDING_RELEASE_SHA256.length, 64);
		assert.match(PENDING_RELEASE_SHA256, /^0{64}$/);
		assert.equal(isPendingReleaseSha256(PENDING_RELEASE_SHA256), true);
		assert.equal(isPendingReleaseSha256(`  ${PENDING_RELEASE_SHA256}  `), true);
		assert.equal(isPendingReleaseSha256("a".repeat(64)), false);
		assert.equal(isPendingReleaseSha256("0".repeat(63)), false);
		assert.equal(isPendingReleaseSha256("0".repeat(65)), false);
		assert.equal(isPendingReleaseSha256(""), false);
	});

	it("marks every entry in DEFAULT_STT_PACKAGES_2026 with PENDING_RELEASE_SHA256 and satisfies schema", () => {
		assert.ok(DEFAULT_STT_PACKAGES_2026.length >= 6);
		for (const pkg of DEFAULT_STT_PACKAGES_2026) {
			const parsed = SttPackageManifestEntrySchema.safeParse(pkg);
			assert.equal(parsed.success, true, `Invalid STT package entry: ${pkg.id}`);
			assert.equal(pkg.sha256, PENDING_RELEASE_SHA256, `Synthetic hash left in ${pkg.id}`);
			assert.equal(isPendingReleaseSha256(pkg.sha256), true, `Expected pending marker for ${pkg.id}`);
		}
	});
});
