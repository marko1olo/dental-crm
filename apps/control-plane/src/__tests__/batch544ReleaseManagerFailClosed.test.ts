import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { describe, it } from "node:test";
import {
	ControlPlaneBillingError,
	InMemoryControlPlaneRepository,
	ReleaseManagerService,
	signReleaseManifestEd25519,
	type SignedReleaseManifest,
} from "../index.js";

function generatePair(): { readonly publicKeyPem: string; readonly privateKeyPem: string } {
	const { publicKey, privateKey } = generateKeyPairSync("ed25519", {
		publicKeyEncoding: { type: "spki", format: "pem" },
		privateKeyEncoding: { type: "pkcs8", format: "pem" },
	});
	return { publicKeyPem: String(publicKey), privateKeyPem: String(privateKey) };
}

function buildUnsigned(
	overrides: Partial<Omit<SignedReleaseManifest, "signatureEd25519">> = {},
): Omit<SignedReleaseManifest, "signatureEd25519"> {
	const nowMs = Date.now();
	return {
		version: "2027.1.0",
		versionSeq: 1,
		channel: "stable",
		platform: "desktop_win",
		minNativeVersionCode: 100,
		minSchemaVersion: "0360_next_schema",
		artifactUrl: "https://updates.dentecrm.ru/desktop/DENTE-2027.1.0.exe",
		sha256: "a".repeat(64),
		sizeBytes: 10_000_000,
		isDelta: false,
		releaseNotesRu: "Обновление.",
		mandatory: false,
		keyId: "root-b544",
		publishedAtIso: new Date(nowMs - 60_000).toISOString(),
		expiresAtIso: new Date(nowMs + 24 * 60 * 60_000).toISOString(),
		...overrides,
	};
}

describe("Batch544 Audit40 A40-16 — ReleaseManager fail-closed hosts & schema parsing", () => {
	it("fails closed in production when allowedArtifactHosts is empty", async () => {
		const keys = generatePair();
		const repo = new InMemoryControlPlaneRepository();
		const prodNoHosts = new ReleaseManagerService(repo, {
			isProduction: true,
			trustedRootPublicKeys: { "root-b544": keys.publicKeyPem },
		});
		const manifest = signReleaseManifestEd25519(buildUnsigned(), keys.privateKeyPem);

		await assert.rejects(
			() => prodNoHosts.publishRelease({ manifest, rolloutPct: 100 }),
			(err: unknown) =>
				err instanceof ControlPlaneBillingError &&
				err.statusCode === 503 &&
				err.code === "RELEASE_ALLOWED_HOSTS_NOT_CONFIGURED",
		);

		// Seed release via properly configured manager, then evaluate under prod manager lacking host allowlist
		const configured = new ReleaseManagerService(repo, {
			isProduction: true,
			trustedRootPublicKeys: { "root-b544": keys.publicKeyPem },
			allowedArtifactHosts: ["updates.dentecrm.ru"],
		});
		await configured.publishRelease({ manifest, rolloutPct: 100 });

		const blockedEval = await prodNoHosts.evaluateUpdateForNode({
			nodeFingerprint: "node-b544-prod-hosts",
			platform: "desktop_win",
			channel: "stable",
			currentVersion: "2026.12.0",
			currentVersionSeq: 0,
			migrationHead: "0360_next_schema",
			nativeVersionCode: 100,
		});
		assert.equal(blockedEval.updateAllowed, false);
		assert.equal(blockedEval.blockedReason, "SIGNATURE_INVALID");
		assert.equal(blockedEval.manifest, null);
	});

	it("rejects unparseable minSchemaVersion on publish and blocks evaluation on unparseable minSchemaVersion or migrationHead", async () => {
		const keys = generatePair();
		const repo = new InMemoryControlPlaneRepository();
		const manager = new ReleaseManagerService(repo, {
			isProduction: true,
			trustedRootPublicKeys: { "root-b544": keys.publicKeyPem },
			allowedArtifactHosts: ["updates.dentecrm.ru"],
		});

		const badMinSchemaManifest = signReleaseManifestEd25519(
			buildUnsigned({ minSchemaVersion: "schema-without-ordinal" }),
			keys.privateKeyPem,
		);
		await assert.rejects(
			() => manager.publishRelease({ manifest: badMinSchemaManifest, rolloutPct: 100 }),
			(err: unknown) =>
				err instanceof ControlPlaneBillingError &&
				err.statusCode === 400 &&
				err.code === "INVALID_RELEASE_MANIFEST",
		);

		const validManifest = signReleaseManifestEd25519(buildUnsigned(), keys.privateKeyPem);
		await manager.publishRelease({ manifest: validManifest, rolloutPct: 100 });

		// Unparseable non-empty migrationHead from node MUST fail closed
		const badNodeHeadEval = await manager.evaluateUpdateForNode({
			nodeFingerprint: "node-b544-bad-head",
			platform: "desktop_win",
			channel: "stable",
			currentVersion: "2026.12.0",
			currentVersionSeq: 0,
			migrationHead: "unknown-migration-head",
			nativeVersionCode: 100,
		});
		assert.equal(badNodeHeadEval.updateAllowed, false);
		assert.equal(badNodeHeadEval.blockedReason, "MIN_SCHEMA_VERSION_REQUIRED");

		// Stored corrupt minSchemaVersion (bypassing publish check) MUST fail closed
		const storedRepo = new InMemoryControlPlaneRepository();
		await storedRepo.publishReleaseArtifact({ manifest: badMinSchemaManifest, rolloutPct: 100 });
		const mgrStored = new ReleaseManagerService(storedRepo, {
			isProduction: true,
			trustedRootPublicKeys: { "root-b544": keys.publicKeyPem },
			allowedArtifactHosts: ["updates.dentecrm.ru"],
		});
		const badStoredEval = await mgrStored.evaluateUpdateForNode({
			nodeFingerprint: "node-b544-bad-stored",
			platform: "desktop_win",
			channel: "stable",
			currentVersion: "2026.12.0",
			currentVersionSeq: 0,
			migrationHead: "0360_next_schema",
			nativeVersionCode: 100,
		});
		assert.equal(badStoredEval.updateAllowed, false);
		assert.equal(badStoredEval.blockedReason, "MIN_SCHEMA_VERSION_REQUIRED");
	});
});
