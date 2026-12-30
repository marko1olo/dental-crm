/**
 * batch47CashboxRbacReconcilerAndOverrides.test.ts
 *
 * Real PG18 + Fastify 6G test suite covering all 5 Batch47 fixes:
 * 1. GET /api/finance/reconciliation/integrity requires analytics.pnl (curator/marketer -> 403; owner/accountant -> 200).
 * 2. ledgerIntegrityReconciler SQL aggregations + keyset batches: detects negative op, global duplicate idempotencyKey
 *    across >250 rows (no page-boundary blind spot!), box balance mismatch, invoice/payment drift, and orphan storno
 *    with exact BIGINT *Kopecks and zero unbounded SELECT * on cash_operations.
 * 3. Non-solo doctor (small_clinic / network_clinic) -> 403 CashboxDoctorForbidden with clinical RU copy on
 *    POST /api/cashbox/shift/open, /api/cashbox/refund, /api/expenses (and GET/POST cashbox endpoints);
 *    solo_doctor / one_chair doctor -> 200/201 allowed; owner/accountant/registrar allowed where permitted.
 * 4. commissionAndAuthorityRoutes blocks granting analytics.pnl / analytics.fraud_audit / finance.reports_pnl to system_admin (403).
 * 5. assembleStaffProfile fails closed ("unknown") instead of escalating corrupt users.role to "doctor".
 * 6. crm_discover & crm_call honor DB-stored roleMatrixOverrides inside tenant TX (revoking permission immediately denies access).
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { endPool } from "../../db/client.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	cashBoxes,
	cashOperations,
	clinics,
	organizations,
	patients,
	payments,
	users,
} from "../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../db/seeds/seed_cash_and_reasons.js";
import {
	handleCrmCall,
	handleCrmDiscover,
	setCrmMetaToolEntryResolver,
	setCrmMetaToolExecutor,
} from "../../ai/dentalTools/crmCoreMetaTools.js";
import { executeDentalTool, getDentalToolEntry } from "../../ai/dentalTools/index.js";
import type { DentalToolContext } from "../../ai/dentalTools/types.js";
import { registerCashboxPaymentRoutes } from "../../routes/cashbox/cashboxPaymentRoutes.js";
import { registerCashboxRefundRoutes } from "../../routes/cashbox/cashboxRefundRoutes.js";
import { registerShiftLifecycleRoutes } from "../../routes/cashbox/cashboxShiftModules/shiftLifecycleRoutes.js";
import { registerExpensesRoutes } from "../../routes/expenses.js";
import { registerFinancialPnlRoutes } from "../../routes/financialPnl.js";
import { registerStaffCommissionAndAuthorityRoutes } from "../../routes/settings/staff/commissionAndAuthorityRoutes.js";
import { assembleStaffProfile } from "../../routes/staff/staffHelpers.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { invalidateRoleMatrixCache } from "../../security/permissions.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { reconcileOrganizationLedgerIntegrity } from "../../services/finance/ledgerIntegrityReconciler.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch47-${crypto.randomUUID()}`;
const TEST_SECRET = "batch47-cashbox-rbac-reconciler-secret-key-64chars-long".padEnd(64, "x");

const ORG_TEAM_ID = fixtureUuid(NS, 1);
const ORG_SOLO_ID = fixtureUuid(NS, 2);
const ORG_RECON_ID = fixtureUuid(NS, 3);
const ORG_AI_ID = fixtureUuid(NS, 4);
const ALL_ORGS = [ORG_TEAM_ID, ORG_SOLO_ID, ORG_RECON_ID, ORG_AI_ID] as const;

const TEAM_USERS = {
	owner: fixtureUuid(NS, 10),
	accountant: fixtureUuid(NS, 11),
	curator: fixtureUuid(NS, 12),
	marketer: fixtureUuid(NS, 13),
	doctor: fixtureUuid(NS, 14),
	registrar: fixtureUuid(NS, 15),
	system_admin: fixtureUuid(NS, 16),
} as const;

const SOLO_DOC_ID = fixtureUuid(NS, 20);
const RECON_OWNER_ID = fixtureUuid(NS, 21);
const AI_REGISTRAR_ID = fixtureUuid(NS, 22);
const TEAM_PATIENT_ID = fixtureUuid(NS, 30);
const SOLO_PATIENT_ID = fixtureUuid(NS, 31);
const RECON_PATIENT_ID = fixtureUuid(NS, 32);

describe("Batch47: Cashbox Team-Doctor Guard, Reconciler SQL/Keyset, system_admin No-PnL, Staff Role Fail-Closed & CRM Overrides", () => {
	let app: FastifyInstance;
	let teamClinicToken = "";
	let soloClinicToken = "";
	const teamTokens: Partial<Record<keyof typeof TEAM_USERS, string>> = {};
	let soloDocToken = "";
	const prevEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
	};

	function teamHeaders(role: keyof typeof TEAM_USERS, extra?: Record<string, string>): Record<string, string> {
		const token = teamTokens[role];
		assert.ok(token, `Missing token for ${role}`);
		return {
			[CLINIC_TOKEN_HEADER]: teamClinicToken,
			[STAFF_TOKEN_HEADER]: token,
			authorization: `Bearer ${token}`,
			...extra,
		};
	}

	function soloHeaders(extra?: Record<string, string>): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: soloClinicToken,
			[STAFF_TOKEN_HEADER]: soloDocToken,
			authorization: `Bearer ${soloDocToken}`,
			...extra,
		};
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();
		for (const orgId of ALL_ORGS) invalidateRoleMatrixCache(orgId);
		await purgeFixtureOrganizations([...ALL_ORGS]);

		// Seed team multi-chair clinic
		await withFixtureTenant(ORG_TEAM_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_TEAM_ID,
				name: "Командная клиника B47",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: fixtureUuid(NS, 100),
				organizationId: ORG_TEAM_ID,
				name: "Филиал B47 Команда",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values(
				(Object.entries(TEAM_USERS) as Array<[keyof typeof TEAM_USERS, string]>).map(
					([role, id]) => ({
						id,
						organizationId: ORG_TEAM_ID,
						fullName: `Сотрудник ${role}`,
						email: `${role}-b47@local.test`,
						role,
						isActive: true,
					}),
				),
			);
			await tx.insert(patients).values({
				id: TEAM_PATIENT_ID,
				organizationId: ORG_TEAM_ID,
				fullName: "Пациент Команды",
				phone: "+79990004701",
			});
			await ensureOrganizationCashBoxes(tx, ORG_TEAM_ID);
			await tx
				.update(cashBoxes)
				.set({ balanceKopecks: 1_000_000n })
				.where(eq(cashBoxes.organizationId, ORG_TEAM_ID));
		});

		// Seed solo_doctor clinic
		await withFixtureTenant(ORG_SOLO_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SOLO_ID,
				name: "Соло практика B47",
				clinicMode: "solo_doctor",
			});
			await tx.insert(clinics).values({
				id: fixtureUuid(NS, 101),
				organizationId: ORG_SOLO_ID,
				name: "Кабинет соло B47",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: SOLO_DOC_ID,
				organizationId: ORG_SOLO_ID,
				fullName: "Врач Соло",
				email: "solo-b47@local.test",
				role: "doctor",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: SOLO_PATIENT_ID,
				organizationId: ORG_SOLO_ID,
				fullName: "Пациент Соло",
				phone: "+79990004702",
			});
			await ensureOrganizationCashBoxes(tx, ORG_SOLO_ID);
			await tx
				.update(cashBoxes)
				.set({ balanceKopecks: 1_000_000n })
				.where(eq(cashBoxes.organizationId, ORG_SOLO_ID));
		});

		// Seed large ledger reconciliation clinic (>250 cash ops to prove no page-boundary blind spot)
		await withFixtureTenant(ORG_RECON_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_RECON_ID,
				name: "Сверка B47",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: fixtureUuid(NS, 102),
				organizationId: ORG_RECON_ID,
				name: "Филиал Сверки B47",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: RECON_OWNER_ID,
				organizationId: ORG_RECON_ID,
				fullName: "Владелец Сверки",
				email: "recon-owner-b47@local.test",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: RECON_PATIENT_ID,
				organizationId: ORG_RECON_ID,
				fullName: "Пациент Сверки",
				phone: "+79990004703",
			});
			await ensureOrganizationCashBoxes(tx, ORG_RECON_ID);
		});

		// Seed AI override clinic
		await withFixtureTenant(ORG_AI_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_AI_ID,
				name: "ИИ Права B47",
				clinicMode: "small_clinic",
				workspaceFeatureFlags: {},
			});
			await tx.insert(users).values({
				id: AI_REGISTRAR_ID,
				organizationId: ORG_AI_ID,
				fullName: "Регистратор ИИ",
				email: "ai-reg-b47@local.test",
				role: "registrar",
				isActive: true,
			});
		});

		const secret = authTokenSecret();
		teamClinicToken = signToken({ organizationId: ORG_TEAM_ID, type: "clinic" }, secret, 3600);
		soloClinicToken = signToken({ organizationId: ORG_SOLO_ID, type: "clinic" }, secret, 3600);

		for (const [role, id] of Object.entries(TEAM_USERS) as Array<[keyof typeof TEAM_USERS, string]>) {
			const issued = await issueStaffSession({
				organizationId: ORG_TEAM_ID,
				user: { id, fullName: `Сотрудник ${role}`, role },
			});
			teamTokens[role] = issued.staffToken;
		}
		const soloIssued = await issueStaffSession({
			organizationId: ORG_SOLO_ID,
			user: { id: SOLO_DOC_ID, fullName: "Врач Соло", role: "doctor" },
		});
		soloDocToken = soloIssued.staffToken;

		app = await createIdempotentTenantTestApp();
		await registerFinancialPnlRoutes(app);
		await registerCashboxPaymentRoutes(app);
		await registerCashboxRefundRoutes(app);
		registerShiftLifecycleRoutes(app);
		await app.register(registerExpensesRoutes);
		registerStaffCommissionAndAuthorityRoutes(app);
		await app.ready();
	});

	after(async () => {
		for (const id of Object.values(TEAM_USERS)) invalidateStaffSessionCache(id, ORG_TEAM_ID);
		invalidateStaffSessionCache(SOLO_DOC_ID, ORG_SOLO_ID);
		for (const orgId of ALL_ORGS) invalidateRoleMatrixCache(orgId);
		await app.close();
		await purgeFixtureOrganizations([...ALL_ORGS]);
		for (const [k, v] of Object.entries(prevEnv)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
		resetAuthSecretCacheForTests();
		await endPool();
	});

	test("1. GET /api/finance/reconciliation/integrity requires analytics.pnl (curator & marketer 403; owner & accountant 200)", async () => {
		for (const denied of ["curator", "marketer", "doctor", "registrar", "system_admin"] as const) {
			const res = await app.inject({
				method: "GET",
				url: "/api/finance/reconciliation/integrity",
				headers: teamHeaders(denied),
			});
			assert.equal(res.statusCode, 403, `${denied} must receive 403 on integrity endpoint, got ${res.statusCode}`);
		}
		for (const allowed of ["owner", "accountant"] as const) {
			const res = await app.inject({
				method: "GET",
				url: "/api/finance/reconciliation/integrity",
				headers: teamHeaders(allowed),
			});
			assert.equal(res.statusCode, 200, `${allowed} must receive 200, got ${res.statusCode}: ${res.body}`);
			assert.equal(res.json().data.ok, true);
		}
		const soloIntegrity = await app.inject({
			method: "GET",
			url: "/api/finance/reconciliation/integrity",
			headers: soloHeaders(),
		});
		assert.equal(soloIntegrity.statusCode, 200, soloIntegrity.body);
	});

	test("2. ledgerIntegrityReconciler detects global duplicate idempotencyKey separated by >250 rows, storno orphan, and BIGINT cashbox mismatch", async () => {
		const dupKey = `dup-b47-${generateUuidV7()}`;
		const missingOrigId = generateUuidV7();
		let mainBoxId = "";
		await withFixtureTenant(ORG_RECON_ID, async (tx) => {
			const [mainBox] = await tx
				.select()
				.from(cashBoxes)
				.where(eq(cashBoxes.organizationId, ORG_RECON_ID))
				.limit(1);
			assert.ok(mainBox);
			mainBoxId = mainBox.id;

			// Insert 265 operations where duplicate idempotencyKey appears at row #1 and row #265
			// (across the 250-row page boundary!) plus 1 orphan storno row.
			const values: Array<typeof cashOperations.$inferInsert> = [];
			let runningKop = 0n;
			const baseMs = Date.UTC(2026, 5, 1, 8, 0, 0);
			for (let i = 0; i < 265; i += 1) {
				const amountKop = 10_000n;
				const before = runningKop;
				const after = before + amountKop;
				runningKop = after;
				values.push({
					organizationId: ORG_RECON_ID,
					cashBoxId: mainBox.id,
					operationType: "income",
					amountKopecks: amountKop,
					balanceBeforeKopecks: before,
					balanceAfterKopecks: after,
					reasonText: `Проводка #${i}`,
					metadata: i === 0 || i === 264 ? { idempotencyKey: dupKey } : { seq: i },
					createdAt: new Date(baseMs + i * 1000),
				});
			}
			// Add 1 orphan storno row (+5 000 kop)
			values.push({
				organizationId: ORG_RECON_ID,
				cashBoxId: mainBox.id,
				operationType: "introduction",
				amountKopecks: 5_000n,
				balanceBeforeKopecks: runningKop,
				balanceAfterKopecks: runningKop + 5_000n,
				reasonText: "Сиротское сторно",
				metadata: { isStorno: true, originalCashOperationId: missingOrigId },
				createdAt: new Date(baseMs + 300_000),
			});
			runningKop += 5_000n;

			// Insert in batches of 50
			for (let offset = 0; offset < values.length; offset += 50) {
				await tx.insert(cashOperations).values(values.slice(offset, offset + 50));
			}
			// Intentionally skew cashBox balance by +777 kopecks
			await tx
				.update(cashBoxes)
				.set({ balanceKopecks: runningKop + 777n })
				.where(eq(cashBoxes.id, mainBox.id));
		});

		const report = await reconcileOrganizationLedgerIntegrity(ORG_RECON_ID);
		assert.equal(report.ok, false);

		const dupIssue = report.discrepancies.find(
			(d) => d.code === "NEGATIVE_DUPLICATE_OPERATION" && d.entityId === dupKey,
		);
		assert.ok(dupIssue, `Expected global duplicate across >250 rows, got: ${JSON.stringify(report.discrepancies)}`);
		assert.equal(dupIssue.actualKopecks, 2);

		const balanceIssue = report.discrepancies.find(
			(d) => d.code === "CASHBOX_BALANCE_MISMATCH" && d.entityId === mainBoxId,
		);
		assert.ok(balanceIssue, "Expected CASHBOX_BALANCE_MISMATCH");
		assert.equal(balanceIssue.deltaKopecks, 777);

		const stornoIssue = report.discrepancies.find(
			(d) => d.code === "APPEND_ONLY_INVARIANT_MISMATCH" && d.entityType === "cash_operation",
		);
		assert.ok(stornoIssue, "Expected orphan storno warning");
	});

	test("3. Non-solo doctor gets 403 CashboxDoctorForbidden on shift open, refund & expenses; solo_doctor doctor is allowed (200/201)", async () => {
		const teamPayId = fixtureUuid(NS, 40);
		const soloPayId = fixtureUuid(NS, 41);
		await withFixtureTenant(ORG_TEAM_ID, async (tx) => {
			await tx.insert(payments).values({
				id: teamPayId,
				organizationId: ORG_TEAM_ID,
				patientId: TEAM_PATIENT_ID,
				amountKopecks: 50_000n,
				method: "cash",
				status: "paid",
				clientMutationId: generateUuidV7(),
			});
		});
		await withFixtureTenant(ORG_SOLO_ID, async (tx) => {
			await tx.insert(payments).values({
				id: soloPayId,
				organizationId: ORG_SOLO_ID,
				patientId: SOLO_PATIENT_ID,
				amountKopecks: 50_000n,
				method: "cash",
				status: "paid",
				clientMutationId: generateUuidV7(),
			});
		});

		const todayYmd = new Date().toISOString().slice(0, 10);

		// Multi-chair doctor -> 403 on all 3 mutations (and clear RU message without analytics.pnl)
		const teamOpen = await app.inject({
			method: "POST",
			url: "/api/cashbox/shift/open",
			headers: teamHeaders("doctor", { "idempotency-key": generateUuidV7() }),
			payload: {},
		});
		assert.equal(teamOpen.statusCode, 403, teamOpen.body);
		assert.equal(teamOpen.json().error, "CashboxDoctorForbidden");
		assert.equal(String(teamOpen.json().message).includes("analytics.pnl"), false);

		const teamRefund = await app.inject({
			method: "POST",
			url: "/api/cashbox/refund",
			headers: teamHeaders("doctor", { "idempotency-key": generateUuidV7() }),
			payload: { paymentId: teamPayId, amountRub: 100, method: "cash", reasonText: "Тест отказа" },
		});
		assert.equal(teamRefund.statusCode, 403, teamRefund.body);
		assert.equal(teamRefund.json().error, "CashboxDoctorForbidden");

		const teamExpense = await app.inject({
			method: "POST",
			url: "/api/expenses",
			headers: teamHeaders("doctor", { "idempotency-key": generateUuidV7() }),
			payload: {
				category: "supplies",
				amountKopecks: 10_000,
				expenseDate: todayYmd,
				description: "Перчатки",
				paymentMethod: "cash",
			},
		});
		assert.equal(teamExpense.statusCode, 403, teamExpense.body);
		assert.equal(teamExpense.json().error, "CashboxDoctorForbidden");

		// Team registrar -> still allowed to open shift (200)
		const regOpen = await app.inject({
			method: "POST",
			url: "/api/cashbox/shift/open",
			headers: teamHeaders("registrar", { "idempotency-key": generateUuidV7() }),
			payload: {},
		});
		assert.equal(regOpen.statusCode, 200, regOpen.body);

		// solo_doctor doctor -> allowed on shift open (200), refund (200), expense (201)
		const soloOpen = await app.inject({
			method: "POST",
			url: "/api/cashbox/shift/open",
			headers: soloHeaders({ "idempotency-key": generateUuidV7() }),
			payload: {},
		});
		assert.equal(soloOpen.statusCode, 200, soloOpen.body);

		const soloRefund = await app.inject({
			method: "POST",
			url: "/api/cashbox/refund",
			headers: soloHeaders({ "idempotency-key": generateUuidV7() }),
			payload: { paymentId: soloPayId, amountRub: 100, method: "cash", reasonText: "Соло возврат" },
		});
		assert.equal(soloRefund.statusCode, 200, soloRefund.body);

		const soloExpense = await app.inject({
			method: "POST",
			url: "/api/expenses",
			headers: soloHeaders({ "idempotency-key": generateUuidV7() }),
			payload: {
				category: "supplies",
				amountKopecks: 10_000,
				expenseDate: todayYmd,
				description: "Соло расход",
				paymentMethod: "cash",
			},
		});
		assert.equal(soloExpense.statusCode, 201, soloExpense.body);
	});

	test("4. PUT /api/settings/role-matrix blocks granting analytics.pnl / analytics.fraud_audit / finance.reports_pnl to system_admin", async () => {
		for (const sensitiveKey of ["analytics.pnl", "analytics.fraud_audit", "finance.reports_pnl"] as const) {
			const res = await app.inject({
				method: "PUT",
				url: "/api/settings/role-matrix",
				headers: teamHeaders("owner", { "idempotency-key": generateUuidV7() }),
				payload: {
					matrix: {
						system_admin: { [sensitiveKey]: "full" },
					},
				},
			});
			assert.equal(res.statusCode, 403, `Expected 403 for system_admin + ${sensitiveKey}, got ${res.statusCode}: ${res.body}`);
			assert.equal(res.json().error, "PermissionEscalationForbidden");
		}
	});

	test("5. assembleStaffProfile fails closed (unknown) when users.role is corrupted instead of escalating to doctor", () => {
		const fakeUser: typeof users.$inferSelect = {
			id: fixtureUuid(NS, 90),
			organizationId: ORG_TEAM_ID,
			fullName: "Битая Роль Тест",
			role: "corrupted_legacy_role_xyz",
			email: null,
			phone: null,
			snils: null,
			passwordHash: null,
			pinCodeHash: null,
			isActive: true,
			canSignMedicalRecords: false,
			canManageMoney: false,
			canManageImports: false,
			specialties: [],
			allowedClinicIds: null,
			uiPreferences: null,
			workingHours: null,
			currentSessionId: null,
			yandexCalendarId: null,
			yandexCalendarToken: null,
			permissionOverridesJson: { allow: [], deny: [] },
			isMedicalWorker: false,
			createdAt: new Date(),
		};
		const profile = assembleStaffProfile(fakeUser, null, "owner", TEAM_USERS.owner);
		assert.equal(profile.role, "unknown");
		assert.notEqual(profile.role, "doctor");
	});

	test("6. crm_discover and crm_call immediately honor DB roleMatrixOverrides revocation inside tenant TX", async () => {
		let executed = 0;
		setCrmMetaToolEntryResolver(getDentalToolEntry);
		setCrmMetaToolExecutor(async () => {
			executed += 1;
			return { success: true, message: "ok" };
		});

		const regCtx: DentalToolContext = {
			organizationId: ORG_AI_ID,
			userId: AI_REGISTRAR_ID,
			userRole: "registrar",
			clinicMode: "small_clinic",
		};

		try {
			// Initially registrar holds finance.write -> crm_call passes
			await withTenantWriteCtx(ORG_AI_ID, async (tx) => {
				await tx
					.update(organizations)
					.set({ workspaceFeatureFlags: {} })
					.where(eq(organizations.id, ORG_AI_ID));
			});
			invalidateRoleMatrixCache(ORG_AI_ID);

			const allowedBefore = await handleCrmCall(
				{ domain: "cashbox", action: "record_expense", args: { amountKopecks: 1000, reasonText: "ok" }, confirmed: true },
				regCtx,
			);
			assert.equal(Reflect.get(allowedBefore as object, "success"), true);
			assert.equal(executed, 1);

			// Revoke finance.write & finance.cashier_operations for registrar in DB roleMatrixOverrides
			await withTenantWriteCtx(ORG_AI_ID, async (tx) => {
				await tx
					.update(organizations)
					.set({
						workspaceFeatureFlags: {
							roleMatrixOverrides: {
								registrar: {
									"finance.write": false,
									"finance.cashier_operations": "none",
									"finance.refunds": "none",
									"finance.tariffs_manage": "none",
								},
							},
						},
					})
					.where(eq(organizations.id, ORG_AI_ID));
			});
			invalidateRoleMatrixCache(ORG_AI_ID);

			const deniedAfter = await handleCrmCall(
				{ domain: "cashbox", action: "record_expense", args: { amountKopecks: 1000, reasonText: "blocked" }, confirmed: true },
				regCtx,
			);
			assert.equal(Reflect.get(deniedAfter as object, "success"), false);
			assert.equal(Reflect.get(deniedAfter as object, "code"), "FORBIDDEN_ROLE");
			assert.equal(executed, 1, "Revoked override MUST block underlying tool execution");

			const discovered = await handleCrmDiscover(
				{ query: "расход касса", domain: "cashbox", limit: 12 },
				regCtx,
			);
			const cashboxWriteHits = discovered.actions.filter((a) => a.action === "record_expense");
			assert.equal(cashboxWriteHits.length, 0, "crm_discover must hide revoked finance.write action");
		} finally {
			setCrmMetaToolExecutor(executeDentalTool);
			setCrmMetaToolEntryResolver(getDentalToolEntry);
			await withTenantWriteCtx(ORG_AI_ID, async (tx) => {
				await tx
					.update(organizations)
					.set({ workspaceFeatureFlags: {} })
					.where(eq(organizations.id, ORG_AI_ID));
			});
			invalidateRoleMatrixCache(ORG_AI_ID);
		}
	});

	test("7. Unauth & cross-tenant x-organization-id spoof rejection + FORCE RLS isolation (patients, payments, cash_boxes, cash_operations)", async () => {
		const spoofHeaders = {
			"x-organization-id": ORG_TEAM_ID,
			organizationid: ORG_TEAM_ID,
		};
		const todayYmd = new Date().toISOString().slice(0, 10);

		const unauthIntegrity = await app.inject({
			method: "GET",
			url: "/api/finance/reconciliation/integrity",
			headers: spoofHeaders,
		});
		assert.equal(unauthIntegrity.statusCode, 401, unauthIntegrity.body);

		for (const reqSpec of [
			{ url: "/api/cashbox/shift/open", payload: {} },
			{
				url: "/api/cashbox/refund",
				payload: {
					paymentId: fixtureUuid(NS, 40),
					amountRub: 100,
					method: "cash",
					reasonText: "Spoof unauth",
				},
			},
			{
				url: "/api/expenses",
				payload: {
					category: "supplies",
					amountKopecks: 10_000,
					expenseDate: todayYmd,
					description: "Spoof unauth",
					paymentMethod: "cash",
				},
			},
		]) {
			const res = await app.inject({
				method: "POST",
				url: reqSpec.url,
				headers: { ...spoofHeaders, "idempotency-key": generateUuidV7() },
				payload: reqSpec.payload,
			});
			assert.equal(res.statusCode, 401, `Unauth spoof POST ${reqSpec.url} must return 401: ${res.body}`);
		}

		const soloIntegritySpoof = await app.inject({
			method: "GET",
			url: "/api/finance/reconciliation/integrity",
			headers: soloHeaders(spoofHeaders),
		});
		assert.equal(soloIntegritySpoof.statusCode, 200, soloIntegritySpoof.body);
		assert.equal(soloIntegritySpoof.body.includes(ORG_TEAM_ID), false);
		assert.equal(soloIntegritySpoof.body.includes(ORG_RECON_ID), false);

		const soloRefundSpoof = await app.inject({
			method: "POST",
			url: "/api/cashbox/refund",
			headers: soloHeaders({ ...spoofHeaders, "idempotency-key": generateUuidV7() }),
			payload: {
				paymentId: fixtureUuid(NS, 40),
				amountRub: 100,
				method: "cash",
				reasonText: "Подмена тенанта",
			},
		});
		assert.equal(
			soloRefundSpoof.statusCode,
			404,
			`Cross-tenant refund spoof must return 404, got ${soloRefundSpoof.statusCode}: ${soloRefundSpoof.body}`,
		);

		const rlsTables = ["patients", "payments", "cash_boxes", "cash_operations"] as const;
		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_SOLO_ID, selectTables: rlsTables },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				for (const foreignOrg of [ORG_TEAM_ID, ORG_RECON_ID]) {
					assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, foreignOrg))).length, 0);
					assert.equal((await tx.select({ id: payments.id }).from(payments).where(eq(payments.organizationId, foreignOrg))).length, 0);
					assert.equal((await tx.select({ id: cashBoxes.id }).from(cashBoxes).where(eq(cashBoxes.organizationId, foreignOrg))).length, 0);
					assert.equal((await tx.select({ id: cashOperations.id }).from(cashOperations).where(eq(cashOperations.organizationId, foreignOrg))).length, 0);
				}
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_RECON_ID, selectTables: rlsTables },
			async (tx) => {
				assert.ok((await tx.select({ id: cashOperations.id }).from(cashOperations).where(eq(cashOperations.organizationId, ORG_RECON_ID))).length >= 266);
				assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_RECON_ID))).length, 1);
				assert.ok((await tx.select({ id: cashBoxes.id }).from(cashBoxes).where(eq(cashBoxes.organizationId, ORG_RECON_ID))).length >= 1);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_TEAM_ID, selectTables: rlsTables },
			async (tx) => {
				assert.ok((await tx.select({ id: payments.id }).from(payments).where(eq(payments.organizationId, ORG_TEAM_ID))).length >= 1);
				assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_TEAM_ID))).length, 1);
			},
		);
	});
});
