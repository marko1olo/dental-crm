/**
 * batch537Audit38CoreHardening6G.test.ts — Real PG18 + FORCE RLS 6G suite for Batch537 (Audit38-RO + Audit37-RO wallet≠payer tail):
 * 1. `/api/auth/setup/init` & `/api/auth/register`: consistent clinicMode/chairCount, neutral chair names, main cash box created.
 * 2. `handleUniversalLogin`: deterministic oldest owner selection (`ORDER BY created_at ASC, id ASC`) with 2 active owners.
 * 3. `PUT /api/settings/role-matrix`: strictly `owner`-only (403 PermissionEscalationForbidden for admin/senior_admin/doctor;
 *    401 StaffAuthRequired for admin-secret/unguarded without staffToken); `PUT /authority` enforces DB flags + roleMatrixOverrides;
 *    `requireSettingsMutationAccess` rejects unguarded/admin-secret calls without staffToken.
 * 4. `PUT /api/settings/preferences`: any authenticated staff member (doctor/assistant/registrar) saves own personal prefs (200)
 *    without touching owner's row; bare clinicToken + admin-secret stays 401.
 * 5. `ToolDispatcher`: `update_appointment_status_or_reschedule({ status: "cancelled" })` is HARD_LOCK even under `autonomous`
 *    (strips LLM self-confirmation); `aiUndoLedgerService`: `chairId` & `assistantUserId` divergence blocks Undo and restores on match.
 * 6. `handleCompleteVisit`: `no-active-visit` returns 404 (not fake 200); signed visit never overwrites `cancelled`/`no_show` appointments.
 * 7. `scheduleClipboardRoutes`: rejects `"default-chair"` (400), rejects multi-chair implicit paste (409), rejects inactive chair (409),
 *    auto-selects when exactly 1 active chair (201).
 * 8. `handleApproveTreatmentPlan`: omits implicit `"optimum"` default (preserves null or existing tier) and writes no raw `₽` in audit reason.
 * 9. `requirePayoutAccess`: honors DB `roleMatrixOverrides` (revoking `payroll.read`/`payroll.read.own`, granting `payroll.read`).
 * 10. `bonusRedemptionFamily` & `loyaltyFamilyRoutes`: strictly decouples `isPrimaryPayer` from `canSpendFamilyWallet`, honors explicit deny
 *     even within same `familyGroupId` and across bidirectional relationship rows, and reflects deny in `canSpendSharedPool`.
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	aiActionUndoLedger,
	appointments,
	auditEvents,
	cashBoxes,
	chairs,
	clinics,
	familyGroups,
	organizations,
	patientBonusBalances,
	patientRelationships,
	patients,
	staffSessions,
	syncChangeLog,
	syncTombstones,
	treatmentPlans,
	users,
	visits,
} from "../../db/schema.js";
import {
	executeBatchUndo,
	projectAppointmentSnapshot,
	recordAiActionUndoEntry,
	UndoConflictError,
} from "../../ai/harness/aiUndoLedgerService.js";
import { updatePatientInDb } from "../../db/patientsQueryModules/patientSearchCore.js";
import { ToolDispatcher } from "../../ai/harness/toolDispatcher.js";
import { registerAuthRoutes } from "../../routes/auth.js";
import { requirePayoutAccess } from "../../routes/billingRoutes/payoutAccessService.js";
import { executeFamilyBonusRedeem } from "../../routes/loyaltyModules/bonusRedemptionFamily.js";
import { registerLoyaltyFamilyRoutes } from "../../routes/loyaltyModules/loyaltyFamilyRoutes.js";
import { registerScheduleClipboardRoutes } from "../../routes/scheduleModules/scheduleClipboardRoutes.js";
import { requireSettingsMutationAccess } from "../../routes/settings/settingsHelpers/settingsGuards.js";
import { registerStaffCommissionAndAuthorityRoutes } from "../../routes/settings/staff/commissionAndAuthorityRoutes.js";
import { registerUiPreferencesRoutes } from "../../routes/settings/uiPreferencesRoutes.js";
import { handleApproveTreatmentPlan } from "../../routes/treatmentPlan/handlers/mutations/statusTreatmentPlanHandler.js";
import { registerVisitDraftRoutes } from "../../routes/visits/visitDraftRoutes.js";
import { noActiveVisitId } from "../../routes/visits/visitErrorMessages.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { invalidateRoleMatrixCache } from "../../security/permissions.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { hashCredential } from "../../utils/cryptoHelper.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch537Audit38_${Date.now()}`;
const SETUP_KEY = "batch537-synthetic-admin-setup-key-2027";
const SETTINGS_ADMIN_SECRET = "batch537-synthetic-settings-secret-2027";

const ORG_A = fixtureUuid(NS, 1);
const ORG_CLIP_SINGLE = fixtureUuid(NS, 2);
const ORG_PAYOUT = fixtureUuid(NS, 3);
const ORG_LOGIN = fixtureUuid(NS, 4);
const ORG_LOYALTY = fixtureUuid(NS, 5);

const CLINIC_A = fixtureUuid(NS, 10);
const CLINIC_CLIP_SINGLE = fixtureUuid(NS, 11);

const CHAIR_A1 = fixtureUuid(NS, 20);
const CHAIR_A2 = fixtureUuid(NS, 21);
const CHAIR_A_INACTIVE = fixtureUuid(NS, 22);
const CHAIR_SINGLE_ACTIVE = fixtureUuid(NS, 23);
const CHAIR_SINGLE_INACTIVE = fixtureUuid(NS, 24);

const OWNER_A = fixtureUuid(NS, 30);
const ADMIN_A = fixtureUuid(NS, 31);
const SENIOR_ADMIN_A = fixtureUuid(NS, 32);
const DOCTOR_A = fixtureUuid(NS, 33);
const ASSISTANT_A = fixtureUuid(NS, 34);
const REGISTRAR_A = fixtureUuid(NS, 35);
const TARGET_STAFF_A = fixtureUuid(NS, 36);
const OWNER_LOGIN_OLD = fixtureUuid(NS, 37);
const OWNER_LOGIN_NEW = fixtureUuid(NS, 38);
const DOCTOR_SINGLE = fixtureUuid(NS, 39);
const ACCOUNTANT_PAYOUT = fixtureUuid(NS, 40);
const CURATOR_PAYOUT = fixtureUuid(NS, 41);
const DOCTOR_PAYOUT = fixtureUuid(NS, 42);

const PAT_A = fixtureUuid(NS, 50);
const PAT_SPONSOR_OUT = fixtureUuid(NS, 51);
const PAT_TARGET_OUT_PAYER_ONLY = fixtureUuid(NS, 52);
const PAT_TARGET_OUT_ALLOWED = fixtureUuid(NS, 53);
const PAT_TARGET_OUT_CONFLICT = fixtureUuid(NS, 54);
const PAT_FAM_HEAD = fixtureUuid(NS, 55);
const PAT_FAM_DENIED = fixtureUuid(NS, 56);
const PAT_FAM_OK = fixtureUuid(NS, 57);
const FAM_GROUP_LOYALTY = fixtureUuid(NS, 58);

const APPT_CANCELLED = fixtureUuid(NS, 60);
const APPT_NO_SHOW = fixtureUuid(NS, 61);
const APPT_IN_TREATMENT = fixtureUuid(NS, 62);
const APPT_CLIP_SRC = fixtureUuid(NS, 63);
const APPT_CLIP_SINGLE_SRC = fixtureUuid(NS, 64);
const APPT_UNDO_DIVERGED = fixtureUuid(NS, 65);
const APPT_UNDO_CLEAN = fixtureUuid(NS, 66);

const VISIT_SIGNED_CANCELLED = fixtureUuid(NS, 70);
const VISIT_SIGNED_NOSHOW = fixtureUuid(NS, 71);
const VISIT_SIGNED_ACTIVE = fixtureUuid(NS, 72);

const PLAN_NULL_TIER = fixtureUuid(NS, 80);
const PLAN_ECONOMY_TIER = fixtureUuid(NS, 81);
const PLAN_EXPLICIT_PREMIUM = fixtureUuid(NS, 82);

const createdDynamicOrgIds: string[] = [];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readStringField(body: string, key: string): string | null {
	try {
		const parsed: unknown = JSON.parse(body);
		if (isRecord(parsed)) {
			const val = Reflect.get(parsed, key);
			return typeof val === "string" ? val : null;
		}
	} catch {
		return null;
	}
	return null;
}

describe("Batch537 — Audit38-RO Core Hardening + Family Wallet/Payer Decoupling (6G PG18)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let clinicTokenA = "";
	let clinicTokenSingle = "";
	let clinicTokenPayout = "";
	let clinicTokenLoyalty = "";
	const staffTokens = new Map<string, string>();
	const savedEnv: Record<string, string | undefined> = {};
	const loginOrgPassword = "SyntheticOwnerPass-2027!";
	const loginOrgCode = `b537-login-${Date.now()}@clinic.test`;

	function headersFor(
		clinicToken: string,
		staffUserId: string,
		extra?: Record<string, string>,
	): Record<string, string> {
		const token = staffTokens.get(staffUserId);
		assert.ok(token, `Missing staff token for ${staffUserId}`);
		return {
			"content-type": "application/json",
			authorization: `Bearer ${token}`,
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: token,
			...extra,
		};
	}

	before(async () => {
		for (const key of [
			"NODE_ENV",
			"AUTH_TOKEN_SECRET",
			"ADMIN_SETUP_KEY",
			"DENTE_SETTINGS_ADMIN_SECRET",
			"DENTE_SETTINGS_ALLOW_UNGUARDED_MUTATIONS",
			"DENTAL_STATE_PERSISTENCE",
		]) {
			savedEnv[key] = process.env[key];
		}
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = "batch537-synthetic-auth-secret-key-2027-minimum-48chars";
		process.env.ADMIN_SETUP_KEY = SETUP_KEY;
		process.env.DENTE_SETTINGS_ADMIN_SECRET = SETTINGS_ADMIN_SECRET;
		delete process.env.DENTE_SETTINGS_ALLOW_UNGUARDED_MUTATIONS;
		delete process.env.DENTAL_STATE_PERSISTENCE;
		resetAuthSecretCacheForTests();

		const allOrgs = [ORG_A, ORG_CLIP_SINGLE, ORG_PAYOUT, ORG_LOGIN, ORG_LOYALTY];
		for (const id of allOrgs) invalidateRoleMatrixCache(id);
		await purgeFixtureOrganizations(allOrgs);

		const orgLoginHash = await hashCredential(loginOrgPassword);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Batch537 A",
				clinicMode: "small_clinic",
				workspaceFeatureFlags: {},
			});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал A",
				timezone: "UTC",
			});
			await tx.insert(chairs).values([
				{ id: CHAIR_A1, organizationId: ORG_A, clinicId: CLINIC_A, name: "Кабинет 1", isActive: true },
				{ id: CHAIR_A2, organizationId: ORG_A, clinicId: CLINIC_A, name: "Кабинет 2", isActive: true },
				{ id: CHAIR_A_INACTIVE, organizationId: ORG_A, clinicId: CLINIC_A, name: "Кабинет 3", isActive: false },
			]);
			await tx.insert(users).values([
				{ id: OWNER_A, organizationId: ORG_A, fullName: "Владелец A", role: "owner", isActive: true, canManageMoney: true, canSignMedicalRecords: true, canManageImports: true },
				{ id: ADMIN_A, organizationId: ORG_A, fullName: "Админ A", role: "admin", isActive: true, canManageMoney: false, canSignMedicalRecords: false, canManageImports: false },
				{ id: SENIOR_ADMIN_A, organizationId: ORG_A, fullName: "Старший админ A", role: "senior_admin", isActive: true, canManageMoney: true, canSignMedicalRecords: false, canManageImports: false },
				{ id: DOCTOR_A, organizationId: ORG_A, fullName: "Врач A", role: "doctor", isActive: true, canSignMedicalRecords: true, isMedicalWorker: true },
				{ id: ASSISTANT_A, organizationId: ORG_A, fullName: "Ассистент A", role: "assistant", isActive: true },
				{ id: REGISTRAR_A, organizationId: ORG_A, fullName: "Регистратор A", role: "registrar", isActive: true },
				{ id: TARGET_STAFF_A, organizationId: ORG_A, fullName: "Сотрудник цель", role: "registrar", isActive: true, canManageMoney: false, canSignMedicalRecords: false, canManageImports: false },
			]);
			await tx.insert(patients).values({
				id: PAT_A,
				organizationId: ORG_A,
				fullName: "Пациент Тестовый",
				phone: "+79005370001",
				status: "active",
			});
			await tx.insert(appointments).values([
				{
					id: APPT_CANCELLED,
					organizationId: ORG_A,
					patientId: PAT_A,
					doctorUserId: DOCTOR_A,
					chairId: CHAIR_A1,
					status: "cancelled",
					startsAt: new Date("2027-02-01T08:00:00.000Z"),
					endsAt: new Date("2027-02-01T08:30:00.000Z"),
				},
				{
					id: APPT_NO_SHOW,
					organizationId: ORG_A,
					patientId: PAT_A,
					doctorUserId: DOCTOR_A,
					chairId: CHAIR_A1,
					status: "no_show",
					startsAt: new Date("2027-02-01T09:00:00.000Z"),
					endsAt: new Date("2027-02-01T09:30:00.000Z"),
				},
				{
					id: APPT_IN_TREATMENT,
					organizationId: ORG_A,
					patientId: PAT_A,
					doctorUserId: DOCTOR_A,
					chairId: CHAIR_A1,
					status: "in_treatment",
					startsAt: new Date("2027-02-01T10:00:00.000Z"),
					endsAt: new Date("2027-02-01T10:30:00.000Z"),
				},
				{
					id: APPT_CLIP_SRC,
					organizationId: ORG_A,
					patientId: PAT_A,
					doctorUserId: DOCTOR_A,
					chairId: null,
					status: "planned",
					startsAt: new Date("2027-02-02T10:00:00.000Z"),
					endsAt: new Date("2027-02-02T10:45:00.000Z"),
					reason: "Осмотр",
				},
				{
					id: APPT_UNDO_DIVERGED,
					organizationId: ORG_A,
					patientId: PAT_A,
					doctorUserId: DOCTOR_A,
					chairId: CHAIR_A1,
					assistantUserId: null,
					status: "planned",
					startsAt: new Date("2027-02-03T10:00:00.000Z"),
					endsAt: new Date("2027-02-03T10:30:00.000Z"),
				},
				{
					id: APPT_UNDO_CLEAN,
					organizationId: ORG_A,
					patientId: PAT_A,
					doctorUserId: DOCTOR_A,
					chairId: CHAIR_A1,
					assistantUserId: null,
					status: "planned",
					startsAt: new Date("2027-02-03T12:00:00.000Z"),
					endsAt: new Date("2027-02-03T12:30:00.000Z"),
				},
			]);
			await tx.insert(visits).values([
				{ id: VISIT_SIGNED_CANCELLED, organizationId: ORG_A, patientId: PAT_A, appointmentId: APPT_CANCELLED, status: "signed", signedAt: new Date("2027-02-01T08:40:00.000Z") },
				{ id: VISIT_SIGNED_NOSHOW, organizationId: ORG_A, patientId: PAT_A, appointmentId: APPT_NO_SHOW, status: "signed", signedAt: new Date("2027-02-01T09:40:00.000Z") },
				{ id: VISIT_SIGNED_ACTIVE, organizationId: ORG_A, patientId: PAT_A, appointmentId: APPT_IN_TREATMENT, status: "signed", signedAt: new Date("2027-02-01T10:40:00.000Z") },
			]);
			await tx.insert(treatmentPlans).values([
				{
					id: PLAN_NULL_TIER,
					organizationId: ORG_A,
					patientId: PAT_A,
					doctorId: DOCTOR_A,
					name: "План без тарифа",
					status: "Draft",
					alternativeTier: null,
					totalPriceKopecks: 250_000n,
					totalPrice: "2500.00",
				},
				{
					id: PLAN_ECONOMY_TIER,
					organizationId: ORG_A,
					patientId: PAT_A,
					doctorId: DOCTOR_A,
					name: "План эконом",
					status: "Draft",
					alternativeTier: "economy",
					totalPriceKopecks: 150_000n,
					totalPrice: "1500.00",
				},
				{
					id: PLAN_EXPLICIT_PREMIUM,
					organizationId: ORG_A,
					patientId: PAT_A,
					doctorId: DOCTOR_A,
					name: "План премиум",
					status: "Draft",
					alternativeTier: "economy",
					totalPriceKopecks: 500_000n,
					totalPrice: "5000.00",
				},
			]);
		});

		await withFixtureTenant(ORG_CLIP_SINGLE, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_CLIP_SINGLE,
				name: "Клиника Одно Кресло B537",
				clinicMode: "one_chair",
			});
			await tx.insert(clinics).values({
				id: CLINIC_CLIP_SINGLE,
				organizationId: ORG_CLIP_SINGLE,
				name: "Филиал 1",
				timezone: "UTC",
			});
			await tx.insert(chairs).values([
				{ id: CHAIR_SINGLE_ACTIVE, organizationId: ORG_CLIP_SINGLE, clinicId: CLINIC_CLIP_SINGLE, name: "Кабинет 1", isActive: true },
				{ id: CHAIR_SINGLE_INACTIVE, organizationId: ORG_CLIP_SINGLE, clinicId: CLINIC_CLIP_SINGLE, name: "Кабинет 2", isActive: false },
			]);
			await tx.insert(users).values({
				id: DOCTOR_SINGLE,
				organizationId: ORG_CLIP_SINGLE,
				fullName: "Врач Однокресельный",
				role: "doctor",
				isActive: true,
				isMedicalWorker: true,
			});
			await tx.insert(appointments).values({
				id: APPT_CLIP_SINGLE_SRC,
				organizationId: ORG_CLIP_SINGLE,
				doctorUserId: DOCTOR_SINGLE,
				chairId: null,
				status: "planned",
				startsAt: new Date("2027-02-04T09:00:00.000Z"),
				endsAt: new Date("2027-02-04T09:30:00.000Z"),
			});
		});

		await withFixtureTenant(ORG_PAYOUT, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_PAYOUT,
				name: "Клиника Выплат B537",
				clinicMode: "small_clinic",
				workspaceFeatureFlags: {},
			});
			await tx.insert(users).values([
				{ id: ACCOUNTANT_PAYOUT, organizationId: ORG_PAYOUT, fullName: "Бухгалтер B537", role: "accountant", isActive: true },
				{ id: CURATOR_PAYOUT, organizationId: ORG_PAYOUT, fullName: "Куратор B537", role: "curator", isActive: true },
				{ id: DOCTOR_PAYOUT, organizationId: ORG_PAYOUT, fullName: "Врач B537", role: "doctor", isActive: true },
			]);
		});

		await withFixtureTenant(ORG_LOGIN, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_LOGIN,
				name: "Клиника Двух Владельцев",
				loginId: loginOrgCode,
				email: loginOrgCode,
				passwordHash: orgLoginHash,
				clinicMode: "small_clinic",
			});
			// Insert NEWER owner first with smaller UUID so missing ORDER BY could pick wrong row
			await tx.insert(users).values([
				{
					id: OWNER_LOGIN_NEW,
					organizationId: ORG_LOGIN,
					fullName: "Второй Соучредитель",
					role: "owner",
					isActive: true,
					createdAt: new Date("2026-06-01T00:00:00.000Z"),
				},
				{
					id: OWNER_LOGIN_OLD,
					organizationId: ORG_LOGIN,
					fullName: "Первый Владелец",
					role: "owner",
					isActive: true,
					createdAt: new Date("2026-01-01T00:00:00.000Z"),
				},
			]);
		});

		await withFixtureTenant(ORG_LOYALTY, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_LOYALTY,
				name: "Клиника Бонусов B537",
				clinicMode: "small_clinic",
			});
			await tx.insert(familyGroups).values({
				id: FAM_GROUP_LOYALTY,
				organizationId: ORG_LOYALTY,
				name: "Семья B537",
				headPatientId: PAT_FAM_HEAD,
				primaryPatientId: PAT_FAM_HEAD,
				balanceKopecks: 0n,
			});
			await tx.insert(patients).values([
				{ id: PAT_SPONSOR_OUT, organizationId: ORG_LOYALTY, fullName: "Спонсор Внешний", phone: "+79005371001" },
				{ id: PAT_TARGET_OUT_PAYER_ONLY, organizationId: ORG_LOYALTY, fullName: "Только Плательщик", phone: "+79005371002" },
				{ id: PAT_TARGET_OUT_ALLOWED, organizationId: ORG_LOYALTY, fullName: "Разрешённый Кошелёк", phone: "+79005371003" },
				{ id: PAT_TARGET_OUT_CONFLICT, organizationId: ORG_LOYALTY, fullName: "Конфликт Связей", phone: "+79005371004" },
				{ id: PAT_FAM_HEAD, organizationId: ORG_LOYALTY, fullName: "Глава Семьи", phone: "+79005371005", familyGroupId: FAM_GROUP_LOYALTY },
				{ id: PAT_FAM_DENIED, organizationId: ORG_LOYALTY, fullName: "Член С Запретом", phone: "+79005371006", familyGroupId: FAM_GROUP_LOYALTY },
				{ id: PAT_FAM_OK, organizationId: ORG_LOYALTY, fullName: "Член Обычный", phone: "+79005371007", familyGroupId: FAM_GROUP_LOYALTY },
			]);
			await tx.insert(patientBonusBalances).values([
				{ organizationId: ORG_LOYALTY, patientId: PAT_SPONSOR_OUT, activePoints: "1000.00", lifetimeEarnedPoints: "1000.00" },
				{ organizationId: ORG_LOYALTY, patientId: PAT_FAM_HEAD, activePoints: "1000.00", lifetimeEarnedPoints: "1000.00" },
			]);
			await tx.insert(patientRelationships).values([
				{
					organizationId: ORG_LOYALTY,
					patientId: PAT_SPONSOR_OUT,
					relatedPatientId: PAT_TARGET_OUT_PAYER_ONLY,
					relationshipType: "spouse",
					isPrimaryPayer: true,
					canSpendFamilyWallet: false,
				},
				{
					organizationId: ORG_LOYALTY,
					patientId: PAT_SPONSOR_OUT,
					relatedPatientId: PAT_TARGET_OUT_ALLOWED,
					relationshipType: "spouse",
					isPrimaryPayer: false,
					canSpendFamilyWallet: true,
				},
				// Bidirectional conflict: one row allows, reverse row explicitly denies -> must fail closed (403)
				{
					organizationId: ORG_LOYALTY,
					patientId: PAT_SPONSOR_OUT,
					relatedPatientId: PAT_TARGET_OUT_CONFLICT,
					relationshipType: "other",
					isPrimaryPayer: false,
					canSpendFamilyWallet: true,
				},
				{
					organizationId: ORG_LOYALTY,
					patientId: PAT_TARGET_OUT_CONFLICT,
					relatedPatientId: PAT_SPONSOR_OUT,
					relationshipType: "other",
					isPrimaryPayer: true,
					canSpendFamilyWallet: false,
				},
				// Inside same familyGroupId, explicit deny overrides membership even if isPrimaryPayer=true
				{
					organizationId: ORG_LOYALTY,
					patientId: PAT_FAM_HEAD,
					relatedPatientId: PAT_FAM_DENIED,
					relationshipType: "child",
					isPrimaryPayer: true,
					canSpendFamilyWallet: false,
				},
			]);
		});

		const secret = authTokenSecret();
		clinicTokenA = signToken({ organizationId: ORG_A }, secret, 3600);
		clinicTokenSingle = signToken({ organizationId: ORG_CLIP_SINGLE }, secret, 3600);
		clinicTokenPayout = signToken({ organizationId: ORG_PAYOUT }, secret, 3600);
		clinicTokenLoyalty = signToken({ organizationId: ORG_LOYALTY }, secret, 3600);

		const staffSeedList = [
			{ orgId: ORG_A, id: OWNER_A, role: "owner", name: "Владелец A" },
			{ orgId: ORG_A, id: ADMIN_A, role: "admin", name: "Админ A" },
			{ orgId: ORG_A, id: SENIOR_ADMIN_A, role: "senior_admin", name: "Старший админ A" },
			{ orgId: ORG_A, id: DOCTOR_A, role: "doctor", name: "Врач A" },
			{ orgId: ORG_A, id: ASSISTANT_A, role: "assistant", name: "Ассистент A" },
			{ orgId: ORG_A, id: REGISTRAR_A, role: "registrar", name: "Регистратор A" },
			{ orgId: ORG_CLIP_SINGLE, id: DOCTOR_SINGLE, role: "doctor", name: "Врач Однокресельный" },
			{ orgId: ORG_PAYOUT, id: ACCOUNTANT_PAYOUT, role: "accountant", name: "Бухгалтер B537" },
			{ orgId: ORG_PAYOUT, id: CURATOR_PAYOUT, role: "curator", name: "Куратор B537" },
			{ orgId: ORG_PAYOUT, id: DOCTOR_PAYOUT, role: "doctor", name: "Врач B537" },
		] as const;

		for (const member of staffSeedList) {
			const issued = await issueStaffSession({
				organizationId: member.orgId,
				user: { id: member.id, fullName: member.name, role: member.role },
			});
			staffTokens.set(member.id, issued.staffToken);
		}

		app = await createIdempotentTenantTestApp();
		await registerAuthRoutes(app);
		registerStaffCommissionAndAuthorityRoutes(app);
		registerUiPreferencesRoutes(app);
		await registerVisitDraftRoutes(app);
		await registerScheduleClipboardRoutes(app);
		await registerLoyaltyFamilyRoutes(app);
		app.post("/__b537/check-settings-guard", async (request, reply) => {
			const orgId = await requireSettingsMutationAccess(request, reply);
			if (!orgId) return reply;
			return { ok: true, orgId };
		});
		app.get("/__b537/check-payout-access", async (request, reply) => {
			const access = await requirePayoutAccess(request, reply);
			if (!access) return reply;
			return { ok: true, scope: access.scope, role: access.role };
		});
		app.post("/__b537/plans/:id/approve", async (request, reply) => {
			return handleApproveTreatmentPlan(request, reply, ORG_A, undefined, undefined, OWNER_A);
		});
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache();
		for (const id of [ORG_A, ORG_CLIP_SINGLE, ORG_PAYOUT, ORG_LOGIN, ORG_LOYALTY, ...createdDynamicOrgIds]) {
			invalidateRoleMatrixCache(id);
		}
		await app?.close();
		for (const dynOrgId of createdDynamicOrgIds) {
			await withTenantWriteCtx(dynOrgId, async (tx) => {
				await tx.delete(auditEvents).where(eq(auditEvents.organizationId, dynOrgId));
				await tx.delete(staffSessions).where(eq(staffSessions.organizationId, dynOrgId));
				await tx.delete(cashBoxes).where(eq(cashBoxes.organizationId, dynOrgId));
				await tx.delete(chairs).where(eq(chairs.organizationId, dynOrgId));
				await tx.delete(syncTombstones).where(eq(syncTombstones.organizationId, dynOrgId));
				await tx.delete(syncChangeLog).where(eq(syncChangeLog.organizationId, dynOrgId));
				await tx.delete(clinics).where(eq(clinics.organizationId, dynOrgId));
				await tx.delete(users).where(eq(users.organizationId, dynOrgId));
				await tx.delete(organizations).where(eq(organizations.id, dynOrgId));
			});
		}
		await purgeFixtureOrganizations([ORG_A, ORG_CLIP_SINGLE, ORG_PAYOUT, ORG_LOGIN, ORG_LOYALTY]);
		for (const [key, val] of Object.entries(savedEnv)) {
			if (val === undefined) delete process.env[key];
			else process.env[key] = val;
		}
		resetAuthSecretCacheForTests();
	});

	test("1. /setup/init aligns clinicMode with chairCount, uses neutral names, and creates main cashBox; /register uses neutral names", async () => {
		// Default setup/init -> one_chair + 1 neutral chair + main cashBox
		const defRes = await app.inject({
			method: "POST",
			url: "/api/auth/setup/init",
			headers: { "x-admin-setup-key": SETUP_KEY, "idempotency-key": generateUuidV7() },
			payload: {
				clinicName: "Клиника Дефолт B537",
				email: `b537-def-${Date.now()}@test.local`,
				password: "StrongPassword123!",
				ownerName: "Владелец Дефолт",
			},
		});
		assert.equal(defRes.statusCode, 201, defRes.body);
		const defOrgId = readStringField(defRes.body, "organizationId");
		assert.ok(defOrgId);
		createdDynamicOrgIds.push(defOrgId);

		await withTenantReadCtx(defOrgId, async (tx) => {
			const [org] = await tx.select().from(organizations).where(eq(organizations.id, defOrgId));
			const orgChairs = await tx.select().from(chairs).where(eq(chairs.organizationId, defOrgId));
			const boxes = await tx.select().from(cashBoxes).where(eq(cashBoxes.organizationId, defOrgId));
			assert.equal(org?.clinicMode, "one_chair");
			assert.equal(orgChairs.length, 1);
			assert.equal(orgChairs[0]?.name, "Кабинет 1");
			assert.equal(boxes.length, 1);
			assert.equal(boxes[0]?.type, "main");
			assert.equal(boxes[0]?.isMain, true);
		});

		// Orthogonal setup/init: solo_doctor + chairCount: 3 -> 3 neutral chairs + main cashBox
		const orthoRes = await app.inject({
			method: "POST",
			url: "/api/auth/setup/init",
			headers: { "x-admin-setup-key": SETUP_KEY, "idempotency-key": generateUuidV7() },
			payload: {
				clinicName: "Соло 3 Кресла B537",
				email: `b537-ortho-${Date.now()}@test.local`,
				password: "StrongPassword123!",
				clinicMode: "solo_doctor",
				chairCount: 3,
			},
		});
		assert.equal(orthoRes.statusCode, 201, orthoRes.body);
		const orthoOrgId = readStringField(orthoRes.body, "organizationId");
		assert.ok(orthoOrgId);
		createdDynamicOrgIds.push(orthoOrgId);

		await withTenantReadCtx(orthoOrgId, async (tx) => {
			const [org] = await tx.select().from(organizations).where(eq(organizations.id, orthoOrgId));
			const orgChairs = await tx.select().from(chairs).where(eq(chairs.organizationId, orthoOrgId));
			const boxes = await tx.select().from(cashBoxes).where(eq(cashBoxes.organizationId, orthoOrgId));
			assert.equal(org?.clinicMode, "solo_doctor");
			assert.equal(orgChairs.length, 3);
			assert.deepEqual(
				orgChairs.map((c) => c.name).sort(),
				["Кабинет 1", "Кабинет 2", "Кабинет 3"],
			);
			assert.equal(boxes.length, 1);
			assert.equal(boxes[0]?.type, "main");
		});

		// Invalid chairCount rejected with 400
		const badChairCount = await app.inject({
			method: "POST",
			url: "/api/auth/setup/init",
			headers: { "x-admin-setup-key": SETUP_KEY, "idempotency-key": generateUuidV7() },
			payload: {
				clinicName: "Плохая Клиника",
				email: `b537-bad-${Date.now()}@test.local`,
				password: "StrongPassword123!",
				chairCount: 0,
			},
		});
		assert.equal(badChairCount.statusCode, 400, badChairCount.body);

		// /register practiceType=clinic creates neutral chair names
		const regRes = await app.inject({
			method: "POST",
			url: "/api/auth/register",
			headers: { "idempotency-key": generateUuidV7() },
			payload: {
				clinicName: "Регистрация B537",
				ownerName: "Владелец Рег",
				email: `b537-reg-${Date.now()}@test.local`,
				password: "StrongPassword123!",
				practiceType: "clinic",
			},
		});
		assert.equal(regRes.statusCode, 201, regRes.body);
		const regOrgId = readStringField(regRes.body, "organizationId");
		assert.ok(regOrgId);
		createdDynamicOrgIds.push(regOrgId);

		await withTenantReadCtx(regOrgId, async (tx) => {
			const orgChairs = await tx.select().from(chairs).where(eq(chairs.organizationId, regOrgId));
			const names = orgChairs.map((c) => c.name).sort();
			assert.deepEqual(names, ["Кабинет 1", "Кабинет 2"]);
		});
	});

	test("2. handleUniversalLogin selects oldest active owner deterministically when 2 owners exist", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/auth/login",
			payload: { identifier: loginOrgCode, password: loginOrgPassword },
		});
		assert.equal(res.statusCode, 200, res.body);
		const parsed: unknown = JSON.parse(res.body);
		assert.ok(isRecord(parsed) && isRecord(parsed.user));
		assert.equal(parsed.user.id, OWNER_LOGIN_OLD);
		assert.equal(parsed.user.fullName, "Первый Владелец");
	});

	test("3. role-matrix is strictly owner-only; /authority checks DB flags + overrides; settings guard blocks unguarded admin-secret without staffToken", async () => {
		// Non-owners cannot edit role-matrix even for benign keys
		for (const uid of [ADMIN_A, SENIOR_ADMIN_A, DOCTOR_A]) {
			const res = await app.inject({
				method: "PUT",
				url: "/api/settings/role-matrix",
				headers: headersFor(clinicTokenA, uid, { "idempotency-key": generateUuidV7() }),
				payload: { matrix: { doctor: { "patients.read": "full" } } },
			});
			assert.equal(res.statusCode, 403, `Expected 403 for ${uid}, got ${res.statusCode}: ${res.body}`);
		}

		const adminDenied = await app.inject({
			method: "PUT",
			url: "/api/settings/role-matrix",
			headers: headersFor(clinicTokenA, ADMIN_A, { "idempotency-key": generateUuidV7() }),
			payload: { matrix: { doctor: { "patients.read": "full" } } },
		});
		assert.equal(adminDenied.statusCode, 403, adminDenied.body);
		assert.equal(readStringField(adminDenied.body, "error"), "PermissionEscalationForbidden");

		// Admin secret without staffToken is blocked with 401 on role-matrix AND direct requireSettingsMutationAccess (even with unguarded flag)
		const secretNoStaffMatrix = await app.inject({
			method: "PUT",
			url: "/api/settings/role-matrix",
			headers: {
				"content-type": "application/json",
				"idempotency-key": generateUuidV7(),
				"x-dente-admin-secret": SETTINGS_ADMIN_SECRET,
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
			},
			payload: { matrix: { doctor: { "patients.read": "full" } } },
		});
		assert.equal(secretNoStaffMatrix.statusCode, 401, secretNoStaffMatrix.body);

		process.env.DENTE_SETTINGS_ALLOW_UNGUARDED_MUTATIONS = "1";
		try {
			const directGuardNoStaff = await app.inject({
				method: "POST",
				url: "/__b537/check-settings-guard",
				headers: {
					"content-type": "application/json",
					"idempotency-key": generateUuidV7(),
					"x-dente-admin-secret": SETTINGS_ADMIN_SECRET,
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
				},
				payload: {},
			});
			assert.equal(directGuardNoStaff.statusCode, 401, directGuardNoStaff.body);
			assert.equal(readStringField(directGuardNoStaff.body, "error"), "StaffAuthRequired");
		} finally {
			delete process.env.DENTE_SETTINGS_ALLOW_UNGUARDED_MUTATIONS;
		}

		// Owner succeeds
		const ownerOk = await app.inject({
			method: "PUT",
			url: "/api/settings/role-matrix",
			headers: headersFor(clinicTokenA, OWNER_A, { "idempotency-key": generateUuidV7() }),
			payload: { matrix: { doctor: { "patients.read": "full" } } },
		});
		assert.equal(ownerOk.statusCode, 200, ownerOk.body);

		// /authority: admin without canManageMoney/canSignMedicalRecords/canManageImports cannot grant them
		for (const payload of [
			{ canManageMoney: true },
			{ canSignMedicalRecords: true },
			{ canManageImports: true },
		]) {
			const res = await app.inject({
				method: "PUT",
				url: `/api/settings/staff/${TARGET_STAFF_A}/authority`,
				headers: headersFor(clinicTokenA, ADMIN_A, { "idempotency-key": generateUuidV7() }),
				payload,
			});
			assert.equal(res.statusCode, 403, `Expected 403 for admin granting ${JSON.stringify(payload)}: ${res.body}`);
		}

		// /authority: admin WITH canManageMoney=true in DB, but revoked finance.write in roleMatrixOverrides -> 403
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.update(users)
				.set({ canManageMoney: true })
				.where(and(eq(users.id, ADMIN_A), eq(users.organizationId, ORG_A)));
			await tx
				.update(organizations)
				.set({
					workspaceFeatureFlags: {
						roleMatrixOverrides: {
							admin: { "finance.write": false, "finance.cashier_operations": "none", "finance.refunds": "none", "finance.tariffs_manage": "none" },
						},
					},
				})
				.where(eq(organizations.id, ORG_A));
		});
		invalidateRoleMatrixCache(ORG_A);

		const revokedGrant = await app.inject({
			method: "PUT",
			url: `/api/settings/staff/${TARGET_STAFF_A}/authority`,
			headers: headersFor(clinicTokenA, ADMIN_A, { "idempotency-key": generateUuidV7() }),
			payload: { canManageMoney: true },
		});
		assert.equal(revokedGrant.statusCode, 403, revokedGrant.body);

		// Restore finance.write -> admin with canManageMoney=true can now grant canManageMoney=true
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.update(organizations)
				.set({ workspaceFeatureFlags: {} })
				.where(eq(organizations.id, ORG_A));
		});
		invalidateRoleMatrixCache(ORG_A);

		const allowedGrant = await app.inject({
			method: "PUT",
			url: `/api/settings/staff/${TARGET_STAFF_A}/authority`,
			headers: headersFor(clinicTokenA, ADMIN_A, { "idempotency-key": generateUuidV7() }),
			payload: { canManageMoney: true },
		});
		assert.equal(allowedGrant.statusCode, 200, allowedGrant.body);
	});

	test("4. PUT /api/settings/preferences lets doctor/assistant/registrar save personal prefs without affecting owner", async () => {
		const bareClinicPrefs = await app.inject({
			method: "PUT",
			url: "/api/settings/preferences",
			headers: {
				"content-type": "application/json",
				"idempotency-key": generateUuidV7(),
				"x-dente-admin-secret": SETTINGS_ADMIN_SECRET,
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
			},
			payload: { scheduleDateFilter: "2027-01-09", savedAt: "2027-01-09T10:00:00.000Z" },
		});
		assert.equal(bareClinicPrefs.statusCode, 401, bareClinicPrefs.body);

		const ownerSave = await app.inject({
			method: "PUT",
			url: "/api/settings/preferences",
			headers: headersFor(clinicTokenA, OWNER_A, { "idempotency-key": generateUuidV7() }),
			payload: { scheduleDateFilter: "2027-01-10", savedAt: "2027-01-10T10:00:00.000Z" },
		});
		assert.equal(ownerSave.statusCode, 200, ownerSave.body);

		for (const uid of [DOCTOR_A, ASSISTANT_A, REGISTRAR_A]) {
			const res = await app.inject({
				method: "PUT",
				url: "/api/settings/preferences",
				headers: headersFor(clinicTokenA, uid, { "idempotency-key": generateUuidV7() }),
				payload: { scheduleDateFilter: `2027-02-0${(uid.charCodeAt(uid.length - 1) % 9) + 1}`, savedAt: "2027-01-10T11:00:00.000Z" },
			});
			assert.equal(res.statusCode, 200, `Staff ${uid} must be able to save own UI prefs: ${res.body}`);
		}

		// Owner's prefs stay intact
		const [ownerRow] = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select({ uiPreferences: users.uiPreferences }).from(users).where(eq(users.id, OWNER_A)),
		);
		assert.ok(isRecord(ownerRow?.uiPreferences));
		assert.equal(ownerRow.uiPreferences.scheduleDateFilter, "2027-01-10");
	});

	test("5. ToolDispatcher enforces HARD_LOCK on appointment cancel even in autonomous mode; Undo tracks chairId & assistantUserId", async () => {
		const dispatcher = new ToolDispatcher(
			{
				organizationId: ORG_A,
				doctorId: DOCTOR_A,
				userId: DOCTOR_A,
				userRole: "doctor",
				runtimeMode: "web_browser",
			},
			false,
			undefined,
			"autonomous",
		);

		const cancelRes = await dispatcher.dispatchToolCall({
			id: "call-cancel-auto",
			type: "function",
			function: {
				name: "update_appointment_status_or_reschedule",
				arguments: JSON.stringify({
					appointmentId: APPT_IN_TREATMENT,
					status: " CANCELLED ",
					confirmed: true,
				}),
			},
		});
		assert.equal(cancelRes.isConfirmationRequired, true, "Appointment cancel MUST require confirmation even under autonomous");
		assert.ok(isRecord(cancelRes.result));
		assert.equal(cancelRes.result.code, "CONFIRMATION_REQUIRED");
		assert.ok(isRecord(cancelRes.parsedArgs));
		assert.equal("confirmed" in cancelRes.parsedArgs, false, "LLM self-confirmation must be stripped");

		// Undo ledger snapshot includes chairId and assistantUserId; manual chairId change blocks undo
		const divergedBatchId = generateUuidV7();
		const cleanBatchId = generateUuidV7();

		await withTenantWriteCtx(ORG_A, async (tx) => {
			const [divRow] = await tx.select().from(appointments).where(eq(appointments.id, APPT_UNDO_DIVERGED));
			assert.ok(divRow);
			const beforeDiv = projectAppointmentSnapshot(divRow);
			assert.equal(beforeDiv.chairId, CHAIR_A1);
			assert.equal(beforeDiv.assistantUserId, null);

			const [afterAiDiv] = await tx
				.update(appointments)
				.set({ reason: "Обновлено ИИ" })
				.where(eq(appointments.id, APPT_UNDO_DIVERGED))
				.returning();
			assert.ok(afterAiDiv);

			await recordAiActionUndoEntry(tx, {
				organizationId: ORG_A,
				undoBatchId: divergedBatchId,
				doctorId: DOCTOR_A,
				toolName: "update_appointment_status_or_reschedule",
				actionSummaryRu: "Правка причины",
				entityType: "appointments",
				entityId: APPT_UNDO_DIVERGED,
				operationKind: "update",
				beforeSnapshot: beforeDiv,
				afterSnapshot: projectAppointmentSnapshot(afterAiDiv),
			});

			// Doctor manually moves appointment to CHAIR_A2
			await tx
				.update(appointments)
				.set({ chairId: CHAIR_A2 })
				.where(eq(appointments.id, APPT_UNDO_DIVERGED));
		});

		await assert.rejects(
			() => withTenantWriteCtx(ORG_A, (tx) => executeBatchUndo(tx, ORG_A, DOCTOR_A, divergedBatchId, "batch_strict")),
			(err: unknown) => err instanceof UndoConflictError && err.code === "UndoStateDiverged",
		);

		const safeDiv = await withTenantWriteCtx(ORG_A, (tx) =>
			executeBatchUndo(tx, ORG_A, DOCTOR_A, divergedBatchId, "batch_safe"),
		);
		assert.equal(safeDiv.items[0]?.status, "skipped_manual_override");
		const [stillChair2] = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select({ chairId: appointments.chairId }).from(appointments).where(eq(appointments.id, APPT_UNDO_DIVERGED)),
		);
		assert.equal(stillChair2?.chairId, CHAIR_A2);

		// Clean undo restores chairId & assistantUserId
		await withTenantWriteCtx(ORG_A, async (tx) => {
			const [cleanRow] = await tx.select().from(appointments).where(eq(appointments.id, APPT_UNDO_CLEAN));
			assert.ok(cleanRow);
			const beforeClean = projectAppointmentSnapshot(cleanRow);
			const [afterAiClean] = await tx
				.update(appointments)
				.set({ chairId: CHAIR_A2, assistantUserId: ASSISTANT_A })
				.where(eq(appointments.id, APPT_UNDO_CLEAN))
				.returning();
			assert.ok(afterAiClean);
			await recordAiActionUndoEntry(tx, {
				organizationId: ORG_A,
				undoBatchId: cleanBatchId,
				doctorId: DOCTOR_A,
				toolName: "update_appointment_status_or_reschedule",
				actionSummaryRu: "Перенос кресла",
				entityType: "appointments",
				entityId: APPT_UNDO_CLEAN,
				operationKind: "update",
				beforeSnapshot: beforeClean,
				afterSnapshot: projectAppointmentSnapshot(afterAiClean),
			});
		});
		const cleanUndo = await withTenantWriteCtx(ORG_A, (tx) =>
			executeBatchUndo(tx, ORG_A, DOCTOR_A, cleanBatchId, "batch_strict"),
		);
		assert.equal(cleanUndo.revertedCount, 1);
		const [restoredClean] = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select({ chairId: appointments.chairId, assistantUserId: appointments.assistantUserId }).from(appointments).where(eq(appointments.id, APPT_UNDO_CLEAN)),
		);
		assert.equal(restoredClean?.chairId, CHAIR_A1);
		assert.equal(restoredClean?.assistantUserId, null);

		const ledgerRows = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select({ id: aiActionUndoLedger.id }).from(aiActionUndoLedger).where(eq(aiActionUndoLedger.organizationId, ORG_A)),
		);
		assert.equal(ledgerRows.length, 2);
	});

	test("6. visitDraftCompleteHandler rejects no-active-visit with 404 and preserves cancelled/no_show appointment statuses", async () => {
		const noVisitRes = await app.inject({
			method: "POST",
			url: `/api/visits/${noActiveVisitId}/complete`,
			headers: headersFor(clinicTokenA, DOCTOR_A, { "idempotency-key": generateUuidV7() }),
			payload: {},
		});
		assert.equal(noVisitRes.statusCode, 404, noVisitRes.body);
		assert.equal(readStringField(noVisitRes.body, "reason"), "no_active_visit");

		for (const visitId of [VISIT_SIGNED_CANCELLED, VISIT_SIGNED_NOSHOW, VISIT_SIGNED_ACTIVE]) {
			const res = await app.inject({
				method: "POST",
				url: `/api/visits/${visitId}/complete`,
				headers: headersFor(clinicTokenA, DOCTOR_A, { "idempotency-key": generateUuidV7() }),
				payload: {},
			});
			assert.equal(res.statusCode, 200, res.body);
		}

		const [cRow, nsRow, activeRow] = await withTenantReadCtx(ORG_A, async (tx) => [
			(await tx.select({ status: appointments.status }).from(appointments).where(eq(appointments.id, APPT_CANCELLED)))[0],
			(await tx.select({ status: appointments.status }).from(appointments).where(eq(appointments.id, APPT_NO_SHOW)))[0],
			(await tx.select({ status: appointments.status }).from(appointments).where(eq(appointments.id, APPT_IN_TREATMENT)))[0],
		]);
		assert.equal(cRow?.status, "cancelled");
		assert.equal(nsRow?.status, "no_show");
		assert.equal(activeRow?.status, "completed");
	});

	test("7. scheduleClipboardRoutes rejects default-chair (400), inactive chair (409), multi-chair omit (409), and auto-selects sole active chair (201)", async () => {
		const copyMulti = await app.inject({
			method: "POST",
			url: "/api/schedule/clipboard-items",
			headers: headersFor(clinicTokenA, DOCTOR_A, { "idempotency-key": generateUuidV7() }),
			payload: { appointmentId: APPT_CLIP_SRC },
		});
		assert.equal(copyMulti.statusCode, 201, copyMulti.body);
		const clipMultiId = readStringField(copyMulti.body, "id");
		assert.ok(clipMultiId);

		const defaultChairRes = await app.inject({
			method: "POST",
			url: `/api/schedule/clipboard-items/${clipMultiId}/paste`,
			headers: headersFor(clinicTokenA, DOCTOR_A, { "idempotency-key": generateUuidV7() }),
			payload: { startsAt: "2027-02-10T10:00:00.000Z", chairId: "default-chair" },
		});
		assert.equal(defaultChairRes.statusCode, 400, defaultChairRes.body);

		const inactiveChairRes = await app.inject({
			method: "POST",
			url: `/api/schedule/clipboard-items/${clipMultiId}/paste`,
			headers: headersFor(clinicTokenA, DOCTOR_A, { "idempotency-key": generateUuidV7() }),
			payload: { startsAt: "2027-02-10T10:00:00.000Z", chairId: CHAIR_A_INACTIVE },
		});
		assert.equal(inactiveChairRes.statusCode, 409, inactiveChairRes.body);
		assert.equal(readStringField(inactiveChairRes.body, "code"), "ClipboardChairUnavailable");

		const ambiguousChairRes = await app.inject({
			method: "POST",
			url: `/api/schedule/clipboard-items/${clipMultiId}/paste`,
			headers: headersFor(clinicTokenA, DOCTOR_A, { "idempotency-key": generateUuidV7() }),
			payload: { startsAt: "2027-02-10T10:00:00.000Z" },
		});
		assert.equal(ambiguousChairRes.statusCode, 409, ambiguousChairRes.body);
		assert.equal(readStringField(ambiguousChairRes.body, "code"), "ChairSelectionRequired");

		// Single active chair clinic auto-selects the sole active chair cleanly
		const copySingle = await app.inject({
			method: "POST",
			url: "/api/schedule/clipboard-items",
			headers: headersFor(clinicTokenSingle, DOCTOR_SINGLE, { "idempotency-key": generateUuidV7() }),
			payload: { appointmentId: APPT_CLIP_SINGLE_SRC },
		});
		assert.equal(copySingle.statusCode, 201, copySingle.body);
		const clipSingleId = readStringField(copySingle.body, "id");
		assert.ok(clipSingleId);

		const pasteSingle = await app.inject({
			method: "POST",
			url: `/api/schedule/clipboard-items/${clipSingleId}/paste`,
			headers: headersFor(clinicTokenSingle, DOCTOR_SINGLE, { "idempotency-key": generateUuidV7() }),
			payload: { startsAt: "2027-02-11T10:00:00.000Z" },
		});
		assert.equal(pasteSingle.statusCode, 201, pasteSingle.body);

		const createdSingleAppts = await withTenantReadCtx(ORG_CLIP_SINGLE, (tx) =>
			tx.select().from(appointments).where(eq(appointments.organizationId, ORG_CLIP_SINGLE)),
		);
		const pasted = createdSingleAppts.find((a) => a.id !== APPT_CLIP_SINGLE_SRC);
		assert.equal(pasted?.chairId, CHAIR_SINGLE_ACTIVE);
	});

	test("8. handleApproveTreatmentPlan preserves null/existing tier instead of forcing optimum and omits raw ₽ in audit reason", async () => {
		const resNull = await app.inject({
			method: "POST",
			url: `/__b537/plans/${PLAN_NULL_TIER}/approve`,
			headers: headersFor(clinicTokenA, OWNER_A, { "idempotency-key": generateUuidV7() }),
			payload: {},
		});
		assert.equal(resNull.statusCode, 200, resNull.body);

		const resEco = await app.inject({
			method: "POST",
			url: `/__b537/plans/${PLAN_ECONOMY_TIER}/approve`,
			headers: headersFor(clinicTokenA, OWNER_A, { "idempotency-key": generateUuidV7() }),
			payload: {},
		});
		assert.equal(resEco.statusCode, 200, resEco.body);

		const resPrem = await app.inject({
			method: "POST",
			url: `/__b537/plans/${PLAN_EXPLICIT_PREMIUM}/approve`,
			headers: headersFor(clinicTokenA, OWNER_A, { "idempotency-key": generateUuidV7() }),
			payload: { selectedTier: "premium" },
		});
		assert.equal(resPrem.statusCode, 200, resPrem.body);

		const [pNull, pEco, pPrem, audits] = await withTenantReadCtx(ORG_A, async (tx) => [
			(await tx.select({ tier: treatmentPlans.alternativeTier }).from(treatmentPlans).where(eq(treatmentPlans.id, PLAN_NULL_TIER)))[0],
			(await tx.select({ tier: treatmentPlans.alternativeTier }).from(treatmentPlans).where(eq(treatmentPlans.id, PLAN_ECONOMY_TIER)))[0],
			(await tx.select({ tier: treatmentPlans.alternativeTier }).from(treatmentPlans).where(eq(treatmentPlans.id, PLAN_EXPLICIT_PREMIUM)))[0],
			await tx
				.select({ reason: auditEvents.reason })
				.from(auditEvents)
				.where(and(eq(auditEvents.organizationId, ORG_A), eq(auditEvents.action, "TREATMENT_PLAN_APPROVED"))),
		]);

		assert.equal(pNull?.tier, null, "Must NOT substitute 'optimum' when no tier provided");
		assert.equal(pEco?.tier, "economy", "Must preserve existing tier when omitted");
		assert.equal(pPrem?.tier, "premium", "Must apply explicit selectedTier");
		assert.ok(audits.length >= 3);
		for (const audit of audits) {
			assert.equal(audit.reason?.includes("₽") ?? false, false, `Audit reason must not contain raw ₽: ${audit.reason}`);
		}
	});

	test("9. requirePayoutAccess honors DB roleMatrixOverrides (revoke accountant/doctor, grant curator)", async () => {
		// Step 1: revoke only payroll.read for accountant -> narrows scope from "all" to "own"
		await withTenantWriteCtx(ORG_PAYOUT, async (tx) => {
			await tx
				.update(organizations)
				.set({
					workspaceFeatureFlags: {
						roleMatrixOverrides: {
							accountant: { "payroll.read": false, "payroll.view_all_staff": "none" },
							doctor: { "payroll.read.own": false, "payroll.view_own": "none" },
							curator: { "payroll.read": true },
						},
					},
				})
				.where(eq(organizations.id, ORG_PAYOUT));
		});
		invalidateRoleMatrixCache(ORG_PAYOUT);

		const accNarrowed = await app.inject({
			method: "GET",
			url: "/__b537/check-payout-access",
			headers: headersFor(clinicTokenPayout, ACCOUNTANT_PAYOUT),
		});
		assert.equal(accNarrowed.statusCode, 200, accNarrowed.body);
		assert.equal(readStringField(accNarrowed.body, "scope"), "own");

		// Step 2: revoke payroll.read.own too -> 403 PermissionDenied
		await withTenantWriteCtx(ORG_PAYOUT, async (tx) => {
			await tx
				.update(organizations)
				.set({
					workspaceFeatureFlags: {
						roleMatrixOverrides: {
							accountant: {
								"payroll.read": false,
								"payroll.view_all_staff": "none",
								"payroll.read.own": false,
								"payroll.view_own": "none",
							},
							doctor: { "payroll.read.own": false, "payroll.view_own": "none" },
							curator: { "payroll.read": true },
						},
					},
				})
				.where(eq(organizations.id, ORG_PAYOUT));
		});
		invalidateRoleMatrixCache(ORG_PAYOUT);

		const accRes = await app.inject({
			method: "GET",
			url: "/__b537/check-payout-access",
			headers: headersFor(clinicTokenPayout, ACCOUNTANT_PAYOUT),
		});
		assert.equal(accRes.statusCode, 403, accRes.body);

		const docRes = await app.inject({
			method: "GET",
			url: "/__b537/check-payout-access",
			headers: headersFor(clinicTokenPayout, DOCTOR_PAYOUT),
		});
		assert.equal(docRes.statusCode, 403, docRes.body);

		const curRes = await app.inject({
			method: "GET",
			url: "/__b537/check-payout-access",
			headers: headersFor(clinicTokenPayout, CURATOR_PAYOUT),
		});
		assert.equal(curRes.statusCode, 200, curRes.body);
		assert.equal(readStringField(curRes.body, "scope"), "all");
	});

	test("10. bonusRedemptionFamily & loyaltyFamilyRoutes decouple isPrimaryPayer from canSpendFamilyWallet and enforce explicit deny", async () => {
		// Service layer: isPrimaryPayer=true, canSpendFamilyWallet=false outside family -> 403
		const payerOnlyService = await executeFamilyBonusRedeem({
			orgId: ORG_LOYALTY,
			sponsorPatientId: PAT_SPONSOR_OUT,
			targetPatientId: PAT_TARGET_OUT_PAYER_ONLY,
			pointsToRedeem: 50,
			description: "Попытка списания только плательщиком",
		});
		assert.ok("invalidInvoice" in payerOnlyService && payerOnlyService.code === 403);

		// Service layer: bidirectional conflict (allow + deny) -> fail-closed 403
		const conflictService = await executeFamilyBonusRedeem({
			orgId: ORG_LOYALTY,
			sponsorPatientId: PAT_SPONSOR_OUT,
			targetPatientId: PAT_TARGET_OUT_CONFLICT,
			pointsToRedeem: 50,
			description: "Конфликт встречных записей",
		});
		assert.ok("invalidInvoice" in conflictService && conflictService.code === 403);

		// Service layer: SAME familyGroupId with explicit canSpendFamilyWallet=false + isPrimaryPayer=true -> 403
		const famDeniedService = await executeFamilyBonusRedeem({
			orgId: ORG_LOYALTY,
			sponsorPatientId: PAT_FAM_HEAD,
			targetPatientId: PAT_FAM_DENIED,
			pointsToRedeem: 50,
			description: "Запрет внутри семьи",
		});
		assert.ok("invalidInvoice" in famDeniedService && famDeniedService.code === 403);

		// Service layer: explicit canSpendFamilyWallet=true, isPrimaryPayer=false -> success
		const allowedService = await executeFamilyBonusRedeem({
			orgId: ORG_LOYALTY,
			sponsorPatientId: PAT_SPONSOR_OUT,
			targetPatientId: PAT_TARGET_OUT_ALLOWED,
			pointsToRedeem: 50,
			description: "Разрешено кошельком",
		});
		assert.ok("success" in allowedService && allowedService.redeemedPoints === 50);

		// HTTP layer: POST /api/loyalty/family/debit checks same rules
		const debitPayerOnly = await app.inject({
			method: "POST",
			url: "/api/loyalty/family/debit",
			headers: headersFor(clinicTokenA, OWNER_A, { "idempotency-key": generateUuidV7() }),
			payload: {
				sponsorPatientId: PAT_SPONSOR_OUT,
				targetPatientId: PAT_TARGET_OUT_PAYER_ONLY,
				pointsToDebit: 10,
				description: "HTTP payer only",
			},
		});
		// Note: cross-tenant check with ORG_A token must return 404 (BOLA isolation)
		assert.equal(debitPayerOnly.statusCode, 404, debitPayerOnly.body);

		// Same-org HTTP checks
		const loyaltyOwnerId = fixtureUuid(NS, 90);
		await withFixtureTenant(ORG_LOYALTY, async (tx) => {
			await tx.insert(users).values({
				id: loyaltyOwnerId,
				organizationId: ORG_LOYALTY,
				fullName: "Владелец Бонусов",
				role: "owner",
				isActive: true,
			});
		});
		const loyaltyOwnerIssued = await issueStaffSession({
			organizationId: ORG_LOYALTY,
			user: { id: loyaltyOwnerId, fullName: "Владелец Бонусов", role: "owner" },
		});
		staffTokens.set(loyaltyOwnerId, loyaltyOwnerIssued.staffToken);

		const httpPayerDenied = await app.inject({
			method: "POST",
			url: "/api/loyalty/family/debit",
			headers: headersFor(clinicTokenLoyalty, loyaltyOwnerId, { "idempotency-key": generateUuidV7() }),
			payload: {
				sponsorPatientId: PAT_SPONSOR_OUT,
				targetPatientId: PAT_TARGET_OUT_PAYER_ONLY,
				pointsToDebit: 10,
				description: "HTTP payer only same org",
			},
		});
		assert.equal(httpPayerDenied.statusCode, 403, httpPayerDenied.body);
		assert.equal(readStringField(httpPayerDenied.body, "code"), "UNAUTHORIZED_FAMILY_SPEND");

		const httpFamDenied = await app.inject({
			method: "POST",
			url: "/api/loyalty/family/debit",
			headers: headersFor(clinicTokenLoyalty, loyaltyOwnerId, { "idempotency-key": generateUuidV7() }),
			payload: {
				sponsorPatientId: PAT_FAM_HEAD,
				targetPatientId: PAT_FAM_DENIED,
				pointsToDebit: 10,
				description: "HTTP same family explicit deny",
			},
		});
		assert.equal(httpFamDenied.statusCode, 403, httpFamDenied.body);
		assert.equal(readStringField(httpFamDenied.body, "code"), "UNAUTHORIZED_FAMILY_SPEND");

		const httpAllowed = await app.inject({
			method: "POST",
			url: "/api/loyalty/family/debit",
			headers: headersFor(clinicTokenLoyalty, loyaltyOwnerId, { "idempotency-key": generateUuidV7() }),
			payload: {
				sponsorPatientId: PAT_SPONSOR_OUT,
				targetPatientId: PAT_TARGET_OUT_ALLOWED,
				pointsToDebit: 25,
				description: "HTTP wallet allowed",
			},
		});
		assert.equal(httpAllowed.statusCode, 200, httpAllowed.body);

		// GET /api/loyalty/family/:patientId reflects explicit deny in canSpendSharedPool
		const famGet = await app.inject({
			method: "GET",
			url: `/api/loyalty/family/${PAT_FAM_HEAD}`,
			headers: headersFor(clinicTokenLoyalty, loyaltyOwnerId),
		});
		assert.equal(famGet.statusCode, 200, famGet.body);
		const parsedFam: unknown = JSON.parse(famGet.body);
		assert.ok(isRecord(parsedFam) && Array.isArray(parsedFam.members));
		const members = parsedFam.members.filter(isRecord);
		const headMem = members.find((m) => m.patientId === PAT_FAM_HEAD);
		const deniedMem = members.find((m) => m.patientId === PAT_FAM_DENIED);
		const okMem = members.find((m) => m.patientId === PAT_FAM_OK);
		assert.equal(headMem?.canSpendSharedPool, true);
		assert.equal(deniedMem?.canSpendSharedPool, false);
		assert.equal(okMem?.canSpendSharedPool, true);
	});

	test("11. updatePatientInDb familyGroupId link decouples wallet from payer, keeps medical record private, and preserves existing explicit deny", async () => {
		const newMemberId = fixtureUuid(NS, 95);
		const deniedMemberId = fixtureUuid(NS, 96);
		await withFixtureTenant(ORG_LOYALTY, async (tx) => {
			await tx.insert(patients).values([
				{ id: newMemberId, organizationId: ORG_LOYALTY, fullName: "Новый Член Семьи", phone: "+79005371095" },
				{ id: deniedMemberId, organizationId: ORG_LOYALTY, fullName: "Существующий Запрет", phone: "+79005371096" },
			]);
			await tx.insert(patientRelationships).values({
				organizationId: ORG_LOYALTY,
				patientId: PAT_FAM_HEAD,
				relatedPatientId: deniedMemberId,
				relationshipType: "spouse",
				canSpendFamilyWallet: false,
				isPrimaryPayer: false,
				canViewMedicalRecord: false,
				canViewRecords: false,
			});
		});

		await updatePatientInDb(ORG_LOYALTY, newMemberId, { familyGroupId: FAM_GROUP_LOYALTY });
		await updatePatientInDb(ORG_LOYALTY, deniedMemberId, { familyGroupId: FAM_GROUP_LOYALTY });

		const [newRel, keptDeniedRel] = await withTenantReadCtx(ORG_LOYALTY, async (tx) => [
			(
				await tx
					.select()
					.from(patientRelationships)
					.where(
						and(
							eq(patientRelationships.organizationId, ORG_LOYALTY),
							eq(patientRelationships.patientId, PAT_FAM_HEAD),
							eq(patientRelationships.relatedPatientId, newMemberId),
						),
					)
			)[0],
			(
				await tx
					.select()
					.from(patientRelationships)
					.where(
						and(
							eq(patientRelationships.organizationId, ORG_LOYALTY),
							eq(patientRelationships.patientId, PAT_FAM_HEAD),
							eq(patientRelationships.relatedPatientId, deniedMemberId),
						),
					)
			)[0],
		]);

		assert.ok(newRel);
		assert.equal(newRel.canSpendFamilyWallet, true);
		assert.equal(newRel.isPrimaryPayer, false, "familyGroupId link must NOT grant isPrimaryPayer");
		assert.equal(newRel.canViewMedicalRecord, false, "familyGroupId link must NOT expose medical record (152-FZ)");
		assert.equal(newRel.canViewRecords, false, "familyGroupId link must NOT expose records (152-FZ)");

		assert.ok(keptDeniedRel);
		assert.equal(keptDeniedRel.canSpendFamilyWallet, false, "familyGroupId update must NOT overwrite explicit deny");
		assert.equal(keptDeniedRel.isPrimaryPayer, false, "familyGroupId update must NOT flip isPrimaryPayer");
		assert.equal(keptDeniedRel.canViewMedicalRecord, false);
	});
});
