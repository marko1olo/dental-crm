/**
 * batch534FamilyPayerAlertsPortalOps6G.test.ts — Real PG18 + FORCE RLS 6G suite for Batch534 (Audit37-RO):
 * 1. Family `isPrimaryPayer` vs `canSpendFamilyWallet` decoupling (patientRelationships + familyGroupWriteRoutes)
 *    + removing head of family never promotes a minor (only adult or null).
 * 2. proactiveAlertsRepository `persist*` writes explicit `targetRoles` (solo_doctor -> ["doctor"]),
 *    protects 323-FZ Art. 13 `emr_savior` diary drafts from non-clinicians (including legacy rows without targetRoles),
 *    grants `manager` all `patient_reply_*` domains, grants `solo_doctor` `weekly_retention`,
 *    formats retention revenue via `formatKopecksToRub`, removes `крафт-пакеты` and hardcoded `WhatsApp`.
 * 3. `portalProfileMedicalRecords` strips raw ICD-10/UUID/service codes and uses strict allowlists
 *    for `generatedDocuments`, `patientInvoices`, and `treatmentPlans` (no `storagePath`, `taxXmlSourceSnapshot`, `issuedSnapshotSha256`).
 * 4. `portalFamilyRoutes` defaults `canViewRecords: false` and `portalProfileQueries` hides
 *    `phone`, `birthDate`, `cardNumber` without direct-edge `isLegalRepresentative`/`canViewRecords`/`canViewMedicalRecord`.
 * 5. `portalAppointmentsRoutes` reschedule without `endsAt` preserves original appointment duration (e.g. 120 min)
 *    and catches overlaps in minutes 60..90.
 * 6. `opsQueuesRoutes` `fiscalReceiptQueue` locks row `FOR UPDATE`, returns 409 on `printed` / `printing`,
 *    permits retry on `failed` / `hardware_offline`, and enforces cross-tenant 404.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { generateUuidV7 } from "@dental/shared";
import {
	appointments,
	auditEvents,
	chairs,
	clinics,
	familyGroups,
	fiscalReceiptQueue,
	generatedDocuments,
	labOrders,
	organizations,
	patientInvoices,
	patientRelationships,
	patients,
	proactiveClinicalAlerts,
	treatmentPlans,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import {
	ensureFamilyMemberSpendAuthorization,
	registerFamilyGroupWriteRoutes,
} from "../../routes/family/familyGroupWriteRoutes.js";
import { registerPatientRelationshipsRoutes } from "../../routes/patientRelationships.js";
import { registerPortalAppointmentsRoutes } from "../../routes/portal/portalAppointmentsRoutes.js";
import { registerPortalFamilyRoutes } from "../../routes/portal/portalFamilyRoutes.js";
import { fetchPatientMedicalRecords } from "../../routes/portal/profile/portalProfileMedicalRecords.js";
import { fetchPatientFamilyData } from "../../routes/portal/profile/portalProfileQueries.js";
import { registerSystemRoutes } from "../../routes/system.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	isAlertRowVisibleToPolicy,
	listProactiveClinicalAlerts,
	persistEmrAlerts,
	persistRetentionSummaries,
	persistSanpinDigests,
	persistZtlAlerts,
	ROLE_ALLOWED_ALERT_DOMAINS,
	resolveAlertVisibilityPolicy,
	SOLO_ALLOWED_ALERT_DOMAINS,
} from "../../services/daemons/proactiveAlertsRepository.js";
import { evaluateKraftPackShelfLife } from "../../services/daemons/sanpinDaemon/sanpinCycleRunner.js";
import { PACKAGING_TYPE_RU_MAP } from "../../services/daemons/sanpinDaemon/types.js";
import { runZtlLookAheadScan } from "../../services/daemons/ztlLookAheadDaemon.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch534Audit37_${Date.now()}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const ORG_SOLO = fixtureUuid(NS, 3);

const CLINIC_A = fixtureUuid(NS, 10);
const CLINIC_SOLO = fixtureUuid(NS, 11);
const CHAIR_A = fixtureUuid(NS, 12);

const STAFF_OWNER_A = fixtureUuid(NS, 20);
const STAFF_SYSADMIN_A = fixtureUuid(NS, 21);
const STAFF_SYSADMIN_B = fixtureUuid(NS, 22);
const DOCTOR_A = fixtureUuid(NS, 23);

const PAT_HEAD_MINOR_FAM = fixtureUuid(NS, 30);
const PAT_MINOR_ONLY = fixtureUuid(NS, 31);
const PAT_HEAD_MIXED_FAM = fixtureUuid(NS, 32);
const PAT_MINOR_FIRST = fixtureUuid(NS, 33);
const PAT_ADULT_SPOUSE = fixtureUuid(NS, 34);
const PAT_PORTAL_OWNER = fixtureUuid(NS, 35);
const PAT_REL_NO_RIGHTS = fixtureUuid(NS, 36);
const PAT_REL_WITH_RIGHTS = fixtureUuid(NS, 37);
const PAT_CONFLICT = fixtureUuid(NS, 38);
const PAT_APPT_120 = fixtureUuid(NS, 39);
const PAT_CHILD_DIRECT = fixtureUuid(NS, 40);
const PAT_PARENT_DIRECT = fixtureUuid(NS, 41);
const PAT_FAM_BULK_1 = fixtureUuid(NS, 42);
const PAT_FAM_BULK_2 = fixtureUuid(NS, 43);

const FAM_MINOR_ONLY = fixtureUuid(NS, 50);
const FAM_MIXED = fixtureUuid(NS, 51);
const FAM_BULK = fixtureUuid(NS, 52);

const VISIT_A = fixtureUuid(NS, 60);
const DIARY_A = fixtureUuid(NS, 61);
const PLAN_A = fixtureUuid(NS, 62);
const INVOICE_A = fixtureUuid(NS, 63);
const DOC_TAX_A = fixtureUuid(NS, 64);
const DOC_RX_A = fixtureUuid(NS, 65);

const APPT_120_ID = fixtureUuid(NS, 70);
const APPT_BLOCKER_ID = fixtureUuid(NS, 71);
const APPT_ZTL_ID = fixtureUuid(NS, 72);
const LAB_ORDER_ZTL_ID = fixtureUuid(NS, 73);

const RECEIPT_PRINTED = fixtureUuid(NS, 80);
const RECEIPT_PRINTING = fixtureUuid(NS, 81);
const RECEIPT_FAILED = fixtureUuid(NS, 82);
const RECEIPT_OFFLINE = fixtureUuid(NS, 83);

const LEGACY_EMR_ALERT_ID = fixtureUuid(NS, 90);
const MANAGER_PAIN_ALERT_ID = fixtureUuid(NS, 91);
const MANAGER_COMPLAINT_ALERT_ID = fixtureUuid(NS, 92);

describe("Batch534 — Audit37-RO Family Payer, Proactive Alerts, Portal 152-FZ & Fiscal Double-Print Guard (6G PG18)", () => {
	let app: FastifyInstance;
	let staffHeadersA: Record<string, string> = {};
	let sysadminHeadersA: Record<string, string> = {};
	let sysadminHeadersB: Record<string, string> = {};
	let portalTokenOwner = "";
	let portalTokenAppt120 = "";

	before(async () => {
		process.env.DENTE_STRICT_TENANT_DB_TRAP = "1";
		process.env.AUTH_TOKEN_SECRET = "batch534-audit37-secret-".padEnd(48, "s");
		resetAuthSecretCacheForTests();
		const secret = authTokenSecret();

		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_SOLO]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_A,
					name: "Batch534 Multi Clinic",
					clinicMode: "small_clinic",
					clinicSchedule: {
						monday: { isWorking: true, startsAt: "08:00", endsAt: "21:00" },
						tuesday: { isWorking: true, startsAt: "08:00", endsAt: "21:00" },
						wednesday: { isWorking: true, startsAt: "08:00", endsAt: "21:00" },
						thursday: { isWorking: true, startsAt: "08:00", endsAt: "21:00" },
						friday: { isWorking: true, startsAt: "08:00", endsAt: "21:00" },
						saturday: { isWorking: true, startsAt: "08:00", endsAt: "21:00" },
						sunday: { isWorking: true, startsAt: "08:00", endsAt: "21:00" },
					},
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: {
						name: "Batch534 Multi Clinic",
						clinicMode: "small_clinic",
						clinicSchedule: {
							monday: { isWorking: true, startsAt: "08:00", endsAt: "21:00" },
							tuesday: { isWorking: true, startsAt: "08:00", endsAt: "21:00" },
							wednesday: { isWorking: true, startsAt: "08:00", endsAt: "21:00" },
							thursday: { isWorking: true, startsAt: "08:00", endsAt: "21:00" },
							friday: { isWorking: true, startsAt: "08:00", endsAt: "21:00" },
							saturday: { isWorking: true, startsAt: "08:00", endsAt: "21:00" },
							sunday: { isWorking: true, startsAt: "08:00", endsAt: "21:00" },
						},
					},
				});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал B534",
				timezone: "UTC",
			});
			await tx.insert(chairs).values({
				id: CHAIR_A,
				organizationId: ORG_A,
				clinicId: CLINIC_A,
				name: "Кресло B534",
				isActive: true,
			});
			await tx.insert(users).values([
				{ id: STAFF_OWNER_A, organizationId: ORG_A, fullName: "Владелец B534", role: "owner", isActive: true },
				{ id: STAFF_SYSADMIN_A, organizationId: ORG_A, fullName: "Сисадмин B534", role: "system_admin", isActive: true },
				{
					id: DOCTOR_A,
					organizationId: ORG_A,
					fullName: "Хирург B534",
					role: "doctor",
					isActive: true,
					specialties: ["Хирург"],
				},
			]);

			await tx.insert(familyGroups).values([
				{ id: FAM_MINOR_ONLY, organizationId: ORG_A, name: "Семья с ребёнком", headPatientId: PAT_HEAD_MINOR_FAM, primaryPatientId: PAT_HEAD_MINOR_FAM, balance: "0.00", balanceKopecks: 0n },
				{ id: FAM_MIXED, organizationId: ORG_A, name: "Семья смешанная", headPatientId: PAT_HEAD_MIXED_FAM, primaryPatientId: PAT_HEAD_MIXED_FAM, balance: "0.00", balanceKopecks: 0n },
				{ id: FAM_BULK, organizationId: ORG_A, name: "Семья пакетная", headPatientId: PAT_PARENT_DIRECT, primaryPatientId: PAT_PARENT_DIRECT, balance: "0.00", balanceKopecks: 0n },
			]);

			await tx.insert(patients).values([
				{ id: PAT_HEAD_MINOR_FAM, organizationId: ORG_A, fullName: "Глава 1", birthDate: "1985-01-01", familyGroupId: FAM_MINOR_ONLY, createdAt: new Date("2026-01-01T00:00:00Z") },
				{ id: PAT_MINOR_ONLY, organizationId: ORG_A, fullName: "Ребёнок Единственный", birthDate: "2016-05-10", familyGroupId: FAM_MINOR_ONLY, createdAt: new Date("2026-01-02T00:00:00Z") },
				{ id: PAT_HEAD_MIXED_FAM, organizationId: ORG_A, fullName: "Глава 2", birthDate: "1984-01-01", familyGroupId: FAM_MIXED, createdAt: new Date("2026-01-01T00:00:00Z") },
				{ id: PAT_MINOR_FIRST, organizationId: ORG_A, fullName: "Ребёнок Старше по Дате", birthDate: "2015-05-10", familyGroupId: FAM_MIXED, createdAt: new Date("2026-01-02T00:00:00Z") },
				{ id: PAT_ADULT_SPOUSE, organizationId: ORG_A, fullName: "Супруга Взрослая", birthDate: "1988-05-10", familyGroupId: FAM_MIXED, createdAt: new Date("2026-01-03T00:00:00Z") },
				{ id: PAT_PORTAL_OWNER, organizationId: ORG_A, fullName: "Портал Владелец", birthDate: "1990-02-02", phone: "+79001112233", administrativeProfile: { cardNumber: "К-OWNER-1" } },
				{ id: PAT_REL_NO_RIGHTS, organizationId: ORG_A, fullName: "Родственник Без Прав", birthDate: "1991-03-03", phone: "+79002223344", administrativeProfile: { cardNumber: "К-NORIGHT-1" } },
				{ id: PAT_REL_WITH_RIGHTS, organizationId: ORG_A, fullName: "Подопечный С Правами", birthDate: "2017-04-04", phone: "+79003334455", administrativeProfile: { cardNumber: "К-RIGHT-1" } },
				{ id: PAT_CONFLICT, organizationId: ORG_A, fullName: "Сосед По Креслу", birthDate: "1992-01-01" },
				{ id: PAT_APPT_120, organizationId: ORG_A, fullName: "Пациент Имплантация", birthDate: "1987-01-01" },
				{ id: PAT_CHILD_DIRECT, organizationId: ORG_A, fullName: "Ребёнок Прямая Связь", birthDate: "2014-06-01" },
				{ id: PAT_PARENT_DIRECT, organizationId: ORG_A, fullName: "Родитель Прямая Связь", birthDate: "1982-06-01", familyGroupId: FAM_BULK },
				{ id: PAT_FAM_BULK_1, organizationId: ORG_A, fullName: "Участник 1", birthDate: "1990-01-01", familyGroupId: FAM_BULK },
				{ id: PAT_FAM_BULK_2, organizationId: ORG_A, fullName: "Участник 2", birthDate: "1991-01-01", familyGroupId: FAM_BULK },
			]);

			// Family relations for portal PDN check
			await tx.insert(patientRelationships).values([
				{
					organizationId: ORG_A,
					patientId: PAT_PORTAL_OWNER,
					relatedPatientId: PAT_REL_NO_RIGHTS,
					relationshipType: "spouse",
					canSpendFamilyWallet: true,
					canViewRecords: false,
					canViewMedicalRecord: false,
					isLegalRepresentative: false,
					isPrimaryPayer: false,
				},
				{
					organizationId: ORG_A,
					patientId: PAT_PORTAL_OWNER,
					relatedPatientId: PAT_REL_WITH_RIGHTS,
					relationshipType: "child",
					canSpendFamilyWallet: true,
					canViewRecords: true,
					canViewMedicalRecord: true,
					isLegalRepresentative: true,
					isPrimaryPayer: false,
				},
				{
					organizationId: ORG_A,
					patientId: PAT_HEAD_MINOR_FAM,
					relatedPatientId: PAT_MINOR_ONLY,
					relationshipType: "child",
					canSpendFamilyWallet: true,
					isPrimaryPayer: true,
				},
			]);

			// Medical records for 152-FZ allowlist check
			await tx.insert(visits).values({
				id: VISIT_A,
				organizationId: ORG_A,
				patientId: PAT_PORTAL_OWNER,
				status: "signed",
			});
			await tx.insert(visitDiaries).values({
				id: DIARY_A,
				organizationId: ORG_A,
				patientId: PAT_PORTAL_OWNER,
				visitId: VISIT_A,
				doctorId: DOCTOR_A,
				complaint: "Боль K02.1 550e8400-e29b-41d4-a716-446655440000",
				diagnosisIcd10: "K02.1",
				diagnosisTooth: "36",
				statusLocalis: "Полость по A16.07.002 K02.1 — щадящая гигиена",
				treatmentDescription: "Лечение K02.1 выполнено",
				content: "Внутренняя ссылка 550e8400-e29b-41d4-a716-446655440000",
			});
			await tx.insert(treatmentPlans).values({
				id: PLAN_A,
				organizationId: ORG_A,
				patientId: PAT_PORTAL_OWNER,
				doctorId: DOCTOR_A,
				name: "План K02.1 базовый",
				title: "Восстановление A16.07.002",
				diagnosisIcd10: "K02.1",
				diagnosisTitle: "Кариес дентина K02.1",
				status: "Approved",
				totalPriceKopecks: 150_000n,
				totalPrice: "1500.00",
				curatorNotes: "СЕКРЕТНЫЙ КОММЕНТАРИЙ КУРАТОРА",
				curatorFunnelStage: "hot_lead",
				declinedReason: "дорого",
			});
			await tx.insert(patientInvoices).values({
				id: INVOICE_A,
				organizationId: ORG_A,
				patientId: PAT_PORTAL_OWNER,
				treatmentPlanId: PLAN_A,
				visitId: VISIT_A,
				totalPriceKopecks: 150_000n,
				status: "paid",
				isSynced: true,
				isTrainingSandbox: false,
				version: 7,
			});
			await tx.insert(generatedDocuments).values([
				{
					id: DOC_TAX_A,
					organizationId: ORG_A,
					patientId: PAT_PORTAL_OWNER,
					visitId: VISIT_A,
					kind: "tax_deduction_certificate",
					status: "issued",
					title: "Справка об оплате услуг K02.1",
					storagePath: "/var/secret/docs/tax-123.pdf",
					issuedSnapshotSha256: "deadbeef12345678",
					taxPayerInn: "770708389300",
					doctorSignaturePkcs7: "BASE64-SECRET-CMS",
					payloadJson: JSON.stringify({ internalDebugPath: "/etc/secret" }),
					totalAmountKopecks: 150_000n,
					taxYear: 2026,
				},
				{
					id: DOC_RX_A,
					organizationId: ORG_A,
					patientId: PAT_PORTAL_OWNER,
					visitId: VISIT_A,
					kind: "prescription_medication_order",
					status: "issued",
					title: "Назначение после лечения",
					storagePath: "/var/secret/docs/rx-123.pdf",
					issuedSnapshotSha256: "cafebabe87654321",
					payloadJson: JSON.stringify({ prescriptionMedicationOrder: { drugNameRu: "Ибупрофен" } }),
				},
			]);
			await tx.execute(
				sql`UPDATE generated_documents SET tax_xml_source_snapshot = '{"secretSnapshot":true}'::jsonb WHERE id = ${DOC_TAX_A}`,
			);

			// Appointments for 120-min reschedule preservation & ZTL look-ahead
			await tx.insert(appointments).values([
				{
					id: APPT_120_ID,
					organizationId: ORG_A,
					patientId: PAT_APPT_120,
					doctorUserId: DOCTOR_A,
					chairId: CHAIR_A,
					status: "planned",
					startsAt: new Date("2029-07-10T09:00:00.000Z"),
					endsAt: new Date("2029-07-10T11:00:00.000Z"), // 120 minutes
					reason: "Имплантация",
				},
				{
					id: APPT_BLOCKER_ID,
					organizationId: ORG_A,
					patientId: PAT_CONFLICT,
					doctorUserId: DOCTOR_A,
					chairId: CHAIR_A,
					status: "confirmed",
					startsAt: new Date("2029-07-12T10:15:00.000Z"),
					endsAt: new Date("2029-07-12T10:45:00.000Z"), // falls inside 09:00..11:00 (min 75..105), outside 09:00..09:30!
					reason: "Контрольный осмотр",
				},
				{
					id: APPT_ZTL_ID,
					organizationId: ORG_A,
					patientId: PAT_CONFLICT,
					doctorUserId: DOCTOR_A,
					chairId: CHAIR_A,
					status: "confirmed",
					startsAt: new Date(Date.now() + 2 * 60 * 60_000),
					endsAt: new Date(Date.now() + 3 * 60 * 60_000),
					reason: "Примерка коронки",
				},
			]);
			await tx.insert(labOrders).values({
				id: LAB_ORDER_ZTL_ID,
				organizationId: ORG_A,
				patientId: PAT_CONFLICT,
				doctorId: DOCTOR_A,
				secureToken: `b534-${LAB_ORDER_ZTL_ID}`,
				toothFdi: "46",
				status: "in_progress",
			});

			// Fiscal receipt queue rows for double-print guard
			await tx.insert(fiscalReceiptQueue).values([
				{ id: RECEIPT_PRINTED, organizationId: ORG_A, receiptType: "income", status: "printed", payloadJson: {}, retryCount: 1 },
				{ id: RECEIPT_PRINTING, organizationId: ORG_A, receiptType: "income", status: "printing", payloadJson: {}, retryCount: 1 },
				{ id: RECEIPT_FAILED, organizationId: ORG_A, receiptType: "income", status: "failed", payloadJson: {}, retryCount: 3, lastError: "Нет бумаги" },
				{ id: RECEIPT_OFFLINE, organizationId: ORG_A, receiptType: "income", status: "hardware_offline", payloadJson: {}, retryCount: 2, lastError: "Касса офлайн" },
			]);

			// Legacy emr_savior diary alert WITHOUT targetRoles + manager patient_reply alerts
			const future = new Date(Date.now() + 24 * 60 * 60_000);
			await tx.insert(proactiveClinicalAlerts).values([
				{
					id: LEGACY_EMR_ALERT_ID,
					organizationId: ORG_A,
					alertDomain: "emr_savior",
					dedupeKey: "b534-legacy-emr-diary",
					severity: "warning",
					title: "Старый дневник без targetRoles",
					message: "Секрет дневника врача",
					payloadJson: { visitId: VISIT_A, renderedDiaryText: "ТАЙНА ДИАГНОЗА ВРАЧА" },
					status: "active",
					expiresAt: future,
				},
				{
					id: MANAGER_PAIN_ALERT_ID,
					organizationId: ORG_A,
					alertDomain: "patient_reply_urgent_pain",
					dedupeKey: "b534-mgr-pain",
					severity: "critical",
					title: "Острая боль",
					message: "Пациент сообщил об острой боли",
					payloadJson: { targetRoles: ["manager", "owner"] },
					status: "active",
					expiresAt: future,
				},
				{
					id: MANAGER_COMPLAINT_ALERT_ID,
					organizationId: ORG_A,
					alertDomain: "patient_reply_complaint",
					dedupeKey: "b534-mgr-complaint",
					severity: "warning",
					title: "Жалоба пациента",
					message: "Требуется ответ управляющего",
					payloadJson: { targetRoles: ["manager", "owner"] },
					status: "active",
					expiresAt: future,
				},
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_B, name: "Batch534 Other Org" });
			await tx.insert(users).values({ id: STAFF_SYSADMIN_B, organizationId: ORG_B, fullName: "Сисадмин B", role: "system_admin", isActive: true });
		});

		await withFixtureTenant(ORG_SOLO, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_SOLO, name: "Batch534 Solo Org", clinicMode: "solo_doctor" });
			await tx.insert(clinics).values({ id: CLINIC_SOLO, organizationId: ORG_SOLO, name: "Кабинет Соло B534", timezone: "UTC" });
		});

		const ownerSession = await issueStaffSession({
			organizationId: ORG_A,
			user: { id: STAFF_OWNER_A, fullName: "Владелец B534", role: "owner" },
		});
		const sysSessionA = await issueStaffSession({
			organizationId: ORG_A,
			user: { id: STAFF_SYSADMIN_A, fullName: "Сисадмин B534", role: "system_admin" },
		});
		const sysSessionB = await issueStaffSession({
			organizationId: ORG_B,
			user: { id: STAFF_SYSADMIN_B, fullName: "Сисадмин B", role: "system_admin" },
		});

		staffHeadersA = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_A }, secret, 3600),
			[STAFF_TOKEN_HEADER]: ownerSession.staffToken,
		};
		sysadminHeadersA = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_A }, secret, 3600),
			[STAFF_TOKEN_HEADER]: sysSessionA.staffToken,
		};
		sysadminHeadersB = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_B }, secret, 3600),
			[STAFF_TOKEN_HEADER]: sysSessionB.staffToken,
		};

		portalTokenOwner = signToken({ sub: PAT_PORTAL_OWNER, organizationId: ORG_A, kind: "portal" }, secret, 3600);
		portalTokenAppt120 = signToken({ sub: PAT_APPT_120, organizationId: ORG_A, kind: "portal" }, secret, 3600);

		app = await createIdempotentTenantTestApp();
		await registerFamilyGroupWriteRoutes(app);
		await registerPatientRelationshipsRoutes(app);
		await app.register(registerPortalFamilyRoutes, { prefix: "/api/portal" });
		await app.register(registerPortalAppointmentsRoutes, { prefix: "/api/portal" });
		await registerSystemRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app.close();
		invalidateStaffSessionCache(null, ORG_A);
		invalidateStaffSessionCache(null, ORG_B);
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_SOLO]);
		resetAuthSecretCacheForTests();
	});

	test("1. decouples canSpendFamilyWallet and isPrimaryPayer across patientRelationships and familyGroupWriteRoutes", async () => {
		const postRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PAT_CHILD_DIRECT}/relationships`,
			headers: { ...staffHeadersA, "idempotency-key": generateUuidV7() },
			payload: {
				relatedPatientId: PAT_PARENT_DIRECT,
				relationshipType: "parent",
				canSpendFamilyWallet: true,
			},
		});
		assert.equal(postRes.statusCode, 201, postRes.body);
		const created = postRes.json<{ relationship: { id: string; canSpendFamilyWallet: boolean; isPrimaryPayer: boolean } }>().relationship;
		assert.equal(created.canSpendFamilyWallet, true);
		assert.equal(created.isPrimaryPayer, false, "canSpendFamilyWallet must NOT set isPrimaryPayer=true");

		const getRes = await app.inject({
			method: "GET",
			url: `/api/patients/${PAT_CHILD_DIRECT}/relationships`,
			headers: staffHeadersA,
		});
		assert.equal(getRes.statusCode, 200, getRes.body);
		const fetched = getRes.json<{ relationships: Array<{ id: string; canSpendFamilyWallet: boolean; isPrimaryPayer: boolean }> }>().relationships.find((r) => r.id === created.id);
		assert.equal(fetched?.canSpendFamilyWallet, true);
		assert.equal(fetched?.isPrimaryPayer, false);

		// PATCH canSpendFamilyWallet=false does not overwrite explicit isPrimaryPayer=true
		// (Use adult holder PAT_PARENT_DIRECT -> PAT_PORTAL_OWNER so neither minor guard nor bulk-perm check on PAT_FAM_BULK_1 collides!)
		const adultPostRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PAT_PARENT_DIRECT}/relationships`,
			headers: { ...staffHeadersA, "idempotency-key": generateUuidV7() },
			payload: {
				relatedPatientId: PAT_CONFLICT,
				relationshipType: "spouse",
				canSpendFamilyWallet: true,
			},
		});
		assert.equal(adultPostRes.statusCode, 201, adultPostRes.body);
		const adultRelId = adultPostRes.json<{ relationship: { id: string } }>().relationship.id;
		const setPayerRes = await app.inject({
			method: "PATCH",
			url: `/api/patients/${PAT_PARENT_DIRECT}/relationships/${adultRelId}`,
			headers: { ...staffHeadersA, "idempotency-key": generateUuidV7() },
			payload: { isPrimaryPayer: true, canSpendFamilyWallet: false },
		});
		assert.equal(setPayerRes.statusCode, 200, setPayerRes.body);
		const getAfterPayer = await app.inject({
			method: "GET",
			url: `/api/patients/${PAT_PARENT_DIRECT}/relationships`,
			headers: staffHeadersA,
		});
		const afterRow = getAfterPayer.json<{ relationships: Array<{ id: string; canSpendFamilyWallet: boolean; isPrimaryPayer: boolean }> }>().relationships.find((r) => r.id === adultRelId);
		assert.equal(afterRow?.canSpendFamilyWallet, false, "GET must not bleed isPrimaryPayer into canSpendFamilyWallet");
		assert.equal(afterRow?.isPrimaryPayer, true);

		// Minor cannot be assigned isPrimaryPayer=true (Audit42 / Batch555)
		const minorPayerRes = await app.inject({
			method: "PATCH",
			url: `/api/patients/${PAT_CHILD_DIRECT}/relationships/${created.id}`,
			headers: { ...staffHeadersA, "idempotency-key": generateUuidV7() },
			payload: { isPrimaryPayer: true, canSpendFamilyWallet: false },
		});
		assert.equal(minorPayerRes.statusCode, 422, minorPayerRes.body);

		// Bulk permissions via familyGroupWriteRoutes never set isPrimaryPayer=true on insert or UPDATE FROM VALUES
		const bulkPermRes = await app.inject({
			method: "PATCH",
			url: "/api/finance/family/permissions",
			headers: { ...staffHeadersA, "idempotency-key": generateUuidV7() },
			payload: {
				familyGroupId: FAM_BULK,
				permissions: [
					{ memberId: PAT_FAM_BULK_1, canSpendFamilyWallet: true },
					{ memberId: PAT_FAM_BULK_2, canSpendFamilyWallet: true },
				],
			},
		});
		assert.equal(bulkPermRes.statusCode, 200, bulkPermRes.body);

		// Second call hits bulk UPDATE ... FROM (VALUES ...) branch
		const bulkUpdateRes = await app.inject({
			method: "PATCH",
			url: "/api/finance/family/permissions",
			headers: { ...staffHeadersA, "idempotency-key": generateUuidV7() },
			payload: {
				familyGroupId: FAM_BULK,
				permissions: [
					{ memberId: PAT_FAM_BULK_1, canSpendFamilyWallet: false },
					{ memberId: PAT_FAM_BULK_2, canSpendFamilyWallet: true },
				],
			},
		});
		assert.equal(bulkUpdateRes.statusCode, 200, bulkUpdateRes.body);

		await withFixtureTenant(ORG_A, async (tx) => {
			for (const memberId of [PAT_FAM_BULK_1, PAT_FAM_BULK_2]) {
				const [rel] = await tx
					.select()
					.from(patientRelationships)
					.where(
						and(
							eq(patientRelationships.organizationId, ORG_A),
							eq(patientRelationships.patientId, PAT_PARENT_DIRECT),
							eq(patientRelationships.relatedPatientId, memberId),
						),
					);
				assert.ok(rel);
				assert.equal(rel.isPrimaryPayer, false);
			}
			// Single-member ensureFamilyMemberSpendAuthorization INSERT never sets isPrimaryPayer=true
			await ensureFamilyMemberSpendAuthorization(tx, ORG_A, PAT_PARENT_DIRECT, PAT_PORTAL_OWNER, true);
			const [singleInserted] = await tx
				.select()
				.from(patientRelationships)
				.where(
					and(
						eq(patientRelationships.organizationId, ORG_A),
						eq(patientRelationships.patientId, PAT_PARENT_DIRECT),
						eq(patientRelationships.relatedPatientId, PAT_PORTAL_OWNER),
					),
				);
			assert.equal(singleInserted?.canSpendFamilyWallet, true);
			assert.equal(singleInserted?.isPrimaryPayer, false, "Single INSERT must NOT set isPrimaryPayer=true");

			// ensureFamilyMemberSpendAuthorization update preserves explicit isPrimaryPayer=true (adult holder!)
			await ensureFamilyMemberSpendAuthorization(tx, ORG_A, PAT_PARENT_DIRECT, PAT_CONFLICT, true);
			const [preserved] = await tx
				.select()
				.from(patientRelationships)
				.where(eq(patientRelationships.id, adultRelId));
			assert.equal(preserved?.canSpendFamilyWallet, true);
			assert.equal(preserved?.isPrimaryPayer, true);
		});
	});

	test("2. removing family head never promotes a minor and promotes only an adult when available", async () => {
		const minorOnlyDel = await app.inject({
			method: "DELETE",
			url: `/api/finance/family/${FAM_MINOR_ONLY}/members/${PAT_HEAD_MINOR_FAM}`,
			headers: { ...staffHeadersA, "idempotency-key": generateUuidV7() },
		});
		assert.equal(minorOnlyDel.statusCode, 200, minorOnlyDel.body);

		const mixedDel = await app.inject({
			method: "DELETE",
			url: `/api/finance/family/${FAM_MIXED}/members/${PAT_HEAD_MIXED_FAM}`,
			headers: { ...staffHeadersA, "idempotency-key": generateUuidV7() },
		});
		assert.equal(mixedDel.statusCode, 200, mixedDel.body);

		await withFixtureTenant(ORG_A, async (tx) => {
			const [famMinor] = await tx.select().from(familyGroups).where(eq(familyGroups.id, FAM_MINOR_ONLY));
			assert.equal(famMinor?.headPatientId, null, "Minor must NOT be promoted to headPatientId");
			assert.equal(famMinor?.primaryPatientId, null, "Minor must NOT be promoted to primaryPatientId");

			const [removedRel] = await tx
				.select()
				.from(patientRelationships)
				.where(
					and(
						eq(patientRelationships.organizationId, ORG_A),
						eq(patientRelationships.patientId, PAT_HEAD_MINOR_FAM),
						eq(patientRelationships.relatedPatientId, PAT_MINOR_ONLY),
					),
				);
			assert.equal(removedRel?.canSpendFamilyWallet, false);
			// wallet != payer (Audit41-RO §1.6): leaving family wallet must preserve explicit isPrimaryPayer=true
			assert.equal(removedRel?.isPrimaryPayer, true);

			const [famMixed] = await tx.select().from(familyGroups).where(eq(familyGroups.id, FAM_MIXED));
			assert.equal(famMixed?.headPatientId, PAT_ADULT_SPOUSE, "Only adult spouse may become head");
			assert.equal(famMixed?.primaryPatientId, PAT_ADULT_SPOUSE);
		});
	});

	test("3. persist* writes explicit targetRoles, protects emr_savior diary text, exposes manager replies & solo weekly_retention, and cleans copy", async () => {
		const now = new Date();
		const scanDate = "2026-12-20";

		for (const orgId of [ORG_A, ORG_SOLO]) {
			await persistZtlAlerts([
				{
					id: `b534-ztl-${orgId}`,
					organizationId: orgId,
					appointmentId: APPT_ZTL_ID,
					patientId: PAT_CONFLICT,
					patientFullName: "Пациент",
					patientPhone: null,
					doctorId: DOCTOR_A,
					doctorName: "Врач",
					appointmentStartsAt: now.toISOString(),
					hoursUntilAppointment: 3,
					labOrderId: LAB_ORDER_ZTL_ID,
					labOrderStatus: "in_progress",
					labOrderStatusRu: "В работе",
					toothFdi: "46",
					material: "Цирконий",
					dueDate: null,
					urgency: "CRITICAL",
					cascadeStage: "same_day_critical",
					message: "Работа ЗТЛ не готова",
					suggestedActions: [],
					createdAt: now.toISOString(),
				},
			]);
			await persistEmrAlerts([
				{
					id: `b534-emr-${orgId}`,
					organizationId: orgId,
					visitId: VISIT_A,
					patientId: PAT_PORTAL_OWNER,
					patientFullName: "Портал Владелец",
					doctorId: DOCTOR_A,
					doctorName: "Врач",
					visitDate: scanDate,
					billedServices: [],
					totalBilledRub: 0,
					generatedSoapDraft: {
						specialty: "therapy",
						subjective: { complaints: [], anamnesis: "" },
						objective: { rawObjectiveText: "" },
						assessment: { icd10Code: "", diagnosisTitleRu: "", isToothSpecific: false, validationStatus: "draft" },
						plan: { procedures: [], materials: [], homeCareRecommendations: [] },
						form043Text: "СЕКРЕТНЫЙ_ТЕКСТ_ДНЕВНИКА_323ФЗ",
					},
					renderedDiaryText: "СЕКРЕТНЫЙ_ТЕКСТ_ДНЕВНИКА_323ФЗ",
					createdAt: now.toISOString(),
				},
			]);
			await persistSanpinDigests([
				{
					id: `b534-sanpin-${orgId}`,
					organizationId: orgId,
					scanDate,
					scanTimestamp: now.toISOString(),
					summary: {
						totalKraftPacksChecked: 10,
						expiredPacksCount: 2,
						expiringSoonPacksCount: 1,
						totalSurgicalActsAudited: 3,
						reconciledSurgicalActsCount: 2,
						discrepantSurgicalActsCount: 1,
						totalEstimatedDiscrepancyRub: 500,
					},
					sanpinAlerts: [],
					inventoryDiscrepancyAlerts: [],
					createdAt: now.toISOString(),
				},
			]);
			await persistRetentionSummaries([
				{
					id: `b534-ret-${orgId}`,
					organizationId: orgId,
					scanDate,
					totalAbandonedPatientsCount: 4,
					totalEstimatedLostRevenueKopecks: 1_250_050,
					totalEstimatedLostRevenueRub: 12500.5,
					funnels: {
						implantsWithoutCrownCount: 2,
						implantsRevenueRub: 10000,
						endoWithoutRestorationCount: 1,
						endoRevenueRub: 2000,
						hygieneRecallCount: 1,
						hygieneRevenueRub: 500.5,
					},
					topPriorityPatients: [],
					createdAt: now.toISOString(),
				},
			]);
		}

		// Multi-chair targetRoles + copy checks
		const multiRows = await listProactiveClinicalAlerts(ORG_A, { limit: 50 });
		const ztlRow = multiRows.find((r) => r.dedupeKey === `b534-ztl-${ORG_A}`);
		const emrRow = multiRows.find((r) => r.dedupeKey === `b534-emr-${ORG_A}`);
		const sanpinRow = multiRows.find((r) => r.dedupeKey === `${ORG_A}:${scanDate}` && r.alertDomain === "sanpin_inventory");
		const retRow = multiRows.find((r) => r.dedupeKey === `${ORG_A}:${scanDate}` && r.alertDomain === "weekly_retention");

		assert.ok(Array.isArray(ztlRow?.payloadJson.targetRoles) && ztlRow.payloadJson.targetRoles.includes("dental_technician"));
		assert.deepEqual(emrRow?.payloadJson.targetRoles, ["doctor", "head_doctor"]);
		assert.equal(emrRow?.message.includes("СЕКРЕТНЫЙ_ТЕКСТ_ДНЕВНИКА_323ФЗ"), false);
		assert.ok(Array.isArray(sanpinRow?.payloadJson.targetRoles) && sanpinRow.payloadJson.targetRoles.includes("senior_nurse"));
		assert.equal(sanpinRow?.message.toLowerCase().includes("крафт-пакет"), false);
		assert.ok(sanpinRow?.message.includes("стерильные упаковки"));
		assert.deepEqual(retRow?.payloadJson.targetRoles, ["manager", "marketer", "owner"]);
		assert.ok(retRow?.message.includes("12\u00A0500,50"), `Expected formatKopecksToRub in: ${retRow?.message}`);

		// Non-clinical roles cannot see emr_savior diary drafts (neither new nor legacy rows without targetRoles)
		for (const nonClinicalRole of ["administrator", "registrar", "accountant", "curator", "manager"]) {
			const visible = await listProactiveClinicalAlerts(ORG_A, {
				visibility: resolveAlertVisibilityPolicy(nonClinicalRole, false),
				limit: 50,
			});
			assert.equal(
				visible.some((r) => r.id === emrRow?.id || r.id === LEGACY_EMR_ALERT_ID),
				false,
				`${nonClinicalRole} must NOT see emr_savior diary alerts`,
			);
		}
		const docVisible = await listProactiveClinicalAlerts(ORG_A, {
			visibility: resolveAlertVisibilityPolicy("doctor", false),
			limit: 50,
		});
		assert.equal(docVisible.some((r) => r.id === emrRow?.id), true);
		// Fail-closed Audit41-RO §1.1: legacy row without targetRoles must NOT leak even to doctor
		assert.equal(docVisible.some((r) => r.id === LEGACY_EMR_ALERT_ID), false);

		// Manager receives all patient_reply_* domains
		for (const dom of ["patient_reply_urgent_pain", "patient_reply_complaint", "patient_reply_opt_out", "patient_reply_opt_out_review", "patient_reply_followup"]) {
			assert.equal(ROLE_ALLOWED_ALERT_DOMAINS.manager?.includes(dom), true, `manager missing ${dom}`);
		}
		const mgrVisible = await listProactiveClinicalAlerts(ORG_A, {
			visibility: resolveAlertVisibilityPolicy("manager", false),
			limit: 50,
		});
		assert.equal(mgrVisible.some((r) => r.id === MANAGER_PAIN_ALERT_ID), true);
		assert.equal(mgrVisible.some((r) => r.id === MANAGER_COMPLAINT_ALERT_ID), true);

		// solo_doctor gets targetRoles=["doctor"] on all 4 persist* and sees weekly_retention
		assert.equal(SOLO_ALLOWED_ALERT_DOMAINS.includes("weekly_retention"), true);
		const soloRows = await listProactiveClinicalAlerts(ORG_SOLO, { limit: 50 });
		const soloChecks = [
			{ match: (r: (typeof soloRows)[number]) => r.dedupeKey === `b534-ztl-${ORG_SOLO}`, label: "ztl" },
			{ match: (r: (typeof soloRows)[number]) => r.dedupeKey === `b534-emr-${ORG_SOLO}`, label: "emr" },
			{ match: (r: (typeof soloRows)[number]) => r.dedupeKey === `${ORG_SOLO}:${scanDate}` && r.alertDomain === "sanpin_inventory", label: "sanpin" },
			{ match: (r: (typeof soloRows)[number]) => r.dedupeKey === `${ORG_SOLO}:${scanDate}` && r.alertDomain === "weekly_retention", label: "retention" },
		];
		for (const check of soloChecks) {
			const row = soloRows.find(check.match);
			assert.deepEqual(row?.payloadJson.targetRoles, ["doctor"], `solo targetRoles mismatch for ${check.label}`);
		}
		const soloOwnerVisible = await listProactiveClinicalAlerts(ORG_SOLO, {
			visibility: resolveAlertVisibilityPolicy("owner", true),
			limit: 50,
		});
		assert.equal(
			soloOwnerVisible.some((r) => r.dedupeKey === `${ORG_SOLO}:${scanDate}` && r.alertDomain === "weekly_retention"),
			true,
		);
		assert.equal(
			isAlertRowVisibleToPolicy(
				{ alertDomain: "emr_savior", payloadJson: { renderedDiaryText: "x" }, expiresAt: null },
				resolveAlertVisibilityPolicy("registrar", false),
			),
			false,
		);

		// ZTL & SanPiN copy checks
		const ztlAlerts = await runZtlLookAheadScan({ organizationId: ORG_A });
		assert.ok(ztlAlerts.length >= 1);
		const contactAction = ztlAlerts[0]?.suggestedActions.find((a) => a.actionId === "contact_lab_tech");
		assert.equal(contactAction?.title, "Написать технику");
		assert.equal(contactAction?.title.includes("WhatsApp"), false);

		const bixAlert = evaluateKraftPackShelfLife(
			{
				id: "legacy-bix-test-1",
				organizationId: ORG_A,
				packagingType: "bix_filter",
				status: "completed",
				timestamp: new Date(Date.now() - 25 * 24 * 60 * 60_000),
			},
			new Date(),
			3,
		);
		assert.ok(bixAlert?.message.includes("неуточнённым типом упаковки"));
		assert.equal(bixAlert?.packagingTypeRu, "Стерильная упаковка");
		assert.equal("bix_filter" in PACKAGING_TYPE_RU_MAP, false);
		assert.equal("unpacked" in PACKAGING_TYPE_RU_MAP, false);
		assert.deepEqual(
			Object.keys(PACKAGING_TYPE_RU_MAP).sort(),
			["kraft_heat_sealed", "kraft_self_adhesive", "laminated_heat_sealed", "metal_cassette", "other"],
		);
		const unknownPkgAlert = evaluateKraftPackShelfLife(
			{
				id: "unk-test-1",
				organizationId: ORG_A,
				packagingType: "custom_unknown_pkg",
				status: "completed",
				timestamp: new Date(Date.now() - 60 * 24 * 60 * 60_000),
			},
			new Date(),
			3,
		);
		assert.equal(unknownPkgAlert?.packagingTypeRu, "Стерильная упаковка");
		assert.equal(PACKAGING_TYPE_RU_MAP.kraft_heat_sealed?.toLowerCase().includes("крафт-пакет"), false);
	});

	test("4. portalProfileMedicalRecords sanitizes clinical text and enforces strict allowlists on documents/invoices/plans", async () => {
		const recs = await withFixtureTenant(ORG_A, (tx) => fetchPatientMedicalRecords(PAT_PORTAL_OWNER, ORG_A, tx));
		const visit = recs.visits[0];
		assert.ok(visit);
		assert.equal(visit.diagnosisDescription, "Зуб 36");
		assert.equal(visit.complaint?.includes("K02.1"), false);
		assert.equal(visit.complaint?.includes("550e8400"), false);
		assert.equal(visit.patientRecommendations?.includes("A16.07.002"), false);
		assert.equal(visit.patientRecommendations?.includes("K02.1"), false);
		assert.equal(visit.treatmentDescription?.includes("K02.1"), false);

		const plan = recs.plans[0];
		assert.ok(plan && typeof plan === "object");
		assert.equal("curatorNotes" in plan, false);
		assert.equal("curatorFunnelStage" in plan, false);
		assert.equal("diagnosisIcd10" in plan, false);
		assert.equal("declinedReason" in plan, false);
		assert.equal(String(Reflect.get(plan, "name")).includes("K02.1"), false);
		assert.equal(String(Reflect.get(plan, "title")).includes("A16.07.002"), false);

		const inv = recs.invoices[0];
		assert.ok(inv && typeof inv === "object");
		assert.equal("isSynced" in inv, false);
		assert.equal("isTrainingSandbox" in inv, false);
		assert.equal("version" in inv, false);

		const taxDoc = recs.documents.find((d) => d.id === DOC_TAX_A);
		const rxDoc = recs.documents.find((d) => d.id === DOC_RX_A);
		assert.ok(taxDoc && rxDoc);
		for (const secretField of ["storagePath", "taxXmlSourceSnapshot", "issuedSnapshotSha256", "taxPayerInn", "doctorSignaturePkcs7"]) {
			assert.equal(secretField in taxDoc, false, `generatedDocuments leaked ${secretField}`);
			assert.equal(secretField in rxDoc, false, `generatedDocuments leaked ${secretField}`);
		}
		assert.equal(taxDoc.payloadJson, null);
		assert.ok(typeof rxDoc.payloadJson === "string" && rxDoc.payloadJson.includes("Ибупрофен"));
		assert.equal(String(taxDoc.title).includes("K02.1"), false);
	});

	test("5. portalFamilyRoutes defaults canViewRecords=false and portalProfileQueries gates family PDN on direct-edge rights", async () => {
		const addRes = await app.inject({
			method: "POST",
			url: "/api/portal/family/members",
			headers: {
				authorization: `Bearer ${portalTokenOwner}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				fullName: "Новый Родственник Портал",
				relationship: "spouse",
				phone: "+79009876543",
				birthDate: "1993-07-08",
			},
		});
		assert.equal(addRes.statusCode, 200, addRes.body);
		const newMemberId = addRes.json<{ memberId: string }>().memberId;

		await withFixtureTenant(ORG_A, async (tx) => {
			const [rel] = await tx
				.select()
				.from(patientRelationships)
				.where(
					and(
						eq(patientRelationships.organizationId, ORG_A),
						eq(patientRelationships.patientId, PAT_PORTAL_OWNER),
						eq(patientRelationships.relatedPatientId, newMemberId),
					),
				);
			assert.equal(rel?.canViewRecords, false);
			assert.equal(rel?.canViewMedicalRecord, false);
			assert.equal(rel?.isPrimaryPayer, false);
		});

		const ownerFamily = await withFixtureTenant(ORG_A, (tx) => fetchPatientFamilyData(PAT_PORTAL_OWNER, ORG_A, null, tx));
		const noRightsMember = ownerFamily.familyMembers.find((m) => m.id === PAT_REL_NO_RIGHTS);
		const withRightsMember = ownerFamily.familyMembers.find((m) => m.id === PAT_REL_WITH_RIGHTS);
		const newlyAddedMember = ownerFamily.familyMembers.find((m) => m.id === newMemberId);

		assert.equal(noRightsMember?.phone, undefined);
		assert.equal(noRightsMember?.birthDate, undefined);
		assert.equal(noRightsMember?.cardNumber, undefined);
		assert.equal(newlyAddedMember?.phone, undefined);
		assert.equal(newlyAddedMember?.birthDate, undefined);
		assert.equal(newlyAddedMember?.cardNumber, undefined);

		assert.equal(withRightsMember?.phone, "+79003334455");
		assert.equal(withRightsMember?.birthDate, "2017-04-04");
		assert.equal(withRightsMember?.cardNumber, "К-RIGHT-1");

		// Inverse edge: counterparty must NOT see creator's phone/birthDate/cardNumber
		const inverseFamily = await withFixtureTenant(ORG_A, (tx) => fetchPatientFamilyData(PAT_REL_WITH_RIGHTS, ORG_A, null, tx));
		const creatorSeenByChild = inverseFamily.familyMembers.find((m) => m.id === PAT_PORTAL_OWNER);
		assert.ok(creatorSeenByChild);
		assert.equal(creatorSeenByChild.phone, undefined);
		assert.equal(creatorSeenByChild.birthDate, undefined);
		assert.equal(creatorSeenByChild.cardNumber, undefined);
	});

	test("6. portalAppointmentsRoutes reschedule without endsAt preserves 120-min duration and detects overlap at min 75..105", async () => {
		// Reschedule into window overlapping APPT_BLOCKER_ID (10:15..10:45) -> MUST return 409 because duration is 120 min (09:00..11:00)!
		const conflictRes = await app.inject({
			method: "PATCH",
			url: `/api/portal/appointments/${APPT_120_ID}/reschedule`,
			headers: {
				authorization: `Bearer ${portalTokenAppt120}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: { startsAt: "2029-07-12T09:00:00.000Z" },
		});
		assert.equal(conflictRes.statusCode, 409, conflictRes.body);

		// Reschedule to free slot without endsAt -> preserves exact 120 min (12:00..14:00)
		const okRes = await app.inject({
			method: "PATCH",
			url: `/api/portal/appointments/${APPT_120_ID}/reschedule`,
			headers: {
				authorization: `Bearer ${portalTokenAppt120}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: { startsAt: "2029-07-13T12:00:00.000Z" },
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		const updated = okRes.json<{ appointment: { startsAt: string; endsAt: string } }>().appointment;
		assert.equal(
			new Date(updated.endsAt).getTime() - new Date(updated.startsAt).getTime(),
			120 * 60 * 1000,
			"Original 120-minute duration must be preserved when endsAt is omitted",
		);
	});

	test("7. opsQueuesRoutes fiscalReceiptQueue guards printed/printing with 409 FOR UPDATE, allows failed/offline retry, enforces BOLA 404", async () => {
		for (const c of [
			{ id: RECEIPT_PRINTED, error: "FiscalReceiptAlreadyPrinted", status: "printed", retryCount: 1 },
			{ id: RECEIPT_PRINTING, error: "FiscalReceiptPrintingInProgress", status: "printing", retryCount: 1 },
		] as const) {
			const res = await app.inject({
				method: "POST",
				url: `/api/system/ops/queues/fiscal/${c.id}/retry`,
				headers: { ...sysadminHeadersA, "idempotency-key": crypto.randomUUID() },
				payload: {},
			});
			assert.equal(res.statusCode, 409, `${c.id}: ${res.body}`);
			assert.equal(res.json<{ error: string }>().error, c.error);

			const [row] = await withFixtureTenant(ORG_A, (tx) =>
				tx.select().from(fiscalReceiptQueue).where(eq(fiscalReceiptQueue.id, c.id)),
			);
			assert.equal(row?.status, c.status);
			assert.equal(row?.retryCount, c.retryCount);

			const audits = await withFixtureTenant(ORG_A, (tx) =>
				tx
					.select({ id: auditEvents.id })
					.from(auditEvents)
					.where(
						and(
							eq(auditEvents.organizationId, ORG_A),
							eq(auditEvents.entityId, c.id),
							eq(auditEvents.action, "dlq_retry"),
						),
					),
			);
			assert.equal(audits.length, 0);
		}

		// Cross-tenant BOLA -> 404
		const bolaRes = await app.inject({
			method: "POST",
			url: `/api/system/ops/queues/fiscal/${RECEIPT_FAILED}/retry`,
			headers: { ...sysadminHeadersB, "idempotency-key": crypto.randomUUID() },
			payload: {},
		});
		assert.equal(bolaRes.statusCode, 404, bolaRes.body);

		// Retryable failed & hardware_offline -> 200 pending_print
		for (const receiptId of [RECEIPT_FAILED, RECEIPT_OFFLINE]) {
			const res = await app.inject({
				method: "POST",
				url: `/api/system/ops/queues/fiscal/${receiptId}/retry`,
				headers: { ...sysadminHeadersA, "idempotency-key": crypto.randomUUID() },
				payload: {},
			});
			assert.equal(res.statusCode, 200, `${receiptId}: ${res.body}`);
			assert.equal(res.json<{ newStatus: string }>().newStatus, "pending_print");

			const [row] = await withFixtureTenant(ORG_A, (tx) =>
				tx.select().from(fiscalReceiptQueue).where(eq(fiscalReceiptQueue.id, receiptId)),
			);
			assert.equal(row?.status, "pending_print");
			assert.equal(row?.retryCount, 0);
			assert.equal(row?.lastError, null);
		}
	});
});
