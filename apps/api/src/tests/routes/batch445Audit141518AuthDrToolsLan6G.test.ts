/**
 * batch445Audit141518AuthDrToolsLan6G.test.ts
 * Real PG18 + FORCE RLS + Fastify + domain verification for Batch445:
 * - Audit15: publicRouteIndex nested-TX trap, prodoctorov/medflex lookup under RLS,
 *   shouldEvictIdempotencyStatus, pgRestorerSchemaAndDag RESTRICT FKs on DELETE FROM users,
 *   runDetachedWithoutTx ALS isolation.
 * - Audit18 LAN: routeIncomingMeshUdpPacket rejects foreign/public UDP beacons,
 *   LanMeshTopologyManager default now/term/no-127.0.0.1 fallback, p2pPeerRelay URL & org guard.
 * - Audit18 AI Tools + Batch437: lab pay_order refuses fake comment-only payment & posts real cash_operations,
 *   cashbox close_shift/record_expense/apply_discount/issue_invoice/void_invoice,
 *   fail-closed RBAC on setup/import/standalone/createInvoiceDraft tools,
 *   SMS consent isolation, .dentalbackup scoping + no fake backup success + Asia/Vladivostok block_day,
 *   createInvoiceDraft writes status="draft" and records treatment_items undo ledger entry.
 * - Audit14: Wave 1 bare clinicToken -> 401, wsBroker cache invalidation, one_chair !== solo_doctor,
 *   3-layer RBAC drift (billing.discounts_unlimited / finance.cashier_operations / settings.clinic_manage).
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fsPromises from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { formatDateIsoInTimeZone } from "@dental/shared/time/clinicTime";
import {
	createMasterLeaseHeartbeat,
	createMeshDiscoveryBeacon,
	generateUuidV7,
} from "@dental/shared";
import {
	GRANULAR_ROLE_MATRIX,
	PERMISSION_DEFINITIONS,
} from "../../../../../packages/shared/src/security/rbacMatrix.js";
import { LanMeshTopologyManager } from "../../../../../packages/shared/src/sync/lanMeshSync/topologyManager.js";
import { handleConfigureClinicSetup } from "../../ai/dentalTools/databaseModules/configureClinicSetupTool.js";
import { handleCreateAppointment } from "../../ai/dentalTools/databaseModules/createAppointmentTool.js";
import { handleCreateInvoiceDraft } from "../../ai/dentalTools/databaseModules/createInvoiceDraftTool.js";
import { handleGetAvailableSlots } from "../../ai/dentalTools/databaseModules/getAvailableSlotsTool.js";
import { handleImportClinicDataFile } from "../../ai/dentalTools/databaseModules/importClinicDataFileTool.js";
import { handleManageBillingCashbox } from "../../ai/dentalTools/databaseModules/manageBillingCashboxTool.js";
import { handleManageClinicSettingsCatalog } from "../../ai/dentalTools/databaseModules/manageClinicSettingsCatalogTool.js";
import { handleManageCommunications } from "../../ai/dentalTools/databaseModules/manageCommunicationsTool.js";
import { handleManageInventoryLab } from "../../ai/dentalTools/databaseModules/manageInventoryLabTool.js";
import {
	handleCreateClinicFollowUpTask,
	handleGetClinicOpsSnapshot,
	handleGetPatientBilling,
} from "../../ai/dentalTools/databaseModules/patientBillingAndClinicOpsTools.js";
import { handleGetPatientEmr } from "../../ai/dentalTools/databaseModules/patientEmkTool.js";
import { handlePatientSearch } from "../../ai/dentalTools/databaseModules/patientSearchTool.js";
import {
	handleGetScheduleOverview,
	handleUpdateAppointment,
} from "../../ai/dentalTools/databaseModules/scheduleOverviewAndManageTools.js";
import { handleSearchServices } from "../../ai/dentalTools/databaseModules/servicePriceListTool.js";
import { handleTreatmentRecord } from "../../ai/dentalTools/databaseModules/treatmentRecordTool.js";
import { handleUpdateToothStatus } from "../../ai/dentalTools/databaseModules/updateToothStatusTool.js";
import { listUndoItemsForBatch } from "../../ai/harness/aiUndoLedgerService.js";
import {
	endPool,
	requireDatabaseUrl,
	tenantAlsStorage,
	transactionStorage,
} from "../../db/client.js";
import {
	runDetachedWithoutTx,
	withTenantReadCtx,
	withTenantWriteCtx,
} from "../../db/rls.js";
import {
	accountingPeriods,
	auditEvents,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	clinics,
	dentalLabPartners,
	invoiceItems,
	labOrders,
	labSettlementActs,
	medflexIntegrations,
	organizations,
	patientCommunicationConsents,
	patientInvoices,
	patients,
	scheduleTimeReservations,
	treatmentItems,
	users,
} from "../../db/schema.js";
import { getClinicSettingsFromDb } from "../../db/settings/clinicProfileQueries.js";
import { shouldEvictIdempotencyStatus } from "../../plugins/idempotencyModules/idempotencyStorageEngine.js";
import { registerAuditRoutes } from "../../routes/audit.js";
import { registerCommunicationRoutes } from "../../routes/communicationRoutes/index.js";
import { registerCryptoProNativeRoutes } from "../../routes/cryptoProNativeRoutes.js";
import { registerDicomwebStowRoutes } from "../../routes/dicomweb/stowModules/stowRegistration.js";
import { findIntegrationByClinicExternalId } from "../../routes/integrations/prodoctorov/medflexIntegrationService.js";
import { checkMarketingPrincipalAccess } from "../../routes/marketingModules/marketingAccessGuard.js";
import { registerL3MedLegalRoutes } from "../../routes/medlegal/l3MedLegalRoutes.js";
import { registerL4L6MedLegalRoutes } from "../../routes/medlegal/l4l6MedLegalRoutes.js";
import { registerTelegramRoutes } from "../../routes/telegram/index.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	getStaffSessionCacheStatsForTest,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import {
	deletePublicRouteIndex,
	PublicRouteIndexNestedTxError,
	resolvePublicRouteIndex,
	upsertPublicRouteIndex,
} from "../../security/publicRouteIndex.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { clearExistingTenantDataReverseOrder } from "../../services/backup/restorerModules/pgRestorerSchemaAndDag.js";
import { buildSchemaBackupDag } from "../../services/backup/schemaBackupRegistry.js";
import { routeIncomingMeshUdpPacket } from "../../services/lanMeshModules/lanMeshLifecycle.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	HUMAN_PERM_TITLES,
	ROLE_DISPLAY_NAMES,
	SUPER_PERMISSIONS_MAP,
} from "../../../../web/src/components/settings/roleMatrix/roleMatrixConstants.js";
import { lanMeshReplicationService } from "../../../../web/src/services/offline/lanMeshReplicationService.js";
import { relayMessageToPeers } from "../../../../web/src/services/offline/p2p/p2pPeerRelay.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const NS = `batch445Audit141518AuthDrToolsLan6G_${randomUUID().slice(0, 8)}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_ONE_CHAIR = fixtureUuid(NS, 2);
const ORG_SOLO = fixtureUuid(NS, 3);
const ORG_DR = fixtureUuid(NS, 4);
const ORG_B = fixtureUuid(NS, 5);

const CLINIC_A = fixtureUuid(NS, 11);
const OWNER_A = fixtureUuid(NS, 21);
const DOC_A = fixtureUuid(NS, 22);
const DOC_ONE_CHAIR = fixtureUuid(NS, 23);
const DOC_SOLO = fixtureUuid(NS, 24);
const DR_USER_REF = fixtureUuid(NS, 25);
const DR_USER_FREE = fixtureUuid(NS, 26);

const PAT_A = fixtureUuid(NS, 31);
const CASHBOX_MAIN_A = fixtureUuid(NS, 41);
const CASHBOX_BANK_A = fixtureUuid(NS, 42);
const SHIFT_MAIN_A = fixtureUuid(NS, 43);
const LAB_PARTNER_A = fixtureUuid(NS, 51);
const LAB_ORDER_OPEN = fixtureUuid(NS, 52);
const LAB_ORDER_CANCELLED = fixtureUuid(NS, 53);
const LAB_ACT_APPROVED = fixtureUuid(NS, 54);
const INV_DISCOUNT = fixtureUuid(NS, 61);
const INV_ITEM_1 = fixtureUuid(NS, 62);
const INV_ITEM_2 = fixtureUuid(NS, 63);
const TREAT_ITEM_1 = fixtureUuid(NS, 64);
const TREAT_ITEM_2 = fixtureUuid(NS, 65);
const INV_PARTIAL = fixtureUuid(NS, 66);
const INV_CANCELLED = fixtureUuid(NS, 67);
const INV_DRAFT_ISSUE = fixtureUuid(NS, 68);
const INV_DRAFT_VOID = fixtureUuid(NS, 69);
const MEDFLEX_EXT_ID = `medflex-b445-${ORG_A.slice(0, 8)}`;

const TEST_SECRET = "batch445-synthetic-secret-32chars-min!";

describe("Batch445: Audit14 + Audit15 + Audit18 + Batch437 (PG18 + FORCE RLS)", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_BACKUP_DIR: process.env.DENTE_BACKUP_DIR,
		CLINIC_ENCRYPTION_KEY: process.env.CLINIC_ENCRYPTION_KEY,
		DENTE_ENCRYPTION_KEYS_JSON: process.env.DENTE_ENCRYPTION_KEYS_JSON,
		CLINIC_ENCRYPTION_KEYS: process.env.CLINIC_ENCRYPTION_KEYS,
	};
	let app: FastifyInstance;
	let clinicTokenA = "";
	let oneChairDocToken = "";
	let ownerAToken = "";
	let tempBackupDir = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		tempBackupDir = await fsPromises.mkdtemp(path.join(os.tmpdir(), "dente-b445-backups-"));
		process.env.DENTE_BACKUP_DIR = tempBackupDir;
		await fsPromises.writeFile(path.join(tempBackupDir, `org_${ORG_A}_backup_2026-06-01.dentalbackup`), "a");
		await fsPromises.writeFile(path.join(tempBackupDir, `org_${ORG_B}_backup_2026-06-01.dentalbackup`), "b");
		await fsPromises.writeFile(path.join(tempBackupDir, "cluster_global_dump.dentalbackup"), "g");
		await fsPromises.writeFile(path.join(tempBackupDir, "cluster_global_dump.enc"), "e");

		await purgeFixtureOrganizations([ORG_A, ORG_ONE_CHAIR, ORG_SOLO, ORG_DR, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Б445 Команда",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал Владивосток",
				timezone: "Asia/Vladivostok",
			});
			await tx.insert(users).values([
				{
					id: OWNER_A,
					organizationId: ORG_A,
					fullName: "Владелец Тестов",
					email: "owner-b445@test.local",
					role: "owner",
					isActive: true,
					isMedicalWorker: true,
				},
				{
					id: DOC_A,
					organizationId: ORG_A,
					fullName: "Врач Наёмный Тестов",
					email: "doc-b445@test.local",
					role: "doctor",
					isActive: true,
					isMedicalWorker: true,
				},
			]);
			await tx.insert(patients).values({
				id: PAT_A,
				organizationId: ORG_A,
				fullName: "Пациент Б445",
				phone: "+79004450001",
			});
			await tx.insert(cashBoxes).values([
				{
					id: CASHBOX_MAIN_A,
					organizationId: ORG_A,
					name: "Наличная касса Б445",
					type: "main",
					isMain: true,
					isCashless: false,
					balanceKopecks: 500_000n,
				},
				{
					id: CASHBOX_BANK_A,
					organizationId: ORG_A,
					name: "Расчётный счёт Б445",
					type: "account",
					isMain: false,
					isCashless: true,
					balanceKopecks: 800_000n,
				},
			]);
			await tx.insert(cashBoxShifts).values({
				id: SHIFT_MAIN_A,
				organizationId: ORG_A,
				cashBoxId: CASHBOX_MAIN_A,
				shiftNumber: 1,
				status: "open",
				openedAt: new Date(Date.now() - 3600_000),
				openedByUserId: OWNER_A,
				startBalanceKopecks: 500_000n,
				incomeTotalKopecks: 0n,
				expenseTotalKopecks: 0n,
			});
			await tx.insert(dentalLabPartners).values({
				id: LAB_PARTNER_A,
				organizationId: ORG_A,
				name: "Лаборатория Б445",
				status: "active",
			});
			await tx.insert(labOrders).values([
				{
					id: LAB_ORDER_OPEN,
					organizationId: ORG_A,
					patientId: PAT_A,
					doctorId: DOC_A,
					laboratoryName: "Лаборатория Б445",
					orderNumber: "LAB-B445-1",
					secureToken: "tok-b445-open",
					toothFdi: "36",
					material: "Цирконий",
					status: "sent",
					labCostKopecks: 150_000n,
					priceKopecks: 450_000n,
					labComments: "Исходный комментарий",
				},
				{
					id: LAB_ORDER_CANCELLED,
					organizationId: ORG_A,
					patientId: PAT_A,
					doctorId: DOC_A,
					laboratoryName: "Лаборатория Б445",
					orderNumber: "LAB-B445-2",
					secureToken: "tok-b445-cancel",
					toothFdi: "46",
					material: "Керамика",
					status: "cancelled",
					labCostKopecks: 120_000n,
					priceKopecks: 360_000n,
				},
			]);
			await tx.insert(labSettlementActs).values({
				id: LAB_ACT_APPROVED,
				organizationId: ORG_A,
				labPartnerId: LAB_PARTNER_A,
				actNumber: "ACT-B445-01",
				periodYm: "2026-06",
				postingPeriodYm: "2026-06",
				status: "approved",
				ordersCount: 1,
				grossCostKopecks: 100_000n,
				warrantyDeductionKopecks: 0n,
				netPayableKopecks: 100_000n,
				createdByUserId: OWNER_A,
			});
			await tx.insert(patientInvoices).values([
				{
					id: INV_DISCOUNT,
					organizationId: ORG_A,
					patientId: PAT_A,
					totalPriceKopecks: 30_000n,
					status: "draft",
				},
				{
					id: INV_PARTIAL,
					organizationId: ORG_A,
					patientId: PAT_A,
					totalPriceKopecks: 50_000n,
					status: "partially_paid",
				},
				{
					id: INV_CANCELLED,
					organizationId: ORG_A,
					patientId: PAT_A,
					totalPriceKopecks: 40_000n,
					status: "cancelled",
				},
				{
					id: INV_DRAFT_ISSUE,
					organizationId: ORG_A,
					patientId: PAT_A,
					totalPriceKopecks: 20_000n,
					status: "draft",
				},
				{
					id: INV_DRAFT_VOID,
					organizationId: ORG_A,
					patientId: PAT_A,
					totalPriceKopecks: 25_000n,
					status: "draft",
				},
			]);
			await tx.insert(invoiceItems).values([
				{
					id: INV_ITEM_1,
					organizationId: ORG_A,
					invoiceId: INV_DISCOUNT,
					name: "Услуга 1",
					quantity: "1",
					unitPriceKopecks: 10_000n,
					discountPercent: "0",
					totalPriceKopecks: 10_000n,
				},
				{
					id: INV_ITEM_2,
					organizationId: ORG_A,
					invoiceId: INV_DISCOUNT,
					name: "Услуга 2",
					quantity: "2",
					unitPriceKopecks: 10_000n,
					discountPercent: "0",
					totalPriceKopecks: 20_000n,
				},
			]);
			await tx.insert(treatmentItems).values([
				{
					id: TREAT_ITEM_1,
					organizationId: ORG_A,
					patientId: PAT_A,
					invoiceId: INV_DISCOUNT,
					title: "Услуга 1",
					quantity: "1",
					unitPriceKopecks: 10_000n,
					priceKopecks: 10_000n,
					discountKopecks: 0n,
					status: "proposed",
				},
				{
					id: TREAT_ITEM_2,
					organizationId: ORG_A,
					patientId: PAT_A,
					invoiceId: INV_DISCOUNT,
					title: "Услуга 2",
					quantity: "2",
					unitPriceKopecks: 10_000n,
					priceKopecks: 20_000n,
					discountKopecks: 0n,
					status: "proposed",
				},
			]);
			await tx.insert(patientCommunicationConsents).values({
				organizationId: ORG_A,
				patientId: PAT_A,
				channel: "sms",
				scope: "marketing",
				state: "granted",
				source: "test_seed",
			});
			await tx.insert(medflexIntegrations).values({
				organizationId: ORG_A,
				clinicExternalId: MEDFLEX_EXT_ID,
				isActive: true,
			});
		});

		await upsertPublicRouteIndex({
			kind: "medflex_clinic",
			rawToken: MEDFLEX_EXT_ID,
			organizationId: ORG_A,
		});

		await withFixtureTenant(ORG_ONE_CHAIR, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ONE_CHAIR,
				name: "Клиника Одно Кресло",
				clinicMode: "one_chair",
			});
			await tx.insert(users).values({
				id: DOC_ONE_CHAIR,
				organizationId: ORG_ONE_CHAIR,
				fullName: "Наёмный врач одного кресла",
				role: "doctor",
				isActive: true,
				isMedicalWorker: true,
			});
		});

		await withFixtureTenant(ORG_SOLO, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SOLO,
				name: "Соло Практика",
				clinicMode: "solo_doctor",
			});
			await tx.insert(users).values({
				id: DOC_SOLO,
				organizationId: ORG_SOLO,
				fullName: "Соло Врач",
				role: "doctor",
				isActive: true,
				isMedicalWorker: true,
			});
		});

		await withFixtureTenant(ORG_DR, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_DR,
				name: "DR Restore Org",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values([
				{
					id: DR_USER_REF,
					organizationId: ORG_DR,
					fullName: "Пользователь с аудитом",
					role: "owner",
					isActive: true,
				},
				{
					id: DR_USER_FREE,
					organizationId: ORG_DR,
					fullName: "Свободный пользователь",
					role: "registrar",
					isActive: true,
				},
			]);
			await tx.insert(auditEvents).values({
				id: generateUuidV7(),
				organizationId: ORG_DR,
				actorUserId: DR_USER_REF,
				entityType: "organization",
				entityId: ORG_DR,
				action: "DR_PROBE",
				reason: "restrict fk guard check",
			});
		});

		clinicTokenA = signToken({ organizationId: ORG_A }, authTokenSecret());
		const oneChairSession = await issueStaffSession({
			organizationId: ORG_ONE_CHAIR,
			user: { id: DOC_ONE_CHAIR, fullName: "Наёмный врач одного кресла", role: "doctor", isMedicalWorker: true },
		});
		oneChairDocToken = oneChairSession.staffToken;
		const ownerSession = await issueStaffSession({
			organizationId: ORG_A,
			user: { id: OWNER_A, fullName: "Владелец Тестов", role: "owner", isMedicalWorker: true },
		});
		ownerAToken = ownerSession.staffToken;

		app = Fastify({ logger: false });
		await registerCommunicationRoutes(app);
		await registerTelegramRoutes(app);
		registerDicomwebStowRoutes(app);
		await registerCryptoProNativeRoutes(app);
		await registerL3MedLegalRoutes(app);
		await registerL4L6MedLegalRoutes(app);
		await registerAuditRoutes(app);
		app.get("/__b445_mkt_probe", async (req, reply) => {
			const ok = await checkMarketingPrincipalAccess(
				{
					organizationId: ORG_ONE_CHAIR,
					userId: DOC_ONE_CHAIR,
					role: "doctor",
					tokenType: "staff",
					sessionId: null,
				},
				req,
				reply,
			);
			if (ok && !reply.sent) return reply.code(200).send({ ok: true });
		});
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache();
		if (app) await app.close();
		await deletePublicRouteIndex("medflex_clinic", MEDFLEX_EXT_ID, ORG_A);
		await purgeFixtureOrganizations([ORG_A, ORG_ONE_CHAIR, ORG_SOLO, ORG_DR, ORG_B]);
		if (tempBackupDir) {
			await fsPromises.rm(tempBackupDir, { recursive: true, force: true });
		}
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) Reflect.deleteProperty(process.env, k);
			else process.env[k] = v;
		}
		resetAuthSecretCacheForTests();
		await endPool();
	});

	it("1. Audit15: publicRouteIndex nested-TX trap, medflex FORCE RLS isolation, idempotency eviction & runDetachedWithoutTx", async () => {
		await assert.rejects(
			() => withTenantReadCtx(ORG_A, async () => resolvePublicRouteIndex("medflex_clinic", MEDFLEX_EXT_ID)),
			PublicRouteIndexNestedTxError,
		);

		const found = await findIntegrationByClinicExternalId(undefined, MEDFLEX_EXT_ID);
		assert.equal(found?.organizationId, ORG_A);

		// Verify real FORCE RLS enforcement under NOSUPERUSER NOBYPASSRLS
		const ownCount = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: ["medflex_integrations"] },
			async (tx) => {
				const rows = await tx
					.select({ id: medflexIntegrations.id })
					.from(medflexIntegrations)
					.where(eq(medflexIntegrations.clinicExternalId, MEDFLEX_EXT_ID));
				return rows.length;
			},
		);
		const foreignCount = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: ["medflex_integrations"] },
			async (tx) => {
				const rows = await tx
					.select({ id: medflexIntegrations.id })
					.from(medflexIntegrations)
					.where(eq(medflexIntegrations.clinicExternalId, MEDFLEX_EXT_ID));
				return rows.length;
			},
		);
		assert.equal(ownCount, 1);
		assert.equal(foreignCount, 0);

		for (const code of [302, 400, 412, 413, 415, 423, 451, 500]) {
			assert.equal(shouldEvictIdempotencyStatus(code), true, `Expected eviction for HTTP ${code}`);
		}
		for (const code of [200, 201, 204]) {
			assert.equal(shouldEvictIdempotencyStatus(code), false, `Expected caching for HTTP ${code}`);
		}

		await withTenantReadCtx(ORG_A, async () => {
			assert.ok(tenantAlsStorage.getStore());
			await runDetachedWithoutTx(async () => {
				assert.equal(tenantAlsStorage.getStore(), undefined);
				assert.equal(transactionStorage.getStore(), undefined);
			});
		});
	});

	it("2. Audit15 DR: clearExistingTenantDataReverseOrder skips users referenced by RESTRICT FKs", async () => {
		const client = new pg.Client({ connectionString: requireDatabaseUrl() });
		await client.connect();
		try {
			await client.query("BEGIN");
			await client.query("SELECT set_config('app.superuser_bypass', 'on', true)");
			await client.query("SELECT set_config('app.current_tenant', $1, true)", [ORG_DR]);
			const dag = buildSchemaBackupDag();
			await clearExistingTenantDataReverseOrder(client, dag, ORG_DR, new Set(["audit_events", "clinical_audit_logs"]));
			const remaining = await client.query<{ id: string }>(
				`SELECT id FROM "public"."users" WHERE organization_id = $1 ORDER BY id`,
				[ORG_DR],
			);
			await client.query("COMMIT");
			assert.deepEqual(
				remaining.rows.map((r) => r.id),
				[DR_USER_REF],
			);
		} catch (err) {
			await client.query("ROLLBACK");
			throw err;
		} finally {
			await client.end();
		}
	});

	it("3. Audit18 LAN: UDP beacon spoof guard, topology lease expiry/term/no-127.0.0.1 & p2pPeerRelay URL/org guard", () => {
		const mgr = new LanMeshTopologyManager({
			nodeId: "node-local",
			clinicId: "clinic-a",
			role: "doctor",
			ip: "192.168.1.10",
			port: 4100,
			appVersion: "1.0.0",
			schemaVersion: 1,
			leaseSecret: "lan-secret-b445",
		});
		const discovered: Array<{ ip: string; port: number }> = [];
		const foreignBeacon = createMeshDiscoveryBeacon({
			nodeId: "attacker-node",
			clinicId: "clinic-evil",
			role: "master",
			ip: "192.168.1.99",
			port: 4100,
			appVersion: "1.0.0",
			schemaVersion: 1,
		});
		routeIncomingMeshUdpPacket({
			msgBuffer: foreignBeacon,
			nodeId: "node-local",
			leaseSecret: "lan-secret-b445",
			topologyManager: mgr,
			onNewPeerDiscovered: (ip, port) => discovered.push({ ip, port }),
		});
		assert.equal(discovered.length, 0);

		const publicIpBeacon = createMeshDiscoveryBeacon({
			nodeId: "spoof-public",
			clinicId: "clinic-a",
			role: "doctor",
			ip: "8.8.8.8",
			port: 4100,
			appVersion: "1.0.0",
			schemaVersion: 1,
		});
		routeIncomingMeshUdpPacket({
			msgBuffer: publicIpBeacon,
			nodeId: "node-local",
			leaseSecret: "lan-secret-b445",
			topologyManager: mgr,
			onNewPeerDiscovered: (ip, port) => discovered.push({ ip, port }),
		});
		assert.equal(discovered.length, 0);

		const validBeacon = createMeshDiscoveryBeacon({
			nodeId: "peer-lan-1",
			clinicId: "clinic-a",
			role: "doctor",
			ip: "192.168.1.42",
			port: 4100,
			appVersion: "1.0.0",
			schemaVersion: 1,
		});
		routeIncomingMeshUdpPacket({
			msgBuffer: validBeacon,
			nodeId: "node-local",
			leaseSecret: "lan-secret-b445",
			topologyManager: mgr,
			onNewPeerDiscovered: (ip, port) => discovered.push({ ip, port }),
		});
		assert.deepEqual(discovered, [{ ip: "192.168.1.42", port: 4100 }]);

		// Lease expiry using default now = Date.now()
		const expiredLease = createMasterLeaseHeartbeat({
			masterNodeId: "old-master",
			clinicId: "clinic-a",
			term: 5,
			schemaVersion: 1,
			appVersion: "1.0.0",
			leaseDurationMs: 1000,
			secret: "lan-secret-b445",
			issuedAt: Date.now() - 10_000,
		});
		assert.equal(mgr.processMasterLeaseHeartbeat(expiredLease, "lan-secret-b445").accepted, false);

		// Valid lease without peerEndpoint must NOT fabricate 127.0.0.1
		const freshTerm5 = createMasterLeaseHeartbeat({
			masterNodeId: "master-no-ep",
			clinicId: "clinic-a",
			term: 5,
			schemaVersion: 1,
			appVersion: "1.0.0",
			leaseDurationMs: 30_000,
			secret: "lan-secret-b445",
			issuedAt: Date.now(),
		});
		assert.equal(mgr.processMasterLeaseHeartbeat(freshTerm5, "lan-secret-b445").accepted, true);
		assert.equal(mgr.getPeer("master-no-ep"), undefined);

		// Stale term < currentTerm rejected
		const staleTerm = createMasterLeaseHeartbeat({
			masterNodeId: "stale-master",
			clinicId: "clinic-a",
			term: 2,
			schemaVersion: 1,
			appVersion: "1.0.0",
			leaseDurationMs: 30_000,
			secret: "lan-secret-b445",
			issuedAt: Date.now(),
		});
		assert.equal(mgr.processMasterLeaseHeartbeat(staleTerm, "lan-secret-b445").accepted, false);

		// p2pPeerRelay strict URL and org match check
		lanMeshReplicationService.registerPeerNode({
			nodeId: "evil-https",
			role: "master",
			baseUrl: "https://evil.example.com",
			organizationId: ORG_A,
			lastSeenAt: Date.now(),
			isOnline: true,
		});
		lanMeshReplicationService.registerPeerNode({
			nodeId: "wrong-org",
			role: "master",
			baseUrl: "https://192.168.1.51:4443",
			organizationId: ORG_B,
			lastSeenAt: Date.now(),
			isOnline: true,
		});
		lanMeshReplicationService.registerPeerNode({
			nodeId: "good-lan",
			role: "master",
			baseUrl: "https://192.168.1.50:4443",
			organizationId: ORG_A,
			lastSeenAt: Date.now(),
			isOnline: true,
		});
		const calls: string[] = [];
		const stubFetch: typeof fetch = async (input) => {
			calls.push(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
			return new Response("{}", { status: 200 });
		};
		assert.equal(relayMessageToPeers({ kind: "ping" }, "local-id", stubFetch, "default-org"), false);
		assert.equal(calls.length, 0);
		assert.equal(relayMessageToPeers({ kind: "ping" }, "local-id", stubFetch, ORG_A), true);
		assert.deepEqual(calls, ["https://192.168.1.50:4443/api/lan/p2p/dispatch"]);
	});

	it("4. Audit18 AI Lab & Cashbox: real cash_operations, no fake comment-pay, closed period, idempotency, Hamilton discount & audits", async () => {
		const ownerCtx = {
			organizationId: ORG_A,
			userId: OWNER_A,
			doctorId: OWNER_A,
			patientId: PAT_A,
			userRole: "owner",
			clinicMode: "small_clinic" as const,
			runtimeMode: "web_browser" as const,
		};

		// Fake labOrderId payment refused without touching labComments
		const fakePay = (await handleManageInventoryLab(
			{ action: "pay_order", labOrderId: LAB_ORDER_OPEN, note: "Фейк", confirmed: true },
			ownerCtx,
		)) as { success: boolean; code?: string; message?: string };
		assert.equal(fakePay.success, false);
		assert.equal(fakePay.code, "CONFLICT");
		assert.match(fakePay.message ?? "", /акт сверки/i);

		const cancelPay = (await handleManageInventoryLab(
			{ action: "pay_order", labOrderId: LAB_ORDER_CANCELLED, confirmed: true },
			ownerCtx,
		)) as { success: boolean; code?: string; message?: string };
		assert.equal(cancelPay.success, false);
		assert.equal(cancelPay.code, "CONFLICT");
		assert.match(cancelPay.message ?? "", /отменён/i);

		await withTenantReadCtx(ORG_A, async (tx) => {
			const [order] = await tx.select({ labComments: labOrders.labComments }).from(labOrders).where(eq(labOrders.id, LAB_ORDER_OPEN));
			assert.equal(order?.labComments, "Исходный комментарий");
		});

		// Settlement act without cashBoxId / wrong amount rejected
		const missingBox = (await handleManageInventoryLab(
			{ action: "pay_order", actId: LAB_ACT_APPROVED, amountKopecks: 100_000, confirmed: true },
			ownerCtx,
		)) as { success: boolean; code?: string };
		assert.equal(missingBox.success, false);
		assert.equal(missingBox.code, "VALIDATION_ERROR");

		const wrongAmt = (await handleManageInventoryLab(
			{ action: "pay_order", actId: LAB_ACT_APPROVED, cashBoxId: CASHBOX_MAIN_A, amountKopecks: 99_999, confirmed: true },
			ownerCtx,
		)) as { success: boolean; code?: string };
		assert.equal(wrongAmt.success, false);
		assert.equal(wrongAmt.code, "CONFLICT");

		// Real settlement act payment creates cash_operations + debits cash_boxes + audit_events
		const paidAct = (await handleManageInventoryLab(
			{ action: "pay_order", actId: LAB_ACT_APPROVED, cashBoxId: CASHBOX_MAIN_A, amountKopecks: 100_000, note: "Оплата акта", confirmed: true },
			ownerCtx,
		)) as { success: boolean; cashOperationId?: string };
		assert.equal(paidAct.success, true);
		assert.ok(paidAct.cashOperationId);

		// bank_transfer expense without cashBoxId rejected; idempotencyKey deduplicates
		const noBankBox = (await handleManageBillingCashbox(
			{ action: "record_expense", amountKopecks: 50_000, paymentMethod: "bank_transfer", reasonText: "Аренда", confirmed: true },
			ownerCtx,
		)) as { success: boolean; code?: string };
		assert.equal(noBankBox.success, false);
		assert.equal(noBankBox.code, "VALIDATION_ERROR");

		const expKey = generateUuidV7();
		const exp1 = (await handleManageBillingCashbox(
			{ action: "record_expense", amountKopecks: 50_000, paymentMethod: "bank_transfer", cashBoxId: CASHBOX_BANK_A, reasonText: "Аренда", idempotencyKey: expKey, confirmed: true },
			ownerCtx,
		)) as { success: boolean; operationId?: string };
		const exp2 = (await handleManageBillingCashbox(
			{ action: "record_expense", amountKopecks: 50_000, paymentMethod: "bank_transfer", cashBoxId: CASHBOX_BANK_A, reasonText: "Аренда", idempotencyKey: expKey, confirmed: true },
			ownerCtx,
		)) as { success: boolean; idempotentReplay?: boolean; operationId?: string };
		assert.equal(exp1.success, true);
		assert.equal(exp2.success, true);
		assert.equal(exp2.idempotentReplay, true);
		assert.equal(exp2.operationId, exp1.operationId);

		// apply_discount updates invoice_items, treatment_items & audit_events
		const discRes = (await handleManageBillingCashbox(
			{ action: "apply_discount", invoiceId: INV_DISCOUNT, discountKopecks: 3_000, reason: "Лояльность", confirmed: true },
			ownerCtx,
		)) as { success: boolean; totalPriceKopecks?: string };
		assert.equal(discRes.success, true);
		assert.equal(discRes.totalPriceKopecks, "27000");
		await withTenantReadCtx(ORG_A, async (tx) => {
			const iRows = await tx.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, INV_DISCOUNT));
			const tRows = await tx.select().from(treatmentItems).where(eq(treatmentItems.invoiceId, INV_DISCOUNT));
			assert.equal(iRows.reduce((s, r) => s + r.totalPriceKopecks, 0n), 27_000n);
			assert.equal(tRows.reduce((s, r) => s + r.priceKopecks, 0n), 27_000n);
			assert.equal(tRows.reduce((s, r) => s + r.discountKopecks, 0n), 3_000n);
			const audits = await tx
				.select()
				.from(auditEvents)
				.where(and(eq(auditEvents.organizationId, ORG_A), eq(auditEvents.entityId, INV_DISCOUNT), eq(auditEvents.action, "INVOICE_DISCOUNT_APPLIED")));
			assert.equal(audits.length, 1);
		});

		// issue_invoice & void_invoice block partially_paid / cancelled + write audit + drop raw UUID
		for (const invId of [INV_PARTIAL, INV_CANCELLED]) {
			const iss = (await handleManageBillingCashbox({ action: "issue_invoice", invoiceId: invId, confirmed: true }, ownerCtx)) as { success: boolean; code?: string };
			const vd = (await handleManageBillingCashbox({ action: "void_invoice", invoiceId: invId, reason: "Тест", confirmed: true }, ownerCtx)) as { success: boolean; code?: string };
			assert.equal(iss.success, false);
			assert.equal(iss.code, "CONFLICT");
			assert.equal(vd.success, false);
			assert.equal(vd.code, "CONFLICT");
		}
		const issOk = (await handleManageBillingCashbox({ action: "issue_invoice", invoiceId: INV_DRAFT_ISSUE, confirmed: true }, ownerCtx)) as { success: boolean };
		const voidOk = (await handleManageBillingCashbox({ action: "void_invoice", invoiceId: INV_DRAFT_VOID, reason: "Ошибка позиции", confirmed: true }, ownerCtx)) as { success: boolean; message: string };
		assert.equal(issOk.success, true);
		assert.equal(voidOk.success, true);
		assert.equal(voidOk.message.includes(INV_DRAFT_VOID), false);

		// close_shift preserves book balance in closingBalanceKopecks & supports idempotencyKey replay
		const closeKey = generateUuidV7();
		const close1 = (await handleManageBillingCashbox(
			{ action: "close_shift", countedCashKopecks: 123_456, idempotencyKey: closeKey, confirmed: true },
			ownerCtx,
		)) as { success: boolean; closedShiftsCount?: number };
		const close2 = (await handleManageBillingCashbox(
			{ action: "close_shift", countedCashKopecks: 123_456, idempotencyKey: closeKey, confirmed: true },
			ownerCtx,
		)) as { success: boolean; idempotentReplay?: boolean };
		assert.equal(close1.success, true);
		assert.equal(close1.closedShiftsCount, 1);
		assert.equal(close2.success, true);
		assert.equal(close2.idempotentReplay, true);
		await withTenantReadCtx(ORG_A, async (tx) => {
			const [shift] = await tx.select().from(cashBoxShifts).where(eq(cashBoxShifts.id, SHIFT_MAIN_A));
			const [box] = await tx.select().from(cashBoxes).where(eq(cashBoxes.id, CASHBOX_MAIN_A));
			assert.equal(shift?.closingBalanceKopecks, box?.balanceKopecks);
			assert.equal(box?.balanceKopecks, 400_000n);
			const ops = await tx.select().from(cashOperations).where(and(eq(cashOperations.organizationId, ORG_A), eq(cashOperations.cashBoxId, CASHBOX_BANK_A)));
			assert.equal(ops.length, 1);
		});

		// Closed accounting period covering the clinic's current month (Asia/Vladivostok) blocks record_expense
		const clinicToday = formatDateIsoInTimeZone(new Date(), "Asia/Vladivostok");
		const nowYm = clinicToday.slice(0, 7);
		const year = Number(nowYm.slice(0, 4));
		const month = Number(nowYm.slice(5, 7));
		const lastDayOfMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
		const endDate = `${nowYm}-${String(lastDayOfMonth).padStart(2, "0")}`;
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(accountingPeriods).values({
				organizationId: ORG_A,
				periodMonth: nowYm,
				startDate: `${nowYm}-01`,
				endDate,
				status: "closed",
			});
		});
		await assert.rejects(
			() => handleManageBillingCashbox(
				{ action: "record_expense", amountKopecks: 1_000, paymentMethod: "cash", reasonText: "Закрытый период", confirmed: true },
				ownerCtx,
			),
			/AccountingPeriodClosed|закрыт/i,
		);
	});

	it("5. Audit18 AI RBAC, SMS consent, .dentalbackup, no fake backup, Asia/Vladivostok block_day & Batch437 draft+undo", async () => {
		const noRoleCtx = { organizationId: ORG_A, runtimeMode: "desktop_native" as const, patientId: PAT_A };
		const deniedResults = await Promise.all([
			handleConfigureClinicSetup({ clinicName: "NoRole", doctors: [{ fullName: "Врач Тест", specialty: "therapist" }], dryRun: true }, noRoleCtx),
			handleImportClinicDataFile({ filePath: path.join(tempBackupDir, "missing.csv"), entityType: "pricelist", dryRun: true }, noRoleCtx),
			handleCreateInvoiceDraft({ patientId: PAT_A, items: [{ title: "X", priceKopecks: 100, quantity: 1 }], confirmed: true }, noRoleCtx),
			handleGetPatientBilling({ patientId: PAT_A }, noRoleCtx),
			handleGetClinicOpsSnapshot({}, noRoleCtx),
			handleCreateClinicFollowUpTask({ patientId: PAT_A, title: "T", body: "B", confirmed: true }, noRoleCtx),
			handleGetPatientEmr({ patientId: PAT_A }, noRoleCtx),
			handlePatientSearch({ query: "Б445", limit: 5 }, noRoleCtx),
			handleSearchServices({ codeOrName: "кариес", category: "all" }, noRoleCtx),
			handleGetAvailableSlots({ durationMinutes: 30 }, noRoleCtx),
			handleGetScheduleOverview({ daysAhead: 1, includeCancelled: false }, noRoleCtx),
			handleUpdateAppointment({ appointmentId: generateUuidV7(), status: "confirmed", confirmed: true }, noRoleCtx),
			handleCreateAppointment({ patientId: PAT_A, doctorId: OWNER_A, startTime: "2026-06-15T10:00:00Z", durationMinutes: 30, confirmed: true }, noRoleCtx),
			handleUpdateToothStatus({ patientId: PAT_A, toothNumber: 16, state: "caries", confirmed: true }, noRoleCtx),
			handleTreatmentRecord({ patientId: PAT_A, title: "T", priceKopecks: 100, quantity: 1, confirmed: true }, noRoleCtx),
		]);
		for (const res of deniedResults) {
			assert.equal("success" in res ? res.success : true, false);
			assert.equal("code" in res ? res.code : undefined, "FORBIDDEN_ROLE");
		}

		// Non-solo doctor denied patient billing & openInvoices redacted in EMR
		const nonSoloDocCtx = { organizationId: ORG_A, userId: DOC_A, doctorId: DOC_A, userRole: "doctor", clinicMode: "small_clinic" as const };
		const docBill = await handleGetPatientBilling({ patientId: PAT_A }, nonSoloDocCtx);
		assert.equal(docBill.success, false);
		assert.equal("code" in docBill ? docBill.code : undefined, "FORBIDDEN_ROLE");
		const docEmr = await handleGetPatientEmr({ patientId: PAT_A }, nonSoloDocCtx);
		assert.ok("found" in docEmr && docEmr.found);
		assert.deepEqual(docEmr.openInvoices, []);

		// SMS marketing consent MUST NOT open WhatsApp marketing sends
		const ownerCtx = { organizationId: ORG_A, userId: OWNER_A, doctorId: OWNER_A, userRole: "owner", clinicMode: "small_clinic" as const };
		const waDenied = (await handleManageCommunications(
			{ action: "queue_message", patientId: PAT_A, channel: "whatsapp", scope: "marketing", body: "Акция!", confirmed: true },
			ownerCtx,
		)) as { success: boolean; code?: string };
		assert.equal(waDenied.success, false);
		assert.equal(waDenied.code, "CONFLICT");

		// Backup status shows only org_A .dentalbackup; missing encryption key fails honestly
		const statusRes = (await handleManageClinicSettingsCatalog({ action: "get_bots_and_backup_status" }, ownerCtx)) as {
			success: boolean;
			latestBackups: Array<{ filename: string }>;
		};
		assert.equal(statusRes.success, true);
		assert.deepEqual(
			statusRes.latestBackups.map((b) => b.filename),
			[`org_${ORG_A}_backup_2026-06-01.dentalbackup`],
		);
		delete process.env.CLINIC_ENCRYPTION_KEY;
		delete process.env.DENTE_ENCRYPTION_KEYS_JSON;
		delete process.env.CLINIC_ENCRYPTION_KEYS;
		const backupFail = (await handleManageClinicSettingsCatalog({ action: "backup_restore", mode: "create", sanitizeForSupport: false, confirmed: true }, ownerCtx)) as {
			success: boolean;
			code?: string;
		};
		assert.equal(backupFail.success, false);
		assert.equal(backupFail.code, "CONFLICT");

		// block_day honors Asia/Vladivostok (UTC+10)
		const blk = (await handleManageClinicSettingsCatalog(
			{ action: "block_day", chairName: "Кабинет 1", reservationType: "other", date: "2026-06-15", note: "Тест TZ", confirmed: true },
			ownerCtx,
		)) as { success: boolean; reservationId?: string; startTime?: string; endTime?: string; timezone?: string };
		assert.equal(blk.success, true);
		assert.equal(blk.timezone, "Asia/Vladivostok");
		assert.equal(blk.startTime, "2026-06-14T14:00:00.000Z");
		assert.equal(blk.endTime, "2026-06-15T13:59:59.999Z");
		if (blk.reservationId) {
			await withTenantReadCtx(ORG_A, async (tx) => {
				const [row] = await tx.select().from(scheduleTimeReservations).where(eq(scheduleTimeReservations.id, blk.reservationId ?? ""));
				assert.equal(row?.startTime, "2026-06-14T14:00:00.000Z");
			});
		}

		// Batch437: createInvoiceDraft writes status="draft" and records treatment_items undo entry
		const undoBatchId = generateUuidV7();
		await assert.rejects(
			() =>
				handleCreateInvoiceDraft(
					{ patientId: PAT_A, items: [{ title: "Пломба Б445", priceKopecks: 500_000, quantity: 1 }], confirmed: true },
					{ organizationId: ORG_SOLO, userId: DOC_SOLO, doctorId: DOC_SOLO, userRole: "doctor", clinicMode: "solo_doctor", undoBatchId },
				),
		);
		const ownerDraftRes = await handleCreateInvoiceDraft(
			{ patientId: PAT_A, items: [{ title: "Пломба Б445", priceKopecks: 500_000, quantity: 1 }], confirmed: true },
			{ ...ownerCtx, undoBatchId },
		);
		assert.equal(ownerDraftRes.success, true);
		assert.ok("invoiceId" in ownerDraftRes);
		await withTenantReadCtx(ORG_A, async (tx) => {
			const [inv] = await tx.select().from(patientInvoices).where(eq(patientInvoices.id, ownerDraftRes.invoiceId));
			assert.equal(inv?.status, "draft");
			const undoRows = await listUndoItemsForBatch(tx, ORG_A, undoBatchId);
			const types = new Set(undoRows.map((u) => u.entityType));
			assert.equal(types.has("patient_invoices"), true);
			assert.equal(types.has("treatment_items"), true);
		});
	});

	it("6. Audit14: Wave 1 rejects bare clinicToken, wsBroker busts caches, one_chair != solo_doctor & RBAC drift fixed", async () => {
		const bareHeaders = { [CLINIC_TOKEN_HEADER]: clinicTokenA };
		for (const req of [
			{ method: "POST" as const, url: `/api/communications/chats/${generateUuidV7()}/lock`, payload: { ttlSeconds: 60 } },
			{ method: "GET" as const, url: "/api/telegram/bot/status" },
			{ method: "POST" as const, url: "/api/dicomweb/studies", payload: {} },
			{ method: "GET" as const, url: "/api/cryptopro/native/status" },
			{ method: "GET" as const, url: `/api/warranty/certificates/${generateUuidV7()}/cycles` },
			{ method: "GET" as const, url: "/api/medlegal/tax-deductions" },
		]) {
			const res = await app.inject({ ...req, headers: bareHeaders });
			assert.equal(res.statusCode, 401, `Expected 401 for bare clinicToken on ${req.method} ${req.url}, got ${res.statusCode}: ${res.body}`);
		}

		// Populate staffSessionCache via real authenticated request, then bust via wsBroker PG NOTIFY handler
		const warmRes = await app.inject({
			method: "GET",
			url: "/api/audit/logs",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA, [STAFF_TOKEN_HEADER]: ownerAToken, authorization: `Bearer ${ownerAToken}` },
		});
		assert.equal(warmRes.statusCode, 200);
		assert.ok(getStaffSessionCacheStatsForTest().size >= 1);
		wsBroker.handlePgNotification(
			"dente_session_revoked",
			JSON.stringify({ organizationId: ORG_A, userId: OWNER_A, sourceBrokerId: "self-or-peer", reason: "revoked" }),
		);
		assert.equal(getStaffSessionCacheStatsForTest().size, 0);

		// Re-warm and verify dente_settings_changed busts staffSessionCache when keys touch RBAC
		await app.inject({
			method: "GET",
			url: "/api/audit/logs",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA, [STAFF_TOKEN_HEADER]: ownerAToken, authorization: `Bearer ${ownerAToken}` },
		});
		assert.ok(getStaffSessionCacheStatsForTest().size >= 1);
		wsBroker.handlePgNotification(
			"dente_settings_changed",
			JSON.stringify({ organizationId: ORG_A, keys: ["rbac.role_matrix"] }),
		);
		assert.equal(getStaffSessionCacheStatsForTest().size, 0);

		// one_chair != solo_doctor
		const oneChairSettings = await getClinicSettingsFromDb(ORG_ONE_CHAIR);
		assert.equal(oneChairSettings.soloDoctorMode, false);
		const auditDenied = await app.inject({
			method: "GET",
			url: "/api/audit/logs",
			headers: { [STAFF_TOKEN_HEADER]: oneChairDocToken, authorization: `Bearer ${oneChairDocToken}` },
		});
		assert.equal(auditDenied.statusCode, 403);
		let mktStatus = 200;
		const stubReq = Fastify().initialConfig ? app.server : null;
		void stubReq;
		const mktAllowed = await app.inject({
			method: "GET",
			url: "/__b445_mkt_probe",
			headers: { [STAFF_TOKEN_HEADER]: oneChairDocToken, authorization: `Bearer ${oneChairDocToken}` },
		}).then((res) => {
			mktStatus = res.statusCode;
			return res.statusCode === 200;
		});
		assert.equal(mktAllowed, false);
		assert.equal(mktStatus, 403);

		// 3-layer RBAC drift parity
		const defKeys = new Set<string>(PERMISSION_DEFINITIONS.map((d) => d.key));
		assert.equal(defKeys.has("billing.discounts_unlimited"), true);
		assert.equal(GRANULAR_ROLE_MATRIX.accountant["billing.discounts_unlimited"], "none");
		assert.equal(GRANULAR_ROLE_MATRIX.doctor["billing.discounts_unlimited"], "full");
		const humanKeys = new Set(Object.keys(HUMAN_PERM_TITLES));
		assert.equal(humanKeys.has("billing.cashbox"), false);
		assert.equal(humanKeys.has("settings.manage"), false);
		assert.equal(humanKeys.has("finance.cashier_operations"), true);
		assert.equal(humanKeys.has("settings.clinic_manage"), true);
		assert.equal(humanKeys.has("billing.discounts_unlimited"), true);
		assert.equal("settings.manage" in SUPER_PERMISSIONS_MAP, false);
		assert.equal("settings.clinic_manage" in SUPER_PERMISSIONS_MAP, true);
		assert.ok(ROLE_DISPLAY_NAMES.owner);
	});
});
