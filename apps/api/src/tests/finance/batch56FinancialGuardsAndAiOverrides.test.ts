/**
 * batch56FinancialGuardsAndAiOverrides.test.ts
 *
 * Real PG18 + Fastify 6G integration suite covering Batch56:
 * 1. Non-solo team doctor (`small_clinic` / `network_clinic`) -> 403 CashboxDoctorForbidden
 *    (clinical RU copy, zero `analytics.pnl` jargon) across ALL remaining financial REST routes:
 *    - cloudKktRoutes (`POST /api/fiscal/cloud/receipts`, `GET /api/fiscal/cloud/:provider/status/:id`)
 *    - receiptRoutes/index (all 16 `finance.read`/`finance.write` routes)
 *    - v3F1F2FiscalAndFleetRoutes (all 10 `finance.*` routes)
 *    - labOrderPaymentRoutes (`POST /api/lab/orders/:id/pay`; `mark-installed` stays open for doctors!)
 *    - sberbankRoutes (`POST /api/sberbank/pay`, `GET /api/sberbank/status/:orderId`, `POST /api/sberbank/cancel-or-reconcile`)
 *    - sbpRouteHandlers (`POST /api/sbp/generate-qr`, `GET /api/sbp/status/:id`, `POST /api/sbp/qr/:id/refund` + bare clinic_token -> 401 StaffAuthRequired)
 * 2. `solo_doctor` and `one_chair` doctors retain full access; `owner`/`accountant`/`registrar`/`curator` preserve expected matrix semantics.
 * 3. `executiveAccessGuard.ts` deduplication onto `resolveExecutivePnlWithOverrides` (revocations, grants, bare `analytics.read`, aliases, `solo_doctor`/`one_chair`).
 * 4. All 12 specialized AI tool modules immediately honor DB-stored `roleMatrixOverrides` (including `canReadPatientBillingIn360` and `get_doctor_payroll`).
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { handleLookupPatient360, handleApplyVisitBundle } from "../../ai/dentalTools/databaseModules/agentExcellenceTools.js";
import { handleManageBillingCashbox } from "../../ai/dentalTools/databaseModules/manageBillingCashboxTool.js";
import { handleManageClinicSettingsCatalog } from "../../ai/dentalTools/databaseModules/manageClinicSettingsCatalogTool.js";
import { handleManageClinicalSpecialties } from "../../ai/dentalTools/databaseModules/manageClinicalSpecialtiesTool.js";
import { handleManageCommunications } from "../../ai/dentalTools/databaseModules/manageCommunicationsTool.js";
import { handleManageDocumentsConsents } from "../../ai/dentalTools/databaseModules/manageDocumentsConsentsTool.js";
import { handleManageInventoryLab } from "../../ai/dentalTools/databaseModules/manageInventoryLabTool.js";
import { handleManagePatient } from "../../ai/dentalTools/databaseModules/managePatientTool.js";
import { handleManageStaffAnalytics } from "../../ai/dentalTools/databaseModules/manageStaffAnalyticsTool.js";
import { handleManageTreatmentPlans } from "../../ai/dentalTools/databaseModules/manageTreatmentPlansTool.js";
import { handleMigrationProbeReadonly } from "../../ai/dentalTools/databaseModules/migrationAiTools.js";
import { handlePrintDocument } from "../../ai/dentalTools/databaseModules/printDocumentTool.js";
import type { DentalToolContext } from "../../ai/dentalTools/types.js";
import { endPool } from "../../db/client.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	cashBoxes,
	clinics,
	labOrders,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../db/seeds/seed_cash_and_reasons.js";
import { requireExecutiveAccess } from "../../routes/analytics/executiveAccessGuard.js";
import { registerFiscalReceiptRoutes } from "../../routes/fiscal/receiptRoutes/index.js";
import { registerV3F1F2FiscalAndFleetRoutes } from "../../routes/fiscal/v3F1F2FiscalAndFleetRoutes.js";
import { registerLabPaymentRoutes } from "../../routes/lab/paymentModules/labOrderPaymentRoutes.js";
import { registerSberbankCancelReconcileRoute } from "../../routes/sberbankRoutes/sberbankCancelReconcileRoute.js";
import { registerSberbankPayRoute } from "../../routes/sberbankRoutes/sberbankPayRoute.js";
import { registerSberbankStatusRoutes } from "../../routes/sberbankRoutes/sberbankStatusRoute.js";
import { registerSbpRoutes } from "../../routes/sbp/sbpRouteHandlers.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { invalidateRoleMatrixCache } from "../../security/permissions.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch56-${crypto.randomUUID()}`;
const TEST_SECRET = "batch56-financial-guards-ai-overrides-secret-key-64chars-long".padEnd(64, "x");

const ORG_TEAM_ID = fixtureUuid(NS, 1);
const ORG_SOLO_ID = fixtureUuid(NS, 2);
const ORG_ONE_CHAIR_ID = fixtureUuid(NS, 3);
const ORG_AI_ID = fixtureUuid(NS, 4);
const ALL_ORGS = [ORG_TEAM_ID, ORG_SOLO_ID, ORG_ONE_CHAIR_ID, ORG_AI_ID] as const;

const TEAM_USERS = {
	owner: fixtureUuid(NS, 10),
	accountant: fixtureUuid(NS, 11),
	curator: fixtureUuid(NS, 12),
	doctor: fixtureUuid(NS, 13),
	registrar: fixtureUuid(NS, 14),
} as const;

const SOLO_DOC_ID = fixtureUuid(NS, 20);
const ONE_CHAIR_DOC_ID = fixtureUuid(NS, 21);
const AI_REGISTRAR_ID = fixtureUuid(NS, 30);
const AI_DOCTOR_ID = fixtureUuid(NS, 31);
const AI_ACCOUNTANT_ID = fixtureUuid(NS, 32);
const AI_ADMIN_ID = fixtureUuid(NS, 33);
const AI_MARKETER_ID = fixtureUuid(NS, 34);

const TEAM_PATIENT_ID = fixtureUuid(NS, 40);
const SOLO_PATIENT_ID = fixtureUuid(NS, 41);
const AI_PATIENT_ID = fixtureUuid(NS, 42);
const TEAM_LAB_ORDER_ID = fixtureUuid(NS, 50);
const SOLO_LAB_ORDER_ID = fixtureUuid(NS, 51);
const DUMMY_UUID = "00000000-0000-4000-8000-000000000056";

async function setOrgRoleMatrixOverrides(
	orgId: string,
	roleMatrixOverrides: Record<string, Record<string, string | boolean>>,
): Promise<void> {
	await withTenantWriteCtx(orgId, async (tx) => {
		await tx
			.update(organizations)
			.set({ workspaceFeatureFlags: { roleMatrixOverrides } })
			.where(eq(organizations.id, orgId));
	});
	invalidateRoleMatrixCache(orgId);
}

function readSuccess(result: unknown): unknown {
	return typeof result === "object" && result !== null
		? Reflect.get(result, "success")
		: undefined;
}

function readCode(result: unknown): unknown {
	return typeof result === "object" && result !== null
		? Reflect.get(result, "code")
		: undefined;
}

describe("Batch56: Remaining Financial Route Guards (8n), executiveAccessGuard Dedup & AI Tool roleMatrixOverrides", () => {
	let app: FastifyInstance;
	let teamClinicToken = "";
	let soloClinicToken = "";
	let oneChairClinicToken = "";
	let aiClinicToken = "";
	const teamTokens: Partial<Record<keyof typeof TEAM_USERS, string>> = {};
	let soloDocToken = "";
	let oneChairDocToken = "";
	const aiTokens: Record<string, string> = {};

	const prevEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
	};

	function teamHeaders(
		role: keyof typeof TEAM_USERS,
		extra?: Record<string, string>,
	): Record<string, string> {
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

	function oneChairHeaders(extra?: Record<string, string>): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: oneChairClinicToken,
			[STAFF_TOKEN_HEADER]: oneChairDocToken,
			authorization: `Bearer ${oneChairDocToken}`,
			...extra,
		};
	}

	function aiHeaders(role: string): Record<string, string> {
		const token = aiTokens[role];
		assert.ok(token, `Missing AI token for ${role}`);
		return {
			[CLINIC_TOKEN_HEADER]: aiClinicToken,
			[STAFF_TOKEN_HEADER]: token,
			authorization: `Bearer ${token}`,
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

		// Team multi-chair clinic
		await withFixtureTenant(ORG_TEAM_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_TEAM_ID,
				name: "Командная клиника B56",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: fixtureUuid(NS, 100),
				organizationId: ORG_TEAM_ID,
				name: "Филиал B56 Команда",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values(
				(Object.entries(TEAM_USERS) as Array<[keyof typeof TEAM_USERS, string]>).map(
					([role, id]) => ({
						id,
						organizationId: ORG_TEAM_ID,
						fullName: `Сотрудник ${role}`,
						email: `${role}-b56@local.test`,
						role,
						isActive: true,
					}),
				),
			);
			await tx.insert(patients).values({
				id: TEAM_PATIENT_ID,
				organizationId: ORG_TEAM_ID,
				fullName: "Пациент Команды B56",
				phone: "+79990005601",
			});
			await ensureOrganizationCashBoxes(tx, ORG_TEAM_ID);
			await tx
				.update(cashBoxes)
				.set({ balanceKopecks: 1_000_000n })
				.where(eq(cashBoxes.organizationId, ORG_TEAM_ID));
			await tx.insert(labOrders).values({
				id: TEAM_LAB_ORDER_ID,
				organizationId: ORG_TEAM_ID,
				patientId: TEAM_PATIENT_ID,
				doctorId: TEAM_USERS.doctor,
				laboratoryName: "Лаборатория B56",
				orderNumber: `B56-TEAM-${ORG_TEAM_ID.slice(0, 8)}`,
				secureToken: `tok-b56-team-${ORG_TEAM_ID}`,
				toothFdi: "16",
				material: "Цирконий",
				status: "received",
				labCostKopecks: 200_000n,
				priceKopecks: 600_000n,
			});
		});

		// Solo doctor clinic
		await withFixtureTenant(ORG_SOLO_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SOLO_ID,
				name: "Соло клиника B56",
				clinicMode: "solo_doctor",
			});
			await tx.insert(clinics).values({
				id: fixtureUuid(NS, 101),
				organizationId: ORG_SOLO_ID,
				name: "Соло кабинет B56",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: SOLO_DOC_ID,
				organizationId: ORG_SOLO_ID,
				fullName: "Соло Врач B56",
				email: "solo-b56@local.test",
				role: "doctor",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: SOLO_PATIENT_ID,
				organizationId: ORG_SOLO_ID,
				fullName: "Пациент Соло B56",
				phone: "+79990005602",
			});
			await ensureOrganizationCashBoxes(tx, ORG_SOLO_ID);
			await tx
				.update(cashBoxes)
				.set({ balanceKopecks: 1_000_000n })
				.where(eq(cashBoxes.organizationId, ORG_SOLO_ID));
			await tx.insert(labOrders).values({
				id: SOLO_LAB_ORDER_ID,
				organizationId: ORG_SOLO_ID,
				patientId: SOLO_PATIENT_ID,
				doctorId: SOLO_DOC_ID,
				laboratoryName: "Лаборатория Соло B56",
				orderNumber: `B56-SOLO-${ORG_SOLO_ID.slice(0, 8)}`,
				secureToken: `tok-b56-solo-${ORG_SOLO_ID}`,
				toothFdi: "26",
				material: "Цирконий",
				status: "received",
				labCostKopecks: 200_000n,
				priceKopecks: 600_000n,
			});
		});

		// One-chair clinic
		await withFixtureTenant(ORG_ONE_CHAIR_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ONE_CHAIR_ID,
				name: "Одно кресло B56",
				clinicMode: "one_chair",
			});
			await tx.insert(clinics).values({
				id: fixtureUuid(NS, 102),
				organizationId: ORG_ONE_CHAIR_ID,
				name: "Кабинет 1 B56",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: ONE_CHAIR_DOC_ID,
				organizationId: ORG_ONE_CHAIR_ID,
				fullName: "Врач Одного Кресла B56",
				email: "onechair-b56@local.test",
				role: "doctor",
				isActive: true,
			});
		});

		// AI overrides & executiveAccessGuard clinic
		await withFixtureTenant(ORG_AI_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_AI_ID,
				name: "ИИ Матрица B56",
				clinicMode: "small_clinic",
				workspaceFeatureFlags: {},
			});
			await tx.insert(clinics).values({
				id: fixtureUuid(NS, 103),
				organizationId: ORG_AI_ID,
				name: "Филиал ИИ B56",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{ id: AI_REGISTRAR_ID, organizationId: ORG_AI_ID, fullName: "Регистратор ИИ B56", email: "ai-reg-b56@local.test", role: "registrar", isActive: true },
				{ id: AI_DOCTOR_ID, organizationId: ORG_AI_ID, fullName: "Врач ИИ B56", email: "ai-doc-b56@local.test", role: "doctor", isActive: true },
				{ id: AI_ACCOUNTANT_ID, organizationId: ORG_AI_ID, fullName: "Бухгалтер ИИ B56", email: "ai-acc-b56@local.test", role: "accountant", isActive: true },
				{ id: AI_ADMIN_ID, organizationId: ORG_AI_ID, fullName: "Админ ИИ B56", email: "ai-adm-b56@local.test", role: "admin", isActive: true },
				{ id: AI_MARKETER_ID, organizationId: ORG_AI_ID, fullName: "Маркетолог ИИ B56", email: "ai-mkt-b56@local.test", role: "marketer", isActive: true },
			]);
			await tx.insert(patients).values({
				id: AI_PATIENT_ID,
				organizationId: ORG_AI_ID,
				fullName: "Пациент ИИ B56",
				phone: "+79990005603",
			});
		});

		const secret = authTokenSecret();
		teamClinicToken = signToken({ organizationId: ORG_TEAM_ID, type: "clinic" }, secret, 3600);
		soloClinicToken = signToken({ organizationId: ORG_SOLO_ID, type: "clinic" }, secret, 3600);
		oneChairClinicToken = signToken({ organizationId: ORG_ONE_CHAIR_ID, type: "clinic" }, secret, 3600);
		aiClinicToken = signToken({ organizationId: ORG_AI_ID, type: "clinic" }, secret, 3600);

		for (const [role, id] of Object.entries(TEAM_USERS) as Array<[keyof typeof TEAM_USERS, string]>) {
			teamTokens[role] = (
				await issueStaffSession({
					organizationId: ORG_TEAM_ID,
					user: { id, fullName: `Сотрудник ${role}`, role },
				})
			).staffToken;
		}
		soloDocToken = (
			await issueStaffSession({
				organizationId: ORG_SOLO_ID,
				user: { id: SOLO_DOC_ID, fullName: "Соло Врач B56", role: "doctor" },
			})
		).staffToken;
		oneChairDocToken = (
			await issueStaffSession({
				organizationId: ORG_ONE_CHAIR_ID,
				user: { id: ONE_CHAIR_DOC_ID, fullName: "Врач Одного Кресла B56", role: "doctor" },
			})
		).staffToken;

		for (const [role, id] of [
			["registrar", AI_REGISTRAR_ID],
			["doctor", AI_DOCTOR_ID],
			["accountant", AI_ACCOUNTANT_ID],
			["admin", AI_ADMIN_ID],
			["marketer", AI_MARKETER_ID],
		] as const) {
			aiTokens[role] = (
				await issueStaffSession({
					organizationId: ORG_AI_ID,
					user: { id, fullName: `ИИ ${role}`, role },
				})
			).staffToken;
		}

		app = await createIdempotentTenantTestApp();
		await registerFiscalReceiptRoutes(app);
		registerV3F1F2FiscalAndFleetRoutes(app);
		await registerLabPaymentRoutes(app);
		await registerSberbankPayRoute(app);
		await registerSberbankStatusRoutes(app);
		await registerSberbankCancelReconcileRoute(app);
		registerSbpRoutes(app);
		app.get("/test-exec-b56", async (request, reply) => {
			const ok = await requireExecutiveAccess(request, reply);
			if (!ok) return;
			return reply.send({ ok: true, organizationId: ok });
		});
		await app.ready();
	});

	after(async () => {
		for (const id of Object.values(TEAM_USERS)) invalidateStaffSessionCache(id, ORG_TEAM_ID);
		invalidateStaffSessionCache(SOLO_DOC_ID, ORG_SOLO_ID);
		invalidateStaffSessionCache(ONE_CHAIR_DOC_ID, ORG_ONE_CHAIR_ID);
		for (const id of [AI_REGISTRAR_ID, AI_DOCTOR_ID, AI_ACCOUNTANT_ID, AI_ADMIN_ID, AI_MARKETER_ID]) {
			invalidateStaffSessionCache(id, ORG_AI_ID);
		}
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

	test("1. Non-solo team doctor gets 403 CashboxDoctorForbidden across all fiscal, cloudKKT, v3F1F2, Sberbank, SBP & lab pay routes; solo_doctor & one_chair pass", async () => {
		const probes: ReadonlyArray<{
			label: string;
			method: "GET" | "POST";
			url: string;
			payload?: Record<string, unknown>;
			soloPayload?: Record<string, unknown>;
		}> = [
			{ label: "cloudKkt receipts", method: "POST", url: "/api/fiscal/cloud/receipts", payload: {} },
			{ label: "cloudKkt status", method: "GET", url: "/api/fiscal/cloud/cloud_kassir/status/probe-1" },
			{ label: "fiscal sbp-status GET", method: "GET", url: "/api/fiscal/sbp-status?orderId=missing" },
			{ label: "fiscal sbp-status POST", method: "POST", url: "/api/fiscal/sbp-status", payload: {} },
			{ label: "fiscal validate", method: "POST", url: "/api/fiscal/validate", payload: {} },
			{ label: "fiscal devices status", method: "GET", url: "/api/fiscal/devices/status" },
			{ label: "fiscal devices test", method: "POST", url: "/api/fiscal/devices/test-connection", payload: {} },
			{ label: "fiscal receipts", method: "POST", url: "/api/fiscal/receipts", payload: {} },
			{ label: "fiscal refund", method: "POST", url: "/api/fiscal/refund", payload: {} },
			{ label: "fiscal correction", method: "POST", url: "/api/fiscal/correction", payload: {} },
			{ label: "fiscal self-calc", method: "POST", url: "/api/fiscal/correction/self-calculation", payload: {} },
			{ label: "fiscal prescription", method: "POST", url: "/api/fiscal/correction/prescription", payload: {} },
			{ label: "fiscal queue GET", method: "GET", url: "/api/fiscal/queue" },
			{ label: "fiscal queue retry", method: "POST", url: `/api/fiscal/queue/${DUMMY_UUID}/retry`, payload: {} },
			{ label: "fiscal queue retry-all", method: "POST", url: "/api/fiscal/queue/retry-all", payload: {} },
			{ label: "fiscal auto-retry start", method: "POST", url: "/api/fiscal/queue/auto-retry/start", payload: {} },
			{ label: "fiscal auto-retry stop", method: "POST", url: "/api/fiscal/queue/auto-retry/stop", payload: {} },
			{ label: "fiscal marking validate", method: "POST", url: "/api/fiscal/marking/validate", payload: {} },
			{ label: "v3 tax-profiles GET", method: "GET", url: "/api/fiscal/tax-profiles" },
			{ label: "v3 mixed-receipt preview", method: "POST", url: "/api/cashbox/mixed-receipt/preview", payload: {} },
			{ label: "v3 refund preview", method: "POST", url: "/api/cashbox/refunds/preview-by-items", payload: {} },
			{ label: "v3 sagas GET", method: "GET", url: "/api/fiscal/sagas" },
			{ label: "v3 saga probe-fn", method: "POST", url: `/api/fiscal/sagas/${DUMMY_UUID}/probe-fn`, payload: {} },
			{ label: "v3 saga issue-correction", method: "POST", url: `/api/fiscal/sagas/${DUMMY_UUID}/issue-correction`, payload: {} },
			{ label: "v3 branch-lease active", method: "GET", url: "/api/sync/branch-lease/active" },
			{ label: "v3 branch-lease refresh", method: "POST", url: "/api/sync/branch-lease/refresh", payload: {} },
			{ label: "v3 branch-lease settle", method: "POST", url: "/api/sync/branch-lease/settle", payload: {} },
			{ label: "v3 branch-lease revoke", method: "POST", url: "/api/sync/branch-lease/revoke", payload: {} },
			{ label: "sberbank pay", method: "POST", url: "/api/sberbank/pay", payload: { patientId: TEAM_PATIENT_ID, amountKopecks: 1000 } },
			{ label: "sberbank status", method: "GET", url: "/api/sberbank/status/nonexistent-b56" },
			{ label: "sberbank cancel-or-reconcile", method: "POST", url: "/api/sberbank/cancel-or-reconcile", payload: { orderId: "nonexistent-b56" } },
			{ label: "sbp generate-qr", method: "POST", url: "/api/sbp/generate-qr", payload: { operationId: "op-b56", amountKopecks: 1000 } },
			{ label: "sbp status", method: "GET", url: "/api/sbp/status/nonexistent-b56" },
			{ label: "sbp refund", method: "POST", url: "/api/sbp/qr/nonexistent-b56/refund", payload: {} },
		];

		for (const p of probes) {
			const teamRes = await app.inject({
				method: p.method,
				url: p.url,
				headers: teamHeaders("doctor", { "idempotency-key": generateUuidV7() }),
				...(p.payload ? { payload: p.payload } : {}),
			});
			assert.equal(teamRes.statusCode, 403, `${p.label}: team doctor must get 403, got ${teamRes.statusCode}: ${teamRes.body}`);
			assert.equal(teamRes.json().error, "CashboxDoctorForbidden", `${p.label}: wrong error code ${teamRes.body}`);
			assert.equal(String(teamRes.json().message).includes("analytics.pnl"), false, `${p.label}: dev jargon leaked`);

			const soloRes = await app.inject({
				method: p.method,
				url: p.url,
				headers: soloHeaders({ "idempotency-key": generateUuidV7() }),
				...(p.soloPayload ?? p.payload ? { payload: p.soloPayload ?? p.payload } : {}),
			});
			assert.notEqual(soloRes.statusCode, 403, `${p.label}: solo_doctor must NOT get 403, got ${soloRes.statusCode}: ${soloRes.body}`);
			assert.notEqual(soloRes.statusCode, 401, `${p.label}: solo_doctor must NOT get 401, got ${soloRes.statusCode}: ${soloRes.body}`);
		}

		// one_chair retains access
		for (const url of ["/api/fiscal/queue", "/api/fiscal/tax-profiles", "/api/sbp/status/nonexistent-b56"]) {
			const res = await app.inject({ method: "GET", url, headers: oneChairHeaders() });
			assert.notEqual(res.statusCode, 403, `one_chair ${url}: got ${res.statusCode}: ${res.body}`);
			assert.notEqual(res.statusCode, 401, `one_chair ${url}: got ${res.statusCode}: ${res.body}`);
		}

		// Bare clinic_token without staffToken MUST get 401 StaffAuthRequired on SBP routes
		for (const sbpProbe of [
			{ method: "POST" as const, url: "/api/sbp/generate-qr", payload: { operationId: "op-b56", amountKopecks: 1000 } },
			{ method: "GET" as const, url: "/api/sbp/status/nonexistent-b56" },
			{ method: "POST" as const, url: "/api/sbp/qr/nonexistent-b56/refund", payload: {} },
		]) {
			const res = await app.inject({
				method: sbpProbe.method,
				url: sbpProbe.url,
				headers: { [CLINIC_TOKEN_HEADER]: teamClinicToken, "idempotency-key": generateUuidV7() },
				...(sbpProbe.payload ? { payload: sbpProbe.payload } : {}),
			});
			assert.equal(res.statusCode, 401, `${sbpProbe.url}: bare clinic_token must get 401, got ${res.statusCode}`);
			assert.equal(res.json().error, "StaffAuthRequired");
		}

		// Lab order pay: team doctor -> 403, solo_doctor -> 200, curator -> 403 PermissionDenied; mark-installed stays 200 for team doctor!
		const teamLabPay = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${TEAM_LAB_ORDER_ID}/pay`,
			headers: teamHeaders("doctor", { "idempotency-key": generateUuidV7() }),
			payload: { amountKopecks: 100_000 },
		});
		assert.equal(teamLabPay.statusCode, 403, teamLabPay.body);
		assert.equal(teamLabPay.json().error, "CashboxDoctorForbidden");

		const curatorLabPay = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${TEAM_LAB_ORDER_ID}/pay`,
			headers: teamHeaders("curator", { "idempotency-key": generateUuidV7() }),
			payload: { amountKopecks: 100_000 },
		});
		assert.equal(curatorLabPay.statusCode, 403, curatorLabPay.body);
		assert.equal(curatorLabPay.json().error, "PermissionDenied");

		const soloLabPay = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${SOLO_LAB_ORDER_ID}/pay`,
			headers: soloHeaders({ "idempotency-key": generateUuidV7() }),
			payload: { amountKopecks: 100_000 },
		});
		assert.equal(soloLabPay.statusCode, 200, soloLabPay.body);

		const teamRegistrarQueue = await app.inject({
			method: "GET",
			url: "/api/fiscal/queue",
			headers: teamHeaders("registrar"),
		});
		assert.equal(teamRegistrarQueue.statusCode, 200, teamRegistrarQueue.body);

		const teamLabInstall = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${TEAM_LAB_ORDER_ID}/mark-installed`,
			headers: teamHeaders("doctor", { "idempotency-key": generateUuidV7() }),
			payload: { clinicalNotes: "Фиксация коронки врачом" },
		});
		assert.equal(teamLabInstall.statusCode, 200, teamLabInstall.body);
	});

	test("2. executiveAccessGuard uses shared resolveExecutivePnlWithOverrides (revocation, grant, bare analytics.read, aliases, one_chair denied per 08U)", async () => {
		try {
			await setOrgRoleMatrixOverrides(ORG_AI_ID, {});

			// Baseline: accountant 200, registrar 403, marketer 403, one_chair hired doctor 403 (08U: one_chair != solo_doctor)
			assert.equal((await app.inject({ method: "GET", url: "/test-exec-b56", headers: aiHeaders("accountant") })).statusCode, 200);
			assert.equal((await app.inject({ method: "GET", url: "/test-exec-b56", headers: aiHeaders("registrar") })).statusCode, 403);
			assert.equal((await app.inject({ method: "GET", url: "/test-exec-b56", headers: aiHeaders("marketer") })).statusCode, 403);
			assert.equal((await app.inject({ method: "GET", url: "/test-exec-b56", headers: oneChairHeaders() })).statusCode, 403);
			assert.equal((await app.inject({ method: "GET", url: "/test-exec-b56", headers: soloHeaders() })).statusCode, 200);

			// Revoke analytics.pnl for accountant; grant bare analytics.read to registrar; grant finance.reports_pnl to marketer
			await setOrgRoleMatrixOverrides(ORG_AI_ID, {
				accountant: { "analytics.pnl": false },
				registrar: { "analytics.read": true },
				marketer: { "finance.reports_pnl": "read" },
			});
			assert.equal((await app.inject({ method: "GET", url: "/test-exec-b56", headers: aiHeaders("accountant") })).statusCode, 403);
			assert.equal((await app.inject({ method: "GET", url: "/test-exec-b56", headers: aiHeaders("registrar") })).statusCode, 403);
			assert.equal((await app.inject({ method: "GET", url: "/test-exec-b56", headers: aiHeaders("marketer") })).statusCode, 200);

			// Revoke finance.reports_pnl for accountant (with no direct analytics.pnl override) -> 403
			await setOrgRoleMatrixOverrides(ORG_AI_ID, {
				accountant: { "finance.reports_pnl": "none" },
				registrar: { "analytics.pnl": true },
			});
			assert.equal((await app.inject({ method: "GET", url: "/test-exec-b56", headers: aiHeaders("accountant") })).statusCode, 403);
			assert.equal((await app.inject({ method: "GET", url: "/test-exec-b56", headers: aiHeaders("registrar") })).statusCode, 200);
		} finally {
			await setOrgRoleMatrixOverrides(ORG_AI_ID, {});
		}
	});

	test("3. Specialized AI tools immediately honor DB roleMatrixOverrides across all 12 migrated modules", async () => {
		const regCtx: DentalToolContext = { organizationId: ORG_AI_ID, userId: AI_REGISTRAR_ID, userRole: "registrar", clinicMode: "small_clinic" };
		const docCtx: DentalToolContext = { organizationId: ORG_AI_ID, userId: AI_DOCTOR_ID, userRole: "doctor", clinicMode: "small_clinic" };
		const accCtx: DentalToolContext = { organizationId: ORG_AI_ID, userId: AI_ACCOUNTANT_ID, userRole: "accountant", clinicMode: "small_clinic" };
		const admCtx: DentalToolContext = { organizationId: ORG_AI_ID, userId: AI_ADMIN_ID, userRole: "admin", clinicMode: "small_clinic" };

		try {
			await setOrgRoleMatrixOverrides(ORG_AI_ID, {});

			// Baseline: allowed before revocations
			assert.equal(readSuccess(await handleManageBillingCashbox({ action: "list_cashboxes" }, regCtx)), true);
			assert.equal(readSuccess(await handleManageStaffAnalytics({ action: "get_executive_kpi_pnl", period: "month" }, accCtx)), true);
			assert.equal(readSuccess(await handleManageStaffAnalytics({ action: "get_doctor_payroll" }, accCtx)), true);
			assert.equal(readSuccess(await handleManageStaffAnalytics({ action: "list_staff_and_chairs" }, regCtx)), true);
			const lookupBefore = await handleLookupPatient360({ patientId: AI_PATIENT_ID, includeBilling: true, includeImaging: false, upcomingDays: 30 }, regCtx);
			assert.equal(readSuccess(lookupBefore), true);
			assert.equal(Reflect.get(Object(lookupBefore), "billingRestrictedForRole"), false);

			assert.equal(readSuccess(await handleManagePatient({ action: "list_waitlist", status: "waiting", limit: 10 }, regCtx)), true);
			assert.equal(readSuccess(await handleManageTreatmentPlans({ action: "list_plans", patientId: AI_PATIENT_ID, limit: 10 }, docCtx)), true);
			assert.equal(readSuccess(await handleManageDocumentsConsents({ action: "list_templates", limit: 10 }, docCtx)), true);
			assert.equal(readSuccess(await handleManageInventoryLab({ action: "list_inventory", limit: 10 }, docCtx)), true);
			assert.equal(readSuccess(await handleManageCommunications({ action: "list_templates", limit: 10 }, regCtx)), true);
			assert.equal(readSuccess(await handleManageClinicalSpecialties({ action: "list_diary_templates", limit: 10 }, docCtx)), true);
			assert.equal(readSuccess(await handleManageClinicSettingsCatalog({ action: "list_catalog", limit: 10 }, regCtx)), true);

			// Revoke permissions in DB roleMatrixOverrides
			await setOrgRoleMatrixOverrides(ORG_AI_ID, {
				registrar: {
					"finance.read": false,
					"finance.write": false,
					"finance.cashier_operations": "none",
					"finance.refunds": "none",
					"finance.tariffs_manage": "none",
					"schedule.read": false,
					"communications.read": false,
				},
				accountant: {
					"analytics.pnl": false,
					"finance.reports_pnl": "none",
					"payroll.read": false,
					"payroll.read.own": false,
				},
				doctor: {
					"clinical.read": false,
					"clinical.write": false,
					"inventory.read": false,
				},
				admin: {
					"settings.read": false,
				},
			});

			// Revocations MUST immediately take effect (403 FORBIDDEN_ROLE)
			const cashboxDenied = await handleManageBillingCashbox({ action: "list_cashboxes" }, regCtx);
			assert.equal(readSuccess(cashboxDenied), false);
			assert.equal(readCode(cashboxDenied), "FORBIDDEN_ROLE");

			const pnlDenied = await handleManageStaffAnalytics({ action: "get_executive_kpi_pnl", period: "month" }, accCtx);
			assert.equal(readSuccess(pnlDenied), false);
			assert.equal(readCode(pnlDenied), "FORBIDDEN_ROLE");

			const mktDenied = await handleManageStaffAnalytics({ action: "get_marketing_leads_summary" }, accCtx);
			assert.equal(readSuccess(mktDenied), false);
			assert.equal(readCode(mktDenied), "FORBIDDEN_ROLE");

			const payrollDenied = await handleManageStaffAnalytics({ action: "get_doctor_payroll" }, accCtx);
			assert.equal(readSuccess(payrollDenied), false);
			assert.equal(readCode(payrollDenied), "FORBIDDEN_ROLE");

			const staffDenied = await handleManageStaffAnalytics({ action: "list_staff_and_chairs" }, regCtx);
			assert.equal(readSuccess(staffDenied), false);
			assert.equal(readCode(staffDenied), "FORBIDDEN_ROLE");

			// lookup_patient_360 must redact billing when finance.read is revoked (patients.read still allowed)
			const lookupRedacted = await handleLookupPatient360({ patientId: AI_PATIENT_ID, includeBilling: true, includeImaging: false, upcomingDays: 30 }, regCtx);
			assert.equal(readSuccess(lookupRedacted), true);
			assert.equal(Reflect.get(Object(lookupRedacted), "billingRestrictedForRole"), true);
			assert.equal(Reflect.get(Object(lookupRedacted), "billing"), undefined);

			const bundleDenied = await handleApplyVisitBundle(
				{ patientId: AI_PATIENT_ID, diary: { complaint: "Боль" }, confirmed: true },
				docCtx,
			);
			assert.equal(readSuccess(bundleDenied), false);
			assert.equal(readCode(bundleDenied), "FORBIDDEN_ROLE");

			const plansDenied = await handleManageTreatmentPlans({ action: "list_plans", patientId: AI_PATIENT_ID, limit: 10 }, docCtx);
			assert.equal(readCode(plansDenied), "FORBIDDEN_ROLE");

			const docsDenied = await handleManageDocumentsConsents({ action: "list_templates", limit: 10 }, docCtx);
			assert.equal(readCode(docsDenied), "FORBIDDEN_ROLE");

			const invDenied = await handleManageInventoryLab({ action: "list_inventory", limit: 10 }, docCtx);
			assert.equal(readCode(invDenied), "FORBIDDEN_ROLE");

			const commDenied = await handleManageCommunications({ action: "list_templates", limit: 10 }, regCtx);
			assert.equal(readCode(commDenied), "FORBIDDEN_ROLE");

			const specDenied = await handleManageClinicalSpecialties({ action: "list_diary_templates", limit: 10 }, docCtx);
			assert.equal(readCode(specDenied), "FORBIDDEN_ROLE");

			const printDenied = await handlePrintDocument({ documentType: "emr_card", patientId: AI_PATIENT_ID, format: "pdf" }, docCtx);
			assert.equal(printDenied.success, false);
			assert.equal(printDenied.code, "FORBIDDEN_ROLE");

			const migDenied = await handleMigrationProbeReadonly({ bundleId: DUMMY_UUID }, admCtx);
			assert.equal(readCode(migDenied), "FORBIDDEN_ROLE");

			// Also verify patients.read revocation blocks managePatientTool, manageClinicSettingsCatalogTool.list_catalog, and lookup_patient_360
			await setOrgRoleMatrixOverrides(ORG_AI_ID, {
				registrar: { "patients.read": false },
			});
			assert.equal(readCode(await handleManagePatient({ action: "list_waitlist", status: "waiting", limit: 10 }, regCtx)), "FORBIDDEN_ROLE");
			assert.equal(readCode(await handleManageClinicSettingsCatalog({ action: "list_catalog", limit: 10 }, regCtx)), "FORBIDDEN_ROLE");
			assert.equal(readCode(await handleLookupPatient360({ patientId: AI_PATIENT_ID, includeBilling: true, includeImaging: false, upcomingDays: 30 }, regCtx)), "FORBIDDEN_ROLE");

			// Fail-closed on corrupted "unknown" and missing role (even with broad overrides present)
			await setOrgRoleMatrixOverrides(ORG_AI_ID, {
				unknown: { "finance.read": true, "patients.read": true, "analytics.pnl": true },
			});
			for (const badRole of ["unknown", "", undefined] as const) {
				const badCtx: DentalToolContext = {
					organizationId: ORG_AI_ID,
					userId: AI_REGISTRAR_ID,
					userRole: badRole,
					clinicMode: "solo_doctor",
				};
				assert.equal(readCode(await handleManageBillingCashbox({ action: "list_cashboxes" }, badCtx)), "FORBIDDEN_ROLE");
				assert.equal(readCode(await handleManageStaffAnalytics({ action: "get_executive_kpi_pnl", period: "month" }, badCtx)), "FORBIDDEN_ROLE");
				assert.equal(readCode(await handleLookupPatient360({ patientId: AI_PATIENT_ID, includeBilling: true, includeImaging: false, upcomingDays: 30 }, badCtx)), "FORBIDDEN_ROLE");
			}
		} finally {
			await setOrgRoleMatrixOverrides(ORG_AI_ID, {});
		}
	});
});
