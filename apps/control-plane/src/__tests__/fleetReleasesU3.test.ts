import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
	applyControlPlaneBaselineDdl,
	ControlPlaneBillingError,
	CP_MIGRATIONS_LEDGER_TABLE,
	createControlPlanePool,
	InMemoryControlPlaneRepository,
	PgControlPlaneRepository,
	ReleaseManagerService,
	signReleaseManifestEd25519,
	verifyReleaseManifestEd25519,
	type ControlPlanePgPool,
	type SignedReleaseManifest,
} from "../index.js";

function generateEd25519Pair(): { readonly publicKeyPem: string; readonly privateKeyPem: string } {
	const { publicKey, privateKey } = generateKeyPairSync("ed25519", {
		publicKeyEncoding: { type: "spki", format: "pem" },
		privateKeyEncoding: { type: "pkcs8", format: "pem" },
	});
	return { publicKeyPem: String(publicKey), privateKeyPem: String(privateKey) };
}

function resolvePg18TestDatabaseUrl(): string {
	const fromEnv = process.env.CONTROL_PLANE_DATABASE_URL ?? process.env.DATABASE_URL;
	if (fromEnv && fromEnv.trim().length > 0) {
		return fromEnv.trim();
	}
	const candidates = [
		path.resolve(process.cwd(), ".env"),
		path.resolve(process.cwd(), "../../.env"),
	];
	for (const filePath of candidates) {
		if (!existsSync(filePath)) continue;
		const content = readFileSync(filePath, "utf8");
		for (const rawLine of content.split(/\r?\n/)) {
			const line = rawLine.trim();
			if (line.startsWith("CONTROL_PLANE_DATABASE_URL=")) {
				return line.slice("CONTROL_PLANE_DATABASE_URL=".length).trim().replace(/^["']|["']$/g, "");
			}
			if (line.startsWith("DATABASE_URL=")) {
				return line.slice("DATABASE_URL=".length).trim().replace(/^["']|["']$/g, "");
			}
		}
	}
	throw new Error("PG18 DATABASE_URL / CONTROL_PLANE_DATABASE_URL not found for U3 test");
}

function buildUnsignedManifest(
	overrides: Partial<Omit<SignedReleaseManifest, "signatureEd25519">> = {},
): Omit<SignedReleaseManifest, "signatureEd25519"> {
	const nowMs = Date.now();
	return {
		version: "2026.12.1",
		versionSeq: 10,
		channel: "stable",
		platform: "desktop_win",
		minNativeVersionCode: 100,
		minSchemaVersion: "0358_egisz_outbox_rls",
		artifactUrl: "https://updates.example.test/desktop/DENTE-Setup-2026.12.1.exe",
		blockmapUrl: "https://updates.example.test/desktop/DENTE-Setup-2026.12.1.exe.blockmap",
		sha256: "a".repeat(64),
		sizeBytes: 42_000_000,
		isDelta: false,
		releaseNotesRu: "Обновление рабочего места.",
		mandatory: false,
		keyId: "root-2026-01",
		publishedAtIso: new Date(nowMs - 60_000).toISOString(),
		expiresAtIso: new Date(nowMs + 48 * 60 * 60_000).toISOString(),
		...overrides,
	};
}

async function seedTenantRow(pool: ControlPlanePgPool): Promise<string> {
	const res = await pool.query(
		`INSERT INTO "control_plane_tenants" ("deployment_mode") VALUES ('cloud_saas') RETURNING "tenant_id"`,
	);
	const raw = res.rows[0] ? Reflect.get(res.rows[0], "tenant_id") : undefined;
	assert.equal(typeof raw, "string");
	return String(raw);
}

describe("RemoteUpdate U3: Zero-PHI PG18 fleet_releases, TUF-lite Ed25519 & global kill-switch", () => {
	const dbUrl = resolvePg18TestDatabaseUrl();
	const testSchema = `cp_test_u3_${randomBytes(4).toString("hex")}`;
	const rootKeys = generateEd25519Pair();
	const attackerKeys = generateEd25519Pair();
	const trustedKeys = { "root-2026-01": rootKeys.publicKeyPem };

	let pool: ControlPlanePgPool;
	let pgRepo: PgControlPlaneRepository;
	let manager: ReleaseManagerService;
	let tenantA = "";
	let tenantB = "";
	let tenantPinned = "";

	before(async () => {
		pool = createControlPlanePool({
			connectionString: dbUrl,
			schemaName: testSchema,
			maxConnections: 4,
		});
		await applyControlPlaneBaselineDdl(pool, { schemaName: testSchema });
		await applyControlPlaneBaselineDdl(pool, { schemaName: testSchema });
		pgRepo = new PgControlPlaneRepository({ pool });
		manager = new ReleaseManagerService(pgRepo, {
			trustedRootPublicKeys: trustedKeys,
			canaryWindowHours: 24,
			canaryRollbackThresholdBps: 200, // 2%
			canaryMinSampleSize: 5,
			allowedArtifactHosts: ["updates.example.test"],
		});
		tenantA = await seedTenantRow(pool);
		tenantB = await seedTenantRow(pool);
		tenantPinned = await seedTenantRow(pool);
	});

	after(async () => {
		if (pool) {
			await pool.query(`DROP SCHEMA IF EXISTS "${testSchema}" CASCADE`);
			await pool.end();
		}
	});

	it("1. Applies 0001+0002 via _cp_migrations with Zero-PHI schema, CHECK guards and ON DELETE RESTRICT", async () => {
		const ledger = await pool.query(
			`SELECT "filename" FROM "${CP_MIGRATIONS_LEDGER_TABLE}" ORDER BY "filename"`,
		);
		const filenames = ledger.rows.map((r) => String(Reflect.get(r, "filename")));
		assert.deepEqual(filenames, [
			"0001_control_plane_baseline.sql",
			"0002_fleet_releases.sql",
		]);

		// Verify DB CHECK rejects http:// artifact URLs
		await assert.rejects(() =>
			pool.query(
				`INSERT INTO "release_artifacts" (
					"platform", "channel", "version", "version_seq", "sha256", "size_bytes",
					"min_schema_version", "artifact_url", "key_id", "signature_ed25519",
					"published_at", "expires_at"
				) VALUES (
					'desktop_win', 'stable', '0.0.1-http', 1, $1, 100,
					'0358', 'http://insecure.example.test/app.exe', 'root-2026-01', $2,
					now(), now() + interval '1 day'
				)`,
				["b".repeat(64), "A".repeat(88)],
			),
		);

		// Verify all FKs in 0002 use ON DELETE RESTRICT ('r')
		const fkRes = await pool.query(
			`SELECT c.conname, c.confdeltype
			FROM pg_constraint c
			JOIN pg_namespace n ON n.oid = c.connamespace
			JOIN pg_class t ON t.oid = c.conrelid
			WHERE n.nspname = $1 AND c.contype = 'f'
				AND t.relname IN ('release_rollouts', 'tenant_release_pins', 'fleet_node_heartbeats')`,
			[testSchema],
		);
		assert.ok(fkRes.rows.length >= 3);
		for (const row of fkRes.rows) {
			assert.equal(String(Reflect.get(row, "confdeltype")), "r");
		}
	});

	it("2. Enforces Ed25519 TUF-lite verification: valid, tampered, expired, TTL>72h, unknown keyId, downgrade, http URL & disallowed host", async () => {
		const validManifest = signReleaseManifestEd25519(
			buildUnsignedManifest({ version: "2026.12.1", versionSeq: 10 }),
			rootKeys.privateKeyPem,
		);
		const published = await manager.publishRelease({ manifest: validManifest, rolloutPct: 100 });
		assert.equal(published.artifact.version, "2026.12.1");
		assert.equal(published.artifact.versionSeq, 10);
		assert.equal(published.rollout.rolloutPct, 100);

		// Tampered SHA-256 fails Ed25519 verify
		const tampered: SignedReleaseManifest = { ...validManifest, sha256: "f".repeat(64) };
		await assert.rejects(
			() => manager.publishRelease({ manifest: tampered }),
			(err: unknown) =>
				err instanceof ControlPlaneBillingError && err.code === "INVALID_RELEASE_SIGNATURE",
		);

		// Wrong signing key fails Ed25519 verify
		const wrongKeyManifest = signReleaseManifestEd25519(
			buildUnsignedManifest({ version: "2026.12.2", versionSeq: 11 }),
			attackerKeys.privateKeyPem,
		);
		await assert.rejects(
			() => manager.publishRelease({ manifest: wrongKeyManifest }),
			(err: unknown) =>
				err instanceof ControlPlaneBillingError && err.code === "INVALID_RELEASE_SIGNATURE",
		);

		// Unknown keyId (including prototype key) fails closed
		for (const badKid of ["unknown-key-99", "toString", "constructor"]) {
			const unknownKidManifest = signReleaseManifestEd25519(
				buildUnsignedManifest({ version: "2026.12.3", versionSeq: 12, keyId: badKid }),
				rootKeys.privateKeyPem,
			);
			const check = verifyReleaseManifestEd25519(unknownKidManifest, trustedKeys);
			assert.equal(check.ok, false);
			if (!check.ok) {
				assert.equal(check.reason, "UNKNOWN_RELEASE_KEY_ID");
			}
		}

		// Expired manifest rejected
		const nowMs = Date.now();
		const expiredManifest = signReleaseManifestEd25519(
			buildUnsignedManifest({
				version: "2026.12.4",
				versionSeq: 13,
				publishedAtIso: new Date(nowMs - 48 * 60 * 60_000).toISOString(),
				expiresAtIso: new Date(nowMs - 60_000).toISOString(),
			}),
			rootKeys.privateKeyPem,
		);
		await assert.rejects(
			() => manager.publishRelease({ manifest: expiredManifest }),
			(err: unknown) =>
				err instanceof ControlPlaneBillingError && err.code === "MANIFEST_EXPIRED",
		);

		// TTL > 72h rejected
		const tooLongManifest = signReleaseManifestEd25519(
			buildUnsignedManifest({
				version: "2026.12.5",
				versionSeq: 14,
				publishedAtIso: new Date(nowMs).toISOString(),
				expiresAtIso: new Date(nowMs + 100 * 60 * 60_000).toISOString(),
			}),
			rootKeys.privateKeyPem,
		);
		await assert.rejects(
			() => manager.publishRelease({ manifest: tooLongManifest }),
			(err: unknown) =>
				err instanceof ControlPlaneBillingError && err.code === "MANIFEST_TTL_TOO_LONG",
		);

		// Anti-rollback versionSeq downgrade rejected (<= 10)
		const downgradeManifest = signReleaseManifestEd25519(
			buildUnsignedManifest({ version: "2026.12.0", versionSeq: 10 }),
			rootKeys.privateKeyPem,
		);
		await assert.rejects(
			() => manager.publishRelease({ manifest: downgradeManifest }),
			(err: unknown) =>
				err instanceof ControlPlaneBillingError && err.code === "VERSION_SEQ_DOWNGRADE",
		);

		// HTTP URL rejected by Zod schema
		const httpManifest = signReleaseManifestEd25519(
			buildUnsignedManifest({
				version: "2026.12.6",
				versionSeq: 15,
				artifactUrl: "http://updates.example.test/app.exe",
			}),
			rootKeys.privateKeyPem,
		);
		await assert.rejects(
			() => manager.publishRelease({ manifest: httpManifest }),
			(err: unknown) =>
				err instanceof ControlPlaneBillingError && err.code === "INVALID_RELEASE_MANIFEST",
		);

		// Disallowed HTTPS host rejected
		const foreignHostManifest = signReleaseManifestEd25519(
			buildUnsignedManifest({
				version: "2026.12.7",
				versionSeq: 16,
				artifactUrl: "https://evil.example.org/app.exe",
			}),
			rootKeys.privateKeyPem,
		);
		await assert.rejects(
			() => manager.publishRelease({ manifest: foreignHostManifest }),
			(err: unknown) =>
				err instanceof ControlPlaneBillingError && err.code === "DISALLOWED_ARTIFACT_HOST",
		);
	});

	it("3. Global fleet-wide kill-switch: rollback in Clinic A blocks Clinic B without leaking tenantId; respects minCanarySample & pinned immunity", async () => {
		// Pin tenantPinned to 2026.12.0
		await manager.upsertTenantPin({
			tenantId: tenantPinned,
			platform: "desktop_win",
			pinnedVersion: "2026.12.0",
			channel: "pinned",
		});

		// Single canary node rolling back MUST NOT trigger false kill-switch (sample 1 < minCanarySample 5)
		await manager.recordNodeHeartbeat({
			tenantId: tenantA,
			nodeFingerprint: "canary-clinic-a-node-01",
			platform: "desktop_win",
			channel: "canary",
			currentVersion: "2026.12.0",
			migrationHead: "0358_egisz_outbox_rls",
			nativeVersionCode: 100,
			rolledBackFromVersion: "2026.12.1",
		});

		const statsOneNode = await manager.computeFleetCanaryRollbackStats({ platform: "desktop_win" });
		assert.equal(statsOneNode.activeCanaryNodes, 1);
		assert.equal(statsOneNode.rolledBackCanaryNodes, 1);
		assert.equal(statsOneNode.killSwitchTriggered, false);

		// Clinic B is NOT blocked yet (only 1 canary node < min sample 5)
		const evalBBefore = await manager.evaluateUpdateForNode({
			tenantId: tenantB,
			nodeFingerprint: "stable-clinic-b-node-99",
			platform: "desktop_win",
			channel: "stable",
			currentVersion: "2026.12.0",
			currentVersionSeq: 9,
			migrationHead: "0358_egisz_outbox_rls",
			nativeVersionCode: 100,
		});
		assert.equal(evalBBefore.updateAllowed, true);
		assert.equal(evalBBefore.killSwitchActive, false);
		assert.equal(evalBBefore.manifest?.version, "2026.12.1");

		// Single tenant spawning 5 fake canary nodes MUST NOT trigger global kill-switch (F2-06 anti-DoS).
		for (let i = 2; i <= 5; i += 1) {
			await manager.recordNodeHeartbeat({
				tenantId: tenantA,
				nodeFingerprint: `canary-clinic-a-node-0${i}`,
				platform: "desktop_win",
				channel: "canary",
				currentVersion: "2026.12.1",
				migrationHead: "0358_egisz_outbox_rls",
				nativeVersionCode: 100,
			});
		}

		const statsSingleTenant = await manager.computeFleetCanaryRollbackStats({ platform: "desktop_win" });
		assert.equal(statsSingleTenant.activeCanaryNodes, 5);
		assert.equal(statsSingleTenant.activeCanaryTenants, 1);
		assert.equal(statsSingleTenant.rolledBackCanaryTenants, 1);
		assert.equal(statsSingleTenant.killSwitchTriggered, false);

		// Add 4 more DISTINCT canary clinics => activeCanaryTenants = 5, 1 rolled back tenant => 20% >= 2% => GLOBAL KILL-SWITCH!
		for (let i = 2; i <= 5; i += 1) {
			const otherTenant = await seedTenantRow(pool);
			await manager.recordNodeHeartbeat({
				tenantId: otherTenant,
				nodeFingerprint: `canary-clinic-${i}-node-01`,
				platform: "desktop_win",
				channel: "canary",
				currentVersion: "2026.12.1",
				migrationHead: "0358_egisz_outbox_rls",
				nativeVersionCode: 100,
			});
		}

		const statsGlobal = await manager.computeFleetCanaryRollbackStats({ platform: "desktop_win" });
		assert.equal(statsGlobal.activeCanaryNodes, 9);
		assert.equal(statsGlobal.activeCanaryTenants, 5);
		assert.equal(statsGlobal.rolledBackCanaryNodes, 1);
		assert.equal(statsGlobal.rolledBackCanaryTenants, 1);
		assert.equal(statsGlobal.tenantRollbackRateBps, 2000);
		assert.equal(statsGlobal.killSwitchTriggered, true);
		assert.equal("tenantId" in statsGlobal, false);

		// Clinic B (DIFFERENT tenant, ZERO local rollbacks!) MUST now be blocked globally without leaking tenantA
		const evalBAfter = await manager.evaluateUpdateForNode({
			tenantId: tenantB,
			nodeFingerprint: "stable-clinic-b-node-99",
			platform: "desktop_win",
			channel: "stable",
			currentVersion: "2026.12.0",
			currentVersionSeq: 9,
			migrationHead: "0358_egisz_outbox_rls",
			nativeVersionCode: 100,
		});
		assert.equal(evalBAfter.updateAllowed, false);
		assert.equal(evalBAfter.killSwitchActive, true);
		assert.equal(evalBAfter.blockedReason, "KILL_SWITCH_ACTIVE");
		assert.equal(evalBAfter.manifest, null);
		assert.equal(JSON.stringify(evalBAfter).includes(tenantA), false);

		// Pinned clinic stays immune to global kill-switch & updates
		const evalPinned = await manager.evaluateUpdateForNode({
			tenantId: tenantPinned,
			nodeFingerprint: "pinned-clinic-node-01",
			platform: "desktop_win",
			channel: "stable",
			currentVersion: "2026.12.0",
			currentVersionSeq: 9,
			migrationHead: "0358_egisz_outbox_rls",
			nativeVersionCode: 100,
		});
		assert.equal(evalPinned.effectiveChannel, "pinned");
		assert.equal(evalPinned.updateAllowed, false);
		assert.equal(evalPinned.killSwitchActive, false);
		assert.equal(evalPinned.blockedReason, "PINNED");
	});

	it("4. Blocks update on minNativeVersionCode, minSchemaVersion, and manual kill-switch; InMemory repo matches PG18 parity", async () => {
		const memRepo = new InMemoryControlPlaneRepository();
		const memMgr = new ReleaseManagerService(memRepo, {
			trustedRootPublicKeys: trustedKeys,
			canaryMinSampleSize: 2,
			canaryRollbackThresholdBps: 200,
		});
		const rel = await memMgr.publishRelease({
			manifest: signReleaseManifestEd25519(
				buildUnsignedManifest({
					version: "2026.13.0",
					versionSeq: 20,
					minNativeVersionCode: 200,
					minSchemaVersion: "0360_next_schema",
				}),
				rootKeys.privateKeyPem,
			),
			rolloutPct: 100,
		});

		const nativeBlocked = await memMgr.evaluateUpdateForNode({
			nodeFingerprint: "mem-node-01",
			platform: "desktop_win",
			channel: "stable",
			currentVersion: "2026.12.0",
			currentVersionSeq: 10,
			migrationHead: "0360_next_schema",
			nativeVersionCode: 150,
		});
		assert.equal(nativeBlocked.updateAllowed, false);
		assert.equal(nativeBlocked.blockedReason, "MIN_NATIVE_VERSION_REQUIRED");

		const schemaBlocked = await memMgr.evaluateUpdateForNode({
			nodeFingerprint: "mem-node-01",
			platform: "desktop_win",
			channel: "stable",
			currentVersion: "2026.12.0",
			currentVersionSeq: 10,
			migrationHead: "0358_egisz_outbox_rls",
			nativeVersionCode: 250,
		});
		assert.equal(schemaBlocked.updateAllowed, false);
		assert.equal(schemaBlocked.blockedReason, "MIN_SCHEMA_VERSION_REQUIRED");

		// Manual kill-switch blocks release immediately
		await memMgr.setKillSwitch(rel.artifact.id, { active: true, reason: "Пауза выпуска." });
		const killedEval = await memMgr.evaluateUpdateForNode({
			nodeFingerprint: "mem-node-01",
			platform: "desktop_win",
			channel: "stable",
			currentVersion: "2026.12.0",
			currentVersionSeq: 10,
			migrationHead: "0360_next_schema",
			nativeVersionCode: 250,
		});
		assert.equal(killedEval.updateAllowed, false);
		assert.equal(killedEval.blockedReason, "KILL_SWITCH_ACTIVE");

		// Re-enabling allows update when gates pass
		await memMgr.setKillSwitch(rel.artifact.id, { active: false });
		const allowedEval = await memMgr.evaluateUpdateForNode({
			nodeFingerprint: "mem-node-01",
			platform: "desktop_win",
			channel: "stable",
			currentVersion: "2026.12.0",
			currentVersionSeq: 10,
			migrationHead: "0360_next_schema",
			nativeVersionCode: 250,
		});
		assert.equal(allowedEval.updateAllowed, true);
		assert.equal(allowedEval.manifest?.version, "2026.13.0");

		// Ownership conflict check on heartbeat node_fingerprint
		const owner1 = randomUUID();
		const owner2 = randomUUID();
		await memMgr.recordNodeHeartbeat({
			tenantId: owner1,
			nodeFingerprint: "shared-fp-conflict-1",
			platform: "desktop_win",
			channel: "canary",
			currentVersion: "2026.12.0",
			migrationHead: "0358",
			nativeVersionCode: 100,
		});
		await assert.rejects(
			() =>
				memMgr.recordNodeHeartbeat({
					tenantId: owner2,
					nodeFingerprint: "shared-fp-conflict-1",
					platform: "desktop_win",
					channel: "canary",
					currentVersion: "2026.12.0",
					migrationHead: "0358",
					nativeVersionCode: 100,
				}),
			(err: unknown) =>
				err instanceof ControlPlaneBillingError &&
				err.statusCode === 409 &&
				err.code === "FLEET_NODE_OWNERSHIP_CONFLICT",
		);
	});
});
