/**
 * batch596Audit53And51Fixes6G.test.ts — 6G Real PG18 & FORCE RLS Integration Suite for Batch596.
 *
 * Covers:
 * 1. archiveAndLegacyRestorer: DENTETB1 RAM ceiling (normal 32 MiB / low-spec 16 MiB),
 *    override clamping, non-regular/symlink archive rejection, and valid small DENTETB1 restore.
 * 2. offsiteDeltaPushService: explicit BIP-39 mnemonic key separation from CLINIC_ENCRYPTION_KEY,
 *    fail-closed on invalid mnemonic (all envs) and missing mnemonic in production,
 *    explicit migration opt-in via DENTE_ALLOW_LEGACY_BACKUP_KEY_DERIVATION=1.
 * 3. P&L 5-report consistency: 'certificate' in dashboardRoutes matches totalRevenueKopecks,
 *    financialPnl excludes reasonId=5 (equipment lease) from cashMaterialsKop,
 *    utilizationRoutes removes reasonCode=4 from sanpinKopecks and filters by expenseDate,
 *    executiveKpiQuery counts active chairs only, separates reasonCode=5 to OPEX, filters by expenseDate.
 * 4. doctorStornoHelper + doctorServiceItemCalculator + payrollDatasetAssembly:
 *    exact commission delta on partial/full refunds with salaryPriceKop, clinic_first, doctor_first,
 *    retail_hygiene, and unmatchedStorno overflow conservation in buildDoctorOrderEarningsBreakdown.
 * 5. licensingRoutes: bare pre-PIN clinic_token strips commercial/limit fields while staff_token keeps full DTO.
 * 6. sanpinDaemon/daemonScheduler: exact kopeck summation in runSanpinAndInventoryAudit (0 float drift on 0.10 + 0.20).
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import type { PayrollOrderDto } from "../../routes/payrollModules/payrollTypesAndQueries.js";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import pg from "pg";
import { calculateDoctorPeriodPayroll } from "../../../../../packages/shared/src/finance/payrollModules/doctorPayrollCalculator.js";
import { createServiceStornoItem } from "../../../../../packages/shared/src/finance/payrollModules/doctorStornoHelper.js";
import {
	appointments,
	cashBoxes,
	cashOperations,
	chairs,
	clinics,
	inventoryItems,
	inventoryTransactions,
	organizations,
	organizationSubscriptions,
	patients,
	payments,
	serviceCatalogItems,
	treatmentItems,
	users,
	visits,
	warehouses,
} from "../../db/schema.js";
import { registerDashboardRoutes } from "../../routes/analytics/dashboardRoutes.js";
import { queryExecutiveKpiAndFunnel } from "../../routes/analytics/executiveKpiQuery.js";
import {
	registerUtilizationRoutes,
	sumExpenseCategoryKopecks,
} from "../../routes/analytics/utilizationRoutes.js";
import { registerFinancialPnlRoutes } from "../../routes/financialPnl.js";
import { registerLicensingRoutes } from "../../routes/licensingRoutes.js";
import { buildDoctorOrderEarningsBreakdown } from "../../routes/payrollModules/payrollDatasetAssembly.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { invalidateStaffSessionCache } from "../../security/unifiedAuthPerimeter.js";
import { TENANT_BACKUP_FORMAT } from "../../services/backup/backupCryptoUtils.js";
import {
	deriveDeterministicBackupMnemonic,
	pushOffsiteEncryptedSnapshot,
} from "../../services/backup/offsiteDeltaPushService.js";
import {
	DenteBackupIntegrityError,
	LEGACY_V1_MAX_JSON_BYTES_LOW_SPEC,
	LEGACY_V1_MAX_JSON_BYTES_NORMAL,
	resolveLegacyV1MaxJsonBytes,
	restoreTenantSnapshotStreaming,
} from "../../services/backup/restorerModules/archiveAndLegacyRestorer.js";
import {
	generateMnemonic,
	LocalMockS3Adapter,
	restoreCloudBackup,
} from "../../services/cloudBackupEngine.js";
import { runSanpinAndInventoryAudit } from "../../services/daemons/sanpinDaemon/daemonScheduler.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch596-${crypto.randomUUID()}`;
const ORG_MAIN = fixtureUuid(NS, 1);
const ORG_DR = fixtureUuid(NS, 2);
const CLINIC_MAIN = fixtureUuid(NS, 10);
const CHAIR_ACTIVE = fixtureUuid(NS, 20);
const CHAIR_INACTIVE = fixtureUuid(NS, 21);
const BOX_MAIN = fixtureUuid(NS, 30);
const WH_MAIN = fixtureUuid(NS, 31);
const INV_ITEM = fixtureUuid(NS, 32);
const OWNER_ID = fixtureUuid(NS, 40);
const DOC_ID = fixtureUuid(NS, 41);
const PAT_MAIN = fixtureUuid(NS, 50);
const PAT_DR = fixtureUuid(NS, 51);
const APPT_MAIN = fixtureUuid(NS, 60);
const VISIT_MAIN = fixtureUuid(NS, 61);
const SVC_IMP = fixtureUuid(NS, 70);
const LICENSE_ID = fixtureUuid(NS, 75);

const TEST_SECRET = "batch596-synthetic-auth-secret-0123456789abcdef";
const TEST_BACKUP_KEY = "batch596-clinic-encryption-key-32b-secret-001";

function buildLegacyV1Archive(
	targetPath: string,
	organizationId: string,
	key32: Buffer,
	snapshot: Record<string, unknown>,
): void {
	const iv = crypto.randomBytes(12);
	const cipher = crypto.createCipheriv("aes-256-gcm", key32, iv);
	cipher.setAAD(Buffer.from(`${TENANT_BACKUP_FORMAT}:${organizationId}`, "utf8"));
	const gz = zlib.gzipSync(Buffer.from(JSON.stringify(snapshot), "utf8"));
	const enc = Buffer.concat([cipher.update(gz), cipher.final()]);
	const tag = cipher.getAuthTag();
	const header = Buffer.concat([Buffer.from("DENTETB1", "ascii"), iv, tag]);
	fs.writeFileSync(targetPath, Buffer.concat([header, enc]));
}

describe("Batch596 — Audit53-RO P2 & Audit51-RO Fixes (PG18 6G)", { concurrency: 1 }, () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		CLINIC_ENCRYPTION_KEY: process.env.CLINIC_ENCRYPTION_KEY,
		DENTE_ENCRYPTION_KEYS_JSON: process.env.DENTE_ENCRYPTION_KEYS_JSON,
		CLINIC_ENCRYPTION_KEYS: process.env.CLINIC_ENCRYPTION_KEYS,
		DENTE_CLOUD_BACKUP_MNEMONIC: process.env.DENTE_CLOUD_BACKUP_MNEMONIC,
		DENTE_ALLOW_LEGACY_BACKUP_KEY_DERIVATION: process.env.DENTE_ALLOW_LEGACY_BACKUP_KEY_DERIVATION,
	};

	let app: FastifyInstance;
	let tmpRoot = "";
	let backupDir = "";
	let clinicToken = "";
	let ownerToken = "";
	const now = new Date();
	const todayIsoUtc = now.toISOString().slice(0, 10);
	const prevYearDateIso = `${now.getUTCFullYear() - 1}-06-15`;
	const createdSessions: Array<{ userId: string; orgId: string }> = [];

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.CLINIC_ENCRYPTION_KEY = TEST_BACKUP_KEY;
		delete process.env.DENTE_ENCRYPTION_KEYS_JSON;
		delete process.env.CLINIC_ENCRYPTION_KEYS;
		delete process.env.DENTE_CLOUD_BACKUP_MNEMONIC;
		delete process.env.DENTE_ALLOW_LEGACY_BACKUP_KEY_DERIVATION;
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b596-"));
		backupDir = path.join(tmpRoot, "backups");
		fs.mkdirSync(backupDir, { recursive: true });

		await purgeFixtureOrganizations([ORG_MAIN, ORG_DR]);

		await withFixtureTenant(ORG_MAIN, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_MAIN,
				name: "Клиника Batch596",
				ogrn: "1237700596001",
				clinicMode: "small_clinic",
				clinicSchedule: {
					workdayStart: "09:00",
					workdayEnd: "17:00",
					workingDays: [0, 1, 2, 3, 4, 5, 6],
				},
			});
			await tx.insert(clinics).values({
				id: CLINIC_MAIN,
				organizationId: ORG_MAIN,
				name: "Филиал Основной",
				timezone: "UTC",
			});
			await tx.insert(chairs).values([
				{ id: CHAIR_ACTIVE, organizationId: ORG_MAIN, clinicId: CLINIC_MAIN, name: "Кресло 1", isActive: true },
				{ id: CHAIR_INACTIVE, organizationId: ORG_MAIN, clinicId: CLINIC_MAIN, name: "Кресло Архив", isActive: false },
			]);
			await tx.insert(cashBoxes).values({
				id: BOX_MAIN,
				organizationId: ORG_MAIN,
				name: "Основная",
				type: "main",
				isMain: true,
				isCashless: false,
				balanceKopecks: 0n,
				kkmActive: true,
			});
			await tx.insert(users).values([
				{ id: OWNER_ID, organizationId: ORG_MAIN, fullName: "Владелец B596", role: "owner", isActive: true },
				{ id: DOC_ID, organizationId: ORG_MAIN, fullName: "Врач B596", role: "doctor", isMedicalWorker: true, isActive: true },
			]);
			await tx.insert(patients).values({
				id: PAT_MAIN,
				organizationId: ORG_MAIN,
				fullName: "Тестовый Пациент B596",
				homeClinicId: CLINIC_MAIN,
			});
			await tx.insert(organizationSubscriptions).values({
				organizationId: ORG_MAIN,
				planTier: "small_clinic",
				status: "active",
				licenseId: LICENSE_ID,
				signingKeyId: "kid-b596-01",
				maxChairs: 5,
				maxStaff: 25,
				monthlyPriceKopecks: 1_490_000n,
				featuresJson: ["cloud_sync", "analytics_pro"],
				issuedAt: new Date(now.getTime() - 86_400_000),
				expiresAt: new Date(now.getTime() + 30 * 86_400_000),
				gracePeriodDays: 14,
			});

			// Certificate payment (50_000 kop) included in totalRevenueKopecks
			await tx.insert(payments).values({
				id: fixtureUuid(NS, 80),
				organizationId: ORG_MAIN,
				clinicId: CLINIC_MAIN,
				patientId: PAT_MAIN,
				amountKopecks: 50_000n,
				method: "certificate",
				status: "paid",
				paidAt: now,
				createdAt: now,
				clientMutationId: generateUuidV7(),
			});

			// Expenses:
			// - reasonCode 4 (materials) = 30_000 kop (in current period)
			// - reasonCode 5 (equipment lease) = 100_000 kop (in current period) — must NOT reduce materials COGS!
			// - reasonCode 6 (marketing) = 77_000 kop with createdAt NOW but metadata.expenseDate in previous year — must be excluded!
			await tx.insert(cashOperations).values([
				{
					id: fixtureUuid(NS, 90),
					organizationId: ORG_MAIN,
					cashBoxId: BOX_MAIN,
					operationType: "expense",
					amountKopecks: 30_000n,
					reasonCode: 4,
					metadata: { expenseDate: todayIsoUtc },
					createdAt: now,
				},
				{
					id: fixtureUuid(NS, 91),
					organizationId: ORG_MAIN,
					cashBoxId: BOX_MAIN,
					operationType: "expense",
					amountKopecks: 100_000n,
					reasonCode: 5,
					metadata: { expenseDate: todayIsoUtc, category: "equipment_lease" },
					createdAt: now,
				},
				{
					id: fixtureUuid(NS, 92),
					organizationId: ORG_MAIN,
					cashBoxId: BOX_MAIN,
					operationType: "expense",
					amountKopecks: 77_000n,
					reasonCode: 6,
					metadata: { expenseDate: prevYearDateIso, category: "marketing" },
					createdAt: now,
				},
			]);

			// Inventory consumption = 80_000 kop (actualMaterialsCostKop 80_000 - cashMaterialsKop 30_000 = 50_000 delta)
			await tx.insert(warehouses).values({
				id: WH_MAIN,
				organizationId: ORG_MAIN,
				name: "Основной склад",
			});
			await tx.insert(inventoryItems).values({
				id: INV_ITEM,
				organizationId: ORG_MAIN,
				warehouseId: WH_MAIN,
				name: "Композит тестовый",
				sku: "COMP-596",
				quantity: "10",
			});
			await tx.insert(inventoryTransactions).values({
				id: fixtureUuid(NS, 93),
				organizationId: ORG_MAIN,
				itemId: INV_ITEM,
				inventoryItemId: INV_ITEM,
				transactionType: "auto_deduct",
				qty: "1",
				quantityChanged: "-1",
				unitCostKopecks: 80_000n,
				createdAt: now,
			});

			// Surgical visit with 3 billed implant items: 10n + 20n + 199_033n = 199_063n (0.10 + 0.20 + 1990.33 = 1990.63 exact!)
			await tx.insert(appointments).values({
				id: APPT_MAIN,
				organizationId: ORG_MAIN,
				patientId: PAT_MAIN,
				doctorUserId: DOC_ID,
				chairId: CHAIR_ACTIVE,
				startsAt: new Date(now.getTime() - 3600_000),
				endsAt: now,
				status: "completed",
			});
			await tx.insert(visits).values({
				id: VISIT_MAIN,
				organizationId: ORG_MAIN,
				patientId: PAT_MAIN,
				appointmentId: APPT_MAIN,
				status: "signed",
				createdAt: now,
			});
			await tx.insert(serviceCatalogItems).values({
				id: SVC_IMP,
				organizationId: ORG_MAIN,
				code: "A16.07.054",
				title: "Установка дентального имплантата",
				category: "surgery",
				priceKopecks: 10n,
				basePriceKopecks: 10n,
			});
			await tx.insert(treatmentItems).values([
				{
					id: fixtureUuid(NS, 100),
					organizationId: ORG_MAIN,
					patientId: PAT_MAIN,
					visitId: VISIT_MAIN,
					serviceId: SVC_IMP,
					plannedDoctorUserId: DOC_ID,
					title: "Установка имплантата 1",
					quantity: "1.00",
					unitPriceKopecks: 10n,
					priceKopecks: 10n,
					status: "completed",
				},
				{
					id: fixtureUuid(NS, 101),
					organizationId: ORG_MAIN,
					patientId: PAT_MAIN,
					visitId: VISIT_MAIN,
					serviceId: SVC_IMP,
					plannedDoctorUserId: DOC_ID,
					title: "Установка имплантата 2",
					quantity: "1.00",
					unitPriceKopecks: 20n,
					priceKopecks: 20n,
					status: "completed",
				},
				{
					id: fixtureUuid(NS, 102),
					organizationId: ORG_MAIN,
					patientId: PAT_MAIN,
					visitId: VISIT_MAIN,
					serviceId: SVC_IMP,
					plannedDoctorUserId: DOC_ID,
					title: "Установка имплантата 3",
					quantity: "1.00",
					unitPriceKopecks: 199_033n,
					priceKopecks: 199_033n,
					status: "completed",
				},
			]);
		});

		await withFixtureTenant(ORG_DR, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_DR, name: "Клиника DR B596" });
		});

		const secret = authTokenSecret();
		clinicToken = signToken({ organizationId: ORG_MAIN }, secret, 3600);
		createdSessions.push({ userId: OWNER_ID, orgId: ORG_MAIN });
		ownerToken = (
			await issueStaffSession({
				organizationId: ORG_MAIN,
				user: { id: OWNER_ID, fullName: "Владелец B596", role: "owner" },
			})
		).staffToken;

		app = await createIdempotentTenantTestApp();
		await registerLicensingRoutes(app);
		await registerDashboardRoutes(app);
		await registerUtilizationRoutes(app);
		await registerFinancialPnlRoutes(app);
		await app.ready();
	});

	after(async () => {
		for (const s of createdSessions) invalidateStaffSessionCache(s.userId, s.orgId);
		await app?.close();
		await purgeFixtureOrganizations([ORG_MAIN, ORG_DR]);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) Reflect.deleteProperty(process.env, k);
			else process.env[k] = v;
		}
		resetAuthSecretCacheForTests();
		if (tmpRoot && fs.existsSync(tmpRoot)) {
			fs.rmSync(tmpRoot, { recursive: true, force: true });
		}
	});

	test("1. archiveAndLegacyRestorer enforces low-spec/normal DENTETB1 ceilings, rejects non-regular files, and restores valid small DENTETB1", async () => {
		assert.equal(resolveLegacyV1MaxJsonBytes({}), LEGACY_V1_MAX_JSON_BYTES_NORMAL);
		assert.equal(resolveLegacyV1MaxJsonBytes({ DENTE_LOW_SPEC: "1" }), LEGACY_V1_MAX_JSON_BYTES_LOW_SPEC);
		assert.equal(resolveLegacyV1MaxJsonBytes({}, LEGACY_V1_MAX_JSON_BYTES_NORMAL * 10), LEGACY_V1_MAX_JSON_BYTES_NORMAL);
		assert.equal(resolveLegacyV1MaxJsonBytes({}, 4096), 4096);
		assert.throws(() => resolveLegacyV1MaxJsonBytes({}, 0), RangeError);
		assert.throws(() => resolveLegacyV1MaxJsonBytes({}, -1), RangeError);
		assert.throws(() => resolveLegacyV1MaxJsonBytes({}, 1.5), RangeError);

		const key32 = crypto.createHash("sha256").update(Buffer.from(TEST_BACKUP_KEY, "utf8")).digest();
		const bigLegacyPath = path.join(tmpRoot, "big-legacy.dentalbackup");
		buildLegacyV1Archive(bigLegacyPath, ORG_DR, key32, {
			organizationId: ORG_DR,
			tables: {
				patients: [{ id: PAT_DR, organization_id: ORG_DR, full_name: "А".repeat(4096) }],
			},
		});

		const dbUrl = process.env.DATABASE_URL;
		assert.ok(dbUrl, "DATABASE_URL required for PG18 restore test");
		const pgClient = new pg.Client({ connectionString: dbUrl });
		await pgClient.connect();
		try {
			// Non-regular file (directory) must fail closed
			await assert.rejects(
				() =>
					restoreTenantSnapshotStreaming({
						archivePath: tmpRoot,
						encryptionKey32Bytes: key32,
						expectedOrganizationId: ORG_DR,
						pgClient,
					}),
				(err: unknown) =>
					err instanceof DenteBackupIntegrityError &&
					err.message.includes("regular file"),
			);

			// Oversized DENTETB1 exceeds ceiling and aborts cleanly before DB mutation
			await assert.rejects(
				() =>
					restoreTenantSnapshotStreaming({
						archivePath: bigLegacyPath,
						encryptionKey32Bytes: key32,
						expectedOrganizationId: ORG_DR,
						pgClient,
						maxLegacyJsonBytes: 512,
					}),
				(err: unknown) =>
					err instanceof DenteBackupIntegrityError &&
					err.message.includes("memory safety ceiling") &&
					err.message.includes("DENTETB2"),
			);

			// Valid small DENTETB1 restores into isolated ORG_DR
			const smallLegacyPath = path.join(tmpRoot, "small-legacy.dentalbackup");
			buildLegacyV1Archive(smallLegacyPath, ORG_DR, key32, {
				organizationId: ORG_DR,
				tables: {
					organization: { id: ORG_DR, name: "Клиника DR Restored" },
					patients: [{ id: PAT_DR, organization_id: ORG_DR, full_name: "Восстановленный Пациент" }],
				},
			});
			const restored = await restoreTenantSnapshotStreaming({
				archivePath: smallLegacyPath,
				encryptionKey32Bytes: key32,
				expectedOrganizationId: ORG_DR,
				pgClient,
				maxLegacyJsonBytes: 64 * 1024,
			});
			assert.equal(restored.format, "DENTETB1");
			assert.ok(restored.restoredRows >= 2);
		} finally {
			await pgClient.end();
		}

		const rows = await withFixtureTenant(ORG_DR, (tx) =>
			tx.select({ fullName: patients.fullName }).from(patients).where(eq(patients.id, PAT_DR)),
		);
		assert.equal(rows[0]?.fullName, "Восстановленный Пациент");
	});

	test("2. offsiteDeltaPushService separates explicit BIP-39 mnemonic from CLINIC_ENCRYPTION_KEY and fails closed on invalid/missing prod mnemonic", async () => {
		const s3Dir = path.join(tmpRoot, "s3-b596");
		const s3 = new LocalMockS3Adapter(s3Dir);
		const keyBytes = crypto.createHash("sha256").update(Buffer.from(TEST_BACKUP_KEY, "utf8")).digest();
		const legacyMnemonic = deriveDeterministicBackupMnemonic(keyBytes, ORG_MAIN);
		const explicitMnemonic = generateMnemonic(crypto.randomBytes(16));
		assert.notEqual(explicitMnemonic, legacyMnemonic);

		// Invalid explicit mnemonic -> fail closed (0 objects uploaded!)
		const badRes = await pushOffsiteEncryptedSnapshot({
			organizationId: ORG_MAIN,
			nodeId: "b596-bad",
			storage: s3,
			backupDir,
			mnemonic: "not a valid bip39 recovery phrase",
			env: {},
		});
		assert.equal(badRes.status, "encryption_key_missing");
		assert.equal((await s3.list(`backups/${ORG_MAIN}/`)).length, 0);

		// Production without mnemonic -> fail closed (0 objects uploaded!)
		const prodNoMnemonic = await pushOffsiteEncryptedSnapshot({
			organizationId: ORG_MAIN,
			nodeId: "b596-prod-missing",
			storage: s3,
			backupDir,
			env: { NODE_ENV: "production" },
		});
		assert.equal(prodNoMnemonic.status, "encryption_key_missing");
		assert.equal((await s3.list(`backups/${ORG_MAIN}/`)).length, 0);

		// Production with explicit valid BIP-39 mnemonic -> succeeds with separated key
		const prodExplicit = await pushOffsiteEncryptedSnapshot({
			organizationId: ORG_MAIN,
			nodeId: "b596-prod-explicit",
			storage: s3,
			backupDir,
			env: { NODE_ENV: "production", DENTE_CLOUD_BACKUP_MNEMONIC: explicitMnemonic },
		});
		assert.equal(prodExplicit.status, "uploaded");
		assert.equal(prodExplicit.keyDerivationMode, "explicit_bip39");
		assert.ok(prodExplicit.remoteKey);

		// Decrypts with explicitMnemonic, MUST reject legacyMnemonic derived from CLINIC_ENCRYPTION_KEY
		const restoredOk = await restoreCloudBackup({
			mnemonic: explicitMnemonic,
			orgId: ORG_MAIN,
			ogrn: "1237700596001",
			key: prodExplicit.remoteKey,
			storage: s3,
		});
		assert.equal(restoredOk.plaintext.subarray(0, 8).toString("ascii"), "DENTETB2");
		await assert.rejects(() =>
			restoreCloudBackup({
				mnemonic: legacyMnemonic,
				orgId: ORG_MAIN,
				ogrn: "1237700596001",
				key: prodExplicit.remoteKey,
				storage: s3,
			}),
		);

		// Production with explicit migration opt-in flag allows decrypting/migrating legacy HKDF scheme
		const prodLegacyOptIn = await pushOffsiteEncryptedSnapshot({
			organizationId: ORG_MAIN,
			nodeId: "b596-prod-legacy",
			storage: s3,
			backupDir,
			env: { NODE_ENV: "production", DENTE_ALLOW_LEGACY_BACKUP_KEY_DERIVATION: "1" },
		});
		assert.equal(prodLegacyOptIn.status, "uploaded");
		assert.equal(prodLegacyOptIn.keyDerivationMode, "legacy_clinic_key_hkdf");
		assert.ok(prodLegacyOptIn.remoteKey);
		const restoredLegacy = await restoreCloudBackup({
			mnemonic: legacyMnemonic,
			orgId: ORG_MAIN,
			ogrn: "1237700596001",
			key: prodLegacyOptIn.remoteKey,
			storage: s3,
		});
		assert.equal(restoredLegacy.plaintext.subarray(0, 8).toString("ascii"), "DENTETB2");
	});

	test("3. P&L 5-report consistency: certificate, equipment lease reasonId=5, sanpin reasonCode=4, active chairs, expenseDate filter", async () => {
		const staffHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: ownerToken,
		};

		// Dashboard includes 'certificate' in advanceKopecks so method sums match totalRevenueKopecks
		const dashRes = await app.inject({
			method: "GET",
			url: "/api/analytics/dashboard?range=today",
			headers: staffHeaders,
		});
		assert.equal(dashRes.statusCode, 200, dashRes.body);
		const kpis = dashRes.json().data.kpis;
		assert.equal(kpis.totalRevenueKopecks, 50_000);
		assert.equal(kpis.advanceKopecks, 50_000);
		assert.equal(
			kpis.cashKopecks +
				kpis.cardKopecks +
				kpis.advanceKopecks +
				kpis.sbpKopecks +
				kpis.bankTransferKopecks +
				kpis.insuranceKopecks,
			kpis.totalRevenueKopecks,
		);

		// financialPnl: reasonId=5 (100_000 equipment lease) MUST NOT be subtracted from actualMaterialsCostKop (80_000)
		// Expected expenses: 30_000 cash materials + 50_000 delta materials + 100_000 equipment lease = 180_000 kop
		// Backdated marketing expense (77_000 with expenseDate in prev year) MUST be excluded!
		const pnlRes = await app.inject({
			method: "GET",
			url: `/api/reports/pnl?from=${todayIsoUtc}&to=${todayIsoUtc}`,
			headers: staffHeaders,
		});
		assert.equal(pnlRes.statusCode, 200, pnlRes.body);
		const pnlData = pnlRes.json().data;
		assert.equal(pnlData.netRevenueKopecks, 50_000);
		assert.equal(pnlData.operatingExpensesKopecks, 180_000);

		// utilizationRoutes: reasonCode=4 without sanpin category MUST NOT count in sanpinKopecks
		const catTotals = sumExpenseCategoryKopecks([
			{ category: null, reasonCode: 4, totalKopecks: 30_000n },
			{ category: "sanpin", reasonCode: 8, totalKopecks: 12_000n },
		]);
		assert.equal(catTotals.sanpinKopecks, 12_000);

		// executiveKpiQuery: active chairs only (1, not 2); expenseDate excludes prev-year marketing (77_000); reasonCode=5 stays in OPEX (100_000)
		const dayStart = new Date(`${todayIsoUtc}T00:00:00.000Z`);
		const dayEnd = new Date(`${todayIsoUtc}T23:59:59.999Z`);
		const exec = await queryExecutiveKpiAndFunnel(
			ORG_MAIN,
			{ execPeriod: "day", startDate: dayStart, endDate: dayEnd, daysCount: 1 },
			1,
		);
		assert.equal(exec.kpis.totalChairsCount, 1);
		assert.equal(exec.kpis.opexKopecks, 100_000);
	});

	test("4. doctorStornoHelper, doctorServiceItemCalculator & buildDoctorOrderEarningsBreakdown preserve exact IDENT storno delta and overflow conservation", () => {
		const baseItem = {
			id: "srv-1",
			dateIso: "2026-11-10",
			patientName: "Тест",
			medicalCardNumber: "001",
			serviceNameRu: "Коронка",
			category: "therapy" as const,
			grossRevenueKop: 100_000,
			listPriceKop: 100_000,
			salaryPriceKop: 60_000,
			discountKop: 0,
			paidAmountKop: 100_000,
			actuallyPaidGrossKop: 100_000,
			refundedAmountKop: 40_000,
			labCostKop: 0,
			materialCostKop: 0,
			doctorId: "doc-1",
		};

		// Proportional with salaryPriceKop=60_000, refund=40_000 (40%): pre=18_000, post=10_800 -> storno=7_200 (NOT 12_000!)
		const prop = calculateDoctorPeriodPayroll({
			doctorId: "doc-1",
			doctorName: "Врач",
			specialtyId: "therapist",
			periodStartIso: "2026-11-01",
			periodEndIso: "2026-11-30",
			customBasePercentage: 30,
			identSalaryModel: "net_proportional_discount",
			cashAdvancePolicy: "proportional",
			services: [baseItem],
		});
		assert.equal(prop.earnedBaseCommissionKop, 10_800);
		assert.equal(prop.stornoItems[0]?.stornoCommissionKop, 7_200);

		// doctor_first: paid=100_000, refund=30_000 -> netPaid=70_000 >= salaryPriceKop=60_000 -> storno=0!
		const docFirst = calculateDoctorPeriodPayroll({
			doctorId: "doc-1",
			doctorName: "Врач",
			specialtyId: "therapist",
			periodStartIso: "2026-11-01",
			periodEndIso: "2026-11-30",
			customBasePercentage: 30,
			identSalaryModel: "net_proportional_discount",
			cashAdvancePolicy: "doctor_first",
			services: [{ ...baseItem, refundedAmountKop: 30_000 }],
		});
		assert.equal(docFirst.earnedBaseCommissionKop, 18_000);
		assert.equal(docFirst.stornoItems[0]?.stornoCommissionKop, 0);

		// clinic_first: list=100_000, salary=60_000 (clinicCost=40_000), paid=50_000 (pre=10_000 -> 3_000), refund=20_000 (netPaid=30_000 -> post=0) -> storno=3_000!
		const clinicFirst = calculateDoctorPeriodPayroll({
			doctorId: "doc-1",
			doctorName: "Врач",
			specialtyId: "therapist",
			periodStartIso: "2026-11-01",
			periodEndIso: "2026-11-30",
			customBasePercentage: 30,
			identSalaryModel: "net_proportional_discount",
			cashAdvancePolicy: "clinic_first",
			services: [{ ...baseItem, paidAmountKop: 50_000, actuallyPaidGrossKop: 50_000, refundedAmountKop: 20_000 }],
		});
		assert.equal(clinicFirst.earnedBaseCommissionKop, 0);
		assert.equal(clinicFirst.stornoItems[0]?.stornoCommissionKop, 3_000);

		// Full refund with salaryPriceKop=60_000 -> storno=18_000 (NOT 30_000!)
		const fullRef = calculateDoctorPeriodPayroll({
			doctorId: "doc-1",
			doctorName: "Врач",
			specialtyId: "therapist",
			periodStartIso: "2026-11-01",
			periodEndIso: "2026-11-30",
			customBasePercentage: 30,
			identSalaryModel: "net_proportional_discount",
			cashAdvancePolicy: "proportional",
			services: [{ ...baseItem, refundedAmountKop: 100_000, isRefunded: true }],
		});
		assert.equal(fullRef.earnedBaseCommissionKop, 0);
		assert.equal(fullRef.stornoItems[0]?.stornoCommissionKop, 18_000);

		// 7-arg backward compatibility still works
		const legacyStorno = createServiceStornoItem(baseItem, 100_000, 40_000, false, 0, 0, 30);
		assert.equal(legacyStorno.stornoCommissionKop, 12_000);

		// Overflow conservation in buildDoctorOrderEarningsBreakdown
		const orders: PayrollOrderDto[] = [
			{
				id: "ord-1",
				visitId: "vis-1",
				dateIso: "2026-11-10",
				patientName: "Тест",
				medicalCardNumber: "001",
				serviceNameRu: "Услуга 1",
				category: "therapy",
				categoryLabelRu: "Терапия",
				grossKopecks: 100_000,
				labCostKopecks: 0,
				materialCostKopecks: 0,
				isPaid54Fz: true,
				paidKopecks: 100_000,
				doctorId: "doc-1",
			},
		];
		const breakdown = buildDoctorOrderEarningsBreakdown({
			orders,
			stornoItems: [
				{
					id: "st-1",
					serviceId: "pay-1",
					dateIso: "2026-11-11",
					serviceNameRu: "Возврат",
					receiptNumber: "1",
					reasonRu: "Возврат",
					refundedGrossKop: 50_000,
					stornoCommissionKop: 40_000, // exceeds 30% * 100_000 = 30_000
					labelRu: "Сторно",
				},
			],
			refundVisitIdByPaymentId: { "pay-1": "vis-1" },
			identSalaryModel: "net_proportional_discount",
			cashAdvancePolicy: "proportional",
			payoutModel: "percentage",
			resolveCommissionPercent: () => 30,
		});
		assert.equal(breakdown.byOrderId.get("ord-1")?.earnedKop, 0);
		assert.equal(breakdown.unmatchedStornoCommissionKop, 10_000);
	});

	test("5. licensingRoutes strips commercial/limit fields for bare pre-PIN clinic_token and preserves full DTO for staff_token", async () => {
		const prePinRes = await app.inject({
			method: "GET",
			url: "/api/licensing/status",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
		});
		assert.equal(prePinRes.statusCode, 200, prePinRes.body);
		const prePinLicense: Record<string, unknown> = prePinRes.json().license;
		assert.equal(prePinLicense.status, "active");
		assert.equal(prePinLicense.planTier, "small_clinic");
		assert.equal(prePinLicense.canReadClinical, true);
		assert.equal(prePinLicense.canWriteClinical, true);
		assert.equal(prePinLicense.canCheckoutCashbox, true);
		for (const sensitiveKey of [
			"organizationId",
			"monthlyPriceKopecks",
			"licenseId",
			"keyId",
			"maxChairs",
			"maxStaff",
			"issuedAt",
			"expiresAt",
			"graceEndsAt",
			"features",
		]) {
			assert.equal(
				sensitiveKey in prePinLicense,
				false,
				`Pre-PIN bare clinic_token must NOT expose ${sensitiveKey}`,
			);
		}

		const staffRes = await app.inject({
			method: "GET",
			url: "/api/licensing/status",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerToken,
			},
		});
		assert.equal(staffRes.statusCode, 200, staffRes.body);
		const staffLicense: Record<string, unknown> = staffRes.json().license;
		assert.equal(staffLicense.monthlyPriceKopecks, 1_490_000);
		assert.equal(staffLicense.maxChairs, 5);
		assert.equal(staffLicense.maxStaff, 25);
		assert.equal(staffLicense.licenseId, LICENSE_ID);
		assert.equal(staffLicense.keyId, "kid-b596-01");
	});

	test("6. sanpinDaemon/daemonScheduler sums discrepancy prices in integer kopecks without float drift (0.10 + 0.20 + 1990.33 = 1990.63)", async () => {
		const digests = await runSanpinAndInventoryAudit({
			organizationId: ORG_MAIN,
			now,
			lookbackHours: 2,
			timezone: "UTC",
		});
		assert.equal(digests.length, 1);
		const digest = digests[0];
		assert.ok(digest);
		assert.equal(digest.summary.totalEstimatedDiscrepancyRub, 1990.63);
	});
});
