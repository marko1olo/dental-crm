import assert from "node:assert/strict";
import crypto from "node:crypto";
import { describe, test } from "node:test";
import {
	RELEASE_CHANNELS,
	RELEASE_PLATFORMS,
	isReleaseManifestExpired,
	isValidEd25519SignatureEncoding,
	mobileOtaVersionQuerySchema,
	normalizeReleaseChannel,
	parseReleaseChannel,
	signedReleaseManifestSchema,
} from "../../index.js";
import { FLEET_RELEASE_CHANNELS, fleetReleaseChannelSchema } from "../../v3b5/index.js";

function makeEd25519SigBase64(payload = "dente-release-manifest-test"): string {
	const { privateKey } = crypto.generateKeyPairSync("ed25519");
	return crypto.sign(null, Buffer.from(payload, "utf8"), privateKey).toString("base64");
}

function makeValidManifest(overrides: Record<string, unknown> = {}) {
	return {
		version: "2.5.0",
		versionSeq: 250,
		channel: "stable",
		platform: "desktop_win",
		minNativeVersionCode: 100,
		minSchemaVersion: "0360_release_channels",
		artifactUrl: "https://updates.example.test/desktop/DENTE-Setup-2.5.0.exe",
		blockmapUrl: "https://updates.example.test/desktop/DENTE-Setup-2.5.0.exe.blockmap",
		sha256: "a".repeat(64),
		sizeBytes: 123_456_789,
		isDelta: true,
		releaseNotesRu: "Плановое обновление клиента.",
		mandatory: false,
		keyId: "rel-key-2026-01",
		publishedAtIso: "2026-12-27T10:00:00.000Z",
		expiresAtIso: "2027-01-27T10:00:00.000Z",
		signatureEd25519: makeEd25519SigBase64(),
		...overrides,
	};
}

describe("releaseContracts SSOT (RemoteUpdate U1)", () => {
	test("unifies canonical release channels across mobile OTA and v3b5 fleet schemas", () => {
		assert.deepEqual(RELEASE_CHANNELS, ["canary", "early", "stable", "pinned"]);
		assert.deepEqual(FLEET_RELEASE_CHANNELS, RELEASE_CHANNELS);
		assert.deepEqual(fleetReleaseChannelSchema.options, ["canary", "early", "stable", "pinned"]);

		assert.equal(normalizeReleaseChannel("beta"), "early");
		assert.equal(normalizeReleaseChannel("nightly"), "canary");
		assert.equal(normalizeReleaseChannel("stable"), "stable");
		assert.equal(normalizeReleaseChannel("pinned"), "pinned");
		assert.equal(normalizeReleaseChannel("early"), "early");
		assert.equal(normalizeReleaseChannel("canary"), "canary");

		assert.equal(parseReleaseChannel("beta"), "early");
		assert.equal(parseReleaseChannel("nightly"), "canary");
		assert.equal(parseReleaseChannel("alpha"), null);
		assert.equal(parseReleaseChannel("invalid"), null);

		const otaBeta = mobileOtaVersionQuerySchema.safeParse({ platform: "android", channel: "beta" });
		assert.equal(otaBeta.success, true);
		if (otaBeta.success) {
			assert.equal(otaBeta.data.channel, "early");
		}
		const otaNightly = mobileOtaVersionQuerySchema.safeParse({ platform: "web", channel: "nightly" });
		assert.equal(otaNightly.success, true);
		if (otaNightly.success) {
			assert.equal(otaNightly.data.channel, "canary");
		}
		const otaPinned = mobileOtaVersionQuerySchema.safeParse({ platform: "desktop", channel: "pinned" });
		assert.equal(otaPinned.success, true);
		if (otaPinned.success) {
			assert.equal(otaPinned.data.channel, "pinned");
		}
		assert.equal(
			mobileOtaVersionQuerySchema.safeParse({ platform: "web", channel: "rogue" }).success,
			false,
		);
	});

	test("validates signedReleaseManifestSchema positive path across all supported platforms", () => {
		const validSig = makeEd25519SigBase64("platform-loop");
		for (const platform of RELEASE_PLATFORMS) {
			const parsed = signedReleaseManifestSchema.safeParse(
				makeValidManifest({ platform, signatureEd25519: validSig }),
			);
			assert.equal(parsed.success, true, `Expected valid manifest for platform=${platform}`);
		}
	});

	test("rejects .strict() extra fields, bad versionSeq, expired/reversed timestamps, HTTP URLs, credentials, and bad Ed25519 signatures", () => {
		assert.equal(
			signedReleaseManifestSchema.safeParse(makeValidManifest({ extraField: "boom" })).success,
			false,
		);
		assert.equal(
			signedReleaseManifestSchema.safeParse(makeValidManifest({ versionSeq: 0 })).success,
			false,
		);
		assert.equal(
			signedReleaseManifestSchema.safeParse(makeValidManifest({ versionSeq: 1.5 })).success,
			false,
		);
		assert.equal(
			signedReleaseManifestSchema.safeParse(makeValidManifest({ versionSeq: -10 })).success,
			false,
		);
		assert.equal(
			signedReleaseManifestSchema.safeParse(
				makeValidManifest({
					publishedAtIso: "2027-01-10T00:00:00.000Z",
					expiresAtIso: "2027-01-10T00:00:00.000Z",
				}),
			).success,
			false,
		);
		assert.equal(
			signedReleaseManifestSchema.safeParse(
				makeValidManifest({
					publishedAtIso: "2027-01-10T00:00:00.000Z",
					expiresAtIso: "2027-01-09T23:59:59.000Z",
				}),
			).success,
			false,
		);
		assert.equal(
			signedReleaseManifestSchema.safeParse(
				makeValidManifest({ artifactUrl: "http://updates.example.test/app.exe" }),
			).success,
			false,
		);
		assert.equal(
			signedReleaseManifestSchema.safeParse(
				makeValidManifest({ artifactUrl: "https://user:pass@updates.example.test/app.exe" }),
			).success,
			false,
		);
		assert.equal(
			signedReleaseManifestSchema.safeParse(
				makeValidManifest({ blockmapUrl: "http://updates.example.test/app.blockmap" }),
			).success,
			false,
		);
		assert.equal(
			signedReleaseManifestSchema.safeParse(
				makeValidManifest({ sha256: "z".repeat(64) }),
			).success,
			false,
		);
		assert.equal(
			signedReleaseManifestSchema.safeParse(
				makeValidManifest({ channel: "beta" }),
			).success,
			false,
		);
		assert.equal(
			signedReleaseManifestSchema.safeParse(
				makeValidManifest({ signatureEd25519: Buffer.alloc(63, 7).toString("base64") }),
			).success,
			false,
		);
		assert.equal(isValidEd25519SignatureEncoding(Buffer.alloc(64, 5).toString("base64url")), true);
		assert.equal(isValidEd25519SignatureEncoding(Buffer.alloc(65, 5).toString("base64")), false);

		const manifest = makeValidManifest({ expiresAtIso: "2027-01-01T00:00:00.000Z" });
		assert.equal(isReleaseManifestExpired(manifest, Date.parse("2026-12-31T23:59:59.999Z")), false);
		assert.equal(isReleaseManifestExpired(manifest, Date.parse("2027-01-01T00:00:00.000Z")), true);
		assert.equal(isReleaseManifestExpired({ expiresAtIso: "not-a-date" }, Date.now()), true);
	});
});
