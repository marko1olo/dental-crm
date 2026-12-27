import assert from "node:assert/strict";
import crypto from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { pool } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	clinics,
	drRestoreDrillRuns,
	fleetNodes,
	organizationApiKeys,
	organizations,
	outboundWebhookDeliveries,
	outboundWebhookSubscriptions,
	patients,
	payments,
	proactiveClinicalAlerts,
	users,
	visitUnitEconomics,
	visits,
} from "../../db/schema.js";
import { registerV3B5Routes } from "../../routes/v3b5/index.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { createTenantMediaVaultBackup } from "../../services/backup/mediaVaultSync.js";
import { createTenantEncryptedBackup } from "../../services/backup/tenantSnapshotSerializer.js";
import {
	evaluateFleetReleaseCheckInTx,
	resetFleetNonceCacheForTest,
	runRestoreDrillForOrganization,
	signFleetHeartbeatEd25519,
} from "../../services/fleet/index.js";
import {
	assertSafeOutboundWebhookUrl,
	computeWebhookHmacSignature,
	createWebhookSubscriptionInTx,
	deliverWebhookDelivery,
	enqueueOutboundWebhookEventInTx,
	resetApiKeyRateLimitBuckets,
	WebhookSsrfError,
} from "../../services/openPlatform/index.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "waveV3B5FleetOpenPlatform";
const ORG_A_ID = fixtureUuid(NS, 1);
const ORG_B_ID = fixtureUuid(NS, 2);

const CLINIC_A_ID = fixtureUuid(NS, 11);
const CLINIC_B_ID = fixtureUuid(NS, 12);

const OWNER_A_ID = fixtureUuid(NS, 21);
const OWNER_B_ID = fixtureUuid(NS, 22);
const SESSION_OWNER_A_ID = fixtureUuid(NS, 31);
const SESSION_OWNER_B_ID = fixtureUuid(NS, 32);

const PATIENT_A_ID = fixtureUuid(NS, 41);
const VISIT_A_ID = fixtureUuid(NS, 51);
const PAYMENT_A_ID = fixtureUuid(NS, 61);

const TEST_BACKUP_ENCRYPTION_KEY = "v3b5-restore-drill-key-32-bytes!";

const fleetNodeResponseSchema = z.object({
	node: z.object({
		id: z.string().uuid(),
		nodeFingerprint: z.string(),
		releaseChannel: z.enum(["canary", "early", "stable", "pinned"]),
	}),
});

const apiKeyCreatedSchema = z.object({
	apiKey: z.object({
		id: z.string().uuid(),
		keyPrefix: z.string(),
		scopes: z.array(z.string()),
		rateLimitRpm: z.number(),
		allowClinicalDiagnoses: z.boolean(),
	}),
	plainTextKey: z.string(),
});

const biVisitsPageSchema = z.object({
	items: z.array(
		z.object({
			visitId: z.string().uuid(),
			status: z.string(),
			diagnosis: z.string().nullable().optional(),
		}),
	),
	hasMore: z.boolean(),
});

const biPaymentsPageSchema = z.object({
	items: z.array(
		z.object({
			paymentId: z.string().uuid(),
			amountKopecks: z.number(),
			status: z.string(),
		}),
	),
	hasMore: z.boolean(),
});

const biUnitEconPageSchema = z.object({
	items: z.array(
		z.object({
			visitId: z.string().uuid(),
			grossBilledKopecks: z.number(),
			netContributionKopecks: z.number(),
			marginBps: z.number(),
		}),
	),
	hasMore: z.boolean(),
});

function bearerHeaders(
	token: string,
	idempotencyKey?: string,
): Record<string, string> {
	return {
		authorization: `Bearer ${token}`,
		...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
	};
}

function generateTestEd25519KeyPair(): {
	readonly publicKeyPem: string;
	readonly privateKeyPem: string;
} {
	const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519", {
		publicKeyEncoding: { type: "spki", format: "pem" },
		privateKeyEncoding: { type: "pkcs8", format: "pem" },
	});
	return {
		publicKeyPem: String(publicKey),
		privateKeyPem: String(privateKey),
	};
}

