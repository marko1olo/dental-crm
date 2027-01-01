/**
 * batch492BotsLeadsVkClinicians6G.test.ts
 *
 * Live PG18 + Fastify 6G regression suite for Batch 492 (B484 cleanups):
 * Verifies SSOT `BOOKABLE_CLINICAL_ROLES` + `isMedicalWorker !== false && isBookableClinician(...)` across:
 * 1. `appointmentCreationBridge.ts` (`resolveDoctorAndChair`)
 * 2. `triageBookingAction.ts` (`handleBookAppointment`)
 * 3. `timelineRoutes.ts` (`GET /api/patients/:patientId/portal`)
 * 4. `telegramWebAppSessionHandlers.ts` (`GET /api/telegram/webapp/slots`)
 * 5. `referralLoyaltyServiceClass.ts` (`bookAppointmentFromWebApp`)
 * 6. `OnlineBookingPlugin.ts` (slot presentation + confirm validation + zero-doctor honesty)
 * 7. `vkkAndDmsPreflightService.ts` (`generateVkkAuditInTx` solo_ip vs committee)
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { shiftCalendarDay, todayDateKeyInTimeZone } from "@dental/shared";
import { and, eq, notInArray } from "drizzle-orm";
import Fastify from "fastify";
import { z } from "zod";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	appointments,
	chairs,
	clinics,
	organizations,
	patients,
	users,
	vkkQualityAudits,
} from "../../db/schema.js";
import { resolveDoctorAndChair } from "../../routes/leadsConversionModules/appointmentCreationBridge.js";
import { handleBookAppointment } from "../../routes/omnichannelBots/triageModules/triageBookingAction.js";
import { registerPatientTimelineRoutes } from "../../routes/patients/timelineRoutes.js";
import { registerTelegramWebAppSessionRoutes } from "../../routes/telegramBotLoyalty/telegramWebAppSessionHandlers.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import { OnlineBookingPlugin } from "../../services/bots/plugins/OnlineBookingPlugin.js";
import type { OmnichannelBotRuntime } from "../../services/bots/types.js";
import { generateVkkAuditInTx } from "../../services/medlegal/vkkAndDmsPreflightService.js";
import { TelegramReferralLoyaltyService } from "../../services/telegram/TelegramReferralLoyaltyService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch492BotsLeadsVkClinicians";
const TEST_SECRET = "batch492-clinicians-test-secret-key-padded-".padEnd(52, "x");

const ORG_SOLO = fixtureUuid(NS, 1);
const CLINIC_SOLO = fixtureUuid(NS, 2);
const CHAIR_SOLO = fixtureUuid(NS, 3);
const SOLO_OWNER_ID = fixtureUuid(NS, 4);
const SOLO_PATIENT_ID = fixtureUuid(NS, 5);
const SOLO_APPT_ID = fixtureUuid(NS, 6);
const SOLO_SESSION_ID = randomUUID();

const ORG_MULTI = fixtureUuid(NS, 11);
const CLINIC_MULTI = fixtureUuid(NS, 12);
const CHAIR_MULTI = fixtureUuid(NS, 13);
const MULTI_INVESTOR_OWNER_ID = fixtureUuid(NS, 14);
const MULTI_ACCOUNTANT_MED_ID = fixtureUuid(NS, 15);
const MULTI_HEAD_DOCTOR_ID = fixtureUuid(NS, 16);
const MULTI_HEAD_SESSION_ID = randomUUID();
const MULTI_NONMED_DOCTOR_ID = fixtureUuid(NS, 17);
const MULTI_INACTIVE_DOCTOR_ID = fixtureUuid(NS, 18);
const MULTI_PATIENT_ID = fixtureUuid(NS, 19);

const ORG_VKK_COMMITTEE = fixtureUuid(NS, 21);
const CLINIC_VKK_COMMITTEE = fixtureUuid(NS, 22);
const VKK_PRACTICING_OWNER_ID = fixtureUuid(NS, 23);
const VKK_HIRED_DOCTOR_ID = fixtureUuid(NS, 24);

const ORG_ZERO = fixtureUuid(NS, 31);
const CLINIC_ZERO = fixtureUuid(NS, 32);
const ZERO_ACCOUNTANT_MED_ID = fixtureUuid(NS, 33);
const ZERO_INVESTOR_OWNER_ID = fixtureUuid(NS, 34);

function makeRuntime(orgId: string, clinicId: string): OmnichannelBotRuntime {
	return {
		botId: `telegram:${orgId}:b492`,
		channel: "telegram",
		organizationId: orgId,
		clinicId,
		botConfigId: "b492",
		tokenHash: "synthetic-hash",
		isActive: true,
		enabledPlugins: ["online_booking"],
		registeredAt: new Date(),
		lastActiveAt: null,
		lastError: null,
		metadata: {},
		metrics: {
			totalMessages: 0,
			successMessages: 0,
			failedMessages: 0,
			rateLimitedMessages: 0,
			avgLatencyMs: 0,
			lastLatencyMs: 0,
		},
	};
}

describe("Batch 492: BOOKABLE_CLINICAL_ROLES across leads, triage, portal, Telegram, bot & VKK (6G)", { concurrency: 1 }, () => {
	const prevAuthSecret = process.env.AUTH_TOKEN_SECRET;
	const prevDenteAuthSecret = process.env.DENTE_AUTH_TOKEN_SECRET;
	const futureDate = shiftCalendarDay(todayDateKeyInTimeZone("Europe/Moscow"), 3);
	const tgBookDate = shiftCalendarDay(todayDateKeyInTimeZone("Europe/Moscow"), 4);

	before(async () => {
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_SOLO, ORG_MULTI, ORG_VKK_COMMITTEE, ORG_ZERO]);

		const resetMutableForOrg = async (orgId: string, keepPatientIds: string[]) => {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.delete(vkkQualityAudits).where(eq(vkkQualityAudits.organizationId, orgId));
				await tx.delete(appointments).where(eq(appointments.organizationId, orgId));
				if (keepPatientIds.length > 0) {
					await tx
						.delete(patients)
						.where(
							and(
								eq(patients.organizationId, orgId),
								notInArray(patients.id, keepPatientIds),
							),
						);
				} else {
					await tx.delete(patients).where(eq(patients.organizationId, orgId));
				}
			});
		};

		await withFixtureTenant(ORG_SOLO, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_SOLO,
					name: "ИП Соло Доктор Б492",
					clinicMode: "solo_doctor",
					inn: "770123456789",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_SOLO,
					organizationId: ORG_SOLO,
					name: "Кабинет Соло Б492",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(chairs)
				.values({
					id: CHAIR_SOLO,
					organizationId: ORG_SOLO,
					clinicId: CLINIC_SOLO,
					name: "Кресло Соло 1",
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: SOLO_OWNER_ID,
					organizationId: ORG_SOLO,
					fullName: "Владелец Практикующий Б492",
					email: "solo-owner@b492.test",
					role: "owner",
					specialties: [],
					isMedicalWorker: true,
					currentSessionId: SOLO_SESSION_ID,
					isActive: true,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: {
						role: "owner",
						specialties: [],
						isMedicalWorker: true,
						currentSessionId: SOLO_SESSION_ID,
						isActive: true,
					},
				});
			await tx
				.insert(patients)
				.values({
					id: SOLO_PATIENT_ID,
					organizationId: ORG_SOLO,
					fullName: "Пациент Соло Б492",
					phone: "+79001110001",
				})
				.onConflictDoNothing();
		});
		await resetMutableForOrg(ORG_SOLO, [SOLO_PATIENT_ID]);
		await withFixtureTenant(ORG_SOLO, async (tx) => {
			await tx.insert(appointments).values({
				id: SOLO_APPT_ID,
				organizationId: ORG_SOLO,
				patientId: SOLO_PATIENT_ID,
				doctorUserId: SOLO_OWNER_ID,
				chairId: CHAIR_SOLO,
				startsAt: new Date(`${futureDate}T08:00:00.000Z`),
				endsAt: new Date(`${futureDate}T08:30:00.000Z`),
				status: "planned",
				reason: "Первичный осмотр",
			});
		});

		await withFixtureTenant(ORG_MULTI, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_MULTI,
					name: "Клиника Команда Б492",
					clinicMode: "small_clinic",
					inn: "770123456789",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_MULTI,
					organizationId: ORG_MULTI,
					name: "Филиал Команда Б492",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(chairs)
				.values({
					id: CHAIR_MULTI,
					organizationId: ORG_MULTI,
					clinicId: CLINIC_MULTI,
					name: "Кресло Команда 1",
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: MULTI_INVESTOR_OWNER_ID,
						organizationId: ORG_MULTI,
						fullName: "Инвестор Владелец Б492",
						email: "investor@b492.test",
						role: "owner",
						specialties: [],
						isMedicalWorker: true,
						isActive: true,
					},
					{
						id: MULTI_ACCOUNTANT_MED_ID,
						organizationId: ORG_MULTI,
						fullName: "Бухгалтер Флаг Мед Б492",
						email: "accountant@b492.test",
						role: "accountant",
						specialties: ["therapy"],
						isMedicalWorker: true,
						isActive: true,
					},
					{
						id: MULTI_NONMED_DOCTOR_ID,
						organizationId: ORG_MULTI,
						fullName: "Немед Врач Б492",
						email: "nonmed-doc@b492.test",
						role: "doctor",
						specialties: ["therapy"],
						isMedicalWorker: false,
						isActive: true,
					},
					{
						id: MULTI_INACTIVE_DOCTOR_ID,
						organizationId: ORG_MULTI,
						fullName: "Уволенный Врач Б492",
						email: "inactive-doc@b492.test",
						role: "doctor",
						specialties: ["therapy"],
						isMedicalWorker: true,
						isActive: false,
					},
				])
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: MULTI_HEAD_DOCTOR_ID,
					organizationId: ORG_MULTI,
					fullName: "Главврач Принимающий Б492",
					email: "head-doc@b492.test",
					role: "head_doctor",
					specialties: ["orthopedics"],
					isMedicalWorker: true,
					currentSessionId: MULTI_HEAD_SESSION_ID,
					isActive: true,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: {
						role: "head_doctor",
						specialties: ["orthopedics"],
						isMedicalWorker: true,
						currentSessionId: MULTI_HEAD_SESSION_ID,
						isActive: true,
					},
				});
			await tx
				.insert(patients)
				.values({
					id: MULTI_PATIENT_ID,
					organizationId: ORG_MULTI,
					fullName: "Пациент Команда Б492",
					phone: "+79001110002",
				})
				.onConflictDoNothing();
		});
		await resetMutableForOrg(ORG_MULTI, [MULTI_PATIENT_ID]);

		await withFixtureTenant(ORG_VKK_COMMITTEE, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_VKK_COMMITTEE,
					name: "ИП Два Клинициста Б492",
					clinicMode: "small_clinic",
					inn: "770123456789",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_VKK_COMMITTEE,
					organizationId: ORG_VKK_COMMITTEE,
					name: "Филиал ВКК Б492",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: VKK_PRACTICING_OWNER_ID,
						organizationId: ORG_VKK_COMMITTEE,
						fullName: "Владелец Стоматолог ВКК",
						email: "vkk-owner@b492.test",
						role: "owner",
						specialties: ["therapy"],
						isMedicalWorker: true,
						isActive: true,
					},
					{
						id: VKK_HIRED_DOCTOR_ID,
						organizationId: ORG_VKK_COMMITTEE,
						fullName: "Наёмный Врач ВКК",
						email: "vkk-doc@b492.test",
						role: "doctor",
						specialties: ["surgery"],
						isMedicalWorker: true,
						isActive: true,
					},
				])
				.onConflictDoNothing();
		});
		await resetMutableForOrg(ORG_VKK_COMMITTEE, []);

		await withFixtureTenant(ORG_ZERO, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ZERO,
					name: "Клиника Без Врачей Б492",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ZERO,
					organizationId: ORG_ZERO,
					name: "Филиал Без Врачей Б492",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: ZERO_INVESTOR_OWNER_ID,
						organizationId: ORG_ZERO,
						fullName: "Инвестор Без Врачей",
						email: "zero-inv@b492.test",
						role: "owner",
						specialties: [],
						isMedicalWorker: true,
						isActive: true,
					},
					{
						id: ZERO_ACCOUNTANT_MED_ID,
						organizationId: ORG_ZERO,
						fullName: "Бухгалтер Без Врачей",
						email: "zero-acc@b492.test",
						role: "accountant",
						specialties: ["therapy"],
						isMedicalWorker: true,
						isActive: true,
					},
				])
				.onConflictDoNothing();
		});
		await resetMutableForOrg(ORG_ZERO, []);
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_SOLO, ORG_MULTI, ORG_VKK_COMMITTEE, ORG_ZERO]);
		if (prevAuthSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
		else process.env.AUTH_TOKEN_SECRET = prevAuthSecret;
		if (prevDenteAuthSecret === undefined) delete process.env.DENTE_AUTH_TOKEN_SECRET;
		else process.env.DENTE_AUTH_TOKEN_SECRET = prevDenteAuthSecret;
		resetAuthSecretCacheForTests();
	});

	it("1. appointmentCreationBridge resolves solo_doctor owner and head_doctor while rejecting accountant/investor/non-medical", async () => {
		const soloExplicit = await withTenantReadCtx(ORG_SOLO, (tx) =>
			resolveDoctorAndChair(tx, ORG_SOLO, { doctorId: SOLO_OWNER_ID }),
		);
		assert.equal(soloExplicit.doctor?.id, SOLO_OWNER_ID);

		const soloFallback = await withTenantReadCtx(ORG_SOLO, (tx) =>
			resolveDoctorAndChair(tx, ORG_SOLO, {}),
		);
		assert.equal(soloFallback.doctor?.id, SOLO_OWNER_ID);

		const multiAcc = await withTenantReadCtx(ORG_MULTI, (tx) =>
			resolveDoctorAndChair(tx, ORG_MULTI, { doctorId: MULTI_ACCOUNTANT_MED_ID }),
		);
		assert.equal(multiAcc.doctor, undefined);

		const multiInv = await withTenantReadCtx(ORG_MULTI, (tx) =>
			resolveDoctorAndChair(tx, ORG_MULTI, { doctorId: MULTI_INVESTOR_OWNER_ID }),
		);
		assert.equal(multiInv.doctor, undefined);

		const multiNonMed = await withTenantReadCtx(ORG_MULTI, (tx) =>
			resolveDoctorAndChair(tx, ORG_MULTI, { doctorId: MULTI_NONMED_DOCTOR_ID }),
		);
		assert.equal(multiNonMed.doctor, undefined);

		const multiFallback = await withTenantReadCtx(ORG_MULTI, (tx) =>
			resolveDoctorAndChair(tx, ORG_MULTI, {}),
		);
		assert.equal(multiFallback.doctor?.id, MULTI_HEAD_DOCTOR_ID);
	});

	it("2. triageBookingAction books solo_doctor owner & head_doctor, rejects accountant/investor/non-medical/inactive", async () => {
		const soloOk = await handleBookAppointment(ORG_SOLO, "tg-b492-solo", {
			patientId: SOLO_PATIENT_ID,
			doctorUserId: SOLO_OWNER_ID,
			startsAt: `${futureDate}T10:00:00.000Z`,
			endsAt: `${futureDate}T10:30:00.000Z`,
			sendConfirmationToChat: false,
		});
		assert.equal(soloOk.ok, true, soloOk.message);
		assert.ok(soloOk.appointmentId);

		const accDenied = await handleBookAppointment(ORG_MULTI, "tg-b492-acc", {
			patientId: MULTI_PATIENT_ID,
			doctorUserId: MULTI_ACCOUNTANT_MED_ID,
			startsAt: `${futureDate}T10:00:00.000Z`,
			endsAt: `${futureDate}T10:30:00.000Z`,
			sendConfirmationToChat: false,
		});
		assert.equal(accDenied.ok, false);
		assert.equal(accDenied.statusCode, 400);
		assert.equal(accDenied.error, "DoctorNotFound");

		const invDenied = await handleBookAppointment(ORG_MULTI, "tg-b492-inv", {
			patientId: MULTI_PATIENT_ID,
			doctorUserId: MULTI_INVESTOR_OWNER_ID,
			startsAt: `${futureDate}T10:00:00.000Z`,
			endsAt: `${futureDate}T10:30:00.000Z`,
			sendConfirmationToChat: false,
		});
		assert.equal(invDenied.ok, false);
		assert.equal(invDenied.statusCode, 400);

		const nonMedDenied = await handleBookAppointment(ORG_MULTI, "tg-b492-nonmed", {
			patientId: MULTI_PATIENT_ID,
			doctorUserId: MULTI_NONMED_DOCTOR_ID,
			startsAt: `${futureDate}T10:00:00.000Z`,
			endsAt: `${futureDate}T10:30:00.000Z`,
			sendConfirmationToChat: false,
		});
		assert.equal(nonMedDenied.ok, false);
		assert.equal(nonMedDenied.statusCode, 400);

		const inactiveDenied = await handleBookAppointment(ORG_MULTI, "tg-b492-inactive", {
			patientId: MULTI_PATIENT_ID,
			doctorUserId: MULTI_INACTIVE_DOCTOR_ID,
			startsAt: `${futureDate}T10:00:00.000Z`,
			endsAt: `${futureDate}T10:30:00.000Z`,
			sendConfirmationToChat: false,
		});
		assert.equal(inactiveDenied.ok, false);
		assert.equal(inactiveDenied.statusCode, 400);

		const multiFallbackOk = await handleBookAppointment(ORG_MULTI, "tg-b492-head", {
			patientId: MULTI_PATIENT_ID,
			startsAt: `${futureDate}T11:00:00.000Z`,
			endsAt: `${futureDate}T11:30:00.000Z`,
			sendConfirmationToChat: false,
		});
		assert.equal(multiFallbackOk.ok, true, multiFallbackOk.message);
		assert.ok(multiFallbackOk.appointmentId);

		const bookedId = multiFallbackOk.appointmentId;
		await withFixtureTenant(ORG_MULTI, async (tx) => {
			const [row] = await tx
				.select({ doctorUserId: appointments.doctorUserId })
				.from(appointments)
				.where(and(eq(appointments.organizationId, ORG_MULTI), eq(appointments.id, bookedId)))
				.limit(1);
			assert.equal(row?.doctorUserId, MULTI_HEAD_DOCTOR_ID);
		});
	});

	it("3. GET /api/patients/:patientId/portal exposes solo_doctor owner and head_doctor with exact DTO shape", async () => {
		const app = createTenantTestApp();
		registerPatientTimelineRoutes(app);
		await app.ready();

		const portalSchema = z.object({
			success: z.boolean(),
			doctors: z.array(z.record(z.string(), z.unknown())),
			appointments: z.array(z.record(z.string(), z.unknown())),
		});

		try {
			const soloClinicToken = signToken({ organizationId: ORG_SOLO }, authTokenSecret(), 3600);
			const soloStaffToken = signToken(
				{
					organizationId: ORG_SOLO,
					userId: SOLO_OWNER_ID,
					role: "owner",
					sessionId: SOLO_SESSION_ID,
					kind: "staff",
				},
				authTokenSecret(),
				3600,
			);
			const soloRes = await app.inject({
				method: "GET",
				url: `/api/patients/${SOLO_PATIENT_ID}/portal`,
				headers: {
					"x-dente-clinic-token": soloClinicToken,
					"x-dente-staff-token": soloStaffToken,
				},
			});
			assert.equal(soloRes.statusCode, 200, soloRes.body);
			const soloJson = portalSchema.parse(soloRes.json());
			assert.deepEqual(
				soloJson.doctors.map((d) => d.id),
				[SOLO_OWNER_ID],
			);
			assert.equal(soloJson.doctors[0]?.role, undefined);
			assert.equal(soloJson.doctors[0]?.isMedicalWorker, undefined);
			const soloAppt = soloJson.appointments.find((a) => a.id === SOLO_APPT_ID);
			assert.equal(soloAppt?.doctorName, "Владелец Практикующий Б492");

			const multiClinicToken = signToken({ organizationId: ORG_MULTI }, authTokenSecret(), 3600);
			const multiStaffToken = signToken(
				{
					organizationId: ORG_MULTI,
					userId: MULTI_HEAD_DOCTOR_ID,
					role: "head_doctor",
					sessionId: MULTI_HEAD_SESSION_ID,
					kind: "staff",
				},
				authTokenSecret(),
				3600,
			);
			const multiRes = await app.inject({
				method: "GET",
				url: `/api/patients/${MULTI_PATIENT_ID}/portal`,
				headers: {
					"x-dente-clinic-token": multiClinicToken,
					"x-dente-staff-token": multiStaffToken,
				},
			});
			assert.equal(multiRes.statusCode, 200, multiRes.body);
			const multiJson = portalSchema.parse(multiRes.json());
			assert.deepEqual(
				multiJson.doctors.map((d) => d.id),
				[MULTI_HEAD_DOCTOR_ID],
			);
		} finally {
			await app.close();
		}
	});

	it("4. Telegram WebApp /slots and bookAppointmentFromWebApp enforce BOOKABLE_CLINICAL_ROLES symmetrically", async () => {
		const app = Fastify();
		await registerTelegramWebAppSessionRoutes(app);
		await app.ready();

		const slotsSchema = z.object({
			success: z.boolean(),
			schedule: z.array(
				z.object({
					date: z.string(),
					doctors: z.array(
						z.object({
							doctorId: z.string(),
							doctorName: z.string(),
							slots: z.array(z.string()),
						}),
					),
				}),
			),
		});

		try {
			const soloSlotsRes = await app.inject({
				method: "GET",
				url: `/api/telegram/webapp/slots?organizationId=${ORG_SOLO}`,
			});
			assert.equal(soloSlotsRes.statusCode, 200, soloSlotsRes.body);
			const soloSlots = slotsSchema.parse(soloSlotsRes.json());
			assert.deepEqual(
				soloSlots.schedule[0]?.doctors.map((d) => d.doctorId),
				[SOLO_OWNER_ID],
			);

			const multiSlotsRes = await app.inject({
				method: "GET",
				url: `/api/telegram/webapp/slots?organizationId=${ORG_MULTI}`,
			});
			assert.equal(multiSlotsRes.statusCode, 200, multiSlotsRes.body);
			const multiSlots = slotsSchema.parse(multiSlotsRes.json());
			assert.deepEqual(
				multiSlots.schedule[0]?.doctors.map((d) => d.doctorId),
				[MULTI_HEAD_DOCTOR_ID],
			);

			const soloBook = await TelegramReferralLoyaltyService.bookAppointmentFromWebApp(
				ORG_SOLO,
				SOLO_PATIENT_ID,
				{ doctorId: SOLO_OWNER_ID, date: tgBookDate, time: "14:00" },
			);
			assert.equal(soloBook.success, true, soloBook.message);

			for (const badDocId of [
				MULTI_ACCOUNTANT_MED_ID,
				MULTI_INVESTOR_OWNER_ID,
				MULTI_NONMED_DOCTOR_ID,
				MULTI_INACTIVE_DOCTOR_ID,
			]) {
				const denied = await TelegramReferralLoyaltyService.bookAppointmentFromWebApp(
					ORG_MULTI,
					MULTI_PATIENT_ID,
					{ doctorId: badDocId, date: tgBookDate, time: "15:00" },
				);
				assert.equal(denied.success, false);
				assert.equal(denied.errorCode, "APPOINTMENT_DOCTOR_REQUIRED");
			}
		} finally {
			await app.close();
		}
	});

	it("5. OnlineBookingPlugin presents solo_doctor owner, validates explicit doctorId, and reports zero doctors honestly", async () => {
		const plugin = new OnlineBookingPlugin();

		const soloSlotsReply = await plugin.handle(
			{
				channel: "telegram",
				organizationId: ORG_SOLO,
				clinicId: CLINIC_SOLO,
				botConfigId: "b492",
				senderId: "79005551100",
				senderName: "Тест Соло",
				text: "записаться",
				timestamp: Date.now(),
			},
			makeRuntime(ORG_SOLO, CLINIC_SOLO),
		);
		assert.ok(soloSlotsReply?.text.includes("Владелец Практикующий Б492"));
		assert.equal(soloSlotsReply?.text.includes("Дежурный стоматолог"), false);

		const soloBookReply = await plugin.handle(
			{
				channel: "telegram",
				organizationId: ORG_SOLO,
				clinicId: CLINIC_SOLO,
				botConfigId: "b492",
				senderId: "79005551101",
				senderName: "Тест Соло Бронь",
				text: "",
				payload: `booking:confirm:${futureDate}:16:00:`,
				timestamp: Date.now(),
			},
			makeRuntime(ORG_SOLO, CLINIC_SOLO),
		);
		assert.equal(soloBookReply?.actionExecuted, "appointment_booked");

		const accConfirmDenied = await plugin.handle(
			{
				channel: "telegram",
				organizationId: ORG_MULTI,
				clinicId: CLINIC_MULTI,
				botConfigId: "b492",
				senderId: "79005551102",
				senderName: "Тест Бухгалтер",
				text: "",
				payload: `booking:confirm:${futureDate}:16:00:${MULTI_ACCOUNTANT_MED_ID}`,
				timestamp: Date.now(),
			},
			makeRuntime(ORG_MULTI, CLINIC_MULTI),
		);
		assert.equal(accConfirmDenied?.actionExecuted, "booking_failed_no_doctor");

		const multiConfirmSingleReal = await plugin.handle(
			{
				channel: "telegram",
				organizationId: ORG_MULTI,
				clinicId: CLINIC_MULTI,
				botConfigId: "b492",
				senderId: "79005551103",
				senderName: "Тест Один Главврач",
				text: "",
				payload: `booking:confirm:${futureDate}:16:00:`,
				timestamp: Date.now(),
			},
			makeRuntime(ORG_MULTI, CLINIC_MULTI),
		);
		assert.equal(multiConfirmSingleReal?.actionExecuted, "appointment_booked");

		const zeroReply = await plugin.handle(
			{
				channel: "telegram",
				organizationId: ORG_ZERO,
				clinicId: CLINIC_ZERO,
				botConfigId: "b492",
				senderId: "79005551104",
				senderName: "Тест Пустая",
				text: "записаться",
				timestamp: Date.now(),
			},
			makeRuntime(ORG_ZERO, CLINIC_ZERO),
		);
		assert.equal(zeroReply?.actionExecuted, "booking_failed_no_doctor");
		assert.equal(zeroReply?.text.includes("Дежурный стоматолог"), false);
	});

	it("6. generateVkkAuditInTx counts practicing clinicians accurately (solo_ip vs committee)", async () => {
		const soloAudit = await withFixtureTenant(ORG_SOLO, (tx) =>
			generateVkkAuditInTx(tx, ORG_SOLO, SOLO_OWNER_ID, {
				quarterKey: "2026-Q4",
				sampleSize: 5,
				signImmediately: false,
			}),
		);
		assert.equal(soloAudit.auditMode, "solo_ip");

		const multiFilteredAudit = await withFixtureTenant(ORG_MULTI, (tx) =>
			generateVkkAuditInTx(tx, ORG_MULTI, MULTI_HEAD_DOCTOR_ID, {
				quarterKey: "2026-Q4",
				sampleSize: 5,
				signImmediately: false,
			}),
		);
		assert.equal(
			multiFilteredAudit.auditMode,
			"solo_ip",
			"Investor owner, accountant, non-medical and inactive doctors must NOT inflate VKK count into committee",
		);

		const twoCliniciansAudit = await withFixtureTenant(ORG_VKK_COMMITTEE, (tx) =>
			generateVkkAuditInTx(tx, ORG_VKK_COMMITTEE, VKK_PRACTICING_OWNER_ID, {
				quarterKey: "2026-Q4",
				sampleSize: 5,
				signImmediately: false,
			}),
		);
		assert.equal(
			twoCliniciansAudit.auditMode,
			"committee",
			"Practicing owner + hired doctor must resolve to committee mode under 785n",
		);
	});
});
