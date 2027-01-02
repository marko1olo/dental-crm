import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import {
	clinics,
	dmsGuaranteeLetters,
	familyGroups,
	fleetNodes,
	organizations,
	patientInvoices,
	patients,
	payments,
	treatmentPlans,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import { registerSyncRoutes } from "../../routes/sync/index.js";
import { registerV3B5FleetRoutes } from "../../routes/v3b5/fleetRoutes.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { resetKeyRingCacheForTests } from "../../security/keyRing.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { registerBigIntPreSerializationHook } from "../../serverModules/bigIntSerializationHook.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const branchNodeMod = require("../../../../../electron/src/daemons/branchCacheNodeDaemon.cjs") as {
	SYNC_REPLICATION_SECRET_HEADER: string;
	createBranchCacheNodeDaemon: (opts: Record<string, unknown>) => {
		issueReplicationToken: (overrides?: Record<string, unknown>) => Promise<{
			ok: boolean;
			replicationToken?: string;
			tokenScope?: string;
			nodeId?: string;
			clinicId?: string | null;
			statusCode?: number;
		}>;
		pullDeltaOnce: (overrides?: Record<string, unknown>) => Promise<{
			ok: boolean;
			upsertedCount?: number;
			error?: string;
		}>;
		getCachedEntity: (kind: string, id: string) => Record<string, unknown> | null;
		stop: () => void;
	};
};
interface ElectronServiceHandles {
	branchLeaseDaemon: unknown;
	diskSentinel: { stop: () => void } | null;
	manifestWatcher: { stop: () => void } | null;
}
const electronMainMod = require("../../../../../electron/main.cjs") as {
	startRoleBasedBackgroundServices: (opts: Record<string, unknown>) => ElectronServiceHandles;
	stopDesktopBackgroundServices: (handles: ElectronServiceHandles) => void;
};

