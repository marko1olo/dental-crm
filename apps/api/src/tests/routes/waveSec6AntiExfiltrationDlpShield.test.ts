import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	DlpExportApprovalInvalid,
	DlpExportApprovalRequired,
	DlpForeignCardLimitReached,
	DlpKeysetScrapeThrottled,
	DlpVerificationFailed,
	OwnerExportOnly,
	dlpPolicyResponseSchema,
	maskDlpPhoneNumber,
	revealPhoneResponseSchema,
} from "@dental/shared";
import { pool } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	appointmentWaitlists,
	appointments,
	auditEvents,
	clinics,
	crmLeads,
	dlpClinicPolicies,
	dlpExfiltrationIncidents,
	dlpExportApprovals,
	dlpPhoneRevealLogs,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import { registerAppointmentsRoutes } from "../../routes/appointments/appointmentsMutationRoutes.js";
import { registerExportRoutes } from "../../routes/export.js";
import { registerLeadsRoutes } from "../../routes/leadsModules/index.js";
import { registerPatientRecallRoutes } from "../../routes/patientRecall/index.js";
import { registerPatientRoutes } from "../../routes/patients.js";
import { registerSec6Routes } from "../../routes/sec6/index.js";
import { registerWaitlistRoutes } from "../../routes/waitlist.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	clearDlpPolicyCacheForTests,
	resetBehavioralDlpGuardForTests,
	resetDlpExportChallengesForTests,
} from "../../services/sec6/index.js";
import { hashCredential } from "../../utils/cryptoHelper.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `waveSec6DlpShield-${crypto.randomUUID()}`;

const ORG_A_ID = fixtureUuid(NS, 1);
const ORG_SOLO_ID = fixtureUuid(NS, 2);
const ORG_SINGLE_STAFF_ID = fixtureUuid(NS, 3);

const CLINIC_A_ID = fixtureUuid(NS, 11);
const CLINIC_SOLO_ID = fixtureUuid(NS, 12);
const CLINIC_SINGLE_ID = fixtureUuid(NS, 13);

const OWNER_A_ID = fixtureUuid(NS, 21);
const ADMIN_A_ID = fixtureUuid(NS, 22);
const DIRECTOR_A_ID = fixtureUuid(NS, 23);
const DOCTOR_A_ID = fixtureUuid(NS, 24);
const REGISTRAR_A_ID = fixtureUuid(NS, 25);
const OWNER_SOLO_ID = fixtureUuid(NS, 26);
const OWNER_SINGLE_ID = fixtureUuid(NS, 27);

const SESSION_OWNER_A_ID = fixtureUuid(NS, 31);
const SESSION_ADMIN_A_ID = fixtureUuid(NS, 32);
const SESSION_DIRECTOR_A_ID = fixtureUuid(NS, 33);
const SESSION_DOCTOR_A_ID = fixtureUuid(NS, 34);
const SESSION_REGISTRAR_A_ID = fixtureUuid(NS, 35);
const SESSION_OWNER_SOLO_ID = fixtureUuid(NS, 36);
const SESSION_OWNER_SINGLE_ID = fixtureUuid(NS, 37);

const PATIENT_OWN_A_ID = fixtureUuid(NS, 41);
const PATIENT_RECALL_A_ID = fixtureUuid(NS, 42);
const PATIENT_SOLO_ID = fixtureUuid(NS, 43);
const FOREIGN_PATIENT_IDS = Array.from({ length: 12 }, (_, idx) =>
	fixtureUuid(NS, 100 + idx),
);

const OWNER_PASSWORD = "Sec6!OwnerStrongPassword2026";
const SAMPLE_RAW_PHONE = "+79161234567";
const SAMPLE_MASKED_PHONE = "+7 (9**) ***-45-67";

const listPatientsMaskSchema = z.array(
	z.object({
		id: z.string().uuid(),
		fullName: z.string(),
		phone: z.string().nullable().optional(),
		phoneMasked: z.string().nullable().optional(),
		phoneRevealed: z.boolean().optional(),
	}),
);

const genericMaskedItemSchema = z
	.object({
		phone: z.string().nullable().optional(),
		patientPhone: z.string().nullable().optional(),
		phoneMasked: z.string().nullable().optional(),
		phoneRevealed: z.boolean().optional(),
	})
	.passthrough();

const appointmentsMaskedResponseSchema = z
	.object({
		success: z.boolean(),
		data: z.array(genericMaskedItemSchema),
		appointments: z.array(genericMaskedItemSchema),
	})
	.passthrough();

const recallsMaskedResponseSchema = z
	.object({
		candidates: z.array(genericMaskedItemSchema),
	})
	.passthrough();

const exportApprovalCreatedSchema = z
	.object({
		approvalId: z.string().uuid(),
		approvalToken: z.string().min(16),
	})
	.passthrough();

