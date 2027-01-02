/**
 * batch592Audit53PayrollCapBackupDeployNetwork6G.test.ts
 *
 * Real PG18 + Fastify + Electron CJS 6G regression suite for Batch592 (Audit53-RO):
 * 1. Art. 137/138 TK RF cap across 2 consecutive periods (batch/single close + AI payout_payroll):
 *    writes & pays `mainPayoutKop` (never `signedNetBalanceKop`), avoids double deduction,
 *    persists `commCtx.basePercent` and real actor `fullName` in `cash_operations`.
 * 2. Split-month payroll close (`2026-03-16..2026-04-15`) marks April pending clawback
 *    applied by period end month (`2026-04`), preventing double clawback in next period.
 * 3. `backupRoutes`: omits absolute `filePath` on create, reports `mediaVaultStatus: "degraded"`
 *    + `warning` on media failure, rejects symlinks/junctions via `lstat` on list/restore,
 *    honestly reports `dbRestored: true` when post-commit media restore fails.
 * 4. `backupSnapshotRoutes`: checks `clusterMeta` BEFORE generating snapshot (0 temp file written
 *    on 503), cleans temp `.dentalbackup` after streaming completes; `pruneOldBackups(days, dir)`
 *    targets custom `backupDir`.
 * 5. `networkConsolidatedPnlService`: avoids double-counting `reasonCode=4` materials (without
 *    subtracting `reasonCode=5` equipment lease), uses `coalesce(completedAt, createdAt)` for lab orders,
 *    uses `clinicSchedule` working hours, honors SQL `expenseDate` window; `networkPnlAndClearingRoutes`
 *    honors `roleMatrixOverrides`; `toExactIntKopecks` throws `NetworkDomainError` on invalid input;
 *    `doctorPerformance` aligns `unattributedRevenueKopecks` sign with `unattributedRevenueRub`.
 * 6. `electron/src/resourceLeaseArbitrator.cjs` emits `DENTE_LOW_SPEC: "1"` on 4 GB potato tier.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";
import { and, desc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { calculateDoctorPeriodPayroll } from "@dental/shared";
import { handleManageStaffAnalytics } from "../../ai/dentalTools/databaseModules/manageStaffAnalyticsTool.js";
import { applyHddPerformanceDefaults } from "../../lib/hddPerformanceConfig.js";
import { endPool } from "../../db/client.js";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	appointments,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	chairs,
	clinics,
	clinicSettingsV2,
	doctorCommissions,
	doctorPayrollStatements,
	inventoryItems,
	inventoryTransactions,
	labOrders,
	organizations,
	patients,
	payments,
	payrollClawbackAdjustments,
	treatmentItems,
	treatmentPlans,
	users,
	visits,
	warehouses,
} from "../../db/schema.js";
import { registerBackupSnapshotRoutes } from "../../routes/backupSnapshotRoutes.js";
import { registerNetworkPnlAndClearingRoutes } from "../../routes/network/networkPnlAndClearingRoutes.js";
import { closeSettlementHandler } from "../../routes/payrollModules/payrollSettlementHandlers.js";
import { reopenSettlementPeriodInDb } from "../../routes/payrollSettlementDbQueries.js";
import { registerBackupRoutes } from "../../routes/settings/backupRoutes.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { invalidateRoleMatrixCache } from "../../security/permissionsModules/permissionGuards.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { pruneOldBackups } from "../../services/backup/backupCryptoUtils.js";
import { getNetworkConsolidatedPnlInTx } from "../../services/network/networkConsolidatedPnlService.js";
import { NetworkDomainError, toExactIntKopecks } from "../../services/network/networkHelpers.js";
import { doctorPerformance } from "../../services/reports/managerReports/doctorReports.js";
import { WARM_STANDBY_SETTING_KEY } from "../../services/sync/warmLanStandbyService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");
const requireFromRoot = createRequire(path.join(REPO_ROOT, "noop.js"));
const { resolveMemoryGovernorProfile } = requireFromRoot(
	path.join(REPO_ROOT, "electron/src/resourceLeaseArbitrator.cjs"),
) as {
	resolveMemoryGovernorProfile: (opts: {
		totalMemoryBytes: number;
		env: Record<string, string>;
	}) => {
		tier: string;
		env: Record<string, string>;
	};
};

const NS = `b592-${crypto.randomUUID()}`;
const TEST_SECRET = "b592-synthetic-auth-secret-".padEnd(48, "k");
const TEST_ENC_KEY = "b592-backup-enc-key-32bytes-min!";
const STANDBY_TOKEN = "b592-standby-pull-token-0123456789abcdef";

const ORG_PAYROLL = fixtureUuid(NS, 1);
const CLINIC_PAY = fixtureUuid(NS, 2);
const OWNER_PAY = fixtureUuid(NS, 3);
const DOC_CAP_A = fixtureUuid(NS, 4);
const DOC_CAP_B = fixtureUuid(NS, 5);
const DOC_SPLIT = fixtureUuid(NS, 6);
const DOC_AI = fixtureUuid(NS, 7);
const PAT_PAY = fixtureUuid(NS, 8);
const BOX_PAY = fixtureUuid(NS, 9);
const SHIFT_PAY = fixtureUuid(NS, 10);

const ORG_BACKUP = fixtureUuid(NS, 101);
const OWNER_BACKUP = fixtureUuid(NS, 102);

const ORG_NET = fixtureUuid(NS, 201);
const CLINIC_NET_A = fixtureUuid(NS, 202);
const OWNER_NET = fixtureUuid(NS, 203);
const ACCOUNTANT_NET = fixtureUuid(NS, 204);
const DIRECTOR_NET = fixtureUuid(NS, 205);
const ADMIN_NET = fixtureUuid(NS, 206);
const CHAIR_NET = fixtureUuid(NS, 207);
const WH_NET = fixtureUuid(NS, 208);
const INV_ITEM_NET = fixtureUuid(NS, 209);
const PAT_NET = fixtureUuid(NS, 210);
const DOC_NET = fixtureUuid(NS, 211);

const ALL_ORGS = [ORG_PAYROLL, ORG_BACKUP, ORG_NET];

async function seedCompletedPaidVisit(params: {
	orgId: string;
	doctorId: string;
	patientId: string;
	idx: number;
	paidAtIso: string;
	amountKopecks: bigint;
}): Promise<void> {
	const apptId = fixtureUuid(NS, 500 + params.idx * 10);
	const visitId = fixtureUuid(NS, 501 + params.idx * 10);
	const planId = fixtureUuid(NS, 502 + params.idx * 10);
	const itemId = fixtureUuid(NS, 503 + params.idx * 10);
	const payId = fixtureUuid(NS, 504 + params.idx * 10);
	const startsAt = new Date(params.paidAtIso);
	const endsAt = new Date(startsAt.getTime() + 60 * 60_000);
	await withFixtureTenant(params.orgId, async (tx) => {
		await tx.insert(appointments).values({
			id: apptId,
			organizationId: params.orgId,
			patientId: params.patientId,
			doctorUserId: params.doctorId,
			startsAt,
			endsAt,
			status: "completed",
		});
		await tx.insert(visits).values({
			id: visitId,
			organizationId: params.orgId,
			patientId: params.patientId,
			appointmentId: apptId,
			status: "signed",
			signedAt: endsAt,
			createdAt: startsAt,
		});
		await tx.insert(treatmentPlans).values({
			id: planId,
			organizationId: params.orgId,
			patientId: params.patientId,
			doctorId: params.doctorId,
			title: `План ${params.idx}`,
			name: `План ${params.idx}`,
			status: "Approved",
		});
		await tx.insert(treatmentItems).values({
			id: itemId,
			organizationId: params.orgId,
			patientId: params.patientId,
			treatmentPlanId: planId,
			visitId,
			title: `Услуга ${params.idx}`,
			priceKopecks: params.amountKopecks,
			unitPriceKopecks: params.amountKopecks,
			quantity: "1",
			status: "completed",
		});
		await tx.insert(payments).values({
			id: payId,
			organizationId: params.orgId,
			patientId: params.patientId,
			visitId,
			amountKopecks: params.amountKopecks,
			method: "card",
			status: "paid",
			paidAt: startsAt,
			createdAt: startsAt,
		});
	});
}

function makeStaffHeaders(
	orgId: string,
	staffToken: string,
	extra?: Record<string, string>,
): Record<string, string> {
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId: orgId, type: "clinic" }, TEST_SECRET, 3600),
		[STAFF_TOKEN_HEADER]: staffToken,
		...extra,
	};
}

describe("Batch592 Audit53-RO — Payroll TK 137 Cap, Split-Month Clawback, Backup DR, Network PnL & Low-Spec (6G)", { concurrency: 1 }, () => {
	const savedEnv: Record<string, string | undefined> = {};
	let tmpRoot = "";
	let backupDir = "";
	let customPruneDir = "";
	let payrollApp: FastifyInstance;
	let backupApp: FastifyInstance;
	let networkApp: FastifyInstance;
	let ownerPayToken = "";
	let ownerBackupToken = "";
	let ownerNetToken = "";
	let accountantNetToken = "";
	let directorNetToken = "";
	let adminNetToken = "";
	const { privateKey } = crypto.generateKeyPairSync("ed25519");

	before(async () => {
		for (const k of [
			"NODE_ENV",
			"AUTH_TOKEN_SECRET",
			"DENTE_DEV_ALLOW_HEADER_ORG",
			"DENTE_CLINICAL_ALLOW_UNGUARDED_READS",
			"DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS",
			"CLINIC_ENCRYPTION_KEY",
			"DENTE_BACKUP_DIR",
			"DENTE_WARM_STANDBY_PULL_TOKEN",
			"DENTE_WARM_STANDBY_ORGANIZATION_ID",
			"DENTE_WARM_STANDBY_SNAPSHOT_SIGNING_KEY_PEM",
		]) {
			savedEnv[k] = process.env[k];
		}

		tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-b592-"));
		backupDir = path.join(tmpRoot, "backups");
		customPruneDir = path.join(tmpRoot, "custom-backups");
		await fsp.mkdir(backupDir, { recursive: true });
		await fsp.mkdir(customPruneDir, { recursive: true });

		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.CLINIC_ENCRYPTION_KEY = TEST_ENC_KEY;
		process.env.DENTE_BACKUP_DIR = backupDir;
		process.env.DENTE_WARM_STANDBY_PULL_TOKEN = STANDBY_TOKEN;
		process.env.DENTE_WARM_STANDBY_ORGANIZATION_ID = ORG_BACKUP;
		process.env.DENTE_WARM_STANDBY_SNAPSHOT_SIGNING_KEY_PEM = privateKey
			.export({ type: "pkcs8", format: "pem" })
			.toString();

		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();
		invalidateRoleMatrixCache();
		await purgeFixtureOrganizations(ALL_ORGS);

		// 1. Seed Payroll org
		await withFixtureTenant(ORG_PAYROLL, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_PAYROLL,
				name: "Клиника Зарплата Б592",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_PAY,
				organizationId: ORG_PAYROLL,
				name: "Основной филиал",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{ id: OWNER_PAY, organizationId: ORG_PAYROLL, fullName: "Смирнова Анна Петровна", role: "owner", isActive: true },
				{ id: DOC_CAP_A, organizationId: ORG_PAYROLL, fullName: "Врач Лимит А", role: "doctor", isActive: true, isMedicalWorker: true, specialties: ["therapy"] },
				{ id: DOC_CAP_B, organizationId: ORG_PAYROLL, fullName: "Врач Лимит Б", role: "doctor", isActive: true, isMedicalWorker: true, specialties: ["therapy"] },
				{ id: DOC_SPLIT, organizationId: ORG_PAYROLL, fullName: "Врач Сплит-Месяц", role: "doctor", isActive: true, isMedicalWorker: true, specialties: ["therapy"] },
				{ id: DOC_AI, organizationId: ORG_PAYROLL, fullName: "Врач ИИ Выплата", role: "doctor", isActive: true, isMedicalWorker: true, specialties: ["therapy"] },
			]);
			await tx.insert(patients).values({
				id: PAT_PAY,
				organizationId: ORG_PAYROLL,
				fullName: "Пациент Б592",
				phone: "+79001112201",
			});
			await tx.insert(doctorCommissions).values([
				{ organizationId: ORG_PAYROLL, userId: DOC_CAP_A, doctorId: DOC_CAP_A, commissionPercent: "30", commissionPct: "30", isActive: true, effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
				{ organizationId: ORG_PAYROLL, userId: DOC_CAP_B, doctorId: DOC_CAP_B, commissionPercent: "30", commissionPct: "30", isActive: true, effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
				{ organizationId: ORG_PAYROLL, userId: DOC_SPLIT, doctorId: DOC_SPLIT, commissionPercent: "30", commissionPct: "30", isActive: true, effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
				{ organizationId: ORG_PAYROLL, userId: DOC_AI, doctorId: DOC_AI, commissionPercent: "30", commissionPct: "30", isActive: true, effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
			]);
			await tx.insert(cashBoxes).values({
				id: BOX_PAY,
				organizationId: ORG_PAYROLL,
				branchId: CLINIC_PAY,
				name: "Главная касса Б592",
				type: "main",
				isMain: true,
				isLocked: false,
				balanceKopecks: 10_000_000n,
			});
			await tx.insert(cashBoxShifts).values({
				id: SHIFT_PAY,
				organizationId: ORG_PAYROLL,
				cashBoxId: BOX_PAY,
				openedByUserId: OWNER_PAY,
				status: "open",
				openedAt: new Date("2026-03-01T06:00:00.000Z"),
			});
			// Prior closed statement debt for DOC_CAP_A (80_000 < 261_000) and DOC_CAP_B (300_000 > 261_000) and DOC_AI (80_000)
			await tx.insert(doctorPayrollStatements).values([
				{
					id: fixtureUuid(NS, 21),
					organizationId: ORG_PAYROLL,
					doctorId: DOC_CAP_A,
					period: "2026-02",
					grossRevenueKopecks: 0n,
					categoryPercent: 30,
					netPayoutKopecks: 0n,
					negativeCarryOverKopecks: 80_000n,
					isFinalized: true,
				},
				{
					id: fixtureUuid(NS, 22),
					organizationId: ORG_PAYROLL,
					doctorId: DOC_CAP_B,
					period: "2026-02",
					grossRevenueKopecks: 0n,
					categoryPercent: 30,
					netPayoutKopecks: 0n,
					negativeCarryOverKopecks: 300_000n,
					isFinalized: true,
				},
				{
					id: fixtureUuid(NS, 23),
					organizationId: ORG_PAYROLL,
					doctorId: DOC_AI,
					period: "2026-02",
					grossRevenueKopecks: 0n,
					categoryPercent: 30,
					netPayoutKopecks: 0n,
					negativeCarryOverKopecks: 80_000n,
					isFinalized: true,
				},
			]);
			// Original Feb payment backing the April pending clawback for DOC_SPLIT
			const splitOrigPayId = fixtureUuid(NS, 25);
			await tx.insert(payments).values({
				id: splitOrigPayId,
				organizationId: ORG_PAYROLL,
				patientId: PAT_PAY,
				amountKopecks: 66_667n,
				method: "card",
				status: "paid",
				paidAt: new Date("2026-02-10T10:00:00.000Z"),
				createdAt: new Date("2026-02-10T10:00:00.000Z"),
			});
			// April pending clawback for split-month period 2026-03-16..2026-04-15
			await tx.insert(payrollClawbackAdjustments).values({
				id: fixtureUuid(NS, 24),
				organizationId: ORG_PAYROLL,
				doctorId: DOC_SPLIT,
				originalPaymentId: splitOrigPayId,
				sourcePeriodMonth: "2026-02",
				targetPeriodMonth: "2026-04",
				refundAmountKopecks: 66_667n,
				clawbackAmountKopecks: 20_000n,
				status: "pending",
				reason: "Возврат апреля в окне март-апрель",
			});
		});

		// DOC_CAP_A: March & April 1_000_000 revenue each (30% = 300_000 gross, 39_000 NDFL, 261_000 netAfterTax, 20% cap = 52_200)
		await seedCompletedPaidVisit({ orgId: ORG_PAYROLL, doctorId: DOC_CAP_A, patientId: PAT_PAY, idx: 1, paidAtIso: "2026-03-10T10:00:00.000Z", amountKopecks: 1_000_000n });
		await seedCompletedPaidVisit({ orgId: ORG_PAYROLL, doctorId: DOC_CAP_A, patientId: PAT_PAY, idx: 2, paidAtIso: "2026-04-10T10:00:00.000Z", amountKopecks: 1_000_000n });
		// DOC_CAP_B: March & April 1_000_000 revenue with 300_000 debt (> 261_000 netAfterTax, signedNetBalanceKop = -39_000 in Mar, 13_200 in Apr)
		await seedCompletedPaidVisit({ orgId: ORG_PAYROLL, doctorId: DOC_CAP_B, patientId: PAT_PAY, idx: 3, paidAtIso: "2026-03-12T10:00:00.000Z", amountKopecks: 1_000_000n });
		await seedCompletedPaidVisit({ orgId: ORG_PAYROLL, doctorId: DOC_CAP_B, patientId: PAT_PAY, idx: 7, paidAtIso: "2026-04-12T10:00:00.000Z", amountKopecks: 1_000_000n });
		// DOC_SPLIT: 2026-03-20 (inside 2026-03-16..2026-04-15) and 2026-04-20 (next period)
		await seedCompletedPaidVisit({ orgId: ORG_PAYROLL, doctorId: DOC_SPLIT, patientId: PAT_PAY, idx: 4, paidAtIso: "2026-03-20T10:00:00.000Z", amountKopecks: 1_000_000n });
		await seedCompletedPaidVisit({ orgId: ORG_PAYROLL, doctorId: DOC_SPLIT, patientId: PAT_PAY, idx: 5, paidAtIso: "2026-04-20T10:00:00.000Z", amountKopecks: 1_000_000n });
		// DOC_AI: March 1_000_000 revenue with 80_000 debt
		await seedCompletedPaidVisit({ orgId: ORG_PAYROLL, doctorId: DOC_AI, patientId: PAT_PAY, idx: 6, paidAtIso: "2026-03-15T10:00:00.000Z", amountKopecks: 1_000_000n });

		// Ensure test 2 exercises AI payout_payroll on an open period (test 1's batch close for "all" finalized 2026-03 for DOC_AI;
		// under F-01 conflict protection, a second close with a new idempotency key correctly returns 409 PayrollStatementAlreadyFinalized).
		ownerPayToken = (
			await issueStaffSession({
				organizationId: ORG_PAYROLL,
				user: { id: OWNER_PAY, fullName: "Смирнова Анна Петровна", role: "owner" },
			})
		).staffToken;

		// 2. Seed Backup org
		await withFixtureTenant(ORG_BACKUP, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_BACKUP,
				name: "Клиника Бэкап Б592",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values({
				id: OWNER_BACKUP,
				organizationId: ORG_BACKUP,
				fullName: "Владелец Бэкапа",
				role: "owner",
				isActive: true,
			});
		});
		ownerBackupToken = (
			await issueStaffSession({
				organizationId: ORG_BACKUP,
				user: { id: OWNER_BACKUP, fullName: "Владелец Бэкапа", role: "owner" },
			})
		).staffToken;

		// 3. Seed Network org
		await withFixtureTenant(ORG_NET, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_NET,
				name: "Клиника Сеть Б592",
				inn: "7701234567",
				clinicMode: "network_clinic",
				clinicSchedule: {
					workdayStart: "09:00",
					workdayEnd: "21:00",
					workingDays: [1, 2, 3, 4, 5, 6],
				},
				workspaceFeatureFlags: {
					roleMatrixOverrides: {
						accountant: { "analytics.pnl": false },
						director: { "analytics.pnl": true },
					},
				},
			});
			await tx.insert(clinics).values({
				id: CLINIC_NET_A,
				organizationId: ORG_NET,
				name: "Филиал А",
				timezone: "Europe/Moscow",
				legalInn: "7701234567",
			});
			await tx.insert(users).values([
				{ id: OWNER_NET, organizationId: ORG_NET, fullName: "Владелец Сети", role: "owner", isActive: true },
				{ id: ACCOUNTANT_NET, organizationId: ORG_NET, fullName: "Бухгалтер Сети", role: "accountant", isActive: true },
				{ id: DIRECTOR_NET, organizationId: ORG_NET, fullName: "Директор Сети", role: "director", isActive: true },
				{ id: ADMIN_NET, organizationId: ORG_NET, fullName: "Админ Сети", role: "admin", isActive: true },
				{ id: DOC_NET, organizationId: ORG_NET, fullName: "Врач Сети", role: "doctor", isActive: true },
			]);
			await tx.insert(patients).values({
				id: PAT_NET,
				organizationId: ORG_NET,
				fullName: "Пациент Сеть Б592",
				phone: "+79001112202",
			});
			await tx.insert(chairs).values({
				id: CHAIR_NET,
				organizationId: ORG_NET,
				clinicId: CLINIC_NET_A,
				name: "Кресло А1",
				isActive: true,
			});
			await tx.insert(warehouses).values({
				id: WH_NET,
				organizationId: ORG_NET,
				clinicId: CLINIC_NET_A,
				name: "Склад А",
			});
			await tx.insert(inventoryItems).values({
				id: INV_ITEM_NET,
				organizationId: ORG_NET,
				name: "Композит Б592",
				sku: "B592-CMP",
				quantity: "10",
				unitCostKopecks: 50_000n,
			});
			// 3 units consumed = 150_000 kopecks
			await tx.insert(inventoryTransactions).values({
				organizationId: ORG_NET,
				warehouseId: WH_NET,
				itemId: INV_ITEM_NET,
				inventoryItemId: INV_ITEM_NET,
				transactionType: "auto_deduct",
				qty: "-3",
				quantityChanged: "-3",
				unitCostKopecks: 50_000n,
				createdAt: new Date("2026-09-10T10:00:00.000Z"),
			});
			// Cash box + expenses: reasonCode=4 (materials 100_000) + reasonCode=5 (equipment lease 40_000)
			const boxNetId = fixtureUuid(NS, 220);
			await tx.insert(cashBoxes).values({
				id: boxNetId,
				organizationId: ORG_NET,
				branchId: CLINIC_NET_A,
				name: "Касса Сеть",
				type: "main",
				isMain: true,
				balanceKopecks: 5_000_000n,
			});
			await tx.insert(cashOperations).values([
				{
					organizationId: ORG_NET,
					clinicId: CLINIC_NET_A,
					cashBoxId: boxNetId,
					operationType: "expense",
					amountKopecks: 100_000n,
					balanceBeforeKopecks: 5_000_000n,
					balanceAfterKopecks: 4_900_000n,
					reasonCode: 4,
					reasonText: "Закупка материалов",
					metadata: { expenseDate: "2026-09-05" },
					createdAt: new Date("2026-09-05T10:00:00.000Z"),
				},
				{
					organizationId: ORG_NET,
					clinicId: CLINIC_NET_A,
					cashBoxId: boxNetId,
					operationType: "expense",
					amountKopecks: 40_000n,
					balanceBeforeKopecks: 4_900_000n,
					balanceAfterKopecks: 4_860_000n,
					reasonCode: 5,
					reasonText: "Лизинг установки",
					metadata: { expenseDate: "2026-09-06" },
					createdAt: new Date("2026-09-06T10:00:00.000Z"),
				},
				// Old 2025 expense must be excluded by SQL filter
				{
					organizationId: ORG_NET,
					clinicId: CLINIC_NET_A,
					cashBoxId: boxNetId,
					operationType: "expense",
					amountKopecks: 999_000n,
					balanceBeforeKopecks: 4_860_000n,
					balanceAfterKopecks: 3_861_000n,
					reasonCode: 10,
					reasonText: "Старый расход 2025",
					metadata: { expenseDate: "2025-01-10" },
					createdAt: new Date("2025-01-10T10:00:00.000Z"),
				},
			]);
			// Lab order created in August, completed in September -> attributed to September!
			await tx.insert(labOrders).values({
				organizationId: ORG_NET,
				patientId: PAT_NET,
				doctorId: DOC_NET,
				secureToken: `b592-lab-${crypto.randomUUID().slice(0, 8)}`,
				status: "completed",
				isWarranty: false,
				labCostKopecks: 77_000n,
				createdAt: new Date("2026-08-20T10:00:00.000Z"),
				completedAt: new Date("2026-09-05T10:00:00.000Z"),
			});
			// Unlinked refund for doctorReports sign consistency check
			await tx.insert(payments).values({
				organizationId: ORG_NET,
				clinicId: CLINIC_NET_A,
				patientId: PAT_NET,
				visitId: null,
				documentId: null,
				amountKopecks: 250_000n,
				method: "card",
				status: "refunded",
				paidAt: new Date("2026-09-15T10:00:00.000Z"),
			});
		});

		ownerNetToken = (await issueStaffSession({ organizationId: ORG_NET, user: { id: OWNER_NET, fullName: "Владелец Сети", role: "owner" } })).staffToken;
		accountantNetToken = (await issueStaffSession({ organizationId: ORG_NET, user: { id: ACCOUNTANT_NET, fullName: "Бухгалтер Сети", role: "accountant" } })).staffToken;
		directorNetToken = (await issueStaffSession({ organizationId: ORG_NET, user: { id: DIRECTOR_NET, fullName: "Директор Сети", role: "director" } })).staffToken;
		adminNetToken = (await issueStaffSession({ organizationId: ORG_NET, user: { id: ADMIN_NET, fullName: "Админ Сети", role: "admin" } })).staffToken;

		// Build isolated Fastify apps
		payrollApp = createTenantTestApp();
		payrollApp.post("/api/payroll/settlement/close", async (req, reply) => closeSettlementHandler(req, reply));
		await payrollApp.ready();

		backupApp = createTenantTestApp();
		registerBackupRoutes(backupApp, { backupDir });
		registerBackupSnapshotRoutes(backupApp);
		await backupApp.ready();

		networkApp = createTenantTestApp();
		await registerNetworkPnlAndClearingRoutes(networkApp);
		await networkApp.ready();
	});

	after(async () => {
		await Promise.all([
			payrollApp?.close(),
			backupApp?.close(),
			networkApp?.close(),
		]);
		invalidateRoleMatrixCache();
		invalidateStaffSessionCache();
		await purgeFixtureOrganizations(ALL_ORGS);
		await endPool();
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
		if (tmpRoot && fs.existsSync(tmpRoot)) {
			await fsp.rm(tmpRoot, { recursive: true, force: true });
		}
	});

	it("1. Art. 137/138 TK RF cap pays mainPayoutKop (not signedNetBalanceKop), avoids double deduction across 2 periods, persists actorName & basePercent", async () => {
		// Direct calculator proof for netAfterTax = 100_000 with priorDebt = 80_000 and 150_000
		const makeCalc100k = (priorDebtCarryOverKop: number) =>
			calculateDoctorPeriodPayroll({
				doctorId: DOC_CAP_A,
				doctorName: "Врач 100к",
				specialtyId: "therapy",
				periodStartIso: "2026-03-01",
				periodEndIso: "2026-03-31",
				clinicTimezone: "Europe/Moscow",
				services: [
					{
						id: "svc-100k",
						doctorId: DOC_CAP_A,
						patientName: "Пациент",
						medicalCardNumber: "К-1",
						serviceNameRu: "Терапия",
						category: "therapy",
						dateIso: "2026-03-10",
						grossRevenueKop: 114_900,
						labCostKop: 0,
						materialCostKop: 0,
						customCommissionPercent: 100,
					},
				],
				customBasePercentage: 100,
				payoutModel: "percentage",
				taxRegime: "employee",
				priorDebtCarryOverKop,
				cumulativeYtdGrossKop: 0,
			});
		const c80 = makeCalc100k(80_000);
		assert.equal(c80.grossPayoutBeforeTaxKop - c80.ndflTaxKop, 100_000);
		assert.equal(c80.mainPayoutKop, 80_000);
		assert.equal(c80.negativeCarryOverKop, 60_000);
		assert.equal(c80.signedNetBalanceKop, 20_000);

		const c150 = makeCalc100k(150_000);
		assert.equal(c150.mainPayoutKop, 80_000);
		assert.equal(c150.negativeCarryOverKop, 130_000);
		assert.equal(c150.signedNetBalanceKop, -50_000);

		// Batch close March 2026: covers DOC_CAP_A (debt 80_000 < 261_000) and DOC_CAP_B (debt 300_000 > 261_000)
		const marchRes = await payrollApp.inject({
			method: "POST",
			url: "/api/payroll/settlement/close",
			headers: makeStaffHeaders(ORG_PAYROLL, ownerPayToken, {
				"idempotency-key": crypto.randomUUID(),
			}),
			payload: {
				doctorId: "all",
				periodStart: "2026-03-01",
				periodEnd: "2026-03-31",
				markPaid: true,
			},
		});
		assert.equal(marchRes.statusCode, 200, marchRes.body);
		const marchJson = marchRes.json<{
			statements: Array<{
				doctorId: string;
				categoryPercent: number;
				netPayoutKopecks: string | number;
				penaltiesTotalKopecks: string | number;
				laborCode137DeferredKopecks: string | number;
				negativeCarryOverKopecks: string | number;
				paidAt: string | null;
			}>;
		}>();

		const docAMarch = marchJson.statements.find((s) => s.doctorId === DOC_CAP_A);
		const docBMarch = marchJson.statements.find((s) => s.doctorId === DOC_CAP_B);
		assert.ok(docAMarch && docBMarch);

		// DOC_CAP_A: 261_000 netAfterTax, 20% cap = 52_200, mainPayout = 208_800, deferred = 27_800
		assert.equal(Number(docAMarch.categoryPercent), 30, "batch close must persist commCtx.basePercent");
		assert.equal(Number(docAMarch.penaltiesTotalKopecks), 52_200);
		assert.equal(Number(docAMarch.netPayoutKopecks), 208_800, "must NOT write signedNetBalanceKop (181_000)");
		assert.equal(Number(docAMarch.negativeCarryOverKopecks), 27_800);
		assert.ok(docAMarch.paidAt, "positive mainPayoutKop must mark paid");

		// DOC_CAP_B: debt 300_000 > 261_000 (signedNetBalanceKop = -39_000!), MUST still pay 208_800 & carry 247_800!
		assert.equal(Number(docBMarch.penaltiesTotalKopecks), 52_200);
		assert.equal(Number(docBMarch.netPayoutKopecks), 208_800, "must NOT suppress payout via negative signedNetBalanceKop");
		assert.equal(Number(docBMarch.negativeCarryOverKopecks), 247_800);
		assert.ok(docBMarch.paidAt, "DOC_CAP_B must be marked paid for 208_800");

		// Real actor fullName stored in cash_operations (NOT "Бухгалтерия клиники")
		const cashOps = await withTenantReadCtx(ORG_PAYROLL, async (tx) =>
			tx
				.select({
					operatorName: cashOperations.operatorName,
					amountKopecks: cashOperations.amountKopecks,
					metadata: cashOperations.metadata,
				})
				.from(cashOperations)
				.where(eq(cashOperations.organizationId, ORG_PAYROLL))
				.orderBy(desc(cashOperations.createdAt)),
		);
		const docAOp = cashOps.find((o) => Reflect.get(Object(o.metadata), "doctorId") === DOC_CAP_A);
		assert.ok(docAOp);
		assert.equal(docAOp.operatorName, "Смирнова Анна Петровна");
		assert.equal(docAOp.amountKopecks, 208_800n);

		// Period 2 (April) single close for DOC_CAP_A: remaining debt 27_800 deducted -> total deducted = 80_000 exactly!
		const aprilRes = await payrollApp.inject({
			method: "POST",
			url: "/api/payroll/settlement/close",
			headers: makeStaffHeaders(ORG_PAYROLL, ownerPayToken, {
				"idempotency-key": crypto.randomUUID(),
			}),
			payload: {
				doctorId: DOC_CAP_A,
				periodStart: "2026-04-01",
				periodEnd: "2026-04-30",
				markPaid: true,
			},
		});
		assert.equal(aprilRes.statusCode, 200, aprilRes.body);
		const docAApril = aprilRes.json<{
			statement: {
				netPayoutKopecks: string | number;
				penaltiesTotalKopecks: string | number;
				negativeCarryOverKopecks: string | number;
			};
		}>().statement;
		assert.equal(Number(docAApril.penaltiesTotalKopecks), 27_800);
		assert.equal(Number(docAApril.netPayoutKopecks), 233_200);
		assert.equal(Number(docAApril.negativeCarryOverKopecks), 0);
		assert.equal(
			Number(docAMarch.penaltiesTotalKopecks) + Number(docAApril.penaltiesTotalKopecks),
			80_000,
			"Total deducted across 2 periods must equal exact original debt (zero double deduction)",
		);

		// Period 2 (April) single close for DOC_CAP_B: carried debt 247_800 > 20% cap (52_200) ->
		// MUST pay mainPayoutKop=208_800 (NOT signedNetBalanceKop=13_200) and carry 195_600!
		const aprilBRes = await payrollApp.inject({
			method: "POST",
			url: "/api/payroll/settlement/close",
			headers: makeStaffHeaders(ORG_PAYROLL, ownerPayToken, {
				"idempotency-key": crypto.randomUUID(),
			}),
			payload: {
				doctorId: DOC_CAP_B,
				periodStart: "2026-04-01",
				periodEnd: "2026-04-30",
				markPaid: true,
			},
		});
		assert.equal(aprilBRes.statusCode, 200, aprilBRes.body);
		const docBApril = aprilBRes.json<{
			statement: {
				netPayoutKopecks: string | number;
				penaltiesTotalKopecks: string | number;
				negativeCarryOverKopecks: string | number;
			};
		}>().statement;
		assert.equal(Number(docBApril.penaltiesTotalKopecks), 52_200);
		assert.equal(Number(docBApril.netPayoutKopecks), 208_800, "single close must pay mainPayoutKop, not signedNetBalanceKop (13_200)");
		assert.equal(Number(docBApril.negativeCarryOverKopecks), 195_600);
		assert.equal(
			Number(docBMarch.penaltiesTotalKopecks) +
				Number(docBApril.penaltiesTotalKopecks) +
				Number(docBApril.negativeCarryOverKopecks),
			300_000,
			"Deducted + remaining carry-over across 2 periods must equal original 300_000 debt",
		);
	});

	it("2. AI payout_payroll obeys TK 137 cap (mainPayoutKop) & records real actor operatorName", async () => {
		// Reopen DOC_AI's 2026-03 statement via the real append-only reopen path (F-01 forbids duplicate close with a new idempotency key)
		const reopened = await reopenSettlementPeriodInDb(
			ORG_PAYROLL,
			DOC_AI,
			"2026-03",
			undefined,
			crypto.randomUUID(),
			{ userId: OWNER_PAY },
		);
		assert.ok(reopened, "DOC_AI 2026-03 statement must reopen cleanly before AI payout test");
		const aiRes = (await handleManageStaffAnalytics(
			{
				action: "payout_payroll",
				doctorId: DOC_AI,
				fromDate: "2026-03-01",
				toDate: "2026-03-31",
				confirmed: true,
				idempotencyKey: crypto.randomUUID(),
			},
			{
				organizationId: ORG_PAYROLL,
				userId: OWNER_PAY,
				userRole: "owner",
				clinicMode: "small_clinic",
			},
		)) as {
			success: boolean;
			netPayoutKopecks: string;
		};
		assert.equal(aiRes.success, true);
		assert.equal(aiRes.netPayoutKopecks, "208800");

		const [op] = await withTenantReadCtx(ORG_PAYROLL, async (tx) =>
			tx
				.select({ operatorName: cashOperations.operatorName, amountKopecks: cashOperations.amountKopecks })
				.from(cashOperations)
				.where(
					and(
						eq(cashOperations.organizationId, ORG_PAYROLL),
						eq(cashOperations.operationType, "expense"),
						sql`${cashOperations.metadata}->>'doctorId' = ${DOC_AI}`,
					),
				)
				.orderBy(desc(cashOperations.createdAt))
				.limit(1),
		);
		assert.ok(op);
		assert.equal(op.amountKopecks, 208_800n);
		assert.equal(op.operatorName, "Смирнова Анна Петровна");
	});

	it("3. Split-month 2026-03-16..2026-04-15 marks April pending clawback applied so next period does NOT double-deduct", async () => {
		const splitRes = await payrollApp.inject({
			method: "POST",
			url: "/api/payroll/settlement/close",
			headers: makeStaffHeaders(ORG_PAYROLL, ownerPayToken, {
				"idempotency-key": crypto.randomUUID(),
			}),
			payload: {
				doctorId: DOC_SPLIT,
				periodStart: "2026-03-16",
				periodEnd: "2026-04-15",
				markPaid: false,
			},
		});
		assert.equal(splitRes.statusCode, 200, splitRes.body);
		assert.equal(Number(splitRes.json<{ pendingClawbackKopecks: number }>().pendingClawbackKopecks), 20_000);

		const [cbAfterSplit] = await withTenantReadCtx(ORG_PAYROLL, async (tx) =>
			tx
				.select({ status: payrollClawbackAdjustments.status })
				.from(payrollClawbackAdjustments)
				.where(eq(payrollClawbackAdjustments.id, fixtureUuid(NS, 24)))
				.limit(1),
		);
		assert.equal(cbAfterSplit?.status, "applied", "April clawback MUST be marked applied at end of split-month period");

		// Next period 2026-04-16..2026-05-15 must see 0 pending clawback
		const nextRes = await payrollApp.inject({
			method: "POST",
			url: "/api/payroll/settlement/close",
			headers: makeStaffHeaders(ORG_PAYROLL, ownerPayToken, {
				"idempotency-key": crypto.randomUUID(),
			}),
			payload: {
				doctorId: DOC_SPLIT,
				periodStart: "2026-04-16",
				periodEnd: "2026-05-15",
				markPaid: false,
			},
		});
		assert.equal(nextRes.statusCode, 200, nextRes.body);
		assert.equal(Number(nextRes.json<{ pendingClawbackKopecks: number }>().pendingClawbackKopecks), 0);
	});

	it("4. backupRoutes hides absolute filePath, degrades honestly on media failure, rejects symlinks via lstat, and reports dbRestored:true on post-commit media restore error", async () => {
		// Create a blocking file at backupDir/media-vault so createTenantMediaVaultBackup fails cleanly
		const blockerPath = path.join(backupDir, "media-vault");
		await fsp.writeFile(blockerPath, "not-a-directory", "utf8");
		let createdFilename = "";
		try {
			const createRes = await backupApp.inject({
				method: "POST",
				url: "/api/settings/backup/create",
				headers: makeStaffHeaders(ORG_BACKUP, ownerBackupToken),
				payload: { includeMedia: true },
			});
			assert.equal(createRes.statusCode, 200, createRes.body);
			const created = createRes.json<{
				success: boolean;
				filename: string;
				mediaVaultStatus: string;
				warning?: string;
			}>();
			assert.equal(created.success, true);
			assert.equal("filePath" in created, false, "create response must NOT leak absolute filePath");
			assert.equal(created.mediaVaultStatus, "degraded");
			assert.ok(created.warning && created.warning.length > 10);
			createdFilename = created.filename;
		} finally {
			await fsp.unlink(blockerPath).catch(() => undefined);
		}

		// Create a symlink/junction inside backupDir mimicking an attacker link
		const targetDir = path.join(tmpRoot, "outside-target");
		await fsp.mkdir(targetDir, { recursive: true });
		const linkName = `org_${ORG_BACKUP}_symlink.dentalbackup`;
		const linkPath = path.join(backupDir, linkName);
		await fsp.symlink(targetDir, linkPath, process.platform === "win32" ? "junction" : "dir");
		try {
			const listRes = await backupApp.inject({
				method: "GET",
				url: "/api/settings/backup/list",
				headers: makeStaffHeaders(ORG_BACKUP, ownerBackupToken),
			});
			assert.equal(listRes.statusCode, 200, listRes.body);
			const listed = listRes.json<{ backups: Array<{ filename: string }> }>().backups;
			assert.equal(listed.some((b) => b.filename === linkName), false, "list must skip symlink/junction");
			assert.equal(listed.some((b) => b.filename === createdFilename), true);

			const restoreLinkRes = await backupApp.inject({
				method: "POST",
				url: "/api/settings/backup/restore",
				headers: makeStaffHeaders(ORG_BACKUP, ownerBackupToken),
				payload: { filename: linkName },
			});
			assert.equal(restoreLinkRes.statusCode, 400, restoreLinkRes.body);
			assert.equal(restoreLinkRes.json<{ error: string }>().error, "InvalidBackupPath");
		} finally {
			await fsp.unlink(linkPath).catch(() => undefined);
		}

		// Write invalid media-manifest JSON beside real archive so DB restore COMMITs then media restore fails
		const manifestPath = path.join(backupDir, `${createdFilename}.media-manifest.json`);
		await fsp.writeFile(manifestPath, "{broken-json", "utf8");
		try {
			const restoreRes = await backupApp.inject({
				method: "POST",
				url: "/api/settings/backup/restore",
				headers: makeStaffHeaders(ORG_BACKUP, ownerBackupToken),
				payload: { filename: createdFilename, includeMedia: true },
			});
			assert.equal(restoreRes.statusCode, 500, restoreRes.body);
			const restoreJson = restoreRes.json<{
				error: string;
				dbRestored: boolean;
				mediaVaultStatus: string;
				message: string;
			}>();
			assert.equal(restoreJson.error, "BackupMediaRestoreFailed");
			assert.equal(restoreJson.dbRestored, true);
			assert.equal(restoreJson.mediaVaultStatus, "degraded");
			assert.match(restoreJson.message, /уже восстановлена/i);
			assert.equal(/отменены/i.test(restoreJson.message), false);
		} finally {
			await fsp.unlink(manifestPath).catch(() => undefined);
		}
	});

	it("5. backupSnapshotRoutes validates clusterMeta BEFORE generating file, deletes temp file on stream close, and pruneOldBackups honors custom backupDir", async () => {
		// Corrupted standby cluster state -> 503 with ZERO new .dentalbackup files created
		await withFixtureTenant(ORG_BACKUP, async (tx) => {
			await tx.insert(clinicSettingsV2).values({
				organizationId: ORG_BACKUP,
				scopeType: "org",
				scopeId: ORG_BACKUP,
				settingKey: WARM_STANDBY_SETTING_KEY,
				valueJson: { broken: true },
			});
		});
		const beforeFiles = (await fsp.readdir(backupDir)).filter((f) => f.endsWith(".dentalbackup"));
		const badSnapRes = await backupApp.inject({
			method: "GET",
			url: "/api/backup/snapshot",
			headers: { authorization: `Bearer ${STANDBY_TOKEN}` },
		});
		assert.equal(badSnapRes.statusCode, 503, badSnapRes.body);
		assert.equal(badSnapRes.json<{ error: string }>().error, "STANDBY_STATE_CORRUPTED");
		const afterBadFiles = (await fsp.readdir(backupDir)).filter((f) => f.endsWith(".dentalbackup"));
		assert.deepEqual(afterBadFiles, beforeFiles, "must NOT generate snapshot file when clusterMeta fails");

		// Remove corrupted setting -> valid snapshot streams DENTETB2 AND cleans temp file on close
		await withFixtureTenant(ORG_BACKUP, async (tx) => {
			await tx
				.delete(clinicSettingsV2)
				.where(
					and(
						eq(clinicSettingsV2.organizationId, ORG_BACKUP),
						eq(clinicSettingsV2.settingKey, WARM_STANDBY_SETTING_KEY),
					),
				);
		});
		const okSnapRes = await backupApp.inject({
			method: "GET",
			url: "/api/backup/snapshot",
			headers: { authorization: `Bearer ${STANDBY_TOKEN}` },
		});
		assert.equal(okSnapRes.statusCode, 200);
		assert.equal(okSnapRes.rawPayload.subarray(0, 8).toString("ascii"), "DENTETB2");
		await new Promise((resolve) => setTimeout(resolve, 100));
		const afterOkFiles = (await fsp.readdir(backupDir)).filter((f) => f.endsWith(".dentalbackup"));
		assert.deepEqual(afterOkFiles, beforeFiles, "temporary snapshot file must be unlinked after stream close");

		// pruneOldBackups(30, customPruneDir) prunes custom dir without touching default backupDir
		const oldCustom = path.join(customPruneDir, "org_custom_old.dentalbackup");
		const freshCustom = path.join(customPruneDir, "org_custom_fresh.dentalbackup");
		await fsp.writeFile(oldCustom, "old", "utf8");
		await fsp.writeFile(freshCustom, "fresh", "utf8");
		const oldTime = new Date(Date.now() - 40 * 86_400_000);
		await fsp.utimes(oldCustom, oldTime, oldTime);
		await pruneOldBackups(30, customPruneDir);
		assert.deepEqual(await fsp.readdir(customPruneDir), ["org_custom_fresh.dentalbackup"]);
	});

	it("6. networkConsolidatedPnlService avoids double-counting reasonCode=4, uses lab completedAt, respects roleMatrixOverrides, rejects NaN in toExactIntKopecks, aligns doctorReports sign", async () => {
		const aug = await withTenantReadCtx(ORG_NET, (tx) =>
			getNetworkConsolidatedPnlInTx(tx, {
				organizationId: ORG_NET,
				query: { from: "2026-08-01", to: "2026-08-31" },
			}),
		);
		assert.equal(aug.totals.labCostKopecks, 0, "lab order completed in Sep must NOT be counted in Aug");

		const sep = await withTenantReadCtx(ORG_NET, (tx) =>
			getNetworkConsolidatedPnlInTx(tx, {
				organizationId: ORG_NET,
				query: { from: "2026-09-01", to: "2026-09-30" },
			}),
		);
		// operatingExpenses: 100_000 (materials cash reasonCode=4) + 40_000 (lease reasonCode=5) = 140_000 (2025 excluded!)
		assert.equal(sep.totals.operatingExpensesKopecks, 140_000);
		// materialsCost delta: 150_000 consumed - 100_000 cash reasonCode=4 = 50_000 (reasonCode=5 lease NOT deducted!)
		assert.equal(sep.totals.materialsCostKopecks, 50_000);
		assert.equal(sep.totals.labCostKopecks, 77_000, "lab order completed in Sep must appear in Sep");

		// roleMatrixOverrides: accountant revoked -> 403, director granted -> 200, admin denied -> 403, owner allowed -> 200
		invalidateRoleMatrixCache(ORG_NET);
		const accRes = await networkApp.inject({
			method: "GET",
			url: "/api/network/branches/pnl-consolidated?from=2026-09-01&to=2026-09-30",
			headers: makeStaffHeaders(ORG_NET, accountantNetToken),
		});
		assert.equal(accRes.statusCode, 403, accRes.body);

		const dirRes = await networkApp.inject({
			method: "GET",
			url: "/api/network/branches/pnl-consolidated?from=2026-09-01&to=2026-09-30",
			headers: makeStaffHeaders(ORG_NET, directorNetToken),
		});
		assert.equal(dirRes.statusCode, 200, dirRes.body);

		const admRes = await networkApp.inject({
			method: "GET",
			url: "/api/network/branches/pnl-consolidated?from=2026-09-01&to=2026-09-30",
			headers: makeStaffHeaders(ORG_NET, adminNetToken),
		});
		assert.equal(admRes.statusCode, 403, admRes.body);

		const ownRes = await networkApp.inject({
			method: "GET",
			url: "/api/network/branches/pnl-consolidated?from=2026-09-01&to=2026-09-30",
			headers: makeStaffHeaders(ORG_NET, ownerNetToken),
		});
		assert.equal(ownRes.statusCode, 200, ownRes.body);

		// toExactIntKopecks throws on invalid input instead of returning 0
		assert.throws(() => toExactIntKopecks("abc"), (err: unknown) => err instanceof NetworkDomainError);
		assert.throws(() => toExactIntKopecks(Number.NaN), (err: unknown) => err instanceof NetworkDomainError);
		assert.throws(() => toExactIntKopecks(Number.POSITIVE_INFINITY), (err: unknown) => err instanceof NetworkDomainError);
		assert.equal(toExactIntKopecks("12345"), 12345);
		assert.equal(toExactIntKopecks(null), 0);

		// doctorReports aligns unattributedRevenueRub and unattributedRevenueKopecks sign (>= 0)
		const docPerf = await doctorPerformance({
			organizationId: ORG_NET,
			from: new Date("2026-09-01T00:00:00.000Z"),
			to: new Date("2026-09-30T23:59:59.999Z"),
		});
		assert.equal(docPerf.unattributedRevenueRub, 0);
		assert.equal(docPerf.unattributedRevenueKopecks, 0);
	});

	it("7. electron resourceLeaseArbitrator emits DENTE_LOW_SPEC='1' on 4 GB potato tier and drives API PG_POOL_MAX=5 (pro -> 10)", () => {
		const prevLowSpec = process.env.DENTE_LOW_SPEC;
		const prevPoolMax = process.env.PG_POOL_MAX;
		const prevIdle = process.env.PG_IDLE_TIMEOUT_MS;
		const prevConn = process.env.PG_CONNECTION_TIMEOUT_MS;
		const prevHdd = process.env.DENTE_HDD_MODE;
		try {
			const potato = resolveMemoryGovernorProfile({
				totalMemoryBytes: 4 * 1024 * 1024 * 1024,
				env: {},
			});
			assert.equal(potato.tier, "potato");
			assert.equal(potato.env.DENTE_LOW_SPEC, "1");
			assert.equal(potato.env.DENTE_LOW_SPEC_MODE, "1");

			delete process.env.DENTE_HDD_MODE;
			delete process.env.PG_POOL_MAX;
			process.env.DENTE_LOW_SPEC = potato.env.DENTE_LOW_SPEC;
			applyHddPerformanceDefaults();
			assert.equal(process.env.PG_POOL_MAX, "5");

			const pro = resolveMemoryGovernorProfile({
				totalMemoryBytes: 16 * 1024 * 1024 * 1024,
				env: {},
			});
			assert.equal(pro.tier, "pro");
			assert.equal(pro.env.DENTE_LOW_SPEC, "0");
			assert.equal(pro.env.DENTE_LOW_SPEC_MODE, "0");

			delete process.env.PG_POOL_MAX;
			process.env.DENTE_LOW_SPEC = pro.env.DENTE_LOW_SPEC;
			applyHddPerformanceDefaults();
			assert.equal(process.env.PG_POOL_MAX, "10");
		} finally {
			if (prevLowSpec === undefined) delete process.env.DENTE_LOW_SPEC;
			else process.env.DENTE_LOW_SPEC = prevLowSpec;
			if (prevPoolMax === undefined) delete process.env.PG_POOL_MAX;
			else process.env.PG_POOL_MAX = prevPoolMax;
			if (prevIdle === undefined) delete process.env.PG_IDLE_TIMEOUT_MS;
			else process.env.PG_IDLE_TIMEOUT_MS = prevIdle;
			if (prevConn === undefined) delete process.env.PG_CONNECTION_TIMEOUT_MS;
			else process.env.PG_CONNECTION_TIMEOUT_MS = prevConn;
			if (prevHdd === undefined) delete process.env.DENTE_HDD_MODE;
			else process.env.DENTE_HDD_MODE = prevHdd;
		}
	});
});
