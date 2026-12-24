/**
 * roles7And8AccountantMarketerCallCenterRbac6G.test.ts
 *
 * Package F (Roles 7 & 8) 6G Integration & Mutation Suite (Real PG18 + Fastify):
 * - P0-F1: requireExecutiveAccess blocks marketer/marketing/smm/curator/reception/call_center on /api/reports/pnl & /api/analytics/dashboard
 *          while honoring explicit finance.reports_pnl override and rejecting bare analytics.read override.
 * - P0-F2: 1C EnterpriseData 1.15 & CommerceML 2.09 require strict analytics.pnl (+ finance.read):
 *          owner/accountant/manager/head_doctor -> 200; marketer/curator/call_center/assistant/dental_technician/registrar/doctor/admin -> 403.
 * - P0-F3: Accountant full lifecycle on tax & finance documents (create -> issue -> query -> void tax_deduction_certificate = 201/200)
 *          while strictly blocked (403) on clinical documents (informed_consent, anesthesia_consent_log, patient_intake_questionnaire,
 *          treatment_plan, dental_medical_card_043u).
 * - P0-F4: GET /api/documents (BOTH with ?kind AND without ?kind!) + GET /api/documents/:id + /html + /pdf enforce 152-FZ / 323-FZ Art. 13:
 *          accountant sees ONLY ACCOUNTANT_ALLOWED_DOC_KINDS; call_center_operator & alias "call_center" -> 403;
 *          marketer & alias "marketing" -> 403 on clinical kinds & direct clinical :id, 0 clinical leaks in list.
 * - P1-F5: Granular role alias resolver in permissionChecks.ts stops silent escalation of "call_center" -> "administrator",
 *          "finance"/"bookkeeper" -> "manager", "marketing"/"smm" -> unknown, and isolates overrides from canonical roles.
 * - P1-F6: DELETE /api/expenses/:id allows accountant/owner/manager/head_doctor/admin/senior_admin (200 + storno + audit_events)
 *          and strictly denies registrar/administrator/doctor/marketer/call_center/assistant (403 + expense intact).
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	auditEvents,
	cashBoxes,
	cashOperations,
	clinics,
	generatedDocuments,
	organizations,
	patients,
	payments,
	users,
} from "../db/schema.js";
import { registerDashboardRoutes } from "../routes/analytics/dashboardRoutes.js";
import { registerCommerceMlRoutes } from "../routes/commerceMl.js";
import { registerDocumentRoutes } from "../routes/documents.js";
import {
	ACCOUNTANT_ALLOWED_DOC_KINDS,
	isReceptionistAllowedPrimaryDoc,
} from "../routes/documents/query.js";
import { registerExpensesRoutes } from "../routes/expenses.js";
import { registerEnterpriseData1cRoutes } from "../routes/finance/enterpriseData1cRoutes.js";
import { registerFinancialPnlRoutes } from "../routes/financialPnl.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import {
	invalidateRoleMatrixCache,
	isExecutiveRole,
	permissionRefusalMessage,
	permissionsForRole,
	roleHasPermission,
	roleHasPermissionWithOverrides,
} from "../security/permissions.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "./support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "./support/tenantTestApp.js";

const NS = `roles7And8PkgF-${crypto.randomUUID()}`;
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const PATIENT_ID = fixtureUuid(NS, 3);
const PAYMENT_TAX_ID = fixtureUuid(NS, 4);

const ROLE_USERS = {
	owner: fixtureUuid(NS, 10),
	accountant: fixtureUuid(NS, 11),
	manager: fixtureUuid(NS, 12),
	head_doctor: fixtureUuid(NS, 13),
	admin: fixtureUuid(NS, 14),
	senior_admin: fixtureUuid(NS, 15),
	administrator: fixtureUuid(NS, 16),
	registrar: fixtureUuid(NS, 17),
	curator: fixtureUuid(NS, 18),
	doctor: fixtureUuid(NS, 19),
	assistant: fixtureUuid(NS, 20),
	dental_technician: fixtureUuid(NS, 21),
	marketer: fixtureUuid(NS, 22),
	marketing: fixtureUuid(NS, 23),
	call_center_operator: fixtureUuid(NS, 24),
	call_center: fixtureUuid(NS, 25),
} as const;

type RoleKey = keyof typeof ROLE_USERS;

const DOC_IDS = {
	informed_consent: fixtureUuid(NS, 40),
	anesthesia_consent_log: fixtureUuid(NS, 41),
	patient_intake_questionnaire: fixtureUuid(NS, 42),
	treatment_plan: fixtureUuid(NS, 43),
	dental_medical_card_043u: fixtureUuid(NS, 44),
	completed_works_act: fixtureUuid(NS, 45),
} as const;

const CLINICAL_DOC_ID_LIST: readonly { kind: keyof typeof DOC_IDS; id: string }[] = [
	{ kind: "informed_consent", id: DOC_IDS.informed_consent },
	{ kind: "anesthesia_consent_log", id: DOC_IDS.anesthesia_consent_log },
	{ kind: "patient_intake_questionnaire", id: DOC_IDS.patient_intake_questionnaire },
	{ kind: "treatment_plan", id: DOC_IDS.treatment_plan },
	{ kind: "dental_medical_card_043u", id: DOC_IDS.dental_medical_card_043u },
];

const documentListResponseSchema = z.object({
	success: z.literal(true),
	documents: z.array(
		z.object({
			id: z.string().uuid(),
			kind: z.string(),
			status: z.string(),
		}),
	),
	total: z.number().int(),
});

const publicDocSchema = z.object({
	id: z.string().uuid(),
	kind: z.string(),
	status: z.string(),
});

const createdExpenseResponseSchema = z.object({
	success: z.literal(true),
	data: z.object({
		id: z.string().uuid(),
		amountKopecks: z.number().int(),
	}),
});

describe("Package F (Roles 7 & 8): Accountant NDFL/Expenses & Marketer/CallCenter/1C 152-FZ RBAC (6Г)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	const staffTokens: Partial<Record<RoleKey, string>> = {};
	const prevEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
	};

	function headersFor(role: RoleKey, extra?: Record<string, string>): Record<string, string> {
		const token = staffTokens[role];
		assert.ok(token, `Missing issued token for role ${role}`);
		return {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: token,
			authorization: `Bearer ${token}`,
			...extra,
		};
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		resetAuthSecretCacheForTests();
		invalidateRoleMatrixCache(ORG_ID);
		await purgeFixtureOrganizations([ORG_ID]);

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника F",
				legalName: "ООО ДЕНТЕ",
				inn: "7701234567",
				kpp: "770101001",
				ogrn: "1027700132195",
				address: "г. Москва, ул. Плющиха, д. 10",
				phone: "+74951234567",
				medicalLicenseNumber: "Л041-01137-77/00999888",
				medicalLicenseIssuedAt: "2023-01-15",
				medicalLicenseIssuer: "Департамент здравоохранения г. Москвы",
				signatoryName: "Соколов И.Д.",
				signatoryTitle: "главный врач",
				clinicMode: "small_clinic",
			});

			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Главный филиал F",
				timezone: "Europe/Moscow",
				address: "г. Москва, ул. Плющиха, д. 10",
				phone: "+74951234567",
			});

			const userEntries = (Object.entries(ROLE_USERS) as Array<[RoleKey, string]>).map(
				([role, id]) => ({
					id,
					organizationId: ORG_ID,
					fullName: `Сотрудник ${role}`,
					email: `${role}-${id.slice(0, 6)}@pkgf.local`,
					role,
					isActive: true,
					isMedicalWorker: role === "owner" || role === "head_doctor" || role === "doctor" || role === "assistant",
					canSignMedicalRecords: role === "owner" || role === "head_doctor" || role === "doctor",
				}),
			);
			await tx.insert(users).values(userEntries);

			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Петров А.В.",
				birthDate: "1987-06-15",
				phone: "+79995551122",
				status: "active",
				administrativeProfile: {
					identityDocument: "4508 123456",
					taxpayerInn: "770198765432",
					snils: "112-233-445 95",
					registrationAddress: "г. Москва, ул. Арбат, д. 5",
				},
			});

			await tx.insert(payments).values({
				id: PAYMENT_TAX_ID,
				organizationId: ORG_ID,
				clinicId: CLINIC_ID,
				patientId: PATIENT_ID,
				amountKopecks: 1_500_000n, // 15 000 RUB
				method: "card",
				status: "paid",
				paidAt: new Date("2025-05-20T10:00:00.000Z"),
				fiscalReceiptNumber: "ФД-2025-777",
				fiscalReceiptIssuedAt: "2025-05-20",
				payerFullName: "Петров А.В.",
				payerInn: "770198765432",
				payerBirthDate: "1987-06-15",
				payerIdentityDocument: "4508 123456",
				payerRelationship: "self",
				taxDeductionCode: "1",
				note: "Оплата терапии (код 1)",
			});

			await tx.insert(generatedDocuments).values([
				{
					id: DOC_IDS.informed_consent,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					kind: "informed_consent",
					status: "draft",
					title: "ИДС на стоматологическое вмешательство",
					payloadJson: JSON.stringify({
						informedConsent: {
							intervention: "Лечение кариеса",
							toothOrArea: "Зуб 36",
							diagnosisOrIndication: "K02.1 Кариес дентина",
							expectedBenefit: "Устранение кариозного очага",
							explainedRisks: ["Кратковременная чувствительность"],
							alternatives: ["Отсроченное лечение"],
							aftercareRequirements: ["Щадящая нагрузка 2 часа"],
							consentConfirmedAt: "2026-03-01",
							patientQuestionsAnswered: true,
							patientUnderstandsRisks: true,
							patientMayWithdrawBeforeIntervention: true,
						},
					}),
				},
				{
					id: DOC_IDS.anesthesia_consent_log,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					kind: "anesthesia_consent_log",
					status: "issued",
					title: "Согласие на местную анестезию",
					payloadJson: JSON.stringify({ anesthesia: { drug: "Артикаин" } }),
				},
				{
					id: DOC_IDS.patient_intake_questionnaire,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					kind: "patient_intake_questionnaire",
					status: "draft",
					title: "Анкета здоровья пациента",
					payloadJson: JSON.stringify({ questionnaire: { chronicDiseases: "Нет" } }),
				},
				{
					id: DOC_IDS.treatment_plan,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					kind: "treatment_plan",
					status: "issued",
					title: "План лечения: Пульпит зуба 36",
					payloadJson: JSON.stringify({ diagnosis: "K04.0 Пульпит" }),
				},
				{
					id: DOC_IDS.dental_medical_card_043u,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					kind: "dental_medical_card_043u",
					status: "issued",
					title: "Медицинская карта стоматологического пациента",
					payloadJson: JSON.stringify({ diagnosis: "K02.1 Кариес" }),
				},
				{
					id: DOC_IDS.completed_works_act,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					kind: "completed_works_act",
					status: "issued",
					title: "Акт выполненных работ № F-01",
					totalAmountKopecks: 1_500_000n,
					payloadJson: JSON.stringify({ actNumber: "F-01", totalRub: 15000 }),
				},
			]);

			await tx.insert(cashBoxes).values({
				organizationId: ORG_ID,
				name: "Расчётный счёт Пакет F",
				type: "account",
				isCashless: true,
				isMain: false,
				balanceKopecks: 50_000_000n,
			});
		});

		const secret = authTokenSecret();
		clinicToken = signToken({ organizationId: ORG_ID, type: "clinic" }, secret, 3600);

		for (const [role, id] of Object.entries(ROLE_USERS) as Array<[RoleKey, string]>) {
			const issued = await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id,
					fullName: `Сотрудник ${role}`,
					role,
					isMedicalWorker:
						role === "owner" ||
						role === "head_doctor" ||
						role === "doctor" ||
						role === "assistant",
					canSignMedicalRecords:
						role === "owner" || role === "head_doctor" || role === "doctor",
				},
			});
			staffTokens[role] = issued.staffToken;
		}

		app = await createIdempotentTenantTestApp();
		await registerFinancialPnlRoutes(app);
		await registerDashboardRoutes(app);
		await registerEnterpriseData1cRoutes(app);
		await registerCommerceMlRoutes(app);
		await registerDocumentRoutes(app);
		await app.register(registerExpensesRoutes);
		await app.ready();
	});

	after(async () => {
		for (const id of Object.values(ROLE_USERS)) {
			invalidateStaffSessionCache(id, ORG_ID);
		}
		invalidateRoleMatrixCache(ORG_ID);
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_ID]);

		for (const [key, val] of Object.entries(prevEnv)) {
			if (val === undefined) delete process.env[key];
			else process.env[key] = val;
		}
		resetAuthSecretCacheForTests();
	});

	test("1. [P1-F5] Alias resolver blocks silent privilege escalation for call_center, marketing, finance, bookkeeper & isolates overrides", () => {
		for (const callCenterAlias of ["call_center", "callcenter", "operator", "CALL_CENTER"]) {
			const perms = permissionsForRole(callCenterAlias);
			assert.equal(perms.includes("schedule.read"), true, `${callCenterAlias} must hold schedule.read`);
			assert.equal(perms.includes("schedule.write"), true, `${callCenterAlias} must hold schedule.write`);
			assert.equal(perms.includes("patients.read"), true, `${callCenterAlias} must hold patients.read`);
			assert.equal(perms.includes("communications.write"), true, `${callCenterAlias} must hold communications.write`);

			for (const forbidden of [
				"clinical.read",
				"clinical.write",
				"finance.read",
				"finance.write",
				"analytics.read",
				"analytics.pnl",
				"inventory.read",
				"settings.read",
			] as const) {
				assert.equal(
					perms.includes(forbidden),
					false,
					`${callCenterAlias} must NEVER escalate to ${forbidden}`,
				);
				assert.equal(
					roleHasPermission(callCenterAlias, forbidden),
					false,
					`roleHasPermission(${callCenterAlias}, ${forbidden}) must be false`,
				);
			}
		}

		// Override isolation: administrator overrides must NEVER leak into "call_center"
		assert.equal(
			roleHasPermissionWithOverrides("call_center", "finance.write", {
				administrator: { "finance.write": true },
			}),
			false,
			"call_center must NOT inherit administrator roleMatrixOverrides",
		);
		assert.equal(
			roleHasPermissionWithOverrides("call_center", "clinical.read", {
				administrator: { "clinical.read": true },
			}),
			false,
			"call_center must NOT inherit administrator clinical.read override",
		);
		// Explicit call_center_operator override still works via alias
		assert.equal(
			roleHasPermissionWithOverrides("call_center", "analytics.read", {
				call_center_operator: { "analytics.read": true },
			}),
			true,
		);

		// marketing / smm aliases map strictly to marketer (no clinical/finance/pnl)
		for (const mAlias of ["marketing", "smm"]) {
			assert.deepEqual(permissionsForRole(mAlias), permissionsForRole("marketer"));
			assert.equal(roleHasPermission(mAlias, "analytics.pnl"), false);
			assert.equal(roleHasPermission(mAlias, "finance.read"), false);
			assert.equal(roleHasPermission(mAlias, "clinical.read"), false);
			assert.equal(isExecutiveRole(mAlias), false);
		}

		// financier / finance / bookkeeper aliases map strictly to accountant (not manager with clinical.read!)
		for (const fAlias of ["financier", "finance", "bookkeeper"]) {
			assert.deepEqual(permissionsForRole(fAlias), permissionsForRole("accountant"));
			assert.equal(roleHasPermission(fAlias, "analytics.pnl"), true);
			assert.equal(roleHasPermission(fAlias, "finance.write"), true);
			assert.equal(roleHasPermission(fAlias, "clinical.read"), false);
			assert.equal(roleHasPermission(fAlias, "patients.write"), false);
			assert.equal(isExecutiveRole(fAlias), true);
		}

		// lab_technician maps cleanly to dental_technician
		assert.deepEqual(permissionsForRole("lab_technician"), permissionsForRole("dental_technician"));
		assert.equal(isExecutiveRole("call_center"), false);
		assert.equal(isExecutiveRole("call_center_operator"), false);

		// Human-readable refusal labels work for aliases
		const ccRefusal = permissionRefusalMessage("call_center", "analytics.pnl");
		assert.ok(ccRefusal.includes("Оператор колл-центра"), `Expected human label, got: ${ccRefusal}`);
		const mktRefusal = permissionRefusalMessage("marketing", "analytics.pnl");
		assert.ok(mktRefusal.includes("Маркетолог"), `Expected human label, got: ${mktRefusal}`);
	});

	test("2. [P0-F1] requireExecutiveAccess blocks marketer/marketing/call_center/curator/reception on /api/reports/pnl & /api/analytics/dashboard", async () => {
		const executiveUrls = [
			"/api/reports/pnl?from=2026-08-01&to=2026-08-31",
			"/api/analytics/dashboard?range=month",
		] as const;

		// Allowed executive roles -> 200 OK
		for (const allowedRole of ["owner", "accountant", "manager", "head_doctor"] as const) {
			for (const url of executiveUrls) {
				const res = await app.inject({
					method: "GET",
					url,
					headers: headersFor(allowedRole),
				});
				assert.equal(
					res.statusCode,
					200,
					`${allowedRole} must get 200 on ${url}, got ${res.statusCode}: ${res.body}`,
				);
			}
		}

		// Denied roles (including marketer & marketing alias that previously leaked P&L via analytics.read!) -> 403
		for (const deniedRole of [
			"marketer",
			"marketing",
			"curator",
			"admin",
			"senior_admin",
			"administrator",
			"registrar",
			"doctor",
			"assistant",
			"dental_technician",
			"call_center_operator",
			"call_center",
		] as const) {
			for (const url of executiveUrls) {
				const res = await app.inject({
					method: "GET",
					url,
					headers: headersFor(deniedRole),
				});
				assert.equal(
					res.statusCode,
					403,
					`${deniedRole} must get 403 on ${url}, got ${res.statusCode}: ${res.body}`,
				);
			}
		}

		// Override mutation test: bare analytics.read override MUST NOT open P&L; explicit finance.reports_pnl MUST open P&L
		try {
			await withTenantWriteCtx(ORG_ID, async (tx) => {
				await tx
					.update(organizations)
					.set({
						workspaceFeatureFlags: {
							roleMatrixOverrides: {
								marketer: { "analytics.read": true },
							},
						},
					})
					.where(eq(organizations.id, ORG_ID));
			});
			invalidateRoleMatrixCache(ORG_ID);

			const resWithBareAnalyticsOverride = await app.inject({
				method: "GET",
				url: "/api/reports/pnl?from=2026-08-01&to=2026-08-31",
				headers: headersFor("marketer"),
			});
			assert.equal(
				resWithBareAnalyticsOverride.statusCode,
				403,
				"Bare analytics.read override must NEVER unlock /api/reports/pnl for marketer",
			);

			await withTenantWriteCtx(ORG_ID, async (tx) => {
				await tx
					.update(organizations)
					.set({
						workspaceFeatureFlags: {
							roleMatrixOverrides: {
								marketer: { "finance.reports_pnl": "read" },
							},
						},
					})
					.where(eq(organizations.id, ORG_ID));
			});
			invalidateRoleMatrixCache(ORG_ID);

			const resWithExplicitPnlOverride = await app.inject({
				method: "GET",
				url: "/api/reports/pnl?from=2026-08-01&to=2026-08-31",
				headers: headersFor("marketer"),
			});
			assert.equal(
				resWithExplicitPnlOverride.statusCode,
				200,
				`Explicit finance.reports_pnl override must allow marketer, got ${resWithExplicitPnlOverride.statusCode}: ${resWithExplicitPnlOverride.body}`,
			);

			// Explicit revoke test: revoking analytics.pnl / finance.reports_pnl denies manager & head_doctor, while owner stays immune
			await withTenantWriteCtx(ORG_ID, async (tx) => {
				await tx
					.update(organizations)
					.set({
						workspaceFeatureFlags: {
							roleMatrixOverrides: {
								manager: { "analytics.pnl": false },
								head_doctor: { "finance.reports_pnl": "none" },
								owner: { "analytics.pnl": false },
							},
						},
					})
					.where(eq(organizations.id, ORG_ID));
			});
			invalidateRoleMatrixCache(ORG_ID);

			const managerRevokedRes = await app.inject({
				method: "GET",
				url: "/api/reports/pnl?from=2026-08-01&to=2026-08-31",
				headers: headersFor("manager"),
			});
			assert.equal(
				managerRevokedRes.statusCode,
				403,
				`Explicit analytics.pnl=false override must revoke P&L for manager, got ${managerRevokedRes.statusCode}`,
			);

			const headDoctorRevokedRes = await app.inject({
				method: "GET",
				url: "/api/reports/pnl?from=2026-08-01&to=2026-08-31",
				headers: headersFor("head_doctor"),
			});
			assert.equal(
				headDoctorRevokedRes.statusCode,
				403,
				`Explicit finance.reports_pnl="none" override must revoke P&L for head_doctor, got ${headDoctorRevokedRes.statusCode}`,
			);

			const ownerImmuneRes = await app.inject({
				method: "GET",
				url: "/api/reports/pnl?from=2026-08-01&to=2026-08-31",
				headers: headersFor("owner"),
			});
			assert.equal(
				ownerImmuneRes.statusCode,
				200,
				`Owner must remain immune to analytics.pnl override, got ${ownerImmuneRes.statusCode}`,
			);
		} finally {
			await withTenantWriteCtx(ORG_ID, async (tx) => {
				await tx
					.update(organizations)
					.set({ workspaceFeatureFlags: {} })
					.where(eq(organizations.id, ORG_ID));
			});
			invalidateRoleMatrixCache(ORG_ID);
		}
	});

	test("3. [P0-F2] 1C EnterpriseData 1.15 & CommerceML 2.09 allow only analytics.pnl roles and reject all non-financial staff with 403", async () => {
		const oneCEndpoints: readonly { method: "GET" | "POST"; url: string; payload?: Record<string, unknown> }[] = [
			{
				method: "GET",
				url: "/api/v1/integrations/1c/enterprise-data/export?startDateIso=2026-08-01&endDateIso=2026-08-31&format=json&includePayroll=true&anonymizePatients=false",
			},
			{
				method: "POST",
				url: "/api/v1/integrations/1c/enterprise-data/export",
				payload: {
					startDateIso: "2026-08-01",
					endDateIso: "2026-08-31",
					format: "json",
					includePayroll: true,
					anonymizePatients: false,
				},
			},
			{
				method: "GET",
				url: "/api/v1/integrations/1c/commerceml/export?startDateIso=2026-08-01&endDateIso=2026-08-31&format=json",
			},
		];

		// Allowed roles -> 200 OK
		for (const allowedRole of ["owner", "accountant", "manager", "head_doctor"] as const) {
			for (const ep of oneCEndpoints) {
				const res = await app.inject({
					method: ep.method,
					url: ep.url,
					headers: headersFor(allowedRole, { "idempotency-key": generateUuidV7() }),
					...(ep.payload ? { payload: ep.payload } : {}),
				});
				assert.equal(
					res.statusCode,
					200,
					`${allowedRole} must get 200 on ${ep.method} ${ep.url}, got ${res.statusCode}: ${res.body}`,
				);
			}
		}

		// Denied roles -> strict 403
		for (const deniedRole of [
			"marketer",
			"marketing",
			"curator",
			"call_center_operator",
			"call_center",
			"assistant",
			"dental_technician",
			"registrar",
			"administrator",
			"senior_admin",
			"admin",
			"doctor",
		] as const) {
			for (const ep of oneCEndpoints) {
				const res = await app.inject({
					method: ep.method,
					url: ep.url,
					headers: headersFor(deniedRole, { "idempotency-key": generateUuidV7() }),
					...(ep.payload ? { payload: ep.payload } : {}),
				});
				assert.equal(
					res.statusCode,
					403,
					`${deniedRole} must get 403 on ${ep.method} ${ep.url}, got ${res.statusCode}: ${res.body}`,
				);
			}

			// Also verify /enterprise-data/validate denies non-P&L roles
			const valRes = await app.inject({
				method: "POST",
				url: "/api/v1/integrations/1c/enterprise-data/validate",
				headers: headersFor(deniedRole, { "idempotency-key": generateUuidV7() }),
				payload: { xml: "<Message/>" },
			});
			assert.equal(valRes.statusCode, 403, `${deniedRole} must get 403 on enterprise-data/validate`);
		}
	});

	test("4. [P0-F3 & P0-F4] Accountant NDFL full lifecycle (201/200) vs strict 152-FZ 403 isolation on clinical docs (with & without ?kind + :id) for accountant, call_center & marketer", async () => {
		// Unit guard check on isReceptionistAllowedPrimaryDoc strict allowlist
		assert.equal(isReceptionistAllowedPrimaryDoc("informed_consent", "registrar"), true);
		assert.equal(isReceptionistAllowedPrimaryDoc("informed_consent", "curator"), true);
		assert.equal(isReceptionistAllowedPrimaryDoc("informed_consent", "accountant"), false);
		assert.equal(isReceptionistAllowedPrimaryDoc("informed_consent", "call_center_operator"), false);
		assert.equal(isReceptionistAllowedPrimaryDoc("informed_consent", "call_center"), false);
		assert.equal(isReceptionistAllowedPrimaryDoc("informed_consent", "marketer"), false);
		assert.equal(isReceptionistAllowedPrimaryDoc("informed_consent", "marketing"), false);
		assert.equal(isReceptionistAllowedPrimaryDoc("dental_medical_card_043u", "registrar"), false);

		// 4.1 Accountant full FNS KND 1151156 workflow:
		//     1) create & issue tax_deduction_application (201 -> 200)
		//     2) create & issue tax_deduction_certificate (201 -> 200) -> sign-ukep RBAC pass -> read (200) -> void (200)
		const commonTaxPayload = {
			patientId: PATIENT_ID,
			taxYear: 2025,
			taxPayerInn: "770198765432",
			payload: {
				taxPaymentSelection: {
					selectedPaymentIds: [PAYMENT_TAX_ID],
				},
			},
		};
		const commonAccountantAttestation = {
			mode: "paper_signed" as const,
			signedAt: "2026-03-01",
			recipientFullName: "Петров Алексей Владимирович",
			recipientRole: "пациент",
			staffFullName: "Сотрудник accountant",
			staffRole: "бухгалтер",
			identityChecked: true,
			documentOpenedAndChecked: true,
			recipientSigned: true,
			clinicRepresentativeSigned: true,
		};

		const createTaxAppRes = await app.inject({
			method: "POST",
			url: "/api/documents",
			headers: headersFor("accountant", { "idempotency-key": generateUuidV7() }),
			payload: {
				patientId: PATIENT_ID,
				taxYear: 2025,
				taxPayerInn: "770198765432",
				kind: "tax_deduction_application",
				title: "Заявление на выдачу справки об оплате медицинских услуг за 2025 год",
				payload: {
					taxDeductionApplication: {
						requestedTaxYear: 2025,
						requestedForm: "knd_1151156",
						taxpayerFullName: "Петров А.В.",
						taxpayerInn: "770198765432",
						taxpayerBirthDate: "1987-06-15",
						taxpayerIdentityDocument: "4508 123456",
						relationshipToPatient: "self",
						selectedPaymentIds: [PAYMENT_TAX_ID],
						deliveryChannel: "pdf",
						contactForReadyDocument: "+79995551122",
						requestedAt: "2026-03-01",
						duplicateWarningAccepted: true,
					},
				},
			},
		});
		assert.equal(createTaxAppRes.statusCode, 201, `Accountant must create NDFL application (201): ${createTaxAppRes.body}`);
		const createdTaxApp = publicDocSchema.parse(createTaxAppRes.json());

		const issueTaxAppRes = await app.inject({
			method: "POST",
			url: `/api/documents/${createdTaxApp.id}/issue`,
			headers: headersFor("accountant", { "idempotency-key": generateUuidV7() }),
			payload: { signatureAttestation: commonAccountantAttestation },
		});
		assert.equal(issueTaxAppRes.statusCode, 200, `Accountant must issue NDFL application (200): ${issueTaxAppRes.body}`);

		const createTaxRes = await app.inject({
			method: "POST",
			url: "/api/documents",
			headers: headersFor("accountant", { "idempotency-key": generateUuidV7() }),
			payload: {
				...commonTaxPayload,
				kind: "tax_deduction_certificate",
				title: "СПР-2025/001",
			},
		});
		assert.equal(createTaxRes.statusCode, 201, `Accountant must create NDFL certificate (201): ${createTaxRes.body}`);
		const createdTaxDoc = publicDocSchema.parse(createTaxRes.json());
		assert.equal(createdTaxDoc.kind, "tax_deduction_certificate");
		assert.equal(createdTaxDoc.status, "draft");

		const issueTaxRes = await app.inject({
			method: "POST",
			url: `/api/documents/${createdTaxDoc.id}/issue`,
			headers: headersFor("accountant", { "idempotency-key": generateUuidV7() }),
			payload: { signatureAttestation: commonAccountantAttestation },
		});
		assert.equal(issueTaxRes.statusCode, 200, `Accountant must issue NDFL certificate (200): ${issueTaxRes.body}`);
		const issuedTaxDoc = publicDocSchema.parse(issueTaxRes.json());
		assert.equal(issuedTaxDoc.status, "issued");

		// Accountant reads issued NDFL certificate and completed_works_act by :id -> 200
		for (const allowedDocId of [createdTaxDoc.id, DOC_IDS.completed_works_act]) {
			const readAllowedRes = await app.inject({
				method: "GET",
				url: `/api/documents/${allowedDocId}`,
				headers: headersFor("accountant"),
			});
			assert.equal(readAllowedRes.statusCode, 200, `Accountant must read financial doc ${allowedDocId}: ${readAllowedRes.body}`);
		}

		// Accountant lists GET /api/documents?patientId=... WITHOUT ?kind -> ONLY ACCOUNTANT_ALLOWED_DOC_KINDS, 0 clinical leaks!
		const acctListNoKindRes = await app.inject({
			method: "GET",
			url: `/api/documents?patientId=${PATIENT_ID}`,
			headers: headersFor("accountant"),
		});
		assert.equal(acctListNoKindRes.statusCode, 200, acctListNoKindRes.body);
		const acctListParsed = documentListResponseSchema.parse(acctListNoKindRes.json());
		assert.ok(
			acctListParsed.documents.some((d) => d.id === createdTaxDoc.id),
			"Accountant list must include NDFL certificate",
		);
		assert.ok(
			acctListParsed.documents.some((d) => d.id === DOC_IDS.completed_works_act),
			"Accountant list must include completed_works_act",
		);
		for (const doc of acctListParsed.documents) {
			assert.equal(
				ACCOUNTANT_ALLOWED_DOC_KINDS.has(doc.kind),
				true,
				`Accountant list leaked non-financial document kind: ${doc.kind}`,
			);
		}
		for (const clin of CLINICAL_DOC_ID_LIST) {
			assert.equal(
				acctListParsed.documents.some((d) => d.id === clin.id),
				false,
				`Accountant list WITHOUT ?kind leaked clinical doc ${clin.kind}`,
			);
		}

		// Accountant is allowed to reach UKEP signing on issued NDFL certificate (passes RBAC -> 400 crypto check on dummy PKCS#7, NOT 403!)
		const acctUkepNdflRes = await app.inject({
			method: "POST",
			url: `/api/documents/${createdTaxDoc.id}/sign-ukep`,
			headers: headersFor("accountant", { "idempotency-key": generateUuidV7() }),
			payload: { pkcs7Signature: "synthetic-non-cms-payload-for-rbac-order-check" },
		});
		assert.equal(
			acctUkepNdflRes.statusCode,
			400,
			`Accountant must pass RBAC on NDFL sign-ukep (400 crypto check, not 403), got ${acctUkepNdflRes.statusCode}: ${acctUkepNdflRes.body}`,
		);

		// Accountant is strictly BLOCKED (403 BEFORE crypto check — Mandate 8bo!) on UKEP signing of clinical document
		const acctUkepClinicalRes = await app.inject({
			method: "POST",
			url: `/api/documents/${DOC_IDS.anesthesia_consent_log}/sign-ukep`,
			headers: headersFor("accountant", { "idempotency-key": generateUuidV7() }),
			payload: { pkcs7Signature: "synthetic-non-cms-payload-for-rbac-order-check" },
		});
		assert.equal(
			acctUkepClinicalRes.statusCode,
			403,
			`Accountant must get 403 BEFORE crypto validation on clinical sign-ukep, got ${acctUkepClinicalRes.statusCode}: ${acctUkepClinicalRes.body}`,
		);

		// Accountant voids the issued NDFL certificate -> 200
		const voidTaxRes = await app.inject({
			method: "POST",
			url: `/api/documents/${createdTaxDoc.id}/void`,
			headers: headersFor("accountant", { "idempotency-key": generateUuidV7() }),
			payload: {
				voidAttestation: {
					reasonCode: "tax_certificate_correction",
					reasonText: "Исправление реквизитов налогоплательщика в справке КНД 1151156.",
					voidedAt: "2026-03-02",
					staffFullName: "Сотрудник accountant",
					staffRole: "бухгалтер",
					correctionDocumentId: null,
					replacementRequired: false,
					patientOrPayerNotified: true,
					archivePreserved: true,
					statusReviewed: true,
				},
			},
		});
		assert.equal(voidTaxRes.statusCode, 200, `Accountant must void NDFL certificate (200): ${voidTaxRes.body}`);
		assert.equal(publicDocSchema.parse(voidTaxRes.json()).status, "voided");

		// 4.2 Accountant strictly BLOCKED (403) from creating, issuing, voiding, listing (?kind=...) or reading (:id, /html, /pdf) ANY clinical document
		for (const clin of CLINICAL_DOC_ID_LIST) {
			const createClinRes = await app.inject({
				method: "POST",
				url: "/api/documents",
				headers: headersFor("accountant", { "idempotency-key": generateUuidV7() }),
				payload: {
					patientId: PATIENT_ID,
					kind: clin.kind,
					title: `Попытка бухгалтера создать ${clin.kind}`,
				},
			});
			assert.equal(createClinRes.statusCode, 403, `Accountant POST ${clin.kind} must be 403, got ${createClinRes.statusCode}`);

			const issueClinRes = await app.inject({
				method: "POST",
				url: `/api/documents/${clin.id}/issue`,
				headers: headersFor("accountant", { "idempotency-key": generateUuidV7() }),
				payload: {
					signatureAttestation: {
						mode: "paper_signed",
						signedAt: "2026-03-01",
						recipientFullName: "Петров Алексей Владимирович",
						recipientRole: "пациент",
						staffFullName: "Сотрудник accountant",
						staffRole: "бухгалтер",
						identityChecked: true,
						documentOpenedAndChecked: true,
						recipientSigned: true,
						clinicRepresentativeSigned: true,
					},
				},
			});
			assert.equal(issueClinRes.statusCode, 403, `Accountant issue ${clin.kind} must be 403, got ${issueClinRes.statusCode}`);

			const voidClinRes = await app.inject({
				method: "POST",
				url: `/api/documents/${clin.id}/void`,
				headers: headersFor("accountant", { "idempotency-key": generateUuidV7() }),
				payload: {
					voidAttestation: {
						reasonCode: "issued_in_error",
						reasonText: "Попытка бухгалтера аннулировать клинический документ",
						voidedAt: "2026-03-02",
						staffFullName: "Сотрудник accountant",
						staffRole: "бухгалтер",
						correctionDocumentId: null,
						replacementRequired: false,
						patientOrPayerNotified: true,
						archivePreserved: true,
						statusReviewed: true,
					},
				},
			});
			assert.equal(voidClinRes.statusCode, 403, `Accountant void ${clin.kind} must be 403, got ${voidClinRes.statusCode}`);

			const listKindRes = await app.inject({
				method: "GET",
				url: `/api/documents?patientId=${PATIENT_ID}&kind=${clin.kind}`,
				headers: headersFor("accountant"),
			});
			assert.equal(listKindRes.statusCode, 403, `Accountant GET ?kind=${clin.kind} must be 403, got ${listKindRes.statusCode}`);

			const readByIdRes = await app.inject({
				method: "GET",
				url: `/api/documents/${clin.id}`,
				headers: headersFor("accountant"),
			});
			assert.equal(readByIdRes.statusCode, 403, `Accountant GET /api/documents/${clin.id} (${clin.kind}) must be 403`);

			const htmlRes = await app.inject({
				method: "GET",
				url: `/api/documents/${clin.id}/html`,
				headers: headersFor("accountant"),
			});
			assert.equal(htmlRes.statusCode, 403, `Accountant GET /html (${clin.kind}) must be 403`);

			const pdfRes = await app.inject({
				method: "GET",
				url: `/api/documents/${clin.id}/pdf`,
				headers: headersFor("accountant"),
			});
			assert.equal(pdfRes.statusCode, 403, `Accountant GET /pdf (${clin.kind}) must be 403`);
		}

		// 4.3 call_center_operator & alias "call_center" -> strict 403 everywhere (list WITHOUT ?kind, WITH ?kind, :id, create, issue, void)
		for (const ccRole of ["call_center_operator", "call_center"] as const) {
			const listNoKindRes = await app.inject({
				method: "GET",
				url: `/api/documents?patientId=${PATIENT_ID}`,
				headers: headersFor(ccRole),
			});
			assert.equal(listNoKindRes.statusCode, 403, `${ccRole} GET /api/documents (no kind) must be 403`);

			for (const clin of CLINICAL_DOC_ID_LIST) {
				const listKindRes = await app.inject({
					method: "GET",
					url: `/api/documents?patientId=${PATIENT_ID}&kind=${clin.kind}`,
					headers: headersFor(ccRole),
				});
				assert.equal(listKindRes.statusCode, 403, `${ccRole} GET ?kind=${clin.kind} must be 403`);

				const getByIdRes = await app.inject({
					method: "GET",
					url: `/api/documents/${clin.id}`,
					headers: headersFor(ccRole),
				});
				assert.equal(getByIdRes.statusCode, 403, `${ccRole} GET /:id (${clin.kind}) must be 403`);
			}

			const postDocRes = await app.inject({
				method: "POST",
				url: "/api/documents",
				headers: headersFor(ccRole, { "idempotency-key": generateUuidV7() }),
				payload: {
					patientId: PATIENT_ID,
					kind: "informed_consent",
					title: "Попытка колл-центра",
				},
			});
			assert.equal(postDocRes.statusCode, 403, `${ccRole} POST /api/documents must be 403`);
		}

		// 4.4 marketer & alias "marketing" -> 403 on clinical ?kind, 403 on clinical :id, 0 clinical docs in list without ?kind, 403 on POST
		for (const mktRole of ["marketer", "marketing"] as const) {
			const listNoKindRes = await app.inject({
				method: "GET",
				url: `/api/documents?patientId=${PATIENT_ID}`,
				headers: headersFor(mktRole),
			});
			assert.equal(listNoKindRes.statusCode, 200);
			const mktList = documentListResponseSchema.parse(listNoKindRes.json());
			for (const clin of CLINICAL_DOC_ID_LIST) {
				assert.equal(
					mktList.documents.some((d) => d.id === clin.id),
					false,
					`${mktRole} list WITHOUT ?kind must never leak ${clin.kind}`,
				);
			}

			for (const clin of CLINICAL_DOC_ID_LIST) {
				const listKindRes = await app.inject({
					method: "GET",
					url: `/api/documents?patientId=${PATIENT_ID}&kind=${clin.kind}`,
					headers: headersFor(mktRole),
				});
				assert.equal(listKindRes.statusCode, 403, `${mktRole} GET ?kind=${clin.kind} must be 403`);

				const byIdRes = await app.inject({
					method: "GET",
					url: `/api/documents/${clin.id}`,
					headers: headersFor(mktRole),
				});
				assert.equal(byIdRes.statusCode, 403, `${mktRole} GET /:id (${clin.kind}) must be 403`);
			}
		}

		// 4.5 Front-desk positive control: registrar can read informed_consent (200), still blocked on 043/u (403)
		const regConsentRes = await app.inject({
			method: "GET",
			url: `/api/documents/${DOC_IDS.informed_consent}`,
			headers: headersFor("registrar"),
		});
		assert.equal(regConsentRes.statusCode, 200, "Registrar keeps access to primary informed_consent");
		const regCardRes = await app.inject({
			method: "GET",
			url: `/api/documents/${DOC_IDS.dental_medical_card_043u}`,
			headers: headersFor("registrar"),
		});
		assert.equal(regCardRes.statusCode, 403, "Registrar remains blocked from 043/u medical card");
	});

	test("5. [P1-F6] DELETE /api/expenses/:id allows accountant/owner/manager/head_doctor/admin/senior_admin (200 + storno + audit) and denies registrar/administrator/doctor/marketer/call_center/assistant (403)", async () => {
		async function createTestExpense(label: string): Promise<string> {
			const res = await app.inject({
				method: "POST",
				url: "/api/expenses",
				headers: headersFor("accountant", { "idempotency-key": generateUuidV7() }),
				payload: {
					category: "supplies",
					amountKopecks: 250_000,
					expenseDate: "2026-08-15",
					description: label,
					paymentMethod: "cashless_invoice",
				},
			});
			assert.equal(res.statusCode, 201, `Create expense (${label}) failed: ${res.body}`);
			return createdExpenseResponseSchema.parse(res.json()).data.id;
		}

		// Create one expense and verify every denied role gets 403 without deleting it
		const protectedExpenseId = await createTestExpense("Расход для негативной проверки RBAC");

		for (const deniedRole of [
			"registrar",
			"administrator",
			"doctor",
			"marketer",
			"marketing",
			"call_center_operator",
			"call_center",
			"assistant",
		] as const) {
			const delRes = await app.inject({
				method: "DELETE",
				url: `/api/expenses/${protectedExpenseId}`,
				headers: headersFor(deniedRole, { "idempotency-key": generateUuidV7() }),
			});
			assert.equal(
				delRes.statusCode,
				403,
				`${deniedRole} must get 403 on DELETE /api/expenses/:id, got ${delRes.statusCode}: ${delRes.body}`,
			);
		}

		// Accountant deletes the expense -> 200 OK + storno row + audit_events with accountant userId
		const acctDelRes = await app.inject({
			method: "DELETE",
			url: `/api/expenses/${protectedExpenseId}`,
			headers: headersFor("accountant", { "idempotency-key": generateUuidV7() }),
		});
		assert.equal(acctDelRes.statusCode, 200, `Accountant must delete erroneous expense (200): ${acctDelRes.body}`);

		const [auditRow] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select()
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_ID),
						eq(auditEvents.entityId, protectedExpenseId),
						eq(auditEvents.action, "delete_expense"),
					),
				)
				.limit(1),
		);
		assert.ok(auditRow, "delete_expense audit event must be persisted");
		assert.equal(auditRow.actorUserId, ROLE_USERS.accountant);

		const [stornoCheck] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: cashOperations.id, operationType: cashOperations.operationType })
				.from(cashOperations)
				.where(
					and(
						eq(cashOperations.organizationId, ORG_ID),
						eq(cashOperations.operationType, "introduction"),
					),
				)
				.limit(1),
		);
		assert.ok(stornoCheck, "Storno reversing cash_operation must be persisted");

		// Other authorized leadership/finance roles also succeed (200 OK)
		for (const allowedRole of ["owner", "manager", "head_doctor", "admin", "senior_admin"] as const) {
			const expId = await createTestExpense(`Расход для роли ${allowedRole}`);
			const res = await app.inject({
				method: "DELETE",
				url: `/api/expenses/${expId}`,
				headers: headersFor(allowedRole, { "idempotency-key": generateUuidV7() }),
			});
			assert.equal(
				res.statusCode,
				200,
				`${allowedRole} must get 200 on DELETE /api/expenses/:id, got ${res.statusCode}: ${res.body}`,
			);
		}
	});
});