const incidentsListResponseSchema = z.object({
	ok: z.literal(true),
	incidents: z.array(
		z.object({
			id: z.string().uuid(),
			triggerKind: z.string(),
			observedCount: z.number().int(),
			thresholdValue: z.number().int(),
			status: z.string(),
			softBlockedUntil: z.string().nullable(),
		}),
	),
});

function authHeaders(staffToken: string, extra?: Record<string, string>): Record<string, string> {
	return {
		"x-dente-clinic-token": staffToken,
		"x-dente-staff-token": staffToken,
		authorization: `Bearer ${staffToken}`,
		...extra,
	};
}

describe("Wave SEC-6 (DDL 0324): Anti-Exfiltration DLP Shield", () => {
	let app: FastifyInstance;
	let ownerAToken = "";
	let adminAToken = "";
	let directorAToken = "";
	let doctorAToken = "";
	let registrarAToken = "";
	let ownerSoloToken = "";
	let ownerSingleToken = "";

	before(async () => {
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";

		clearDlpPolicyCacheForTests();
		resetBehavioralDlpGuardForTests();
		resetDlpExportChallengesForTests();

		app = await createIdempotentTenantTestApp();
		await registerSec6Routes(app);
		await registerPatientRoutes(app);
		await registerLeadsRoutes(app);
		await registerAppointmentsRoutes(app);
		await registerWaitlistRoutes(app);
		await registerPatientRecallRoutes(app);
		await registerExportRoutes(app);
		await app.ready();

		await purgeFixtureOrganizations([ORG_A_ID, ORG_SOLO_ID, ORG_SINGLE_STAFF_ID]);

		const ownerPasswordHash = await hashCredential(OWNER_PASSWORD);
		const now = new Date();
		const inOneHour = new Date(now.getTime() + 60 * 60 * 1000);
		const inTwoHours = new Date(now.getTime() + 2 * 60 * 60 * 1000);
		const eightMonthsAgoStart = new Date(now.getTime() - 240 * 24 * 60 * 60 * 1000);
		const eightMonthsAgoEnd = new Date(eightMonthsAgoStart.getTime() + 30 * 60 * 1000);

		await withTenantWriteCtx(ORG_A_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A_ID,
				name: "SEC-6 Клиника Мультикресло",
				clinicMode: "network_clinic",
				currencyCode: "RUB",
				minorUnitDigits: 2,
				displayFractionDigits: 2,
				regulatoryProfile: "rf_323fz",
			});
			await tx.insert(clinics).values({
				id: CLINIC_A_ID,
				organizationId: ORG_A_ID,
				name: "Клиника Центр DLP",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: OWNER_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Владелец Альфа",
					role: "owner",
					email: "sec6-owner-a@dente.local",
					passwordHash: ownerPasswordHash,
					isActive: true,
				},
				{
					id: ADMIN_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Админ Альфа",
					role: "admin",
					email: "sec6-admin-a@dente.local",
					isActive: true,
				},
				{
					id: DIRECTOR_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Директор Альфа",
					role: "director",
					email: "sec6-director-a@dente.local",
					isActive: true,
				},
				{
					id: DOCTOR_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Врач Альфа",
					role: "doctor",
					email: "sec6-doctor-a@dente.local",
					isActive: true,
				},
				{
					id: REGISTRAR_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Регистратор Альфа",
					role: "registrar",
					email: "sec6-registrar-a@dente.local",
					isActive: true,
				},
			]);

			const patientRows = [
				{
					id: PATIENT_OWN_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Смирнов Свой Записанный",
					phone: SAMPLE_RAW_PHONE,
					isTrainingSandbox: false,
				},
				{
					id: PATIENT_RECALL_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Петров Реколл Пациент",
					phone: SAMPLE_RAW_PHONE,
					isTrainingSandbox: false,
				},
				...FOREIGN_PATIENT_IDS.map((pid, idx) => ({
					id: pid,
					organizationId: ORG_A_ID,
					fullName: `Чужой Пациент ${idx + 1}`,
					phone: SAMPLE_RAW_PHONE,
					isTrainingSandbox: false,
				})),
			];
			await tx.insert(patients).values(patientRows);

			// Own appointment for DOCTOR_A_ID in +1h + historical completed visit for recall list
			await tx.insert(appointments).values([
				{
					organizationId: ORG_A_ID,
					patientId: PATIENT_OWN_A_ID,
					doctorUserId: DOCTOR_A_ID,
					startsAt: inOneHour,
					endsAt: inTwoHours,
					status: "planned",
					reason: "Плановый осмотр",
				},
				{
					organizationId: ORG_A_ID,
					patientId: PATIENT_RECALL_A_ID,
					doctorUserId: OWNER_A_ID,
					startsAt: eightMonthsAgoStart,
					endsAt: eightMonthsAgoEnd,
					status: "completed",
					reason: "Профгигиена",
				},
			]);

			await tx.insert(crmLeads).values({
				organizationId: ORG_A_ID,
				name: "Лид Тестовый",
				phone: SAMPLE_RAW_PHONE,
				source: "website",
				status: "new",
			});

			await tx.insert(appointmentWaitlists).values({
				organizationId: ORG_A_ID,
				patientId: PATIENT_OWN_A_ID,
				patientName: "Смирнов Свой Записанный",
				patientPhone: SAMPLE_RAW_PHONE,
				preferredDoctorId: DOCTOR_A_ID,
				priorityLevel: "high",
				status: "active",
			});
		});

		await withTenantWriteCtx(ORG_SOLO_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SOLO_ID,
				name: "SEC-6 Соло Кабинет",
				clinicMode: "solo_doctor",
				currencyCode: "RUB",
				minorUnitDigits: 2,
				displayFractionDigits: 2,
				regulatoryProfile: "rf_323fz",
			});
			await tx.insert(clinics).values({
				id: CLINIC_SOLO_ID,
				organizationId: ORG_SOLO_ID,
				name: "Соло Кабинет",
				timezone: "Europe/Samara",
			});
			await tx.insert(users).values({
				id: OWNER_SOLO_ID,
				organizationId: ORG_SOLO_ID,
				fullName: "Доктор Соло",
				role: "owner",
				email: "sec6-solo@dente.local",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_SOLO_ID,
				organizationId: ORG_SOLO_ID,
				fullName: "Соло Пациент",
				phone: SAMPLE_RAW_PHONE,
				isTrainingSandbox: false,
			});
			await tx.insert(dlpClinicPolicies).values({
				organizationId: ORG_SOLO_ID,
				enabled: true,
				autoBypassSoloDoctor: true,
				maskPhonesInLists: true,
				updatedByUserId: OWNER_SOLO_ID,
			});
		});

		await withTenantWriteCtx(ORG_SINGLE_STAFF_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SINGLE_STAFF_ID,
				name: "SEC-6 Один Сотрудник",
				clinicMode: "small_clinic",
				currencyCode: "RUB",
				minorUnitDigits: 2,
				displayFractionDigits: 2,
				regulatoryProfile: "rf_323fz",
			});
			await tx.insert(clinics).values({
				id: CLINIC_SINGLE_ID,
				organizationId: ORG_SINGLE_STAFF_ID,
				name: "Клиника 1 Врач",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_SINGLE_ID,
				organizationId: ORG_SINGLE_STAFF_ID,
				fullName: "Единственный Врач",
				role: "owner",
				email: "sec6-single@dente.local",
				isActive: true,
			});
			await tx.insert(dlpClinicPolicies).values({
				organizationId: ORG_SINGLE_STAFF_ID,
				enabled: true,
				autoBypassSoloDoctor: true,
				maskPhonesInLists: true,
				updatedByUserId: OWNER_SINGLE_ID,
			});
		});

		const [sOwnerA, sAdminA, sDirectorA, sDoctorA, sRegistrarA, sOwnerSolo, sOwnerSingle] =
			await Promise.all([
				issueStaffSession({
					organizationId: ORG_A_ID,
					sessionId: SESSION_OWNER_A_ID,
					user: { id: OWNER_A_ID, role: "owner", fullName: "Владелец Альфа" },
				}),
				issueStaffSession({
					organizationId: ORG_A_ID,
					sessionId: SESSION_ADMIN_A_ID,
					user: { id: ADMIN_A_ID, role: "admin", fullName: "Админ Альфа" },
				}),
				issueStaffSession({
					organizationId: ORG_A_ID,
					sessionId: SESSION_DIRECTOR_A_ID,
					user: { id: DIRECTOR_A_ID, role: "director", fullName: "Директор Альфа" },
				}),
				issueStaffSession({
					organizationId: ORG_A_ID,
					sessionId: SESSION_DOCTOR_A_ID,
					user: { id: DOCTOR_A_ID, role: "doctor", fullName: "Врач Альфа" },
				}),
				issueStaffSession({
					organizationId: ORG_A_ID,
					sessionId: SESSION_REGISTRAR_A_ID,
					user: { id: REGISTRAR_A_ID, role: "registrar", fullName: "Регистратор Альфа" },
				}),
				issueStaffSession({
					organizationId: ORG_SOLO_ID,
					sessionId: SESSION_OWNER_SOLO_ID,
					user: { id: OWNER_SOLO_ID, role: "owner", fullName: "Доктор Соло" },
				}),
				issueStaffSession({
					organizationId: ORG_SINGLE_STAFF_ID,
					sessionId: SESSION_OWNER_SINGLE_ID,
					user: { id: OWNER_SINGLE_ID, role: "owner", fullName: "Единственный Врач" },
				}),
			]);

		ownerAToken = sOwnerA.staffToken;
		adminAToken = sAdminA.staffToken;
		directorAToken = sDirectorA.staffToken;
		doctorAToken = sDoctorA.staffToken;
		registrarAToken = sRegistrarA.staffToken;
		ownerSoloToken = sOwnerSolo.staffToken;
		ownerSingleToken = sOwnerSingle.staffToken;
	});

	after(async () => {
		clearDlpPolicyCacheForTests();
		resetBehavioralDlpGuardForTests();
		resetDlpExportChallengesForTests();
		await purgeFixtureOrganizations([ORG_A_ID, ORG_SOLO_ID, ORG_SINGLE_STAFF_ID]);
		await app.close();
	});

	test("1. Policy RBAC, canonical masking across 5 list endpoints, and auditable reveal-phone / click-to-call", async () => {
		assert.equal(maskDlpPhoneNumber("+7 (916) 123-45-67"), SAMPLE_MASKED_PHONE);
		assert.equal(maskDlpPhoneNumber("89161234567"), SAMPLE_MASKED_PHONE);
		assert.equal(maskDlpPhoneNumber(null), null);

		const doctorGetPolicy = await app.inject({
			method: "GET",
			url: "/api/security/dlp/policy",
			headers: authHeaders(doctorAToken),
		});
		assert.equal(doctorGetPolicy.statusCode, 403);
		assert.equal(doctorGetPolicy.json().error, OwnerExportOnly);

		const initialOwnerPolicy = await app.inject({
			method: "GET",
			url: "/api/security/dlp/policy",
			headers: authHeaders(ownerAToken),
		});
		assert.equal(initialOwnerPolicy.statusCode, 200);
		const parsedInitial = dlpPolicyResponseSchema.parse(initialOwnerPolicy.json());
		assert.equal(parsedInitial.effective.policyConfigured, false);
		assert.equal(parsedInitial.effective.shieldActive, false);

		const enableRes = await app.inject({
			method: "PUT",
			url: "/api/security/dlp/policy",
			headers: authHeaders(ownerAToken, { "idempotency-key": crypto.randomUUID() }),
			payload: {
				enabled: true,
				autoBypassSoloDoctor: true,
				maskPhonesInLists: true,
				maskExemptRoles: ["owner"],
				foreignCardsHourlyLimit: 10,
				keysetPagesPerMinuteLimit: 3,
				requireOwnerStepupForExport: true,
				watermarkPdfExports: true,
				notifyOwnerTelegram: false,
			},
		});
		assert.equal(enableRes.statusCode, 200);
		const parsedEnabled = dlpPolicyResponseSchema.parse(enableRes.json());
		assert.equal(parsedEnabled.effective.policyConfigured, true);
		assert.equal(parsedEnabled.effective.shieldActive, true);
		assert.equal(parsedEnabled.effective.bypassSoloMode, false);

		// Doctor (non-exempt) gets masked phones without raw digits in all 5 list endpoints
		const docPatientsRes = await app.inject({
			method: "GET",
			url: "/api/patients",
			headers: authHeaders(doctorAToken),
		});
		assert.equal(docPatientsRes.statusCode, 200);
		const docPatients = listPatientsMaskSchema.parse(docPatientsRes.json());
		assert.ok(docPatients.length >= 2);
		for (const item of docPatients) {
			assert.equal("phone" in item, false, "raw phone key must be absent for non-exempt roles");
			assert.equal(item.phoneMasked, SAMPLE_MASKED_PHONE);
			assert.equal(item.phoneRevealed, false);
		}
		assert.equal(docPatientsRes.body.includes("9161234567"), false);

		const docLeadsRes = await app.inject({
			method: "GET",
			url: "/api/leads",
			headers: authHeaders(registrarAToken),
		});
		assert.equal(docLeadsRes.statusCode, 200);
		const docLeads = z.array(genericMaskedItemSchema).parse(docLeadsRes.json());
		assert.ok(docLeads.length >= 1);
		assert.equal("phone" in (docLeads[0] ?? {}), false);
		assert.equal(docLeads[0]?.phoneMasked, SAMPLE_MASKED_PHONE);
		assert.equal(docLeads[0]?.phoneRevealed, false);

		const docApptsRes = await app.inject({
			method: "GET",
			url: "/api/appointments",
			headers: authHeaders(doctorAToken),
		});
		assert.equal(docApptsRes.statusCode, 200);
		const apptsBody = appointmentsMaskedResponseSchema.parse(docApptsRes.json());
		assert.ok(apptsBody.data.length >= 1);
		assert.equal("patientPhone" in (apptsBody.data[0] ?? {}), false);
		assert.equal(apptsBody.data[0]?.phoneMasked, SAMPLE_MASKED_PHONE);
		assert.equal(apptsBody.data[0]?.phoneRevealed, false);

		const docScheduleRes = await app.inject({
			method: "GET",
			url: "/api/appointments?limit=5",
			headers: authHeaders(doctorAToken),
		});
		assert.equal(docScheduleRes.statusCode, 200);
		assert.equal(docScheduleRes.body.includes("9161234567"), false);

		const docWaitlistRes = await app.inject({
			method: "GET",
			url: "/api/waitlist",
			headers: authHeaders(doctorAToken),
		});
		assert.equal(docWaitlistRes.statusCode, 200);
		const waitlistRows = z.array(genericMaskedItemSchema).parse(docWaitlistRes.json());
		assert.ok(waitlistRows.length >= 1);
		assert.equal("patientPhone" in (waitlistRows[0] ?? {}), false);
		assert.equal(waitlistRows[0]?.phoneMasked, SAMPLE_MASKED_PHONE);

		const docRecallsRes = await app.inject({
			method: "GET",
			url: "/api/recalls/candidates",
			headers: authHeaders(doctorAToken),
		});
		assert.equal(docRecallsRes.statusCode, 200);
		const recallsBody = recallsMaskedResponseSchema.parse(docRecallsRes.json());
		assert.ok(recallsBody.candidates.length >= 1);
		assert.equal("phone" in (recallsBody.candidates[0] ?? {}), false);
		assert.equal(recallsBody.candidates[0]?.phoneMasked, SAMPLE_MASKED_PHONE);

		// Exempt owner still sees raw phones in lists
		const ownerPatientsRes = await app.inject({
			method: "GET",
			url: "/api/patients",
			headers: authHeaders(ownerAToken),
		});
		assert.equal(ownerPatientsRes.statusCode, 200);
		const ownerPatients = listPatientsMaskSchema.parse(ownerPatientsRes.json());
		assert.equal(ownerPatients[0]?.phone, SAMPLE_RAW_PHONE);

		// Explicit audited reveal-phone
		const revealRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_OWN_A_ID}/reveal-phone`,
			headers: authHeaders(doctorAToken, { "idempotency-key": crypto.randomUUID() }),
			payload: { reason: "callback", mode: "reveal" },
		});
		assert.equal(revealRes.statusCode, 200);
		const revealPayload = revealPhoneResponseSchema.parse(revealRes.json());
		assert.equal(revealPayload.phone, SAMPLE_RAW_PHONE);
		assert.equal(revealPayload.phoneRevealed, true);
		assert.equal(revealPayload.wasInActorSchedule, true);

		// Click-to-call mode hides raw phone digits from response
		const clickCallRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_OWN_A_ID}/reveal-phone`,
			headers: authHeaders(doctorAToken, { "idempotency-key": crypto.randomUUID() }),
			payload: { reason: "click_to_call", mode: "click_to_call" },
		});
		assert.equal(clickCallRes.statusCode, 200);
		const clickPayload = revealPhoneResponseSchema.parse(clickCallRes.json());
		assert.equal(clickPayload.phone, null);
		assert.equal(clickPayload.phoneMasked, SAMPLE_MASKED_PHONE);
		assert.equal(clickPayload.phoneRevealed, false);

		await withTenantReadCtx(ORG_A_ID, async (tx) => {
			const revealLogs = await tx
				.select()
				.from(dlpPhoneRevealLogs)
				.where(
					and(
						eq(dlpPhoneRevealLogs.organizationId, ORG_A_ID),
						eq(dlpPhoneRevealLogs.actorUserId, DOCTOR_A_ID),
					),
				);
			assert.equal(revealLogs.length, 2);
			assert.equal(revealLogs.every((row) => row.wasInActorSchedule === true), true);

			const audits = await tx
				.select()
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_A_ID),
						eq(auditEvents.entityType, "patient_phone_reveal"),
					),
				);
			assert.ok(audits.length >= 2);
		});
	});

	test("2. BehavioralDlpGuard blocks 10th foreign card & keyset scrape burst while preserving own scheduled patients (8e)", async () => {
		resetBehavioralDlpGuardForTests();

		// Doctor accesses 9 unique foreign patient cards -> allowed
		for (let i = 0; i < 9; i += 1) {
			const pid = FOREIGN_PATIENT_IDS[i];
			assert.ok(pid);
			const res = await app.inject({
				method: "GET",
				url: `/api/patients/${pid}`,
				headers: authHeaders(doctorAToken),
			});
			assert.equal(res.statusCode, 200, `Expected 200 for foreign card #${i + 1}`);
		}

		// 10th unique foreign card triggers soft block 429 + incident
		const tenthForeignId = FOREIGN_PATIENT_IDS[9];
		assert.ok(tenthForeignId);
		const blockedRes = await app.inject({
			method: "GET",
			url: `/api/patients/${tenthForeignId}`,
			headers: authHeaders(doctorAToken),
		});
		assert.equal(blockedRes.statusCode, 429);
		assert.equal(blockedRes.json().error, DlpForeignCardLimitReached);
		assert.equal(blockedRes.json().ownScheduleUnaffected, true);

		// Re-checking foreign card or foreign reveal-phone remains soft-blocked
		const blockedReveal = await app.inject({
			method: "POST",
			url: `/api/patients/${tenthForeignId}/reveal-phone`,
			headers: authHeaders(doctorAToken, { "idempotency-key": crypto.randomUUID() }),
			payload: { reason: "callback", mode: "reveal" },
		});
		assert.equal(blockedReveal.statusCode, 429);
		assert.equal(blockedReveal.json().error, DlpForeignCardLimitReached);

		// Mandate 8e: Own scheduled patient in [-7d .. +14d] stays 100% accessible!
		const ownCardRes = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_OWN_A_ID}`,
			headers: authHeaders(doctorAToken),
		});
		assert.equal(ownCardRes.statusCode, 200);
		const ownRevealRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_OWN_A_ID}/reveal-phone`,
			headers: authHeaders(doctorAToken, { "idempotency-key": crypto.randomUUID() }),
			payload: { reason: "reception", mode: "reveal" },
		});
		assert.equal(ownRevealRes.statusCode, 200);
		assert.equal(revealPhoneResponseSchema.parse(ownRevealRes.json()).wasInActorSchedule, true);

		// Owner lists and resolves incident -> clears soft block
		const docIncidentsForbidden = await app.inject({
			method: "GET",
			url: "/api/security/dlp/incidents",
			headers: authHeaders(doctorAToken),
		});
		assert.equal(docIncidentsForbidden.statusCode, 403);

		const ownerIncidentsRes = await app.inject({
			method: "GET",
			url: "/api/security/dlp/incidents?status=open",
			headers: authHeaders(ownerAToken),
		});
		assert.equal(ownerIncidentsRes.statusCode, 200);
		const parsedIncidents = incidentsListResponseSchema.parse(ownerIncidentsRes.json());
		const spikeIncident = parsedIncidents.incidents.find(
			(inc) => inc.triggerKind === "foreign_cards_hourly_spike",
		);
		assert.ok(spikeIncident);
		assert.equal(spikeIncident.observedCount, 10);
		assert.equal(spikeIncident.thresholdValue, 10);

		const resolveRes = await app.inject({
			method: "PATCH",
			url: `/api/security/dlp/incidents/${spikeIncident.id}`,
			headers: authHeaders(ownerAToken, { "idempotency-key": crypto.randomUUID() }),
			payload: {
				status: "acknowledged_benign",
				resolutionNote: "Проверено с врачом",
				clearSoftBlock: true,
			},
		});
		assert.equal(resolveRes.statusCode, 200);
		assert.equal(resolveRes.json().incident.softBlockedUntil, null);

		const unblockedForeign = await app.inject({
			method: "GET",
			url: `/api/patients/${tenthForeignId}`,
			headers: authHeaders(doctorAToken),
		});
		assert.equal(unblockedForeign.statusCode, 200);

		// Vector B: sequential unfiltered keyset scraping (>= 3 pages/min for registrar)
		const cursorUrl = `/api/patients?limit=2&cursorUpdatedAt=${encodeURIComponent(new Date().toISOString())}&cursorId=${PATIENT_OWN_A_ID}`;
		const keyset1 = await app.inject({
			method: "GET",
			url: cursorUrl,
			headers: authHeaders(registrarAToken),
		});
		assert.equal(keyset1.statusCode, 200);
		const keyset2 = await app.inject({
			method: "GET",
			url: cursorUrl,
			headers: authHeaders(registrarAToken),
		});
		assert.equal(keyset2.statusCode, 200);
		const keyset3 = await app.inject({
			method: "GET",
			url: cursorUrl,
			headers: authHeaders(registrarAToken),
		});
		assert.equal(keyset3.statusCode, 429);
		assert.equal(keyset3.json().error, DlpKeysetScrapeThrottled);

		// Search-filtered pagination does not trigger keyset scrape block
		const searchFiltered = await app.inject({
			method: "GET",
			url: `/api/patients?search=${encodeURIComponent("Смирнов")}&limit=2&cursorUpdatedAt=${encodeURIComponent(new Date().toISOString())}&cursorId=${PATIENT_OWN_A_ID}`,
			headers: authHeaders(registrarAToken),
		});
		assert.equal(searchFiltered.statusCode, 200);
	});

	test("3. Mandate 8n: Solo-Doctor and Single-Staff organizations automatically bypass DLP friction", async () => {
		const soloPolicyRes = await app.inject({
			method: "GET",
			url: "/api/security/dlp/policy",
			headers: authHeaders(ownerSoloToken),
		});
		assert.equal(soloPolicyRes.statusCode, 200);
		const soloPolicy = dlpPolicyResponseSchema.parse(soloPolicyRes.json());
		assert.equal(soloPolicy.effective.bypassSoloMode, true);
		assert.equal(soloPolicy.effective.soloBypassReason, "clinic_mode_solo");
		assert.equal(soloPolicy.effective.shieldActive, false);

		const soloPatientsRes = await app.inject({
			method: "GET",
			url: "/api/patients",
			headers: authHeaders(ownerSoloToken),
		});
		assert.equal(soloPatientsRes.statusCode, 200);
		const soloPatients = listPatientsMaskSchema.parse(soloPatientsRes.json());
		assert.equal(soloPatients[0]?.phone, SAMPLE_RAW_PHONE);

		const soloExportRes = await app.inject({
			method: "GET",
			url: "/api/export/patients?format=json",
			headers: authHeaders(ownerSoloToken),
		});
		assert.equal(soloExportRes.statusCode, 200);

		const singleStaffRes = await app.inject({
			method: "GET",
			url: "/api/security/dlp/policy",
			headers: authHeaders(ownerSingleToken),
		});
		assert.equal(singleStaffRes.statusCode, 200);
		const singlePolicy = dlpPolicyResponseSchema.parse(singleStaffRes.json());
		assert.equal(singlePolicy.effective.bypassSoloMode, true);
		assert.equal(singlePolicy.effective.soloBypassReason, "single_staff_member");
		assert.equal(singlePolicy.effective.shieldActive, false);
	});

	test("4. Owner-only export armor, single-use X-Dlp-Export-Approval token, replay rejection, and watermarked PDF", async () => {
		// Admin and Director are strictly rejected with OwnerExportOnly + incident logged
		const adminExport = await app.inject({
			method: "GET",
			url: "/api/export/patients?format=csv",
			headers: authHeaders(adminAToken),
		});
		assert.equal(adminExport.statusCode, 403);
		assert.equal(adminExport.json().error, OwnerExportOnly);

		const directorExport = await app.inject({
			method: "GET",
			url: "/api/export/patients?format=csv",
			headers: authHeaders(directorAToken),
		});
		assert.equal(directorExport.statusCode, 403);
		assert.equal(directorExport.json().error, OwnerExportOnly);

		// Owner without step-up header is blocked with DlpExportApprovalRequired
		const ownerNoToken = await app.inject({
			method: "GET",
			url: "/api/export/patients?format=csv",
			headers: authHeaders(ownerAToken),
		});
		assert.equal(ownerNoToken.statusCode, 403);
		assert.equal(ownerNoToken.json().error, DlpExportApprovalRequired);

		// Wrong password fails
		const wrongPassRes = await app.inject({
			method: "POST",
			url: "/api/security/dlp/export-approvals",
			headers: authHeaders(ownerAToken, { "idempotency-key": crypto.randomUUID() }),
			payload: {
				exportScope: "patients_csv",
				verificationMethod: "password_reauth",
				secret: "WrongPassword123",
			},
		});
		assert.equal(wrongPassRes.statusCode, 401);
		assert.equal(wrongPassRes.json().error, DlpVerificationFailed);

		// Valid password step-up issues single-use token
		const csvApprovalRes = await app.inject({
			method: "POST",
			url: "/api/security/dlp/export-approvals",
			headers: authHeaders(ownerAToken, { "idempotency-key": crypto.randomUUID() }),
			payload: {
				exportScope: "patients_csv",
				verificationMethod: "password_reauth",
				secret: OWNER_PASSWORD,
			},
		});
		assert.equal(csvApprovalRes.statusCode, 201);
		const csvApproval = exportApprovalCreatedSchema.parse(csvApprovalRes.json());
		assert.ok(csvApproval.approvalToken.length >= 16);

		const csvExportRes = await app.inject({
			method: "GET",
			url: "/api/export/patients?format=csv",
			headers: authHeaders(ownerAToken, {
				"x-dlp-export-approval": csvApproval.approvalToken,
			}),
		});
		assert.equal(csvExportRes.statusCode, 200);
		assert.ok(csvExportRes.body.includes("Смирнов Свой Записанный"));

		// Replay of consumed single-use token is rejected
		const replayRes = await app.inject({
			method: "GET",
			url: "/api/export/patients?format=csv",
			headers: authHeaders(ownerAToken, {
				"x-dlp-export-approval": csvApproval.approvalToken,
			}),
		});
		assert.equal(replayRes.statusCode, 403);
		assert.equal(replayRes.json().error, DlpExportApprovalInvalid);

		// PDF watermark export
		const pdfApprovalRes = await app.inject({
			method: "POST",
			url: "/api/security/dlp/export-approvals",
			headers: authHeaders(ownerAToken, { "idempotency-key": crypto.randomUUID() }),
			payload: {
				exportScope: "patients_pdf",
				verificationMethod: "password_reauth",
				secret: OWNER_PASSWORD,
			},
		});
		assert.equal(pdfApprovalRes.statusCode, 201);
		const pdfToken = exportApprovalCreatedSchema.parse(pdfApprovalRes.json()).approvalToken;

		const pdfExportRes = await app.inject({
			method: "GET",
			url: "/api/export/patients?format=pdf",
			headers: authHeaders(ownerAToken, {
				"x-dlp-export-approval": pdfToken,
			}),
		});
		assert.equal(pdfExportRes.statusCode, 200);
		assert.equal(pdfExportRes.headers["content-type"], "application/pdf");
		assert.ok(pdfExportRes.rawPayload.toString("utf8").startsWith("%PDF-1.4"));
		assert.ok(
			pdfExportRes.rawPayload
				.toString("utf8")
				.includes("Конфиденциально · Выгрузил: Владелец Альфа"),
		);

		await withTenantReadCtx(ORG_A_ID, async (tx) => {
			const [consumedRow] = await tx
				.select()
				.from(dlpExportApprovals)
				.where(eq(dlpExportApprovals.id, csvApproval.approvalId))
				.limit(1);
			assert.ok(consumedRow?.consumedAt);
			assert.ok((consumedRow?.rowsExported ?? 0) >= 14);
			assert.ok(consumedRow?.exportSha256);

			const bulkAudits = await tx
				.select()
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_A_ID),
						eq(auditEvents.entityType, "bulk_export"),
					),
				);
			assert.ok(bulkAudits.length >= 2);
		});
	});

	test("5. FORCE ROW LEVEL SECURITY under tx-local unprivileged role across all 4 DDL 0324 tables", async () => {
		const dlpTables = [
			"dlp_clinic_policies",
			"dlp_phone_reveal_logs",
			"dlp_exfiltration_incidents",
			"dlp_export_approvals",
		] as const;

		// Cross-tenant read as ORG_SOLO_ID under tx-local RLS role cannot see ORG_A_ID rows
		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_SOLO_ID, selectTables: dlpTables },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				assert.equal(
					(
						await tx
							.select()
							.from(dlpClinicPolicies)
							.where(eq(dlpClinicPolicies.organizationId, ORG_A_ID))
					).length,
					0,
				);
				assert.equal((await tx.select().from(dlpPhoneRevealLogs)).length, 0);
				assert.equal((await tx.select().from(dlpExfiltrationIncidents)).length, 0);
				assert.equal((await tx.select().from(dlpExportApprovals)).length, 0);
			},
		);

		// Empty tenant context fails closed (0 rows)
		await withTxLocalRlsTesterRole(
			{ tenantId: "", selectTables: dlpTables },
			async (tx) => {
				assert.equal((await tx.select().from(dlpPhoneRevealLogs)).length, 0);
			},
		);

		// Same-tenant read as ORG_A_ID sees its own rows in all 4 tables
		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A_ID, selectTables: dlpTables },
			async (tx) => {
				assert.equal((await tx.select().from(dlpClinicPolicies)).length, 1);
				assert.ok((await tx.select().from(dlpPhoneRevealLogs)).length >= 1);
				assert.ok((await tx.select().from(dlpExfiltrationIncidents)).length >= 1);
				assert.ok((await tx.select().from(dlpExportApprovals)).length >= 1);
			},
		);

		// Cross-tenant INSERT as ORG_SOLO_ID targeting ORG_A_ID fails with 42501
		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_SOLO_ID,
				selectTables: ["dlp_phone_reveal_logs"],
				insertTables: ["dlp_phone_reveal_logs"],
			},
			async (tx) => {
				await tx.execute(sql`SAVEPOINT dlp_insert_check`);
				await assert.rejects(
					async () =>
						tx.execute(
							sql`INSERT INTO dlp_phone_reveal_logs (organization_id, actor_user_id, patient_id, reason) VALUES (${ORG_A_ID}::uuid, ${DOCTOR_A_ID}::uuid, ${PATIENT_OWN_A_ID}::uuid, 'callback')`,
						),
					(err: unknown) => {
						const code =
							typeof err === "object" && err !== null && "code" in err
								? err.code
								: typeof err === "object" &&
									  err !== null &&
									  "cause" in err &&
									  typeof err.cause === "object" &&
									  err.cause !== null &&
									  "code" in err.cause
									? err.cause.code
									: undefined;
						return code === "42501";
					},
				);
				await tx.execute(sql`ROLLBACK TO SAVEPOINT dlp_insert_check`);
			},
		);
	});
});
