import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import {
	exportOrdersToCsv,
	exportOrdersToTsv,
	exportPaymentsToCsv,
	generateUuidV7,
	type BankStatementOrder,
	type PaymentEntry,
} from "@dental/shared";
import { and, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { inMemoryBlacklist } from "../../db/patientArchiveReasonsAndBlacklistsQuery.js";
import * as schema from "../../db/schema.js";
import { registerDocumentTemplateRoutes } from "../../routes/documentTemplates.js";
import { registerFamilyGroupReadRoutes } from "../../routes/family/familyGroupReadRoutes.js";
import { registerFamilyWalletRoutes } from "../../routes/family/familyWalletRoutes.js";
import { deleteLabOrderHandler } from "../../routes/lab/ordersCrudModules/labOrderDeleteHandler.js";
import { putLabOrderHandler } from "../../routes/lab/ordersCrudModules/labOrderPutHandler.js";
import { batchPatchLabOrdersHandler } from "../../routes/lab/patchModules/labOrderBatchPatchHandler.js";
import { patchLabOrderHandler } from "../../routes/lab/patchModules/labOrderPatchHandler.js";
import { handleGetWarrantyPassport } from "../../routes/lab/pipelineModules/warrantyPassportHandler.js";
import { registerPeriodontogramRoutes } from "../../routes/periodontogram/index.js";
import { publicBudgetRoutes } from "../../routes/publicBudgetRoutes.js";
import { registerTasksRoutes } from "../../routes/tasks.js";
import { registerVisitHygieneRoutes } from "../../routes/visits/visitHygieneRoutes.js";
import { invalidateStaffSessionCache } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { PatientArchivePreconditionError, PatientArchiveReasonService } from "../../services/patients/PatientArchiveReasonService.js";
import { wsBroker } from "../../services/websocketBroker.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch428-${crypto.randomUUID().slice(0, 8)}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 3);
const CLINIC_B = fixtureUuid(NS, 4);
const CHAIR_A = fixtureUuid(NS, 5);
const CHAIR_B = fixtureUuid(NS, 6);
const DOCTOR_A = fixtureUuid(NS, 7);
const ADMIN_A = fixtureUuid(NS, 8);
const DOCTOR_B = fixtureUuid(NS, 9);

const PAT_DECEASED = fixtureUuid(NS, 10);
const PAT_RELOCATION = fixtureUuid(NS, 11);
const PAT_BUDGET = fixtureUuid(NS, 12);
const PAT_ORG_B = fixtureUuid(NS, 13);

const APPT_FUTURE_PLANNED = fixtureUuid(NS, 20);
const APPT_FUTURE_CONFIRMED = fixtureUuid(NS, 21);
const APPT_FUTURE_ARRIVED = fixtureUuid(NS, 22);
const APPT_FUTURE_IN_TREATMENT = fixtureUuid(NS, 23);
const APPT_PAST_COMPLETED = fixtureUuid(NS, 24);
const APPT_PAST_PLANNED = fixtureUuid(NS, 27);
const APPT_RELOC_FUTURE = fixtureUuid(NS, 25);
const APPT_ORG_B_FUTURE = fixtureUuid(NS, 26);

const TOKEN_VALID = `b428_valid_${crypto.randomBytes(12).toString("hex")}`;
const TOKEN_OVERFLOW = `b428_ovflw_${crypto.randomBytes(12).toString("hex")}`;
const TOKEN_OVERFLOW_DISCOUNT = `b428_ovdsc_${crypto.randomBytes(12).toString("hex")}`;
const TOKEN_OVERFLOW_NET = `b428_ovnet_${crypto.randomBytes(12).toString("hex")}`;
const TOKEN_FRAC_ITEM = `b428_frac_${crypto.randomBytes(12).toString("hex")}`;

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const OVERFLOW_KOPECKS = MAX_SAFE + 1n;

const wsEvents: Array<{ orgId: string; type: string; payload: unknown }> = [];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

describe(
	"Batch428 — PublicBudget safe kopecks, Deceased cancel future appointments, CSV SSOT, UUID_REGEX wave 1 (PG18 + FORCE RLS)",
	{ concurrency: 1 },
	() => {
		let app: FastifyInstance;
		let doctorHeaders: Record<string, string> = {};
		let adminHeaders: Record<string, string> = {};
		let lastRouteError: unknown = null;
		let originalBroadcast: typeof wsBroker.broadcastToOrganization;

		before(async () => {
			originalBroadcast = wsBroker.broadcastToOrganization.bind(wsBroker);
			wsBroker.broadcastToOrganization = (orgId, event) => {
				const rawType = isRecord(event) ? Reflect.get(event, "type") : undefined;
				const rawPayload = isRecord(event) ? Reflect.get(event, "payload") : undefined;
				wsEvents.push({
					orgId,
					type: typeof rawType === "string" ? rawType : "unknown",
					payload: rawPayload,
				});
			};

			await purgeFixtureOrganizations([ORG_A, ORG_B]);

			const nowMs = Date.now();
			const dayMs = 24 * 60 * 60 * 1000;
			const future = (days: number, durationMin = 30) => {
				const start = new Date(nowMs + days * dayMs);
				const end = new Date(start.getTime() + durationMin * 60_000);
				return { startsAt: start, endsAt: end };
			};
			const past = (days: number, durationMin = 30) => {
				const start = new Date(nowMs - days * dayMs);
				const end = new Date(start.getTime() + durationMin * 60_000);
				return { startsAt: start, endsAt: end };
			};

			await withFixtureTenant(ORG_B, async (tx) => {
				await tx.insert(schema.organizations).values({
					id: ORG_B,
					name: "Batch428 Org B",
				});
				await tx.insert(schema.clinics).values({
					id: CLINIC_B,
					organizationId: ORG_B,
					name: "Филиал B",
					timezone: "Europe/Moscow",
				});
				await tx.insert(schema.chairs).values({
					id: CHAIR_B,
					organizationId: ORG_B,
					clinicId: CLINIC_B,
					name: "Кресло B1",
				});
				await tx.insert(schema.users).values({
					id: DOCTOR_B,
					organizationId: ORG_B,
					fullName: "Врач B Batch428",
					role: "doctor",
					isActive: true,
				});
				await tx.insert(schema.patients).values({
					id: PAT_ORG_B,
					organizationId: ORG_B,
					fullName: "Пациент Org B",
					phone: "+79990004289",
					status: "active",
				});
				const bSlot = future(2);
				await tx.insert(schema.appointments).values({
					id: APPT_ORG_B_FUTURE,
					organizationId: ORG_B,
					patientId: PAT_ORG_B,
					doctorUserId: DOCTOR_B,
					chairId: CHAIR_B,
					status: "planned",
					startsAt: bSlot.startsAt,
					endsAt: bSlot.endsAt,
				});
			});

			await withFixtureTenant(ORG_A, async (tx) => {
				await tx.insert(schema.organizations).values({
					id: ORG_A,
					name: "Batch428 Org A",
				});
				await tx.insert(schema.clinics).values({
					id: CLINIC_A,
					organizationId: ORG_A,
					name: "Филиал A",
					timezone: "Europe/Moscow",
				});
				await tx.insert(schema.chairs).values({
					id: CHAIR_A,
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					name: "Кресло A1",
				});
				await tx.insert(schema.users).values([
					{
						id: DOCTOR_A,
						organizationId: ORG_A,
						fullName: "Врач A Batch428",
						role: "doctor",
						isActive: true,
						canSignMedicalRecords: true,
						isMedicalWorker: true,
					},
					{
						id: ADMIN_A,
						organizationId: ORG_A,
						fullName: "Админ A Batch428",
						role: "admin",
						isActive: true,
					},
				]);
				await tx.insert(schema.patients).values([
					{
						id: PAT_DECEASED,
						organizationId: ORG_A,
						fullName: "Пациент Архив Смерть",
						phone: "+79990004281",
						status: "active",
					},
					{
						id: PAT_RELOCATION,
						organizationId: ORG_A,
						fullName: "Пациент Переезд",
						phone: "+79990004282",
						status: "active",
					},
					{
						id: PAT_BUDGET,
						organizationId: ORG_A,
						fullName: "Пациент Смета",
						phone: "+79990004283",
						status: "active",
					},
				]);

				const sPlanned = future(2);
				const sConfirmed = future(3);
				const sArrived = future(4);
				const sInTreatment = future(5);
				const sCompleted = past(2);
				const sPastPlanned = past(3);
				const sReloc = future(6);
				await tx.insert(schema.appointments).values([
					{
						id: APPT_FUTURE_PLANNED,
						organizationId: ORG_A,
						patientId: PAT_DECEASED,
						doctorUserId: DOCTOR_A,
						chairId: CHAIR_A,
						status: "planned",
						startsAt: sPlanned.startsAt,
						endsAt: sPlanned.endsAt,
						comment: "Консультация",
					},
					{
						id: APPT_FUTURE_CONFIRMED,
						organizationId: ORG_A,
						patientId: PAT_DECEASED,
						doctorUserId: DOCTOR_A,
						chairId: CHAIR_A,
						status: "confirmed",
						startsAt: sConfirmed.startsAt,
						endsAt: sConfirmed.endsAt,
					},
					{
						id: APPT_FUTURE_ARRIVED,
						organizationId: ORG_A,
						patientId: PAT_DECEASED,
						doctorUserId: DOCTOR_A,
						chairId: CHAIR_A,
						status: "arrived",
						startsAt: sArrived.startsAt,
						endsAt: sArrived.endsAt,
					},
					{
						id: APPT_FUTURE_IN_TREATMENT,
						organizationId: ORG_A,
						patientId: PAT_DECEASED,
						doctorUserId: DOCTOR_A,
						chairId: CHAIR_A,
						status: "in_treatment",
						startsAt: sInTreatment.startsAt,
						endsAt: sInTreatment.endsAt,
					},
					{
						id: APPT_PAST_COMPLETED,
						organizationId: ORG_A,
						patientId: PAT_DECEASED,
						doctorUserId: DOCTOR_A,
						chairId: CHAIR_A,
						status: "completed",
						startsAt: sCompleted.startsAt,
						endsAt: sCompleted.endsAt,
					},
					{
						id: APPT_PAST_PLANNED,
						organizationId: ORG_A,
						patientId: PAT_DECEASED,
						doctorUserId: DOCTOR_A,
						chairId: CHAIR_A,
						status: "planned",
						startsAt: sPastPlanned.startsAt,
						endsAt: sPastPlanned.endsAt,
					},
					{
						id: APPT_RELOC_FUTURE,
						organizationId: ORG_A,
						patientId: PAT_RELOCATION,
						doctorUserId: DOCTOR_A,
						chairId: CHAIR_A,
						status: "planned",
						startsAt: sReloc.startsAt,
						endsAt: sReloc.endsAt,
					},
				]);

				await tx.insert(schema.communicationOutbox).values({
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					patientId: PAT_DECEASED,
					channel: "sms",
					intent: "appointment_confirmation",
					scope: "service",
					recipientAddress: "+79990004281",
					body: "Напоминание о приёме",
					status: "queued",
					dedupeKey: `reminder:${APPT_FUTURE_CONFIRMED}:24h`,
				});

				const validUntil = new Date(nowMs + 7 * dayMs);
				await tx.insert(schema.portalBudgetTokens).values([
					{
						token: TOKEN_VALID,
						organizationId: ORG_A,
						patientId: PAT_BUDGET,
						doctorId: DOCTOR_A,
						status: "sent",
						clinicName: "Клиника Batch428",
						doctorName: "Врач A",
						patientFirstName: "Пациент",
						authMethod: "none",
						items: [{ title: "Пломба", priceKopecks: 150000, discountKopecks: 20000 }],
						totalPriceKopecks: 150000n,
						discountKopecks: 20000n,
						netTotalKopecks: 130000n,
						validUntil,
					},
					{
						token: TOKEN_OVERFLOW,
						organizationId: ORG_A,
						patientId: PAT_BUDGET,
						doctorId: DOCTOR_A,
						status: "sent",
						clinicName: "Клиника Batch428",
						doctorName: "Врач A",
						patientFirstName: "Пациент",
						authMethod: "none",
						items: [{ title: "Сверхлимит total", priceKopecks: 1000, discountKopecks: 0 }],
						totalPriceKopecks: OVERFLOW_KOPECKS,
						discountKopecks: 0n,
						netTotalKopecks: 100n,
						validUntil,
					},
					{
						token: TOKEN_OVERFLOW_DISCOUNT,
						organizationId: ORG_A,
						patientId: PAT_BUDGET,
						doctorId: DOCTOR_A,
						status: "sent",
						clinicName: "Клиника Batch428",
						doctorName: "Врач A",
						patientFirstName: "Пациент",
						authMethod: "none",
						items: [{ title: "Сверхлимит discount", priceKopecks: 1000, discountKopecks: 0 }],
						totalPriceKopecks: 100n,
						discountKopecks: OVERFLOW_KOPECKS,
						netTotalKopecks: 100n,
						validUntil,
					},
					{
						token: TOKEN_OVERFLOW_NET,
						organizationId: ORG_A,
						patientId: PAT_BUDGET,
						doctorId: DOCTOR_A,
						status: "sent",
						clinicName: "Клиника Batch428",
						doctorName: "Врач A",
						patientFirstName: "Пациент",
						authMethod: "none",
						items: [{ title: "Сверхлимит net", priceKopecks: 1000, discountKopecks: 0 }],
						totalPriceKopecks: 100n,
						discountKopecks: 0n,
						netTotalKopecks: OVERFLOW_KOPECKS,
						validUntil,
					},
					{
						token: TOKEN_FRAC_ITEM,
						organizationId: ORG_A,
						patientId: PAT_BUDGET,
						doctorId: DOCTOR_A,
						status: "sent",
						clinicName: "Клиника Batch428",
						doctorName: "Врач A",
						patientFirstName: "Пациент",
						authMethod: "none",
						items: [{ title: "Дробные копейки", priceKopecks: 12.5, discountKopecks: 0 }],
						totalPriceKopecks: 12n,
						discountKopecks: 0n,
						netTotalKopecks: 12n,
						validUntil,
					},
				]);
			});

			const doctorSession = await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: DOCTOR_A,
					fullName: "Врач A Batch428",
					role: "doctor",
					canSignMedicalRecords: true,
					isMedicalWorker: true,
				},
			});
			const adminSession = await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: ADMIN_A,
					fullName: "Админ A Batch428",
					role: "admin",
				},
			});
			doctorHeaders = {
				"x-dente-staff-token": doctorSession.staffToken,
			};
			adminHeaders = {
				"x-dente-staff-token": adminSession.staffToken,
			};

			app = createTenantTestApp();
			app.addHook("onError", async (_req, _reply, err) => {
				lastRouteError = err;
			});
			await app.register(publicBudgetRoutes);
			await registerDocumentTemplateRoutes(app);
			registerFamilyGroupReadRoutes(app);
			registerFamilyWalletRoutes(app);
			await registerPeriodontogramRoutes(app);
			await registerTasksRoutes(app);
			registerVisitHygieneRoutes(app);
			app.delete("/api/lab/orders/:id", async (req, reply) => deleteLabOrderHandler(req, reply));
			app.put("/api/lab/orders/:id", async (req, reply) => putLabOrderHandler(req, reply));
			app.patch("/api/lab/orders/batch", async (req, reply) => batchPatchLabOrdersHandler(req, reply));
			app.patch("/api/lab/orders/:id", async (req, reply) => patchLabOrderHandler(req, reply));
			app.get("/api/lab/orders/:id/warranty-passport", async (req, reply) =>
				handleGetWarrantyPassport(req, reply),
			);
			await app.ready();
		});

		after(async () => {
			wsBroker.broadcastToOrganization = originalBroadcast;
			inMemoryBlacklist.clear();
			invalidateStaffSessionCache(DOCTOR_A, ORG_A);
			invalidateStaffSessionCache(ADMIN_A, ORG_A);
			await app.close();
			await purgeFixtureOrganizations([ORG_A, ORG_B]);
		});

		it("1. publicBudgetRoutes: rejects unsafe bigint & fractional kopecks via requireSafeKopecksNumber without committing /view, serves exact valid totals", async () => {
			wsEvents.length = 0;

			const okGet = await app.inject({
				method: "GET",
				url: `/api/v1/public/budgets/${TOKEN_VALID}`,
			});
			assert.equal(okGet.statusCode, 200, okGet.body);
			const okBody = okGet.json<{
				totalPriceKopecks: number;
				discountKopecks: number;
				netTotalKopecks: number;
				items: Array<{ priceKopecks: number; discountKopecks: number }>;
			}>();
			assert.equal(okBody.totalPriceKopecks, 150000);
			assert.equal(okBody.discountKopecks, 20000);
			assert.equal(okBody.netTotalKopecks, 130000);
			assert.equal(okBody.items[0]?.priceKopecks, 150000);
			assert.equal(okBody.items[0]?.discountKopecks, 20000);

			const okView = await app.inject({
				method: "POST",
				url: `/api/v1/public/budgets/${TOKEN_VALID}/view`,
			});
			assert.equal(okView.statusCode, 200, okView.body);
			const viewedWs = wsEvents.find((e) => e.type === "TREATMENT_PLAN_VIEWED");
			assert.ok(viewedWs, "Expected TREATMENT_PLAN_VIEWED websocket event");
			assert.equal(
				isRecord(viewedWs.payload) ? viewedWs.payload.netTotalKopecks : undefined,
				130000,
			);

			lastRouteError = null;
			const overflowTotalGet = await app.inject({
				method: "GET",
				url: `/api/v1/public/budgets/${TOKEN_OVERFLOW}`,
			});
			assert.equal(overflowTotalGet.statusCode, 500, "Overflow totalPriceKopecks must fail loudly instead of rounding");
			assert.ok(lastRouteError instanceof RangeError, `Expected RangeError, got ${String(lastRouteError)}`);
			assert.match(lastRouteError.message, /portalBudgetTokens\.totalPriceKopecks/);

			lastRouteError = null;
			const overflowDiscountGet = await app.inject({
				method: "GET",
				url: `/api/v1/public/budgets/${TOKEN_OVERFLOW_DISCOUNT}`,
			});
			assert.equal(overflowDiscountGet.statusCode, 500, "Overflow discountKopecks must fail loudly instead of rounding");
			assert.ok(lastRouteError instanceof RangeError, `Expected RangeError, got ${String(lastRouteError)}`);
			assert.match(lastRouteError.message, /portalBudgetTokens\.discountKopecks/);

			lastRouteError = null;
			const overflowNetGet = await app.inject({
				method: "GET",
				url: `/api/v1/public/budgets/${TOKEN_OVERFLOW_NET}`,
			});
			assert.equal(overflowNetGet.statusCode, 500, "Overflow netTotalKopecks must fail loudly instead of rounding");
			assert.ok(lastRouteError instanceof RangeError, `Expected RangeError, got ${String(lastRouteError)}`);
			assert.match(lastRouteError.message, /portalBudgetTokens\.netTotalKopecks/);

			lastRouteError = null;
			wsEvents.length = 0;
			const overflowView = await app.inject({
				method: "POST",
				url: `/api/v1/public/budgets/${TOKEN_OVERFLOW_NET}/view`,
			});
			assert.equal(overflowView.statusCode, 500, "Overflow bigint must abort /view before DB update");
			assert.ok(lastRouteError instanceof RangeError, `Expected RangeError, got ${String(lastRouteError)}`);
			assert.match(lastRouteError.message, /portalBudgetTokens\.netTotalKopecks/);
			assert.equal(
				wsEvents.filter((e) => e.type === "TREATMENT_PLAN_VIEWED").length,
				0,
				"Overflow /view must not broadcast WS event",
			);

			await withFixtureTenant(ORG_A, async (tx) => {
				const [row] = await tx
					.select({
						status: schema.portalBudgetTokens.status,
						viewedAt: schema.portalBudgetTokens.viewedAt,
					})
					.from(schema.portalBudgetTokens)
					.where(eq(schema.portalBudgetTokens.token, TOKEN_OVERFLOW_NET));
				assert.equal(row?.status, "sent", "Overflow /view must not commit status change");
				assert.equal(row?.viewedAt, null, "Overflow /view must not persist viewedAt");
			});

			lastRouteError = null;
			const fracGet = await app.inject({
				method: "GET",
				url: `/api/v1/public/budgets/${TOKEN_FRAC_ITEM}`,
			});
			assert.equal(fracGet.statusCode, 500, "Fractional item priceKopecks must throw RangeError");
			assert.ok(lastRouteError instanceof RangeError, `Expected RangeError, got ${String(lastRouteError)}`);
			assert.match(lastRouteError.message, /portalBudgetTokens\.items\.priceKopecks/);
		});

		it("2. PatientArchiveReasonService: DECEASED cancels future planned/confirmed/arrived appointments atomically, keeps in_treatment/completed & other orgs, audits & invalidates reminders/WS", async () => {
			wsEvents.length = 0;

			// Without forceArchive, lowercase "deceased" still sees blockers and cancels nothing
			await assert.rejects(
				() =>
					PatientArchiveReasonService.archivePatient(ORG_A, {
						patientId: PAT_DECEASED,
						reasonCode: "deceased",
						actorUserId: ADMIN_A,
					}),
				PatientArchivePreconditionError,
			);

			const archiveRes = await PatientArchiveReasonService.archivePatient(ORG_A, {
				patientId: PAT_DECEASED,
				reasonCode: "deceased",
				forceArchive: true,
				actorUserId: ADMIN_A,
			});
			assert.equal(archiveRes.success, true);
			assert.equal(archiveRes.cancelledAppointmentsCount, 3);
			assert.match(archiveRes.legalBasis, /834н/);

			const { apptsA, auditsA, remindersA, archiveLogA } = await withTxLocalRlsTesterRole(
				{
					tenantId: ORG_A,
					selectTables: [
						"appointments",
						"audit_events",
						"communication_outbox",
						"patient_archive_reasons_and_blacklists",
					],
				},
				async (tx) => {
					const appts = await tx
						.select({
							id: schema.appointments.id,
							status: schema.appointments.status,
							comment: schema.appointments.comment,
						})
						.from(schema.appointments)
						.where(
							and(
								eq(schema.appointments.organizationId, ORG_A),
								eq(schema.appointments.patientId, PAT_DECEASED),
							),
						);
					const audits = await tx
						.select({
							entityId: schema.auditEvents.entityId,
							action: schema.auditEvents.action,
							reason: schema.auditEvents.reason,
						})
						.from(schema.auditEvents)
						.where(
							and(
								eq(schema.auditEvents.organizationId, ORG_A),
								eq(schema.auditEvents.action, "appointment_cancel"),
								eq(schema.auditEvents.reason, "patient_deceased"),
							),
						);
					const reminders = await tx
						.select({ id: schema.communicationOutbox.id })
						.from(schema.communicationOutbox)
						.where(
							and(
								eq(schema.communicationOutbox.organizationId, ORG_A),
								eq(schema.communicationOutbox.patientId, PAT_DECEASED),
							),
						);
					const [logRow] = await tx
						.select({ reasonCode: schema.patientArchiveReasonsAndBlacklists.reasonCode })
						.from(schema.patientArchiveReasonsAndBlacklists)
						.where(
							and(
								eq(schema.patientArchiveReasonsAndBlacklists.organizationId, ORG_A),
								eq(schema.patientArchiveReasonsAndBlacklists.patientId, PAT_DECEASED),
							),
						);
					return { apptsA: appts, auditsA: audits, remindersA: reminders, archiveLogA: logRow };
				},
			);

			assert.equal(archiveLogA?.reasonCode, "DECEASED");
			const statusById = new Map(apptsA.map((a) => [a.id, a]));
			assert.equal(statusById.get(APPT_FUTURE_PLANNED)?.status, "cancelled");
			assert.match(statusById.get(APPT_FUTURE_PLANNED)?.comment ?? "", /Консультация \| \[Отмена: смерть пациента\]/);
			assert.equal(statusById.get(APPT_FUTURE_CONFIRMED)?.status, "cancelled");
			assert.equal(statusById.get(APPT_FUTURE_ARRIVED)?.status, "cancelled");
			assert.equal(statusById.get(APPT_FUTURE_IN_TREATMENT)?.status, "in_treatment");
			assert.equal(statusById.get(APPT_PAST_COMPLETED)?.status, "completed");
			assert.equal(statusById.get(APPT_PAST_PLANNED)?.status, "planned");

			assert.equal(auditsA.length, 3, "Must write 3 appointment_cancel audits with reason patient_deceased");
			assert.deepEqual(
				auditsA.map((a) => a.entityId).sort(),
				[APPT_FUTURE_ARRIVED, APPT_FUTURE_CONFIRMED, APPT_FUTURE_PLANNED].sort(),
			);
			assert.equal(remindersA.length, 0, "Queued reminder for cancelled future appointment must be invalidated");

			const cancelledWsIds = wsEvents
				.filter((e) => e.orgId === ORG_A && e.type === "APPOINTMENT_UPDATED")
				.map((e) => (isRecord(e.payload) ? String(e.payload.appointmentId) : ""))
				.sort();
			assert.deepEqual(
				cancelledWsIds,
				[APPT_FUTURE_ARRIVED, APPT_FUTURE_CONFIRMED, APPT_FUTURE_PLANNED].sort(),
			);

			// FORCE RLS check: ORG_B cannot see ORG_A audits or appointments; ORG_B future appointment stays planned
			await withTxLocalRlsTesterRole(
				{ tenantId: ORG_B, selectTables: ["appointments", "audit_events"] },
				async (tx) => {
					const leaked = await tx
						.select({ id: schema.appointments.id })
						.from(schema.appointments)
						.where(inArray(schema.appointments.id, [APPT_FUTURE_PLANNED, APPT_FUTURE_CONFIRMED]));
					assert.equal(leaked.length, 0);
					const [orgBAppt] = await tx
						.select({ status: schema.appointments.status })
						.from(schema.appointments)
						.where(eq(schema.appointments.id, APPT_ORG_B_FUTURE));
					assert.equal(orgBAppt?.status, "planned");
				},
			);

			// Non-DECEASED forceArchive (RELOCATION) must NOT cancel future appointments
			const relocRes = await PatientArchiveReasonService.archivePatient(ORG_A, {
				patientId: PAT_RELOCATION,
				reasonCode: "RELOCATION",
				forceArchive: true,
				actorUserId: ADMIN_A,
			});
			assert.equal(relocRes.cancelledAppointmentsCount, 0);
			await withFixtureTenant(ORG_A, async (tx) => {
				const [relocAppt] = await tx
					.select({ status: schema.appointments.status })
					.from(schema.appointments)
					.where(eq(schema.appointments.id, APPT_RELOC_FUTURE));
				assert.equal(relocAppt?.status, "planned");
			});
		});

		it("3. exportCsvTsvFormatter uses SSOT escapeCsvCell: preserves negative numbers, neutralizes formula injection (=+@,\\t,\\r,-cmd), quotes delimiters & quotes", () => {
			const orderBase: BankStatementOrder = {
				id: "o-1",
				documentType: "Платежное поручение",
				number: "=CMD('calc')",
				date: "2026-12-30",
				amountKopecks: -150050,
				operationType: "expense",
				payerAccount: "40702810400000012345",
				payerName: 'ООО "ДЕНТЕ"; плюс',
				payerInn: "+SUM(A1:A2)",
				payerKpp: null,
				payerBankBik: "044525225",
				payerBankName: "Банк",
				payerBankCorrAccount: null,
				recipientAccount: "40702810900000077777",
				recipientName: "@HYPERLINK",
				recipientInn: "\tfoo",
				recipientKpp: null,
				recipientBankBik: "044525225",
				recipientBankName: "Банк",
				recipientBankCorrAccount: null,
				paymentPurpose: "\r-cmd\tтекст",
				paymentKind: "электронно",
				paymentTypeCode: "01",
				priority: 5,
				vatRate: "Без НДС",
				vatAmountKopecks: 0,
			};

			const csv = exportOrdersToCsv([orderBase], ";");
			assert.ok(csv.startsWith("\uFEFF"));
			assert.ok(csv.includes("'=CMD('calc')"), csv);
			assert.ok(csv.includes(";-1500.50;"), `Expected negative number preserved: ${csv}`);
			assert.ok(csv.includes('"ООО ""ДЕНТЕ""; плюс"'), csv);
			assert.ok(csv.includes("'+SUM(A1:A2)"), csv);
			assert.ok(csv.includes("'@HYPERLINK"), csv);
			assert.ok(csv.includes("'\tfoo"), csv);
			assert.ok(csv.includes(`"'\r-cmd\tтекст"`), csv);

			const tsv = exportOrdersToTsv([
				{ ...orderBase, number: "10", payerName: "ООО\tТест", recipientInn: " -1500,50", paymentPurpose: "-1500,50" },
			]);
			assert.ok(tsv.startsWith("\uFEFF"));
			assert.ok(tsv.includes('"ООО\tТест"'), tsv);
			assert.ok(tsv.includes('" -1500,50"'), tsv);
			assert.ok(tsv.includes('"-1500,50"'), tsv);

			const payment: PaymentEntry = {
				id: " =1+1",
				date: "2026-12-30",
				amountKopecks: -250000,
				paymentMethod: "card",
				acquirerName: "Экв;айер",
				rrn: "-danger",
				authCode: "1234",
				patientName: "Пациент",
			};
			const payCsv = exportPaymentsToCsv([payment], ";");
			assert.ok(payCsv.startsWith("\uFEFF"));
			assert.ok(payCsv.includes("' =1+1"), payCsv);
			assert.ok(payCsv.includes(";-2500.00;"), payCsv);
			assert.ok(payCsv.includes('"Экв;айер"'), payCsv);
			assert.ok(payCsv.includes("'-danger"), payCsv);
		});

		it("4. UUID_REGEX wave 1 routes use isValidUuid with strict whitespace rejection across tasks, lab, family, periodontogram, and hygiene", async () => {
			const validId = generateUuidV7();
			const paddedLeft = ` ${validId}`;
			const paddedRight = `${validId} `;

			const cases: Array<{
				method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
				url: string;
				headers?: Record<string, string>;
				payload?: unknown;
				expectedError?: string;
			}> = [
				// lab handlers (raw params without trim)
				{ method: "DELETE", url: `/api/lab/orders/${encodeURIComponent(paddedLeft)}`, expectedError: "ValidationError" },
				{ method: "PUT", url: `/api/lab/orders/${encodeURIComponent(paddedRight)}`, payload: {}, expectedError: "ValidationError" },
				{ method: "PATCH", url: `/api/lab/orders/${encodeURIComponent(paddedLeft)}`, payload: {}, expectedError: "ValidationError" },
				{ method: "GET", url: `/api/lab/orders/${encodeURIComponent(paddedRight)}/warranty-passport`, expectedError: "ValidationError" },
				{
					method: "PATCH",
					url: "/api/lab/orders/batch",
					headers: { "idempotency-key": "not-a-uuid" },
					payload: { orderIds: [validId], status: "sent" },
					expectedError: "ValidationError",
				},
				// tasks (Zod refine rejects whitespace around UUID; use valid body status "in_progress")
				{
					method: "PATCH",
					url: `/api/tasks/${encodeURIComponent(paddedLeft)}`,
					payload: { status: "in_progress" },
				},
				{
					method: "POST",
					url: "/api/tasks",
					payload: { title: "Задача", patientId: paddedRight },
				},
				// periodontogram (raw params + Idempotency-Key header without trim)
				{ method: "GET", url: `/api/periodontogram/snapshots/${encodeURIComponent(paddedLeft)}`, expectedError: "InvalidSnapshotId" },
				{ method: "POST", url: `/api/periodontogram/snapshots/${encodeURIComponent(paddedRight)}/close`, payload: {}, expectedError: "InvalidSnapshotId" },
				{
					method: "PATCH",
					url: `/api/periodontogram/snapshots/${validId}/sites`,
					headers: { "idempotency-key": paddedLeft },
					payload: [],
					expectedError: "ValidationError",
				},
				{
					method: "PATCH",
					url: `/api/periodontogram/snapshots/${validId}/teeth/16`,
					headers: { "idempotency-key": paddedRight },
					payload: { mobility: 0 },
					expectedError: "ValidationError",
				},
				// visit hygiene (raw params without trim; use valid hygieneIndicesSchema payload)
				{ method: "GET", url: `/api/patients/${encodeURIComponent(paddedLeft)}/hygiene-indices/latest`, expectedError: "InvalidPatientId" },
				{
					method: "POST",
					url: `/api/visits/${encodeURIComponent(paddedRight)}/hygiene-indices`,
					payload: { ohi_s: 1.2 },
					expectedError: "InvalidVisitId",
				},
				// family (non-UUID rejected with 400; history requires finance.read -> adminHeaders)
				{ method: "GET", url: "/api/finance/family/not-a-uuid", headers: adminHeaders, expectedError: "ValidationError" },
				{ method: "GET", url: "/api/finance/family/not-a-uuid/history", headers: adminHeaders, expectedError: "ValidationError" },
			];

			for (const c of cases) {
				const res = await app.inject({
					method: c.method,
					url: c.url,
					headers: { ...doctorHeaders, ...(c.headers ?? {}) },
					...(c.payload !== undefined ? { payload: c.payload } : {}),
				});
				assert.equal(
					res.statusCode,
					400,
					`Expected 400 for ${c.method} ${c.url}, got ${res.statusCode}: ${res.body}`,
				);
				if (c.expectedError) {
					const parsed = res.json<{ error?: string }>();
					assert.equal(
						parsed.error,
						c.expectedError,
						`Expected error ${c.expectedError} for ${c.method} ${c.url}, got ${res.body}`,
					);
				}
			}

			// Positive check: clean UUID passes validation (tasks GET returns 200 [], lab/periodontogram return 404 not 400)
			const tasksOk = await app.inject({
				method: "GET",
				url: `/api/tasks?patientId=${validId}`,
				headers: doctorHeaders,
			});
			assert.equal(tasksOk.statusCode, 200, tasksOk.body);

			const docTemplateInvalid = await app.inject({
				method: "GET",
				url: "/api/document-templates/nonexistent-alias-b428",
				headers: doctorHeaders,
			});
			assert.equal(docTemplateInvalid.statusCode, 404, docTemplateInvalid.body);
		});
	},
);
