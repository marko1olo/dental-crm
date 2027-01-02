/**
 * batch511ActionTasksAiLeakSavepoint6G.test.ts
 * Live PG18 + FORCE RLS regression suite for Batch511 (Audit34-RO #1b, #2, #5, #6):
 * 1. `get_clinic_operations_snapshot` hides expired, foreign-domain & foreign `targetRoles`
 *    alerts for non-solo `doctor` and `solo_doctor`, filters BEFORE `LIMIT`, and honors DB `clinicMode`.
 * 2. `UNBILLED_COMPLETED_VISIT` keeps yesterday's 23:30 completed appointment active after 00:00
 *    (30-day lookback), excludes >30d old appointments, and resolves once billed.
 * 3. Multi-visit appointment preserves an earlier unbilled priced visit and skips when another
 *    visit is billed with zero unbilled priced visits.
 * 4. `ztl_alert_` auto-resolve skips when `orderRows.length === maxPerDomain * 2` even when
 *    `upcomingAppts.length < maxPerDomain`, and multi-chunk batch upsert (>100 rows) works cleanly.
 * 5. `settings_ops.test_connection` has `taintLocked === true` and `riskLevel === "hard_lock"`
 *    and is blocked by `ToolDispatcher` even under `trustLevel: "autonomous"`.
 * 6. `VisitWorkOrderService` wraps both `deductForVisit` calls in `withSavepoint`: a broken
 *    batch purchase price rolls back only the BOM savepoint, logs warning, returns
 *    `warning: "bom_deduct_failed"`, and persists both `applyPlanItemsToVisit` and `completeVisitWorkOrder`.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, desc, eq } from "drizzle-orm";
import { generateUuidV7 } from "@dental/shared";
import { handleGetClinicOpsSnapshot } from "../../ai/dentalTools/databaseModules/patientBillingAndClinicOpsTools.js";
import { findCrmActionSpec } from "../../ai/harness/discovery/domainCatalog.js";
import { ToolDispatcher } from "../../ai/harness/toolDispatcher.js";
import { endPool } from "../../db/client.js";
import { withSavepoint, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import { VisitWorkOrderService } from "../../services/clinical/VisitWorkOrderService.js";
import { materializeOrganizationActionTasks } from "../../services/tasks/actionTaskMaterializer.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";

const NS = "batch511Audit34P0";
const ORG_TEAM = fixtureUuid(NS, 1);
const ORG_SOLO = fixtureUuid(NS, 2);
const ORG_ZTL = fixtureUuid(NS, 3);
const ORG_BATCH = fixtureUuid(NS, 4);
const ORG_BOM = fixtureUuid(NS, 5);
const ORG_MSK = fixtureUuid(NS, 6);
const ORG_VLAT = fixtureUuid(NS, 7);

const CLINIC_TEAM = fixtureUuid(NS, 10);
const CLINIC_SOLO = fixtureUuid(NS, 11);
const CLINIC_ZTL = fixtureUuid(NS, 12);
const CLINIC_BATCH = fixtureUuid(NS, 13);
const CLINIC_BOM = fixtureUuid(NS, 14);

const DOC_TEAM = fixtureUuid(NS, 20);
const OWNER_TEAM = fixtureUuid(NS, 21);
const REG_TEAM = fixtureUuid(NS, 22);
const MGR_TEAM = fixtureUuid(NS, 23);
const ASST_TEAM = fixtureUuid(NS, 24);
const DOC_SOLO = fixtureUuid(NS, 25);
const DOC_ZTL = fixtureUuid(NS, 26);
const DOC_BOM = fixtureUuid(NS, 27);

const PAT_TEAM = fixtureUuid(NS, 30);
const PAT_SOLO = fixtureUuid(NS, 31);
const PAT_ZTL = fixtureUuid(NS, 32);
const PAT_BOM = fixtureUuid(NS, 33);

const APPT_MIDNIGHT = fixtureUuid(NS, 40);
const APPT_OLD_32D = fixtureUuid(NS, 41);
const APPT_MULTI_PRICED = fixtureUuid(NS, 42);
const APPT_MULTI_BILLED = fixtureUuid(NS, 43);
const APPT_ZTL_UPCOMING = fixtureUuid(NS, 44);
const APPT_ZTL_STALE = fixtureUuid(NS, 45);

const VISIT_MIDNIGHT = fixtureUuid(NS, 50);
const VISIT_OLD_32D = fixtureUuid(NS, 51);
const VISIT_M1_UNBILLED_PRICED = fixtureUuid(NS, 52);
const VISIT_M2_BILLED = fixtureUuid(NS, 53);
const VISIT_B1_EMPTY = fixtureUuid(NS, 54);
const VISIT_B2_BILLED = fixtureUuid(NS, 55);
const VISIT_BOM_COMPLETE = generateUuidV7();
const VISIT_BOM_APPLY = generateUuidV7();

const SERVICE_TEAM = fixtureUuid(NS, 60);
const SERVICE_BOM = fixtureUuid(NS, 61);
const PLAN_BOM = fixtureUuid(NS, 62);
const PLAN_ITEM_BOM = fixtureUuid(NS, 63);
const INV_ITEM_BOM = fixtureUuid(NS, 64);
const TECH_CARD_BOM = fixtureUuid(NS, 65);
const BATCH_BOM_BAD = fixtureUuid(NS, 66);

const LAB_ORDER_1 = fixtureUuid(NS, 70);
const LAB_ORDER_2 = fixtureUuid(NS, 71);
const LAB_ORDER_3 = fixtureUuid(NS, 72);
const LAB_ORDER_4 = fixtureUuid(NS, 73);
const LAB_ORDER_STALE = fixtureUuid(NS, 74);

const INVOICE_M2 = fixtureUuid(NS, 80);
const INVOICE_B2 = fixtureUuid(NS, 81);
const INVOICE_MIDNIGHT_LATER = fixtureUuid(NS, 82);

describe("Batch511 Backend P0 (Audit34-RO #1b, #2, #5, #6)", () => {
	const beforeMidnight = new Date("2026-12-29T23:45:00.000Z");
	const afterMidnight = new Date("2026-12-30T00:05:00.000Z");
	const yesterdayLate = new Date("2026-12-29T23:30:00.000Z");
	const thirtyTwoDaysAgo = new Date("2026-11-27T12:00:00.000Z");
	const nowAlerts = new Date();
	const pastExpiry = new Date(nowAlerts.getTime() - 60 * 60_000);
	const futureExpiry = new Date(nowAlerts.getTime() + 48 * 60 * 60_000);

	const alertIds = {
		teamExpired: fixtureUuid(NS, 101),
		teamDoctorOk: fixtureUuid(NS, 102),
		teamUnbilledAdmin: fixtureUuid(NS, 103),
		teamWeeklyRetention: fixtureUuid(NS, 104),
		teamDupPayment: fixtureUuid(NS, 105),
		teamPatientOptOut: fixtureUuid(NS, 106),
		teamSanpinNoRoles: fixtureUuid(NS, 107),
		teamPatientOptOutRegistrar: fixtureUuid(NS, 108),
		soloDoctorOk: fixtureUuid(NS, 111),
		soloWeeklyRetention: fixtureUuid(NS, 112),
		soloForeignRoles: fixtureUuid(NS, 113),
		soloExpired: fixtureUuid(NS, 114),
		soloSanpinNoRoles: fixtureUuid(NS, 115),
		ztlStaleAlert: fixtureUuid(NS, 120),
	};

	before(async () => {
		await purgeFixtureOrganizations([ORG_TEAM, ORG_SOLO, ORG_ZTL, ORG_BATCH, ORG_BOM]);

		// 1. ORG_TEAM (small_clinic): AI alert filtering + midnight + multi-visit
		await withTenantWriteCtx(ORG_TEAM, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_TEAM,
				name: "Batch511 Team Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(schema.clinics).values({
				id: CLINIC_TEAM,
				organizationId: ORG_TEAM,
				name: "Командный филиал",
				timezone: "UTC",
			});
			await tx.insert(schema.users).values([
				{ id: DOC_TEAM, organizationId: ORG_TEAM, fullName: "Врач Б511", role: "doctor", isMedicalWorker: true, isActive: true },
				{ id: OWNER_TEAM, organizationId: ORG_TEAM, fullName: "Владелец Б511", role: "owner", isMedicalWorker: true, isActive: true },
				{ id: REG_TEAM, organizationId: ORG_TEAM, fullName: "Регистратор Б511", role: "registrar", isActive: true },
				{ id: MGR_TEAM, organizationId: ORG_TEAM, fullName: "Управляющий Б511", role: "manager", isActive: true },
				{ id: ASST_TEAM, organizationId: ORG_TEAM, fullName: "Ассистент Б511", role: "assistant", isActive: true },
			]);
			await tx.insert(schema.patients).values({
				id: PAT_TEAM,
				organizationId: ORG_TEAM,
				fullName: "Тестовый Пациент Б511",
				birthDate: "1990-06-15",
			});
			await tx.insert(schema.serviceCatalogItems).values({
				id: SERVICE_TEAM,
				organizationId: ORG_TEAM,
				code: "B511-SVC-01",
				title: "Пломба Б511",
				priceKopecks: 450_000n,
				basePriceKopecks: 450_000n,
			});
			await tx.insert(schema.appointments).values([
				{
					id: APPT_MIDNIGHT,
					organizationId: ORG_TEAM,
					patientId: PAT_TEAM,
					doctorUserId: DOC_TEAM,
					status: "completed",
					reason: "Терапия",
					startsAt: yesterdayLate,
					endsAt: new Date(yesterdayLate.getTime() + 25 * 60_000),
				},
				{
					id: APPT_OLD_32D,
					organizationId: ORG_TEAM,
					patientId: PAT_TEAM,
					doctorUserId: DOC_TEAM,
					status: "completed",
					reason: "Старый приём",
					startsAt: thirtyTwoDaysAgo,
					endsAt: new Date(thirtyTwoDaysAgo.getTime() + 30 * 60_000),
				},
				{
					id: APPT_MULTI_PRICED,
					organizationId: ORG_TEAM,
					patientId: PAT_TEAM,
					doctorUserId: DOC_TEAM,
					status: "completed",
					reason: "Мульти-визит",
					startsAt: new Date("2026-12-29T10:00:00.000Z"),
					endsAt: new Date("2026-12-29T11:00:00.000Z"),
				},
				{
					id: APPT_MULTI_BILLED,
					organizationId: ORG_TEAM,
					patientId: PAT_TEAM,
					doctorUserId: DOC_TEAM,
					status: "completed",
					reason: "Мульти-визит оплачен",
					startsAt: new Date("2026-12-29T12:00:00.000Z"),
					endsAt: new Date("2026-12-29T13:00:00.000Z"),
				},
			]);
			await tx.insert(schema.visits).values([
				{
					id: VISIT_MIDNIGHT,
					organizationId: ORG_TEAM,
					patientId: PAT_TEAM,
					appointmentId: APPT_MIDNIGHT,
					status: "signed",
					doctorSummary: "Пломбирование выполнено.",
					createdAt: yesterdayLate,
					updatedAt: yesterdayLate,
				},
				{
					id: VISIT_OLD_32D,
					organizationId: ORG_TEAM,
					patientId: PAT_TEAM,
					appointmentId: APPT_OLD_32D,
					status: "signed",
					doctorSummary: "Давний визит.",
					createdAt: thirtyTwoDaysAgo,
					updatedAt: thirtyTwoDaysAgo,
				},
				{
					id: VISIT_M1_UNBILLED_PRICED,
					organizationId: ORG_TEAM,
					patientId: PAT_TEAM,
					appointmentId: APPT_MULTI_PRICED,
					status: "signed",
					doctorSummary: "Первый визит с услугой без счёта.",
					createdAt: new Date("2026-12-29T10:05:00.000Z"),
					updatedAt: new Date("2026-12-29T10:05:00.000Z"),
				},
				{
					id: VISIT_M2_BILLED,
					organizationId: ORG_TEAM,
					patientId: PAT_TEAM,
					appointmentId: APPT_MULTI_PRICED,
					status: "signed",
					doctorSummary: "Второй визит со счётом.",
					createdAt: new Date("2026-12-29T10:40:00.000Z"),
					updatedAt: new Date("2026-12-29T10:40:00.000Z"),
				},
				{
					id: VISIT_B1_EMPTY,
					organizationId: ORG_TEAM,
					patientId: PAT_TEAM,
					appointmentId: APPT_MULTI_BILLED,
					status: "signed",
					doctorSummary: "Первый пустой визит.",
					createdAt: new Date("2026-12-29T12:05:00.000Z"),
					updatedAt: new Date("2026-12-29T12:05:00.000Z"),
				},
				{
					id: VISIT_B2_BILLED,
					organizationId: ORG_TEAM,
					patientId: PAT_TEAM,
					appointmentId: APPT_MULTI_BILLED,
					status: "signed",
					doctorSummary: "Второй оплаченный визит.",
					createdAt: new Date("2026-12-29T12:40:00.000Z"),
					updatedAt: new Date("2026-12-29T12:40:00.000Z"),
				},
			]);
			await tx.insert(schema.treatmentItems).values([
				{
					organizationId: ORG_TEAM,
					patientId: PAT_TEAM,
					visitId: VISIT_MIDNIGHT,
					serviceId: SERVICE_TEAM,
					toothCode: "36",
					title: "Пломба ночной приём",
					priceKopecks: 450_000n,
					unitPriceKopecks: 450_000n,
				},
				{
					organizationId: ORG_TEAM,
					patientId: PAT_TEAM,
					visitId: VISIT_M1_UNBILLED_PRICED,
					serviceId: SERVICE_TEAM,
					toothCode: "16",
					title: "Пломба первый визит",
					priceKopecks: 450_000n,
					unitPriceKopecks: 450_000n,
				},
				{
					organizationId: ORG_TEAM,
					patientId: PAT_TEAM,
					visitId: VISIT_M2_BILLED,
					serviceId: SERVICE_TEAM,
					toothCode: "17",
					title: "Оплаченная услуга второй визит",
					priceKopecks: 200_000n,
					unitPriceKopecks: 200_000n,
				},
			]);
			await tx.insert(schema.patientInvoices).values([
				{
					id: INVOICE_M2,
					organizationId: ORG_TEAM,
					patientId: PAT_TEAM,
					visitId: VISIT_M2_BILLED,
					totalPriceKopecks: 200_000n,
					status: "paid",
				},
				{
					id: INVOICE_B2,
					organizationId: ORG_TEAM,
					patientId: PAT_TEAM,
					visitId: VISIT_B2_BILLED,
					totalPriceKopecks: 150_000n,
					status: "paid",
				},
			]);
			await tx.insert(schema.proactiveClinicalAlerts).values([
				{
					id: alertIds.teamDoctorOk,
					organizationId: ORG_TEAM,
					alertDomain: "emr_savior",
					dedupeKey: "b511-doc-ok",
					severity: "warning",
					title: "Дневник врача Б511",
					message: "Должен быть виден врачу",
					payloadJson: { targetRoles: ["doctor"] },
					status: "active",
					expiresAt: null,
					createdAt: new Date(nowAlerts.getTime() - 10_000),
				},
				{
					id: alertIds.teamExpired,
					organizationId: ORG_TEAM,
					alertDomain: "emr_savior",
					dedupeKey: "b511-expired",
					severity: "warning",
					title: "Истёкший алерт Б511",
					message: "Скрыт для всех ролей",
					payloadJson: { targetRoles: ["doctor", "owner"] },
					status: "active",
					expiresAt: pastExpiry,
					createdAt: new Date(nowAlerts.getTime() - 5_000),
				},
				{
					id: alertIds.teamUnbilledAdmin,
					organizationId: ORG_TEAM,
					alertDomain: "emr_savior",
					dedupeKey: "b511-unbilled-admin",
					severity: "warning",
					title: "Счёт администратору Б511",
					message: "Не должен попадать не-соло врачу",
					payloadJson: { targetRoles: ["senior_admin", "registrar"] },
					status: "active",
					expiresAt: futureExpiry,
					createdAt: new Date(nowAlerts.getTime() - 4_000),
				},
				{
					id: alertIds.teamDupPayment,
					organizationId: ORG_TEAM,
					alertDomain: "duplicate_payment_conflict",
					dedupeKey: "b511-dup-pay",
					severity: "critical",
					title: "Дубль оплаты Б511",
					message: "Финансовый алерт",
					payloadJson: { targetRoles: ["senior_admin", "registrar", "owner"] },
					status: "active",
					expiresAt: futureExpiry,
					createdAt: new Date(nowAlerts.getTime() - 3_000),
				},
				{
					id: alertIds.teamPatientOptOut,
					organizationId: ORG_TEAM,
					alertDomain: "patient_reply_opt_out",
					dedupeKey: "b511-opt-out",
					severity: "info",
					title: "Отписка пациента Б511 (пустые targetRoles)",
					message: "Скрыта для не-owner ролей по fail-closed B548",
					payloadJson: {},
					status: "active",
					expiresAt: futureExpiry,
					createdAt: new Date(nowAlerts.getTime() - 2_000),
				},
				{
					id: alertIds.teamPatientOptOutRegistrar,
					organizationId: ORG_TEAM,
					alertDomain: "patient_reply_opt_out",
					dedupeKey: "b511-opt-out-registrar",
					severity: "info",
					title: "Отписка пациента Б511 (регистратор)",
					message: "Только администраторам и регистраторам",
					payloadJson: { targetRoles: ["registrar", "senior_admin", "manager"] },
					status: "active",
					expiresAt: futureExpiry,
					createdAt: new Date(nowAlerts.getTime() - 1_800),
				},
				{
					id: alertIds.teamSanpinNoRoles,
					organizationId: ORG_TEAM,
					alertDomain: "sanpin_inventory",
					dedupeKey: "b511-sanpin-empty",
					severity: "warning",
					title: "Сверка склада Б511 (пустые targetRoles)",
					message: "Скрыта для не-owner ролей по fail-closed B548",
					payloadJson: {},
					status: "active",
					expiresAt: futureExpiry,
					createdAt: new Date(nowAlerts.getTime() - 1_500),
				},
				{
					id: alertIds.teamWeeklyRetention,
					organizationId: ORG_TEAM,
					alertDomain: "weekly_retention",
					dedupeKey: "b511-retention",
					severity: "info",
					title: "Воронка удержания Б511",
					message: "Маркетинговый алерт",
					payloadJson: { targetRoles: ["manager", "marketer", "owner"] },
					status: "active",
					expiresAt: futureExpiry,
					createdAt: new Date(nowAlerts.getTime() - 1_000),
				},
			]);
		});

		// 2. ORG_SOLO (solo_doctor)
		await withTenantWriteCtx(ORG_SOLO, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_SOLO,
				name: "Batch511 Solo Clinic",
				clinicMode: "solo_doctor",
			});
			await tx.insert(schema.clinics).values({
				id: CLINIC_SOLO,
				organizationId: ORG_SOLO,
				name: "Кабинет соло",
				timezone: "UTC",
			});
			await tx.insert(schema.users).values({
				id: DOC_SOLO,
				organizationId: ORG_SOLO,
				fullName: "Соло Врач Б511",
				role: "doctor",
				isMedicalWorker: true,
				isActive: true,
			});
			await tx.insert(schema.patients).values({
				id: PAT_SOLO,
				organizationId: ORG_SOLO,
				fullName: "Пациент Соло Б511",
				birthDate: "1992-01-10",
			});
			await tx.insert(schema.proactiveClinicalAlerts).values([
				{
					id: alertIds.soloDoctorOk,
					organizationId: ORG_SOLO,
					alertDomain: "emr_savior",
					dedupeKey: "b511-solo-ok",
					severity: "warning",
					title: "Соло дневник Б511",
					message: "Виден соло-врачу",
					payloadJson: { targetRoles: ["doctor"] },
					status: "active",
					expiresAt: futureExpiry,
				},
				{
					id: alertIds.soloSanpinNoRoles,
					organizationId: ORG_SOLO,
					alertDomain: "sanpin_inventory",
					dedupeKey: "b511-solo-sanpin",
					severity: "warning",
					title: "Соло склад Б511 (пустые targetRoles)",
					message: "Скрыт для doctor по fail-closed B548, виден owner",
					payloadJson: {},
					status: "active",
					expiresAt: futureExpiry,
				},
				{
					id: alertIds.soloWeeklyRetention,
					organizationId: ORG_SOLO,
					alertDomain: "weekly_retention",
					dedupeKey: "b511-solo-ret",
					severity: "info",
					title: "Воронка удержания соло Б511",
					message: "Доступна соло-врачу",
					payloadJson: { targetRoles: ["doctor", "owner"] },
					status: "active",
					expiresAt: futureExpiry,
				},
				{
					id: alertIds.soloForeignRoles,
					organizationId: ORG_SOLO,
					alertDomain: "emr_savior",
					dedupeKey: "b511-solo-foreign",
					severity: "warning",
					title: "Чужая роль соло Б511",
					message: "Скрыт для doctor",
					payloadJson: { targetRoles: ["senior_admin", "registrar"] },
					status: "active",
					expiresAt: futureExpiry,
				},
				{
					id: alertIds.soloExpired,
					organizationId: ORG_SOLO,
					alertDomain: "emr_savior",
					dedupeKey: "b511-solo-exp",
					severity: "warning",
					title: "Истёкший соло Б511",
					message: "Скрыт по expiresAt",
					payloadJson: { targetRoles: ["doctor"] },
					status: "active",
					expiresAt: pastExpiry,
				},
			]);
		});

		// 3. ORG_ZTL: cap guard test (`orderRows.length === maxPerDomain * 2`)
		await withTenantWriteCtx(ORG_ZTL, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_ZTL,
				name: "Batch511 ZTL Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(schema.clinics).values({
				id: CLINIC_ZTL,
				organizationId: ORG_ZTL,
				name: "Филиал ЗТЛ",
				timezone: "UTC",
			});
			await tx.insert(schema.users).values({
				id: DOC_ZTL,
				organizationId: ORG_ZTL,
				fullName: "Врач ЗТЛ Б511",
				role: "doctor",
				isMedicalWorker: true,
				isActive: true,
			});
			await tx.insert(schema.patients).values({
				id: PAT_ZTL,
				organizationId: ORG_ZTL,
				fullName: "Пациент ЗТЛ Б511",
				birthDate: "1988-03-04",
			});
			await tx.insert(schema.appointments).values({
				id: APPT_ZTL_UPCOMING,
				organizationId: ORG_ZTL,
				patientId: PAT_ZTL,
				doctorUserId: DOC_ZTL,
				status: "confirmed",
				startsAt: new Date(afterMidnight.getTime() + 2 * 60 * 60_000),
				endsAt: new Date(afterMidnight.getTime() + 3 * 60 * 60_000),
			});
			await tx.insert(schema.labOrders).values([
				{ id: LAB_ORDER_1, organizationId: ORG_ZTL, patientId: PAT_ZTL, doctorId: DOC_ZTL, secureToken: `b511-${LAB_ORDER_1}`, toothFdi: "11", status: "in_progress" },
				{ id: LAB_ORDER_2, organizationId: ORG_ZTL, patientId: PAT_ZTL, doctorId: DOC_ZTL, secureToken: `b511-${LAB_ORDER_2}`, toothFdi: "12", status: "in_progress" },
				{ id: LAB_ORDER_3, organizationId: ORG_ZTL, patientId: PAT_ZTL, doctorId: DOC_ZTL, secureToken: `b511-${LAB_ORDER_3}`, toothFdi: "13", status: "sent" },
				{ id: LAB_ORDER_4, organizationId: ORG_ZTL, patientId: PAT_ZTL, doctorId: DOC_ZTL, secureToken: `b511-${LAB_ORDER_4}`, toothFdi: "14", status: "sent" },
			]);
			await tx.insert(schema.proactiveClinicalAlerts).values({
				id: alertIds.ztlStaleAlert,
				organizationId: ORG_ZTL,
				alertDomain: "ztl_lookahead",
				dedupeKey: `ztl_alert_${APPT_ZTL_STALE}_${LAB_ORDER_STALE}`,
				patientId: PAT_ZTL,
				severity: "warning",
				title: "Контроль ЗТЛ (граница лимита)",
				message: "Не должен закрываться при orderRows === maxPerDomain * 2",
				payloadJson: { taskCode: "ZTL_OVERDUE", targetRoles: ["doctor"] },
				status: "active",
				expiresAt: futureExpiry,
			});
		});

		// 4. ORG_BATCH: 105 pending imaging studies (> UPSERT_BATCH_SIZE = 100)
		await withTenantWriteCtx(ORG_BATCH, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_BATCH,
				name: "Batch511 MultiRow Clinic",
				clinicMode: "solo_doctor",
			});
			await tx.insert(schema.clinics).values({
				id: CLINIC_BATCH,
				organizationId: ORG_BATCH,
				name: "Филиал Батч",
				timezone: "UTC",
			});
			await tx.insert(schema.imagingStudies).values(
				Array.from({ length: 105 }, (_, idx) => ({
					id: fixtureUuid(`${NS}_study`, idx + 1),
					organizationId: ORG_BATCH,
					patientId: null,
					kind: "periapical" as const,
					title: `Снимок ${idx + 1}`,
					capturedAt: new Date(afterMidnight.getTime() - (105 - idx) * 1000),
					sourceKind: "folder_watch" as const,
					sourceName: "b511",
					status: "needs_review" as const,
					bindingStatus: "unassigned" as const,
				})),
			);
		});

		// 5. ORG_BOM: VisitWorkOrderService savepoint rollback on corrupt batch cost
		await withTenantWriteCtx(ORG_BOM, async (tx) => {
			await tx
				.insert(schema.organizations)
				.values({
					id: ORG_BOM,
					name: "Batch511 BOM Savepoint Clinic",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing({ target: schema.organizations.id });
			await tx
				.insert(schema.clinics)
				.values({
					id: CLINIC_BOM,
					organizationId: ORG_BOM,
					name: "Филиал Склад",
					timezone: "UTC",
				})
				.onConflictDoNothing({ target: schema.clinics.id });
			await tx
				.insert(schema.users)
				.values({
					id: DOC_BOM,
					organizationId: ORG_BOM,
					fullName: "Врач Наряд Б511",
					role: "doctor",
					isMedicalWorker: true,
					isActive: true,
				})
				.onConflictDoNothing({ target: schema.users.id });
			await tx
				.insert(schema.patients)
				.values({
					id: PAT_BOM,
					organizationId: ORG_BOM,
					fullName: "Пациент Наряд Б511",
					birthDate: "1991-09-20",
				})
				.onConflictDoNothing({ target: schema.patients.id });
			await tx
				.insert(schema.serviceCatalogItems)
				.values({
					id: SERVICE_BOM,
					organizationId: ORG_BOM,
					code: "B511-BOM-SVC",
					title: "Пломба с техкартой",
					priceKopecks: 500_000n,
					basePriceKopecks: 500_000n,
				})
				.onConflictDoNothing({ target: schema.serviceCatalogItems.id });
			await tx
				.insert(schema.inventoryItems)
				.values({
					id: INV_ITEM_BOM,
					organizationId: ORG_BOM,
					name: "Материал для теста savepoint",
					unit: "шт",
					stockQuantity: "10.000",
					currentQty: "10.000",
					minQty: "1.000",
					criticalThreshold: "1.000",
					unitCostKopecks: 100_000n,
					pricePerUnitKopecks: 100_000n,
				})
				.onConflictDoNothing({ target: schema.inventoryItems.id });
			await tx
				.insert(schema.procedureTechCards)
				.values({
					id: TECH_CARD_BOM,
					organizationId: ORG_BOM,
					serviceId: SERVICE_BOM,
					serviceCode: "B511-BOM-SVC",
					title: "Техкарта Б511",
					status: "active",
				})
				.onConflictDoNothing({ target: schema.procedureTechCards.id });
			await tx
				.insert(schema.procedureTechCardItems)
				.values({
					id: fixtureUuid(NS, 67),
					techCardId: TECH_CARD_BOM,
					inventoryItemId: INV_ITEM_BOM,
					quantity: "1.0000",
					unit: "шт",
				})
				.onConflictDoNothing({ target: schema.procedureTechCardItems.id });
			const [existingBadBatch] = await tx
				.select({ id: schema.stockBatches.id })
				.from(schema.stockBatches)
				.where(eq(schema.stockBatches.id, BATCH_BOM_BAD))
				.limit(1);
			if (existingBadBatch) {
				await tx
					.update(schema.stockBatches)
					.set({ remainingQty: "10.000", status: "active" })
					.where(eq(schema.stockBatches.id, BATCH_BOM_BAD));
			} else {
				try {
					await withSavepoint(tx, async (spTx) => {
						await spTx.insert(schema.stockBatches).values({
							id: BATCH_BOM_BAD,
							organizationId: ORG_BOM,
							inventoryItemId: INV_ITEM_BOM,
							batchNumber: "BAD-COST-B511",
							expirationDate: "2028-12-31",
							initialQty: "10.000",
							remainingQty: "10.000",
							purchasePricePerUnitKopecks: -500n,
							purchasePricePerUnit: "-5.00",
							status: "active",
						});
					});
				} catch {
					// Fallback if PG CHECK constraint blocks negative purchase price:
					// force incompatible unit conversion error inside deductForVisit.
					await tx.insert(schema.stockBatches).values({
						id: BATCH_BOM_BAD,
						organizationId: ORG_BOM,
						inventoryItemId: INV_ITEM_BOM,
						batchNumber: "BAD-UNIT-B511",
						expirationDate: "2028-12-31",
						initialQty: "10.000",
						remainingQty: "10.000",
						purchasePricePerUnitKopecks: 100_000n,
						purchasePricePerUnit: "1000.00",
						status: "active",
					});
					await tx
						.update(schema.procedureTechCardItems)
						.set({ unit: "л" })
						.where(eq(schema.procedureTechCardItems.techCardId, TECH_CARD_BOM));
				}
			}
			await tx.insert(schema.visits).values([
				{
					id: VISIT_BOM_COMPLETE,
					organizationId: ORG_BOM,
					patientId: PAT_BOM,
					status: "draft",
				},
				{
					id: VISIT_BOM_APPLY,
					organizationId: ORG_BOM,
					patientId: PAT_BOM,
					status: "draft",
				},
			]);
			await tx.insert(schema.treatmentItems).values({
				organizationId: ORG_BOM,
				patientId: PAT_BOM,
				visitId: VISIT_BOM_COMPLETE,
				serviceId: SERVICE_BOM,
				toothCode: "36",
				title: "Пломба с техкартой",
				priceKopecks: 500_000n,
				unitPriceKopecks: 500_000n,
				status: "in_progress",
			});
			await tx
				.insert(schema.treatmentPlans)
				.values({
					id: PLAN_BOM,
					organizationId: ORG_BOM,
					patientId: PAT_BOM,
					name: "План Б511",
					status: "Approved",
				})
				.onConflictDoNothing({ target: schema.treatmentPlans.id });
			await tx
				.insert(schema.treatmentPlanItemsNew)
				.values({
					id: PLAN_ITEM_BOM,
					organizationId: ORG_BOM,
					planId: PLAN_BOM,
					priceId: `${SERVICE_BOM}::Пломба с техкартой`,
					name: "Пломба с техкартой",
					quantity: 1,
					price: "5000.00",
					discount: "0.00",
					priceKopecks: 500_000n,
					discountKopecks: 0n,
				})
				.onConflictDoNothing({ target: schema.treatmentPlanItemsNew.id });
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_TEAM, ORG_SOLO, ORG_ZTL, ORG_BATCH, ORG_BOM, ORG_MSK, ORG_VLAT]);
		await endPool();
	});

	it("1. get_clinic_operations_snapshot filters expired, foreign-domain & targetRoles BEFORE LIMIT for non-solo doctor and solo_doctor", async () => {
		const docRes = await handleGetClinicOpsSnapshot(
			{ sections: ["alerts"], limitPerSection: 10 },
			{ organizationId: ORG_TEAM, userId: DOC_TEAM, userRole: "doctor", clinicMode: "small_clinic" },
		);
		assert.equal(docRes.success, true);
		if (!docRes.success) return;
		assert.deepEqual(
			docRes.activeAlerts.map((a) => a.id),
			[alertIds.teamDoctorOk],
			"Non-solo doctor must see only active non-expired doctor-targeted clinical alerts",
		);

		// SQL filtering BEFORE LIMIT: newest row is weekly_retention, limitPerSection=1 must still return doctor's alert
		const docLimited = await handleGetClinicOpsSnapshot(
			{ sections: ["alerts"], limitPerSection: 1 },
			{ organizationId: ORG_TEAM, userId: DOC_TEAM, userRole: "doctor", clinicMode: "small_clinic" },
		);
		assert.equal(docLimited.success, true);
		if (!docLimited.success) return;
		assert.deepEqual(docLimited.activeAlerts.map((a) => a.id), [alertIds.teamDoctorOk]);

		// Owner sees all non-expired alerts (7 of 8; teamExpired excluded)
		const ownerRes = await handleGetClinicOpsSnapshot(
			{ sections: ["alerts"], limitPerSection: 20 },
			{ organizationId: ORG_TEAM, userId: OWNER_TEAM, userRole: "owner", clinicMode: "small_clinic" },
		);
		assert.equal(ownerRes.success, true);
		if (!ownerRes.success) return;
		const ownerIds = new Set(ownerRes.activeAlerts.map((a) => a.id));
		assert.equal(ownerIds.has(alertIds.teamExpired), false);
		assert.equal(ownerIds.size, 7);

		// Registrar sees unbilled admin alert + duplicate_payment + explicitly targeted patient_reply_opt_out,
		// NOT doctor-only / weekly_retention / sanpin / fail-closed empty-targetRoles opt-out (Batch548 ELSE false)
		const regRes = await handleGetClinicOpsSnapshot(
			{ sections: ["alerts"], limitPerSection: 20 },
			{ organizationId: ORG_TEAM, userId: REG_TEAM, userRole: "registrar", clinicMode: "small_clinic" },
		);
		assert.equal(regRes.success, true);
		if (!regRes.success) return;
		const regIds = new Set(regRes.activeAlerts.map((a) => a.id));
		assert.equal(regIds.has(alertIds.teamUnbilledAdmin), true);
		assert.equal(regIds.has(alertIds.teamDupPayment), true);
		assert.equal(regIds.has(alertIds.teamPatientOptOutRegistrar), true);
		assert.equal(regIds.has(alertIds.teamPatientOptOut), false, "Fail-closed B548: empty targetRoles must be hidden from registrar");
		assert.equal(regIds.has(alertIds.teamDoctorOk), false);
		assert.equal(regIds.has(alertIds.teamWeeklyRetention), false);
		assert.equal(regIds.has(alertIds.teamSanpinNoRoles), false);

		// Assistant does NOT see sanpin_inventory with empty payloadJson (fail-closed B548 ELSE false)
		const asstRes = await handleGetClinicOpsSnapshot(
			{ sections: ["alerts"], limitPerSection: 20 },
			{ organizationId: ORG_TEAM, userId: ASST_TEAM, userRole: "assistant", clinicMode: "small_clinic" },
		);
		assert.equal(asstRes.success, true);
		if (!asstRes.success) return;
		assert.deepEqual(asstRes.activeAlerts.map((a) => a.id), []);

		// Manager sees weekly_retention and explicitly targeted patient_reply_opt_out, NOT empty targetRoles or doctor-only
		const mgrRes = await handleGetClinicOpsSnapshot(
			{ sections: ["alerts"], limitPerSection: 20 },
			{ organizationId: ORG_TEAM, userId: MGR_TEAM, userRole: "manager", clinicMode: "small_clinic" },
		);
		assert.equal(mgrRes.success, true);
		if (!mgrRes.success) return;
		const mgrIds = new Set(mgrRes.activeAlerts.map((a) => a.id));
		assert.equal(mgrIds.has(alertIds.teamWeeklyRetention), true);
		assert.equal(mgrIds.has(alertIds.teamPatientOptOutRegistrar), true);
		assert.equal(mgrIds.has(alertIds.teamPatientOptOut), false);
		assert.equal(mgrIds.has(alertIds.teamDoctorOk), false);

		// Solo doctor (passing stale clinicMode="small_clinic" to prove DB organizations.clinicMode wins):
		// empty targetRoles stay hidden under fail-closed B548 ELSE false
		const soloRes = await handleGetClinicOpsSnapshot(
			{ sections: ["alerts"], limitPerSection: 20 },
			{ organizationId: ORG_SOLO, userId: DOC_SOLO, userRole: "doctor", clinicMode: "small_clinic" },
		);
		assert.equal(soloRes.success, true);
		if (!soloRes.success) return;
		const soloIds = new Set(soloRes.activeAlerts.map((a) => a.id));
		assert.equal(soloIds.has(alertIds.soloDoctorOk), true);
		assert.equal(soloIds.has(alertIds.soloSanpinNoRoles), false, "Fail-closed B548: empty targetRoles must stay hidden even in solo_doctor");
		assert.equal(soloIds.has(alertIds.soloWeeklyRetention), true);
		assert.equal(soloIds.has(alertIds.soloForeignRoles), false);
		assert.equal(soloIds.has(alertIds.soloExpired), false);
		assert.equal(soloIds.size, 2);

		// Solo owner also sees solo weekly_retention (Batch534)
		const soloOwnerRes = await handleGetClinicOpsSnapshot(
			{ sections: ["alerts"], limitPerSection: 20 },
			{ organizationId: ORG_SOLO, userId: DOC_SOLO, userRole: "owner", clinicMode: "small_clinic" },
		);
		assert.equal(soloOwnerRes.success, true);
		if (!soloOwnerRes.success) return;
		assert.equal(
			soloOwnerRes.activeAlerts.some((a) => a.id === alertIds.soloWeeklyRetention),
			true,
		);
	});

	it("2. UNBILLED_COMPLETED_VISIT does not auto-resolve yesterday's 23:30 visit at 00:05 and handles multi-visit appointments", async () => {
		await materializeOrganizationActionTasks(ORG_TEAM, {
			now: beforeMidnight,
			timezone: "UTC",
		});

		const afterMidnightRes = await materializeOrganizationActionTasks(ORG_TEAM, {
			now: afterMidnight,
			timezone: "UTC",
		});
		assert.equal(afterMidnightRes.unbilledVisits.autoResolved, 0);

		const alerts = await withTenantReadCtx(ORG_TEAM, (tx) =>
			tx
				.select()
				.from(schema.proactiveClinicalAlerts)
				.where(
					and(
						eq(schema.proactiveClinicalAlerts.organizationId, ORG_TEAM),
						eq(schema.proactiveClinicalAlerts.alertDomain, "emr_savior"),
					),
				),
		);
		const byKey = new Map(alerts.map((a) => [a.dedupeKey, a]));

		// Yesterday 23:30 unbilled stays active after midnight!
		const midnightAlert = byKey.get(`unbilled_appt_${APPT_MIDNIGHT}`);
		assert.ok(midnightAlert);
		assert.equal(midnightAlert.status, "active");

		// >30d old appointment excluded
		assert.equal(byKey.get(`unbilled_appt_${APPT_OLD_32D}`), undefined);

		// Multi-visit appointment keeps earlier unbilled priced visit (not overwritten by later billed visit)
		const multiPricedAlert = byKey.get(`unbilled_appt_${APPT_MULTI_PRICED}`);
		assert.ok(multiPricedAlert);
		assert.equal(multiPricedAlert.status, "active");
		assert.equal(multiPricedAlert.visitId, VISIT_M1_UNBILLED_PRICED);
		assert.equal(multiPricedAlert.payloadJson.hasTreatmentItems, true);

		// Multi-visit appointment where one visit is empty and another is billed stays clean (no alert)
		assert.equal(byKey.get(`unbilled_appt_${APPT_MULTI_BILLED}`), undefined);

		// Paying yesterday's visit resolves its alert deterministically
		await withTenantWriteCtx(ORG_TEAM, async (tx) => {
			await tx.insert(schema.patientInvoices).values({
				id: INVOICE_MIDNIGHT_LATER,
				organizationId: ORG_TEAM,
				patientId: PAT_TEAM,
				visitId: VISIT_MIDNIGHT,
				totalPriceKopecks: 450_000n,
				status: "paid",
			});
		});
		await materializeOrganizationActionTasks(ORG_TEAM, {
			now: afterMidnight,
			timezone: "UTC",
		});
		const [resolvedMidnight] = await withTenantReadCtx(ORG_TEAM, (tx) =>
			tx
				.select({ status: schema.proactiveClinicalAlerts.status })
				.from(schema.proactiveClinicalAlerts)
				.where(
					and(
						eq(schema.proactiveClinicalAlerts.organizationId, ORG_TEAM),
						eq(schema.proactiveClinicalAlerts.alertDomain, "emr_savior"),
						eq(schema.proactiveClinicalAlerts.dedupeKey, `unbilled_appt_${APPT_MIDNIGHT}`),
					),
				),
		);
		assert.equal(resolvedMidnight?.status, "resolved");
	});

	it("3. ztl_alert_ skips auto-resolve when orderRows hits maxPerDomain * 2; batch upsert handles >100 rows cleanly", async () => {
		const resCapped = await materializeOrganizationActionTasks(ORG_ZTL, {
			now: afterMidnight,
			timezone: "UTC",
			maxPerDomain: 2,
		});
		assert.equal(resCapped.ztlOverdue.autoResolved, 0);

		const [stillActive] = await withTenantReadCtx(ORG_ZTL, (tx) =>
			tx
				.select({ status: schema.proactiveClinicalAlerts.status })
				.from(schema.proactiveClinicalAlerts)
				.where(
					and(
						eq(schema.proactiveClinicalAlerts.organizationId, ORG_ZTL),
						eq(schema.proactiveClinicalAlerts.id, alertIds.ztlStaleAlert),
					),
				),
		);
		assert.equal(stillActive?.status, "active", "Stale ztl_alert_ must stay active when orderRows === maxPerDomain * 2");

		// Drop orderRows from 4 to 3 (< 2 * 2) -> stale alert resolves
		await withTenantWriteCtx(ORG_ZTL, async (tx) => {
			await tx
				.update(schema.labOrders)
				.set({ status: "completed" })
				.where(and(eq(schema.labOrders.organizationId, ORG_ZTL), eq(schema.labOrders.id, LAB_ORDER_4)));
		});
		await materializeOrganizationActionTasks(ORG_ZTL, {
			now: afterMidnight,
			timezone: "UTC",
			maxPerDomain: 2,
		});
		const [resolvedAfter] = await withTenantReadCtx(ORG_ZTL, (tx) =>
			tx
				.select({ status: schema.proactiveClinicalAlerts.status })
				.from(schema.proactiveClinicalAlerts)
				.where(
					and(
						eq(schema.proactiveClinicalAlerts.organizationId, ORG_ZTL),
						eq(schema.proactiveClinicalAlerts.id, alertIds.ztlStaleAlert),
					),
				),
		);
		assert.equal(resolvedAfter?.status, "resolved");

		// Multi-chunk batch upsert (>100 rows)
		const batchRes = await materializeOrganizationActionTasks(ORG_BATCH, {
			now: afterMidnight,
			timezone: "UTC",
			maxPerDomain: 120,
		});
		assert.equal(batchRes.unmatchedImaging.active, 105);
		assert.equal(batchRes.unmatchedImaging.upserted, 105);
		const persistedRows = await withTenantReadCtx(ORG_BATCH, (tx) =>
			tx
				.select({ id: schema.proactiveClinicalAlerts.id })
				.from(schema.proactiveClinicalAlerts)
				.where(
					and(
						eq(schema.proactiveClinicalAlerts.organizationId, ORG_BATCH),
						eq(schema.proactiveClinicalAlerts.alertDomain, "unmatched_imaging"),
					),
				),
		);
		assert.equal(persistedRows.length, 105);
	});

	it("4. settings_ops.test_connection is taintLocked and hard_lock in domainCatalog & blocked by ToolDispatcher", async () => {
		const spec = findCrmActionSpec("settings_ops", "test_connection");
		assert.ok(spec);
		assert.equal(spec.taintLocked, true);
		assert.equal(spec.riskLevel, "hard_lock");

		const taintedDispatcher = new ToolDispatcher(
			{
				organizationId: ORG_TEAM,
				userId: OWNER_TEAM,
				userRole: "owner",
				clinicMode: "small_clinic",
				runtimeMode: "web_browser",
				untrustedDataTainted: true,
			},
			false,
			undefined,
			"autonomous",
		);
		const taintedRes = await taintedDispatcher.dispatchToolCall({
			id: "call-b511-tainted",
			type: "function",
			function: {
				name: "crm_call",
				arguments: JSON.stringify({
					domain: "settings_ops",
					action: "test_connection",
					args: {
						targetUrl: "http://127.0.0.1:4100/health",
						allowPrivateLan: true,
						confirmed: true,
					},
				}),
			},
		});
		assert.equal(taintedRes.isConfirmationRequired, true);
		assert.equal(Reflect.get(Object(taintedRes.result), "code"), "TAINT_LOCKED");
		assert.equal(Reflect.get(Object(taintedRes.result), "taintLocked"), true);

		const untaintedDispatcher = new ToolDispatcher(
			{
				organizationId: ORG_TEAM,
				userId: OWNER_TEAM,
				userRole: "owner",
				clinicMode: "small_clinic",
				runtimeMode: "web_browser",
				untrustedDataTainted: false,
			},
			false,
			undefined,
			"autonomous",
		);
		const hardLockRes = await untaintedDispatcher.dispatchToolCall({
			id: "call-b511-hardlock",
			type: "function",
			function: {
				name: "crm_call",
				arguments: JSON.stringify({
					domain: "settings_ops",
					action: "test_connection",
					args: {
						targetUrl: "https://example.org/api",
						confirmed: true,
					},
				}),
			},
		});
		assert.equal(hardLockRes.isConfirmationRequired, true);
		assert.equal(Reflect.get(Object(hardLockRes.result), "code"), "CONFIRMATION_REQUIRED");
	});

	it("5. VisitWorkOrderService isolates deductForVisit inside withSavepoint for both completeVisitWorkOrder and applyPlanItemsToVisit", async () => {
		const completeRes = await VisitWorkOrderService.completeVisitWorkOrder({
			organizationId: ORG_BOM,
			visitId: VISIT_BOM_COMPLETE,
			actorUserId: DOC_BOM,
			status: "signed",
		});
		assert.equal(completeRes.status, "signed");
		assert.equal(completeRes.warning, "bom_deduct_failed");
		assert.deepEqual(completeRes.deductions, []);

		const [completedVisit] = await withTenantReadCtx(ORG_BOM, (tx) =>
			tx
				.select({ status: schema.visits.status })
				.from(schema.visits)
				.where(eq(schema.visits.id, VISIT_BOM_COMPLETE)),
		);
		assert.equal(completedVisit?.status, "signed");

		const [batchAfterComplete] = await withTenantReadCtx(ORG_BOM, (tx) =>
			tx
				.select({ remainingQty: schema.stockBatches.remainingQty })
				.from(schema.stockBatches)
				.where(eq(schema.stockBatches.id, BATCH_BOM_BAD)),
		);
		assert.equal(Number(batchAfterComplete?.remainingQty), 10);

		const applyRes = await VisitWorkOrderService.applyPlanItemsToVisit({
			organizationId: ORG_BOM,
			visitId: VISIT_BOM_APPLY,
			planId: PLAN_BOM,
			itemIds: [PLAN_ITEM_BOM],
			actorUserId: DOC_BOM,
			autoDeductMaterials: true,
		});
		assert.equal(applyRes.transferredItemsCount, 1);
		assert.equal(applyRes.warning, "bom_deduct_failed");

		const appliedRows = await withTenantReadCtx(ORG_BOM, (tx) =>
			tx
				.select({ id: schema.treatmentItems.id })
				.from(schema.treatmentItems)
				.where(eq(schema.treatmentItems.visitId, VISIT_BOM_APPLY)),
		);
		assert.equal(appliedRows.length, 1);

		const [batchAfterApply] = await withTenantReadCtx(ORG_BOM, (tx) =>
			tx
				.select({ remainingQty: schema.stockBatches.remainingQty })
				.from(schema.stockBatches)
				.where(eq(schema.stockBatches.id, BATCH_BOM_BAD)),
		);
		assert.equal(Number(batchAfterApply?.remainingQty), 10);
		const [auditRow] = await withTenantReadCtx(ORG_BOM, (tx) =>
			tx
				.select({ meta: schema.clinicalAuditLogs.meta })
				.from(schema.clinicalAuditLogs)
				.where(
					and(
						eq(schema.clinicalAuditLogs.organizationId, ORG_BOM),
						eq(schema.clinicalAuditLogs.entityId, VISIT_BOM_COMPLETE),
						eq(schema.clinicalAuditLogs.action, "COMPLETE_VISIT_WORK_ORDER"),
					),
				)
				.orderBy(desc(schema.clinicalAuditLogs.createdAt))
				.limit(1),
		);
		assert.ok(auditRow, "COMPLETE_VISIT_WORK_ORDER audit row must be recorded even when BOM fails");
		assert.equal(Reflect.get(Object(auditRow.meta), "bomDeductFailed"), true);
		assert.equal(Reflect.get(Object(auditRow.meta), "warning"), "bom_deduct_failed");
	});

	it("6. UNBILLED_COMPLETED_VISIT keeps yesterday 23:30 active past 00:05 in both Europe/Moscow and Asia/Vladivostok", async () => {
		const tzCases = [
			{
				orgId: ORG_MSK,
				clinicId: fixtureUuid(NS, 201),
				docId: fixtureUuid(NS, 202),
				patId: fixtureUuid(NS, 203),
				svcId: fixtureUuid(NS, 204),
				apptId: fixtureUuid(NS, 205),
				visitId: fixtureUuid(NS, 206),
				timezone: "Europe/Moscow",
				// 2026-12-29 23:30 MSK (UTC+3) = 2026-12-29T20:30:00Z
				yesterday2330Utc: new Date("2026-12-29T20:30:00.000Z"),
				beforeMidnightUtc: new Date("2026-12-29T20:45:00.000Z"),
				// 2026-12-30 00:05 MSK (UTC+3) = 2026-12-29T21:05:00Z
				afterMidnightUtc: new Date("2026-12-29T21:05:00.000Z"),
				expectedLocalClock: "23:30",
			},
			{
				orgId: ORG_VLAT,
				clinicId: fixtureUuid(NS, 211),
				docId: fixtureUuid(NS, 212),
				patId: fixtureUuid(NS, 213),
				svcId: fixtureUuid(NS, 214),
				apptId: fixtureUuid(NS, 215),
				visitId: fixtureUuid(NS, 216),
				timezone: "Asia/Vladivostok",
				// 2026-12-29 23:30 VLAT (UTC+10) = 2026-12-29T13:30:00Z
				yesterday2330Utc: new Date("2026-12-29T13:30:00.000Z"),
				beforeMidnightUtc: new Date("2026-12-29T13:45:00.000Z"),
				// 2026-12-30 00:05 VLAT (UTC+10) = 2026-12-29T14:05:00Z
				afterMidnightUtc: new Date("2026-12-29T14:05:00.000Z"),
				expectedLocalClock: "23:30",
			},
		] as const;

		await purgeFixtureOrganizations([ORG_MSK, ORG_VLAT]);
		for (const tc of tzCases) {
			await withTenantWriteCtx(tc.orgId, async (tx) => {
				await tx.insert(schema.organizations).values({
					id: tc.orgId,
					name: `Batch511 TZ ${tc.timezone}`,
					clinicMode: "small_clinic",
				});
				await tx.insert(schema.clinics).values({
					id: tc.clinicId,
					organizationId: tc.orgId,
					name: `Филиал ${tc.timezone}`,
					timezone: tc.timezone,
				});
				await tx.insert(schema.users).values({
					id: tc.docId,
					organizationId: tc.orgId,
					fullName: `Врач ${tc.timezone}`,
					role: "doctor",
					isMedicalWorker: true,
					isActive: true,
				});
				await tx.insert(schema.patients).values({
					id: tc.patId,
					organizationId: tc.orgId,
					fullName: `Пациент ${tc.timezone}`,
					birthDate: "1990-01-01",
				});
				await tx.insert(schema.serviceCatalogItems).values({
					id: tc.svcId,
					organizationId: tc.orgId,
					code: `B511-${tc.timezone.replace("/", "-")}`,
					title: "Приём ночной",
					priceKopecks: 300_000n,
					basePriceKopecks: 300_000n,
				});
				await tx.insert(schema.appointments).values({
					id: tc.apptId,
					organizationId: tc.orgId,
					patientId: tc.patId,
					doctorUserId: tc.docId,
					status: "completed",
					reason: "Терапия",
					startsAt: tc.yesterday2330Utc,
					endsAt: new Date(tc.yesterday2330Utc.getTime() + 25 * 60_000),
				});
				await tx.insert(schema.visits).values({
					id: tc.visitId,
					organizationId: tc.orgId,
					patientId: tc.patId,
					appointmentId: tc.apptId,
					status: "signed",
					doctorSummary: "Приём завершён.",
					createdAt: tc.yesterday2330Utc,
					updatedAt: tc.yesterday2330Utc,
				});
				await tx.insert(schema.treatmentItems).values({
					organizationId: tc.orgId,
					patientId: tc.patId,
					visitId: tc.visitId,
					serviceId: tc.svcId,
					toothCode: "26",
					title: "Приём ночной",
					priceKopecks: 300_000n,
					unitPriceKopecks: 300_000n,
				});
			});

			const beforeRes = await materializeOrganizationActionTasks(tc.orgId, {
				now: tc.beforeMidnightUtc,
				timezone: tc.timezone,
			});
			assert.equal(beforeRes.unbilledVisits.active, 1, `${tc.timezone}: must be active before midnight`);

			const afterRes = await materializeOrganizationActionTasks(tc.orgId, {
				now: tc.afterMidnightUtc,
				timezone: tc.timezone,
			});
			assert.equal(afterRes.unbilledVisits.active, 1, `${tc.timezone}: must remain active after 00:05`);
			assert.equal(afterRes.unbilledVisits.autoResolved, 0, `${tc.timezone}: must not auto-resolve at 00:05`);

			const [alertRow] = await withTenantReadCtx(tc.orgId, (tx) =>
				tx
					.select({
						status: schema.proactiveClinicalAlerts.status,
						message: schema.proactiveClinicalAlerts.message,
					})
					.from(schema.proactiveClinicalAlerts)
					.where(
						and(
							eq(schema.proactiveClinicalAlerts.organizationId, tc.orgId),
							eq(schema.proactiveClinicalAlerts.alertDomain, "emr_savior"),
							eq(schema.proactiveClinicalAlerts.dedupeKey, `unbilled_appt_${tc.apptId}`),
						),
					)
					.limit(1),
			);
			assert.equal(alertRow?.status, "active", `${tc.timezone}: alert row status must stay active`);
			assert.ok(
				alertRow?.message.includes(tc.expectedLocalClock),
				`${tc.timezone}: message must format local clock ${tc.expectedLocalClock}, got ${alertRow?.message}`,
			);
		}
	});
});