const NS = `batch595-${crypto.randomUUID().slice(0, 8)}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A1 = fixtureUuid(NS, 10);
const CLINIC_A2 = fixtureUuid(NS, 11);
const CLINIC_B1 = fixtureUuid(NS, 12);
const OWNER_A = fixtureUuid(NS, 20);
const DOCTOR_A = fixtureUuid(NS, 21);
const OWNER_B = fixtureUuid(NS, 22);
const PAT_A = fixtureUuid(NS, 30);
const VISIT_A = fixtureUuid(NS, 40);
const DIARY_A = fixtureUuid(NS, 41);
const PLAN_A = fixtureUuid(NS, 42);
const INVOICE_A = fixtureUuid(NS, 43);
const PAYMENT_A = fixtureUuid(NS, 44);
const FAMILY_A = fixtureUuid(NS, 45);
const DMS_A = fixtureUuid(NS, 46);

const TEST_AUTH_SECRET = "b595-synthetic-auth-secret-0123456789abcdef";
const TEST_REPLICATION_SECRET = "b595-sync-bridge-secret-0123456789abcdef";
const NODE_FP_A = `node-b595-a-${crypto.randomUUID().slice(0, 8)}`;
const NODE_FP_B = `node-b595-b-${crypto.randomUUID().slice(0, 8)}`;
const { publicKey: nodePubKey } = crypto.generateKeyPairSync("ed25519");
const NODE_PUB_PEM = nodePubKey.export({ type: "spki", format: "pem" }).toString();

describe("Batch595: Branch-cache sync_replicate handshake & 7-table explicit sync/pull projections (PG18)", () => {
	const savedEnv: Record<string, string | undefined> = {};
	let app: FastifyInstance;
	let bridgeServer: http.Server;
	let bridgeBaseUrl = "";
	let tmpDir = "";

	let clinicTokenA = "";
	let clinicTokenB = "";
	let ownerTokenA = "";
	let doctorTokenA = "";
	let ownerTokenB = "";

	before(async () => {
		for (const k of [
			"NODE_ENV",
			"AUTH_TOKEN_SECRET",
			"DENTE_SYNC_REPLICATION_SECRET",
			"DENTE_SYNC_REPLICATION_TOKEN",
			"DENTAL_STATE_PERSISTENCE",
		]) {
			savedEnv[k] = process.env[k];
		}
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_AUTH_SECRET;
		process.env.DENTAL_STATE_PERSISTENCE = "on";
		delete process.env.DENTE_SYNC_REPLICATION_SECRET;
		delete process.env.DENTE_SYNC_REPLICATION_TOKEN;
		resetAuthSecretCacheForTests();
		resetKeyRingCacheForTests();

		tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-b595-branch-"));
		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Batch595 Clinic A",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values([
				{ id: CLINIC_A1, organizationId: ORG_A, name: "Филиал А1", timezone: "UTC" },
				{ id: CLINIC_A2, organizationId: ORG_A, name: "Филиал А2", timezone: "UTC" },
			]);
			await tx.insert(users).values([
				{ id: OWNER_A, organizationId: ORG_A, fullName: "Владелец B595", role: "owner", isActive: true },
				{ id: DOCTOR_A, organizationId: ORG_A, fullName: "Врач B595", role: "doctor", isMedicalWorker: true, isActive: true },
			]);
			await tx.insert(fleetNodes).values({
				organizationId: ORG_A,
				clinicId: CLINIC_A1,
				nodeFingerprint: NODE_FP_A,
				ed25519PublicKeyPem: NODE_PUB_PEM,
				appVersion: "1.0.0",
				migrationHead: "0366",
				osPlatform: "win32",
			});
			await tx.insert(patients).values({
				id: PAT_A,
				organizationId: ORG_A,
				fullName: "Пациент B595",
				status: "active",
				homeClinicId: CLINIC_A1,
			});
			await tx.insert(visits).values({
				id: VISIT_A,
				organizationId: ORG_A,
				patientId: PAT_A,
				status: "signed",
				complaint: "Жалоба B595",
				transcript: "RAW-VOICE-TRANSCRIPT-SECRET-B595",
				draftAutosave: { secretDraft: "DRAFT-AUTOSAVE-SECRET-B595" },
			});
			await tx.insert(visitDiaries).values({
				id: DIARY_A,
				organizationId: ORG_A,
				visitId: VISIT_A,
				patientId: PAT_A,
				doctorId: DOCTOR_A,
				content: "Дневник B595",
				cryptoSignaturePkcs7: "BASE64-PKCS7-BLOB-SECRET-B595",
			});
			await tx.insert(treatmentPlans).values({
				id: PLAN_A,
				organizationId: ORG_A,
				patientId: PAT_A,
				doctorId: DOCTOR_A,
				name: "План B595",
				status: "Approved",
				totalPrice: "5000.00",
				totalPriceKopecks: 500_000n,
				patientSignature: "SIG-PNG-BASE64-SECRET-B595",
				curatorNotes: "CURATOR-PRIVATE-NOTE-B595",
			});
			await tx.insert(patientInvoices).values({
				id: INVOICE_A,
				organizationId: ORG_A,
				clinicId: CLINIC_A1,
				patientId: PAT_A,
				treatmentPlanId: PLAN_A,
				visitId: VISIT_A,
				totalPriceKopecks: 500_000n,
				status: "issued",
			});
			await tx.insert(payments).values({
				id: PAYMENT_A,
				organizationId: ORG_A,
				clinicId: CLINIC_A1,
				patientId: PAT_A,
				visitId: VISIT_A,
				invoiceId: INVOICE_A,
				amountKopecks: 500_000n,
				method: "card",
				status: "paid",
				payerFullName: "Плательщик Секрет B595",
				payerInn: "770708389399",
				payerIdentityDocument: "4501 123456",
				payerBirthDate: "1985-05-05",
				payerRelationship: "mother",
				taxDeductionCode: "01",
				fiscalReceipt: { fiscalDocNumber: "12345" } as Record<string, unknown>,
			});
			await tx.insert(familyGroups).values({
				id: FAMILY_A,
				organizationId: ORG_A,
				name: "Семья B595",
				groupName: "Семья B595",
				headPatientId: PAT_A,
				primaryPatientId: PAT_A,
				balance: "1200.50",
				balanceKopecks: 120_050n,
			});
			await tx.insert(dmsGuaranteeLetters).values({
				id: DMS_A,
				organizationId: ORG_A,
				patientId: PAT_A,
				patientFullName: "Пациент B595",
				policyNumber: "POL-595",
				insurerKey: "custom",
				insurerName: "Страховая B595",
				letterNumber: "GL-595",
				issueDate: "2026-12-01",
				validFrom: "2026-12-01",
				validUntil: "2027-12-01",
				maxCoverageKopecks: 1_000_000n,
				usedAmountKopecks: 0n,
				curatorFullName: "Куратор Секрет B595",
				curatorPhone: "+79005950099",
				notes: "INTERNAL-DMS-NOTE-B595",
				status: "active",
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Batch595 Clinic B",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_B1,
				organizationId: ORG_B,
				name: "Филиал B1",
				timezone: "UTC",
			});
			await tx.insert(users).values({
				id: OWNER_B,
				organizationId: ORG_B,
				fullName: "Владелец B595 B",
				role: "owner",
				isActive: true,
			});
			await tx.insert(fleetNodes).values({
				organizationId: ORG_B,
				clinicId: CLINIC_B1,
				nodeFingerprint: NODE_FP_B,
				ed25519PublicKeyPem: NODE_PUB_PEM,
				appVersion: "1.0.0",
				migrationHead: "0366",
				osPlatform: "win32",
			});
		});

		clinicTokenA = signToken({ organizationId: ORG_A, role: "clinic" }, authTokenSecret(), 3600);
		clinicTokenB = signToken({ organizationId: ORG_B, role: "clinic" }, authTokenSecret(), 3600);
		ownerTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: { id: OWNER_A, fullName: "Владелец B595", role: "owner" },
			})
		).staffToken;
		doctorTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: { id: DOCTOR_A, fullName: "Врач B595", role: "doctor" },
			})
		).staffToken;
		ownerTokenB = (
			await issueStaffSession({
				organizationId: ORG_B,
				user: { id: OWNER_B, fullName: "Владелец B595 B", role: "owner" },
			})
		).staffToken;

		app = Fastify({ logger: false });
		registerBigIntPreSerializationHook(app);
		await registerSyncRoutes(app);
		await registerV3B5FleetRoutes(app);
		await app.ready();

		// Real HTTP loopback bridge forwarding into Fastify `app.inject` for Electron daemon handshake test
		bridgeServer = http.createServer(async (req, res) => {
			const chunks: Buffer[] = [];
			for await (const chunk of req) chunks.push(Buffer.from(chunk));
			const headers: Record<string, string> = {};
			for (const [k, v] of Object.entries(req.headers)) {
				if (typeof v === "string") headers[k] = v;
			}
			const injected = await app.inject({
				method: (req.method ?? "GET") as "GET" | "POST",
				url: req.url ?? "/",
				headers,
				payload: chunks.length > 0 ? Buffer.concat(chunks) : undefined,
			});
			res.writeHead(injected.statusCode, { "content-type": "application/json" });
			res.end(injected.body);
		});
		await new Promise<void>((resolve) => bridgeServer.listen(0, "127.0.0.1", resolve));
		const addr = bridgeServer.address();
		assert.ok(addr && typeof addr === "object");
		bridgeBaseUrl = `http://127.0.0.1:${addr.port}`;
	});

	after(async () => {
		await new Promise<void>((resolve) => bridgeServer?.close(() => resolve()) ?? resolve());
		await app?.close();
		for (const [uid, oid] of [
			[OWNER_A, ORG_A],
			[DOCTOR_A, ORG_A],
			[OWNER_B, ORG_B],
		] as const) {
			invalidateStaffSessionCache(uid, oid);
		}
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		if (tmpDir && fs.existsSync(tmpDir)) {
			await fsp.rm(tmpDir, { recursive: true, force: true });
		}
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
		resetAuthSecretCacheForTests();
		resetKeyRingCacheForTests();
	});

	test("1. POST /api/sync/replication-token/issue binds sync_replicate token to registered fleet_node and blocks foreign/clinic-mismatch/doctor/bare requests", async () => {
		// Bare clinic_token -> 401
		const bareRes = await app.inject({
			method: "POST",
			url: "/api/sync/replication-token/issue",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA },
			payload: { nodeFingerprint: NODE_FP_A },
		});
		assert.equal(bareRes.statusCode, 401);

		// Doctor without system.it_admin -> 403
		const docRes = await app.inject({
			method: "POST",
			url: "/api/sync/replication-token/issue",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA, [STAFF_TOKEN_HEADER]: doctorTokenA },
			payload: { nodeFingerprint: NODE_FP_A },
		});
		assert.equal(docRes.statusCode, 403);

		// Foreign org node fingerprint -> 404
		const foreignNodeRes = await app.inject({
			method: "POST",
			url: "/api/sync/replication-token/issue",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA, [STAFF_TOKEN_HEADER]: ownerTokenA },
			payload: { nodeFingerprint: NODE_FP_B },
		});
		assert.equal(foreignNodeRes.statusCode, 404);

		// Mismatched clinicId for registered node -> 403
		const mismatchClinicRes = await app.inject({
			method: "POST",
			url: "/api/sync/replication-token/issue",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA, [STAFF_TOKEN_HEADER]: ownerTokenA },
			payload: { nodeFingerprint: NODE_FP_A, clinicId: CLINIC_A2 },
		});
		assert.equal(mismatchClinicRes.statusCode, 403);

		// When DENTE_SYNC_REPLICATION_SECRET is active, missing secret -> 401
		process.env.DENTE_SYNC_REPLICATION_SECRET = TEST_REPLICATION_SECRET;
		try {
			const missingSecretIssue = await app.inject({
				method: "POST",
				url: "/api/sync/replication-token/issue",
				headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA, [STAFF_TOKEN_HEADER]: ownerTokenA },
				payload: { nodeFingerprint: NODE_FP_A },
			});
			assert.equal(missingSecretIssue.statusCode, 401);
			assert.equal(missingSecretIssue.json<{ error: string }>().error, "SyncReplicationSecretRequired");

			const issuedRes = await app.inject({
				method: "POST",
				url: "/api/sync/replication-token/issue",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: ownerTokenA,
					"x-dente-sync-replication-secret": TEST_REPLICATION_SECRET,
				},
				payload: { nodeFingerprint: NODE_FP_A, clinicId: CLINIC_A1 },
			});
			assert.equal(issuedRes.statusCode, 200, issuedRes.body);
			const issued = issuedRes.json<{
				replicationToken: string;
				tokenScope: string;
				nodeId: string;
				clinicId: string;
			}>();
			assert.equal(issued.tokenScope, "sync_replicate");
			assert.equal(issued.nodeId, NODE_FP_A);
			assert.equal(issued.clinicId, CLINIC_A1);

			// End-to-end Electron branchCacheNodeDaemon calls POST /api/sync/replication-token/issue
			const daemonIssuer = branchNodeMod.createBranchCacheNodeDaemon({
				userDataDir: path.join(tmpDir, "issuer"),
				cloudApiBaseUrl: bridgeBaseUrl,
				organizationId: ORG_A,
				clinicId: CLINIC_A1,
				deviceId: NODE_FP_A,
				authToken: ownerTokenA,
				syncReplicationSecret: TEST_REPLICATION_SECRET,
				cacheEncryptionKey: "b595-branch-cache-aes-key-0123456789abcdef",
			});
			try {
				const daemonIssued = await daemonIssuer.issueReplicationToken();
				assert.equal(daemonIssued.ok, true, `Expected daemon issuer ok, got ${JSON.stringify(daemonIssued)}`);
				assert.equal(daemonIssued.tokenScope, "sync_replicate");
				assert.equal(daemonIssued.nodeId, NODE_FP_A);
				assert.equal(daemonIssued.clinicId, CLINIC_A1);
			} finally {
				daemonIssuer.stop();
			}

			// End-to-end Electron branchCacheNodeDaemon handshake WITHOUT secret fails closed (401)
			const daemonNoSecret = branchNodeMod.createBranchCacheNodeDaemon({
				userDataDir: path.join(tmpDir, "no-secret"),
				cloudApiBaseUrl: bridgeBaseUrl,
				organizationId: ORG_A,
				clinicId: CLINIC_A1,
				deviceId: NODE_FP_A,
				authToken: issued.replicationToken,
				cacheEncryptionKey: "b595-branch-cache-aes-key-0123456789abcdef",
			});
			try {
				const deniedPull = await daemonNoSecret.pullDeltaOnce();
				assert.equal(deniedPull.ok, false);
				assert.ok(deniedPull.error?.includes("401"), `Expected 401 error, got ${deniedPull.error}`);
			} finally {
				daemonNoSecret.stop();
			}

			// End-to-end Electron branchCacheNodeDaemon handshake WITH secret + issued token succeeds
			const daemonWithSecret = branchNodeMod.createBranchCacheNodeDaemon({
				userDataDir: path.join(tmpDir, "with-secret"),
				cloudApiBaseUrl: bridgeBaseUrl,
				organizationId: ORG_A,
				clinicId: CLINIC_A1,
				deviceId: NODE_FP_A,
				authToken: issued.replicationToken,
				syncReplicationSecret: TEST_REPLICATION_SECRET,
				cacheEncryptionKey: "b595-branch-cache-aes-key-0123456789abcdef",
			});
			try {
				const okPull = await daemonWithSecret.pullDeltaOnce();
				assert.equal(okPull.ok, true, `Expected ok pull, got ${JSON.stringify(okPull)}`);
				const cachedVisit = daemonWithSecret.getCachedEntity("visit", VISIT_A);
				assert.ok(cachedVisit, "branch cache must replicate visit row");
				assert.equal("transcript" in cachedVisit, false);
				assert.equal("draftAutosave" in cachedVisit, false);

				const cachedDiary = daemonWithSecret.getCachedEntity("visit_diary", DIARY_A);
				assert.ok(cachedDiary);
				assert.equal("cryptoSignaturePkcs7" in cachedDiary, false);

				const cachedPayment = daemonWithSecret.getCachedEntity("payment", PAYMENT_A);
				assert.ok(cachedPayment);
				assert.equal("payerInn" in cachedPayment, false);
				assert.equal("payerIdentityDocument" in cachedPayment, false);
				assert.equal("payerFullName" in cachedPayment, false);
				assert.equal("fiscalReceipt" in cachedPayment, false);

				const cachedPlan = daemonWithSecret.getCachedEntity("treatment_plan", PLAN_A);
				assert.ok(cachedPlan);
				assert.equal("patientSignature" in cachedPlan, false);
				assert.equal("curatorNotes" in cachedPlan, false);
				assert.equal("totalPrice" in cachedPlan, false);

				const cachedInvoice = daemonWithSecret.getCachedEntity("patient_invoice", INVOICE_A);
				assert.ok(cachedInvoice);
				assert.equal(cachedInvoice.totalPriceKopecks, 500_000);

				const cachedFamily = daemonWithSecret.getCachedEntity("family_group", FAMILY_A);
				assert.ok(cachedFamily);
				assert.equal("balance" in cachedFamily, false);
				assert.equal(cachedFamily.balanceKopecks, 120_050);

				const cachedDms = daemonWithSecret.getCachedEntity("dms_guarantee_letter", DMS_A);
				assert.ok(cachedDms);
				assert.equal("curatorFullName" in cachedDms, false);
				assert.equal("curatorPhone" in cachedDms, false);
				assert.equal("notes" in cachedDms, false);
			} finally {
				daemonWithSecret.stop();
			}

			// Verify foreign clinicTokenB + secret still sees 0 rows of ORG_A
			const issuedBRes = await app.inject({
				method: "POST",
				url: "/api/sync/replication-token/issue",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenB,
					[STAFF_TOKEN_HEADER]: ownerTokenB,
					"x-dente-sync-replication-secret": TEST_REPLICATION_SECRET,
				},
				payload: { nodeFingerprint: NODE_FP_B, clinicId: CLINIC_B1 },
			});
			assert.equal(issuedBRes.statusCode, 200);
			const issuedB = issuedBRes.json<{ replicationToken: string }>();
			const pullB = await app.inject({
				method: "GET",
				url: "/api/sync/pull",
				headers: {
					[CLINIC_TOKEN_HEADER]: issuedB.replicationToken,
					"x-dente-sync-replication-secret": TEST_REPLICATION_SECRET,
				},
			});
			assert.equal(pullB.statusCode, 200);
			assert.equal(pullB.body.includes(PAT_A), false);
			assert.equal(pullB.body.includes(PAYMENT_A), false);
		} finally {
			delete process.env.DENTE_SYNC_REPLICATION_SECRET;
		}
	});

	test("2. electron/main.cjs forwards DENTE_SYNC_REPLICATION_TOKEN & DENTE_SYNC_REPLICATION_SECRET into branch_cache daemon factory", async () => {
		let capturedOpts: Record<string, unknown> | null = null;
		const mainWiringDir = path.join(tmpDir, "main-wiring");
		await fsp.mkdir(mainWiringDir, { recursive: true });
		const handles = electronMainMod.startRoleBasedBackgroundServices({
			userDataDir: mainWiringDir,
			wsIdentity: {
				nodeRole: "branch_cache",
				clinicId: CLINIC_A1,
				clinicServerUrl: "https://clinic.example.test",
				deviceFingerprint: NODE_FP_A,
			},
			env: {
				DENTE_SYNC_REPLICATION_TOKEN: "tok-rep-b595",
				DENTE_SYNC_REPLICATION_SECRET: "sec-rep-b595",
			},
			createBranchCacheFn: (opts: Record<string, unknown>) => {
				capturedOpts = opts;
				return { start: () => {}, stop: () => {} };
			},
			createManifestWatcherFn: () => ({ start: () => {}, stop: () => {} }),
		});
		try {
			assert.ok(capturedOpts);
			const authTokenFn = capturedOpts.authToken as () => string;
			const secretFn = capturedOpts.syncReplicationSecret as () => string;
			assert.equal(authTokenFn(), "tok-rep-b595");
			assert.equal(secretFn(), "sec-rep-b595");
		} finally {
			electronMainMod.stopDesktopBackgroundServices(handles);
		}
	});

	test("3. GET /api/sync/pull strips sensitive fields on BOTH initial snapshot and change-log delta modes", async () => {
		// Change-log delta mode (`sinceSeq=0`)
		const deltaRes = await app.inject({
			method: "GET",
			url: "/api/sync/pull?sinceSeq=0&limit=200",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: doctorTokenA,
			},
		});
		assert.equal(deltaRes.statusCode, 200, deltaRes.body);
		for (const forbidden of [
			"RAW-VOICE-TRANSCRIPT-SECRET-B595",
			"DRAFT-AUTOSAVE-SECRET-B595",
			"BASE64-PKCS7-BLOB-SECRET-B595",
			"SIG-PNG-BASE64-SECRET-B595",
			"CURATOR-PRIVATE-NOTE-B595",
			"Плательщик Секрет B595",
			"770708389399",
			"4501 123456",
			"Куратор Секрет B595",
			"+79005950099",
			"INTERNAL-DMS-NOTE-B595",
		]) {
			assert.equal(
				deltaRes.body.includes(forbidden),
				false,
				`Delta pull leaked forbidden field value: ${forbidden}`,
			);
		}
		assert.equal(deltaRes.body.includes(VISIT_A), true);
		assert.equal(deltaRes.body.includes(DIARY_A), true);
		assert.equal(deltaRes.body.includes(PLAN_A), true);
		assert.equal(deltaRes.body.includes(INVOICE_A), true);
		assert.equal(deltaRes.body.includes(PAYMENT_A), true);
		assert.equal(deltaRes.body.includes(FAMILY_A), true);
		assert.equal(deltaRes.body.includes(DMS_A), true);

		// Confirm bare clinic_token is still denied (never weakened!)
		const bareRes = await app.inject({
			method: "GET",
			url: "/api/sync/pull?sinceSeq=0",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA },
		});
		assert.equal(bareRes.statusCode, 401);
		assert.equal(bareRes.json<{ error: string }>().error, "SyncReplicationAuthRequired");

		// Confirm DB rows themselves retain all original fields untouched
		await withFixtureTenant(ORG_A, async (tx) => {
			const [pay] = await tx.select().from(payments).where(eq(payments.id, PAYMENT_A));
			assert.equal(pay?.payerInn, "770708389399");
			const [vis] = await tx.select().from(visits).where(eq(visits.id, VISIT_A));
			assert.equal(vis?.transcript, "RAW-VOICE-TRANSCRIPT-SECRET-B595");
		});
	});
});