describe("Wave V3-B5: Nightly Restore Drill, Hybrid Fleet Telemetry & Open Ecosystem", () => {
	let app: FastifyInstance;
	let ownerAToken = "";
	let ownerBToken = "";
	let tempDir = "";
	let prevEncryptionKey: string | undefined;

	before(async () => {
		prevEncryptionKey = process.env.CLINIC_ENCRYPTION_KEY;
		process.env.CLINIC_ENCRYPTION_KEY = TEST_BACKUP_ENCRYPTION_KEY;
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";

		resetFleetNonceCacheForTest();
		resetApiKeyRateLimitBuckets();
		tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-v3b5-"));

		app = await createIdempotentTenantTestApp();
		await registerV3B5Routes(app);
		await app.ready();

		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);

		await withTenantWriteCtx(ORG_A_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A_ID,
				name: "V3-B5 Клиника Альфа",
				clinicMode: "network_clinic",
				currencyCode: "RUB",
				minorUnitDigits: 2,
				displayFractionDigits: 2,
				regulatoryProfile: "rf_323fz",
			});
			await tx.insert(clinics).values({
				id: CLINIC_A_ID,
				organizationId: ORG_A_ID,
				name: "Филиал Основной",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_A_ID,
				organizationId: ORG_A_ID,
				email: "owner-a@v3b5.local",
				fullName: "Владелец Флота",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_A_ID,
				organizationId: ORG_A_ID,
				fullName: "Тестовый Пациент Отчётности",
				phone: "+79001112233",
			});
			await tx.insert(visits).values({
				id: VISIT_A_ID,
				organizationId: ORG_A_ID,
				patientId: PATIENT_A_ID,
				status: "signed",
				diagnosis: "K02.1 Кариес дентина",
				signedAt: new Date("2026-12-01T10:00:00.000Z"),
			});
			await tx.insert(payments).values({
				id: PAYMENT_A_ID,
				organizationId: ORG_A_ID,
				clinicId: CLINIC_A_ID,
				patientId: PATIENT_A_ID,
				visitId: VISIT_A_ID,
				amountKopecks: 450_000n,
				method: "card",
				status: "paid",
				paidAt: new Date("2026-12-01T10:30:00.000Z"),
			});
			await tx.insert(visitUnitEconomics).values({
				visitId: VISIT_A_ID,
				organizationId: ORG_A_ID,
				clinicId: CLINIC_A_ID,
				doctorUserId: OWNER_A_ID,
				serviceDate: "2026-12-01",
				chairMinutes: 45,
				grossBilledKopecks: 500_000n,
				discountKopecks: 50_000n,
				netPaidKopecks: 450_000n,
				materialsBomKopecks: 40_000n,
				implantsLotKopecks: 0n,
				labCostKopecks: 0n,
				acquiringFeeKopecks: 9_000n,
				estimatedTaxKopecks: 27_000n,
				payrollCostKopecks: 154_000n,
				netContributionKopecks: 220_000n,
				marginBps: 4889,
			});
		});

		await withTenantWriteCtx(ORG_B_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B_ID,
				name: "V3-B5 Клиника Бета",
				clinicMode: "solo_doctor",
				currencyCode: "RUB",
				minorUnitDigits: 2,
				displayFractionDigits: 2,
				regulatoryProfile: "rf_323fz",
			});
			await tx.insert(clinics).values({
				id: CLINIC_B_ID,
				organizationId: ORG_B_ID,
				name: "Филиал Бета",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_B_ID,
				organizationId: ORG_B_ID,
				email: "owner-b@v3b5.local",
				fullName: "Владелец Бета",
				role: "owner",
				isActive: true,
			});
		});

		const sessionA = await issueStaffSession({
			organizationId: ORG_A_ID,
			sessionId: SESSION_OWNER_A_ID,
			user: {
				id: OWNER_A_ID,
				fullName: "Владелец Флота",
				role: "owner",
			},
		});
		ownerAToken = sessionA.staffToken;

		const sessionB = await issueStaffSession({
			organizationId: ORG_B_ID,
			sessionId: SESSION_OWNER_B_ID,
			user: {
				id: OWNER_B_ID,
				fullName: "Владелец Бета",
				role: "owner",
			},
		});
		ownerBToken = sessionB.staffToken;
	});

	after(async () => {
		if (prevEncryptionKey === undefined) {
			delete process.env.CLINIC_ENCRYPTION_KEY;
		} else {
			process.env.CLINIC_ENCRYPTION_KEY = prevEncryptionKey;
		}
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
		await app.close();
		if (tempDir) {
			await fsp.rm(tempDir, { recursive: true, force: true });
		}
	});

	test("1. Hybrid Fleet Ed25519 heartbeats, replay/size guards, alerts & canary rollback kill-switch", async () => {
		const canaryKeys = generateTestEd25519KeyPair();
		const pinnedKeys = generateTestEd25519KeyPair();

		const canaryFp = "node-canary-v3b5-001";
		const pinnedFp = "node-pinned-v3b5-002";

		const regCanary = await app.inject({
			method: "POST",
			url: "/api/fleet/nodes",
			headers: bearerHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				clinicId: CLINIC_A_ID,
				nodeFingerprint: canaryFp,
				ed25519PublicKeyPem: canaryKeys.publicKeyPem,
				releaseChannel: "canary",
				appVersion: "2026.11.0",
				migrationHead: "0322_v3_b5_fleet_open_platform_and_restore_drill",
				osPlatform: "win32-x64",
			},
		});
		assert.equal(regCanary.statusCode, 200, regCanary.body);
		assert.equal(
			fleetNodeResponseSchema.parse(regCanary.json()).node.releaseChannel,
			"canary",
		);

		const regPinned = await app.inject({
			method: "POST",
			url: "/api/fleet/nodes",
			headers: bearerHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				clinicId: CLINIC_A_ID,
				nodeFingerprint: pinnedFp,
				ed25519PublicKeyPem: pinnedKeys.publicKeyPem,
				releaseChannel: "pinned",
				pinnedVersion: "2026.11.0",
				appVersion: "2026.11.0",
				migrationHead: "0322_v3_b5_fleet_open_platform_and_restore_drill",
				osPlatform: "linux-x64",
			},
		});
		assert.equal(regPinned.statusCode, 200, regPinned.body);

		// Oversized heartbeat (>2 KiB) is rejected with 413
		const hugePayload = {
			nodeFingerprint: canaryFp,
			appVersion: "2026.11.0",
			migrationHead: "0322_v3_b5_fleet_open_platform_and_restore_drill",
			osPlatform: "win32-x64",
			diskFreeMb: 4000,
			dlqTotalCount: 2,
			timestampMs: Date.now(),
			nonce: "nonce-huge-0001",
			signatureBase64Url: "A".repeat(64),
			dlqBreakdown: {
				oversizedKey: 1,
				...Object.fromEntries(
					Array.from({ length: 60 }, (_, idx) => [`queue_channel_${idx}_${"x".repeat(25)}`, idx]),
				),
			},
		};
		const oversizedRes = await app.inject({
			method: "POST",
			url: "/api/fleet/heartbeat",
			payload: hugePayload,
		});
		assert.equal(oversizedRes.statusCode, 413, oversizedRes.body);

		// Valid Zero-PII Ed25519 heartbeat triggers FN/disk alerts
		const soonFnDate = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000)
			.toISOString()
			.slice(0, 10);
		const unsignedHb = {
			nodeFingerprint: canaryFp,
			appVersion: "2026.11.0",
			migrationHead: "0322_v3_b5_fleet_open_platform_and_restore_drill",
			osPlatform: "win32-x64",
			diskFreeMb: 1500,
			fnExpiresAt: soonFnDate,
			dlqTotalCount: 3,
			rollbackDetected: false,
			timestampMs: Date.now(),
			nonce: "nonce-hb-valid-001",
		};
		const validHb = {
			...unsignedHb,
			signatureBase64Url: signFleetHeartbeatEd25519(
				unsignedHb,
				canaryKeys.privateKeyPem,
			),
		};

		const hbRes = await app.inject({
			method: "POST",
			url: "/api/fleet/heartbeat",
			payload: validHb,
		});
		assert.equal(hbRes.statusCode, 200, hbRes.body);

		// Replay of the exact same nonce -> 401
		const replayRes = await app.inject({
			method: "POST",
			url: "/api/fleet/heartbeat",
			payload: validHb,
		});
		assert.equal(replayRes.statusCode, 401, replayRes.body);

		const alerts = await withTenantReadCtx(ORG_A_ID, async (tx) =>
			tx
				.select()
				.from(proactiveClinicalAlerts)
				.where(
					and(
						eq(proactiveClinicalAlerts.organizationId, ORG_A_ID),
						eq(proactiveClinicalAlerts.alertDomain, "fleet_health"),
					),
				),
		);
		assert.ok(alerts.some((a) => a.dedupeKey.startsWith("disk_low:")));
		assert.ok(alerts.some((a) => a.dedupeKey.startsWith("fn_expiry:")));

		// Pinned node stays blocked from rollout
		const pinnedCheck = await app.inject({
			method: "GET",
			url: `/api/fleet/releases/check?nodeFingerprint=${pinnedFp}&currentVersion=2026.11.0`,
		});
		assert.equal(pinnedCheck.statusCode, 200, pinnedCheck.body);
		const pinnedBody: unknown = pinnedCheck.json();
		assert.ok(typeof pinnedBody === "object" && pinnedBody !== null);
		if ("updateAllowed" in pinnedBody && "releaseChannel" in pinnedBody) {
			assert.equal(pinnedBody.releaseChannel, "pinned");
			assert.equal(pinnedBody.updateAllowed, false);
		} else {
			assert.fail("Expected release check response fields");
		}

		// Canary rollback spike engages kill-switch automatically
		const unsignedRollbackHb = {
			nodeFingerprint: canaryFp,
			appVersion: "2026.11.0",
			migrationHead: "0322_v3_b5_fleet_open_platform_and_restore_drill",
			osPlatform: "win32-x64",
			diskFreeMb: 25_000,
			dlqTotalCount: 0,
			rollbackDetected: true,
			timestampMs: Date.now(),
			nonce: "nonce-hb-rollback-002",
		};
		const rollbackRes = await app.inject({
			method: "POST",
			url: "/api/fleet/heartbeat",
			payload: {
				...unsignedRollbackHb,
				signatureBase64Url: signFleetHeartbeatEd25519(
					unsignedRollbackHb,
					canaryKeys.privateKeyPem,
				),
			},
		});
		assert.equal(rollbackRes.statusCode, 200, rollbackRes.body);

		const canaryDecision = await withTenantReadCtx(ORG_A_ID, (tx) =>
			evaluateFleetReleaseCheckInTx(tx, ORG_A_ID, {
				nodeFingerprint: canaryFp,
				currentVersion: "2026.11.0",
			}),
		);
		assert.equal(canaryDecision.killSwitchActive, true);
		assert.equal(canaryDecision.updateAllowed, false);
		assert.ok(canaryDecision.canaryRollbackRateBps >= 1000);

		// U3: global control-plane kill-switch overrides clean org even with 0 local rollbacks
		const globalBlocked = await withTenantReadCtx(ORG_A_ID, (tx) =>
			evaluateFleetReleaseCheckInTx(tx, ORG_A_ID, {
				nodeFingerprint: pinnedFp,
				currentVersion: "2026.11.0",
				channelOverride: "stable",
				policy: {
					latestVersion: "2026.12.5",
					globalKillSwitchActive: true,
					globalCanaryRollbackRateBps: 450,
				},
			}),
		);
		assert.equal(globalBlocked.killSwitchActive, true);
		assert.equal(globalBlocked.updateAllowed, false);
		assert.equal(globalBlocked.canaryRollbackRateBps >= 450, true);
	});

	test("2. Nightly Restore Drill: streaming DENTETB2 + Media Vault SHA-256 + temp DB cleanup + tamper critical alert", { timeout: 30_000 }, async () => {
		const backupDir = path.join(tempDir, "backups");
		const uploadsDir = path.join(tempDir, "uploads");
		await fsp.mkdir(backupDir, { recursive: true });
		await fsp.mkdir(uploadsDir, { recursive: true });
		await fsp.writeFile(
			path.join(uploadsDir, "xray-tooth-16.dcm"),
			Buffer.from("DICM-V3B5-SAMPLE-PAYLOAD-DATA-0123456789", "utf8"),
		);

		const backupRes = await createTenantEncryptedBackup(ORG_A_ID, {
			backupDir,
		});
		assert.equal(backupRes.success, true, backupRes.error);
		assert.ok(backupRes.filePath);

		const mediaRes = await createTenantMediaVaultBackup(ORG_A_ID, {
			archivePath: backupRes.filePath,
			uploadsDir,
			skipDbDiscovery: true,
			extraUploadRelativePaths: ["xray-tooth-16.dcm"],
		});
		assert.equal(mediaRes.totalFiles, 1);

		const archiveName = path.basename(backupRes.filePath);
		const passedDrill = await runRestoreDrillForOrganization({
			organizationId: ORG_A_ID,
			backupDir,
			archiveFileName: archiveName,
			verifyTempDbRestore: true,
			verifyMediaVaultSample: true,
		});
		assert.equal(passedDrill.deferred, false);
		assert.ok(passedDrill.run);
		assert.equal(passedDrill.run.status, "passed", passedDrill.run.failureSummary ?? "");
		assert.equal(passedDrill.run.authTagVerified, true);
		assert.equal(passedDrill.run.schemaParityVerified, true);
		assert.equal(passedDrill.run.fkDagRestoreVerified, true);
		assert.equal(passedDrill.run.mediaVaultSampledCount, 1);
		assert.equal(passedDrill.run.mediaVaultVerifiedCount, 1);
		assert.ok(passedDrill.run.restoredRowsTotal >= 5);

		// Confirm temporary drill DB was dropped in finally
		const leftoverDbs = await pool.query<{ datname: string }>(
			"SELECT datname FROM pg_database WHERE datname LIKE 'dente_drill_%'",
		);
		assert.equal(leftoverDbs.rows.length, 0);

		// Tamper 1 byte inside encrypted DENTETB2 payload -> drill fails and raises critical alert
		const fd = await fsp.open(backupRes.filePath, "r+");
		try {
			const stat = await fd.stat();
			const targetOffset = Math.max(0, stat.size - 24);
			const oneByte = Buffer.alloc(1);
			await fd.read(oneByte, 0, 1, targetOffset);
			oneByte[0] = (oneByte[0] ?? 0) ^ 0xff;
			await fd.write(oneByte, 0, 1, targetOffset);
		} finally {
			await fd.close();
		}

		let alertPayload: { organizationId: string; backupFileName: string } | null = null;
		const failedDrill = await runRestoreDrillForOrganization({
			organizationId: ORG_A_ID,
			backupDir,
			archiveFileName: archiveName,
			verifyTempDbRestore: true,
			verifyMediaVaultSample: true,
			onCriticalFailureAlert: (info) => {
				alertPayload = {
					organizationId: info.organizationId,
					backupFileName: info.backupFileName,
				};
			},
		});
		assert.equal(failedDrill.deferred, false);
		assert.ok(failedDrill.run);
		assert.equal(failedDrill.run.status, "failed");
		assert.equal(failedDrill.run.authTagVerified, false);
		assert.ok(alertPayload !== null);

		const runsListRes = await app.inject({
			method: "GET",
			url: "/api/fleet/restore-drill/runs?limit=5",
			headers: bearerHeaders(ownerAToken),
		});
		assert.equal(runsListRes.statusCode, 200, runsListRes.body);
		const runsListJson: unknown = runsListRes.json();
		assert.ok(
			typeof runsListJson === "object" &&
				runsListJson !== null &&
				"runs" in runsListJson &&
				Array.isArray(runsListJson.runs) &&
				runsListJson.runs.length >= 2,
		);
	});

	test("3. Open Ecosystem Scoped API Keys, Token Bucket (429), 323-FZ diagnosis stripping & BI keyset export", async () => {
		const createRestricted = await app.inject({
			method: "POST",
			url: "/api/platform/api-keys",
			headers: bearerHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				name: "PowerBI Financial Connector",
				scopes: ["analytics:read", "finance:read"],
				rateLimitRpm: 3,
				allowClinicalDiagnoses: false,
			},
		});
		assert.equal(createRestricted.statusCode, 201, createRestricted.body);
		const restricted = apiKeyCreatedSchema.parse(createRestricted.json());
		assert.ok(restricted.plainTextKey.startsWith("dnt_live_"));

		// Verify only SHA-256 is stored in DB, never plaintext secret
		const storedKeyRows = await withTenantReadCtx(ORG_A_ID, (tx) =>
			tx
				.select()
				.from(organizationApiKeys)
				.where(eq(organizationApiKeys.id, restricted.apiKey.id)),
		);
		assert.equal(storedKeyRows.length, 1);
		assert.notEqual(storedKeyRows[0]?.keyHash, restricted.plainTextKey);

		// 1st request: visits -> diagnosis stripped (323-FZ ст. 13!)
		const visitsRes = await app.inject({
			method: "GET",
			url: "/api/open/v2/bi/facts/visits?limit=10",
			headers: { authorization: `Bearer ${restricted.plainTextKey}` },
		});
		assert.equal(visitsRes.statusCode, 200, visitsRes.body);
		const visitsPage = biVisitsPageSchema.parse(visitsRes.json());
		const visitFact = visitsPage.items.find((v) => v.visitId === VISIT_A_ID);
		assert.ok(visitFact);
		assert.equal(visitFact.diagnosis, undefined);

		// 2nd request: payments -> exact kopecks BIGINT
		const paymentsRes = await app.inject({
			method: "GET",
			url: "/api/open/v2/bi/facts/payments?limit=10",
			headers: { authorization: `Bearer ${restricted.plainTextKey}` },
		});
		assert.equal(paymentsRes.statusCode, 200, paymentsRes.body);
		const paymentsPage = biPaymentsPageSchema.parse(paymentsRes.json());
		const payFact = paymentsPage.items.find((p) => p.paymentId === PAYMENT_A_ID);
		assert.ok(payFact);
		assert.equal(payFact.amountKopecks, 450_000);

		// 3rd request: unit-economics -> exact kopecks BIGINT
		const unitRes = await app.inject({
			method: "GET",
			url: "/api/open/v2/bi/facts/unit-economics?limit=10",
			headers: { authorization: `Bearer ${restricted.plainTextKey}` },
		});
		assert.equal(unitRes.statusCode, 200, unitRes.body);
		const unitPage = biUnitEconPageSchema.parse(unitRes.json());
		const unitFact = unitPage.items.find((u) => u.visitId === VISIT_A_ID);
		assert.ok(unitFact);
		assert.equal(unitFact.netContributionKopecks, 220_000);

		// 4th request exceeds rateLimitRpm=3 -> 429 Too Many Requests
		const throttledRes = await app.inject({
			method: "GET",
			url: "/api/open/v2/bi/facts/visits?limit=10",
			headers: { authorization: `Bearer ${restricted.plainTextKey}` },
		});
		assert.equal(throttledRes.statusCode, 429, throttledRes.body);
		assert.ok(throttledRes.headers["retry-after"]);

		// Second key WITH consent allows diagnoses; patients:read key lacks finance:read -> 403
		const createConsented = await app.inject({
			method: "POST",
			url: "/api/platform/api-keys",
			headers: bearerHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				name: "Clinical Analytics Consented",
				scopes: ["analytics:read"],
				rateLimitRpm: 60,
				allowClinicalDiagnoses: true,
			},
		});
		assert.equal(createConsented.statusCode, 201, createConsented.body);
		const consented = apiKeyCreatedSchema.parse(createConsented.json());

		const visitsWithDiagRes = await app.inject({
			method: "GET",
			url: "/api/open/v2/bi/facts/visits?limit=10",
			headers: { authorization: `Bearer ${consented.plainTextKey}` },
		});
		assert.equal(visitsWithDiagRes.statusCode, 200, visitsWithDiagRes.body);
		const diagPage = biVisitsPageSchema.parse(visitsWithDiagRes.json());
		assert.equal(
			diagPage.items.find((v) => v.visitId === VISIT_A_ID)?.diagnosis,
			"K02.1 Кариес дентина",
		);

		const missingScopeRes = await app.inject({
			method: "GET",
			url: "/api/open/v2/bi/facts/payments",
			headers: { authorization: `Bearer ${consented.plainTextKey}` },
		});
		assert.equal(missingScopeRes.statusCode, 403, missingScopeRes.body);

		// Revoke key -> immediate 401
		const revokeRes = await app.inject({
			method: "DELETE",
			url: `/api/platform/api-keys/${consented.apiKey.id}`,
			headers: bearerHeaders(ownerAToken, crypto.randomUUID()),
		});
		assert.equal(revokeRes.statusCode, 200, revokeRes.body);

		const afterRevokeRes = await app.inject({
			method: "GET",
			url: "/api/open/v2/bi/facts/visits",
			headers: { authorization: `Bearer ${consented.plainTextKey}` },
		});
		assert.equal(afterRevokeRes.statusCode, 401, afterRevokeRes.body);
	});

	test("4. Outbound Webhooks: SSRF block (metadata/loopback/DNS-rebinding/HTTPS), HMAC-SHA256 & 323-FZ stripping", async () => {
		const metadataRes = await app.inject({
			method: "POST",
			url: "/api/platform/webhooks",
			headers: bearerHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				name: "SSRF Metadata Probe",
				targetUrl: "http://169.254.169.254/latest/meta-data",
				eventTypes: ["payment.completed"],
			},
		});
		assert.equal(metadataRes.statusCode, 403, metadataRes.body);

		const loopbackRes = await app.inject({
			method: "POST",
			url: "/api/platform/webhooks",
			headers: bearerHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				name: "SSRF Loopback Probe",
				targetUrl: "http://127.0.0.1:8080/internal-hook",
				eventTypes: ["payment.completed"],
			},
		});
		assert.equal(loopbackRes.statusCode, 403, loopbackRes.body);

		await assert.rejects(
			() =>
				assertSafeOutboundWebhookUrl("http://partner.example.com/hook", {
					requireHttps: true,
				}),
			WebhookSsrfError,
		);

		await assert.rejects(
			() =>
				assertSafeOutboundWebhookUrl("https://evil.example.com/hook", {
					requireHttps: true,
					resolveDns: async () => [{ address: "10.0.0.5", family: 4 }],
				}),
			WebhookSsrfError,
		);

		const publicDnsResolve = async () => [
			{ address: "93.184.216.34", family: 4 },
		];

		const createdSub = await withTenantWriteCtx(ORG_A_ID, async (tx) =>
			createWebhookSubscriptionInTx(tx, {
				organizationId: ORG_A_ID,
				actorUserId: OWNER_A_ID,
				input: {
					name: "External BI Webhook",
					targetUrl: "https://partner-bi.example.org/events",
					eventTypes: ["appointment.created"],
					allowClinicalDiagnoses: false,
					isActive: true,
				},
			}),
		);

		const staged = await withTenantWriteCtx(ORG_A_ID, async (tx) =>
			enqueueOutboundWebhookEventInTx(tx, {
				organizationId: ORG_A_ID,
				eventType: "appointment.created",
				payload: {
					appointmentId: crypto.randomUUID(),
					diagnosis: "K04.0 Пульпит",
					complaints: "Острая боль",
					amountKopecks: 150_000,
				},
				enqueueTask: false,
			}),
		);
		assert.equal(staged.length, 1);
		const deliveryId = staged[0]?.id ?? "";
		assert.ok(deliveryId.length > 0);

		let capturedBody = "";
		let capturedSignature = "";
		const delivered = await deliverWebhookDelivery({
			organizationId: ORG_A_ID,
			deliveryId,
			resolveDns: publicDnsResolve,
			enqueueNextRetry: false,
			fetchImpl: async (_input, init) => {
				capturedBody = typeof init?.body === "string" ? init.body : "";
				const hdrs = new Headers(init?.headers);
				capturedSignature = hdrs.get("x-dente-signature") ?? "";
				return new Response(JSON.stringify({ ok: true }), { status: 200 });
			},
		});

		assert.equal(delivered.status, "delivered");
		assert.equal(delivered.httpStatus, 200);
		assert.equal(
			capturedSignature,
			computeWebhookHmacSignature(createdSub.signingSecret, capturedBody),
		);
		assert.equal(capturedBody.includes("K04.0"), false);
		assert.equal(capturedBody.includes("Пульпит"), false);

		// Failing webhook -> retrying with nextRetryAt populated
		const stagedRetry = await withTenantWriteCtx(ORG_A_ID, async (tx) =>
			enqueueOutboundWebhookEventInTx(tx, {
				organizationId: ORG_A_ID,
				eventType: "appointment.created",
				payload: { appointmentId: crypto.randomUUID(), amountKopecks: 90_000 },
				enqueueTask: false,
			}),
		);
		const retryId = stagedRetry[0]?.id ?? "";
		const retried = await deliverWebhookDelivery({
			organizationId: ORG_A_ID,
			deliveryId: retryId,
			resolveDns: publicDnsResolve,
			enqueueNextRetry: false,
			fetchImpl: async () => new Response("upstream error", { status: 502 }),
		});
		assert.equal(retried.status, "retrying");
		assert.equal(retried.httpStatus, 502);

		const deliveriesRes = await app.inject({
			method: "GET",
			url: `/api/platform/webhooks/${createdSub.subscription.id}/deliveries?limit=10`,
			headers: bearerHeaders(ownerAToken),
		});
		assert.equal(deliveriesRes.statusCode, 200, deliveriesRes.body);
	});

	test("5. FORCE RLS isolation verification under tx-local non-superuser role on all 5 V3-B5 tables", async () => {
		const v3b5Tables = [
			"dr_restore_drill_runs",
			"fleet_nodes",
			"organization_api_keys",
			"outbound_webhook_subscriptions",
			"outbound_webhook_deliveries",
		] as const;

		// Positive control: ORG_A sees its own rows under tx-local non-superuser role
		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A_ID, selectTables: v3b5Tables },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				assert.ok((await tx.select().from(fleetNodes)).length >= 1);
				assert.ok((await tx.select().from(organizationApiKeys)).length >= 1);
			},
		);

		// Cross-tenant read as ORG_B under tx-local non-superuser role yields 0 rows across all 5 tables
		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B_ID, selectTables: v3b5Tables },
			async (tx) => {
				assert.equal((await tx.select().from(drRestoreDrillRuns)).length, 0);
				assert.equal((await tx.select().from(fleetNodes)).length, 0);
				assert.equal((await tx.select().from(organizationApiKeys)).length, 0);
				assert.equal(
					(await tx.select().from(outboundWebhookSubscriptions)).length,
					0,
				);
				assert.equal(
					(await tx.select().from(outboundWebhookDeliveries)).length,
					0,
				);
			},
		);

		// Verify ORG_B authenticated HTTP endpoint returns empty lists
		const orgBNodesRes = await app.inject({
			method: "GET",
			url: "/api/fleet/nodes",
			headers: bearerHeaders(ownerBToken),
		});
		assert.equal(orgBNodesRes.statusCode, 200, orgBNodesRes.body);
		const orgBNodesJson: unknown = orgBNodesRes.json();
		assert.ok(
			typeof orgBNodesJson === "object" &&
				orgBNodesJson !== null &&
				"nodes" in orgBNodesJson &&
				Array.isArray(orgBNodesJson.nodes) &&
				orgBNodesJson.nodes.length === 0,
		);

		// Query without app.current_tenant returns 0 rows on all 5 tables
		await withTxLocalRlsTesterRole(
			{ tenantId: "", selectTables: v3b5Tables },
			async (tx) => {
				for (const tableName of v3b5Tables) {
					const res = await tx.execute(
						sql.raw(`SELECT id FROM "${tableName}" WHERE organization_id = '${ORG_A_ID}'`),
					);
					assert.equal(
						res.rows.length,
						0,
						`Таблица ${tableName} не должна отдавать строки без app.current_tenant`,
					);
				}
			},
		);
	});
});
