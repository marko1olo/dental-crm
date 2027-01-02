import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import {
	appointments,
	chairs,
	clinics,
	generatedDocuments,
	organizations,
	patientInvoices,
	patientPhotoProtocols,
	patientReclamations,
	patients,
	payments,
	treatmentItems,
	treatmentPlans,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import { registerPatientRoutes } from "../../routes/patients/index.js";
import { registerPatientReclamationRoutes } from "../../routes/patients/reclamationRoutes.js";
import { registerPatientTimelineRoutes } from "../../routes/patients/timelineRoutes.js";
import { registerDoctorPerformancePayrollRoutes } from "../../routes/reports/doctorPerformancePayrollRoutes.js";
import { registerTelegramRoutes } from "../../routes/telegram/index.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { resetKeyRingCacheForTests } from "../../security/keyRing.js";
import { registerMedicalSecrecyPayloadStripping } from "../../security/medicalSecrecyWarden.js";
import { registerBigIntPreSerializationHook } from "../../serverModules/index.js";
import {
	issueStaffSession,
	revokeAllStaffSessionsForUser,
} from "../../security/staffSessionService.js";
import { TelegramBotBillingService } from "../../services/telegram/TelegramBotBillingService.js";
import { currentMonthPeriod } from "../../services/reports/managerReports.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const NS = `batch142SecrecyReportsTelegram_${randomUUID().slice(0, 8)}`;
const ORG_TEAM = fixtureUuid(NS, 1);
const ORG_ONE_CHAIR = fixtureUuid(NS, 2);
const ORG_SOLO = fixtureUuid(NS, 3);
const ORG_FOREIGN = fixtureUuid(NS, 4);

const CLINIC_TEAM = fixtureUuid(NS, 10);
const CHAIR_TEAM = fixtureUuid(NS, 11);

const OWNER_ID = fixtureUuid(NS, 20);
const HEAD_DOCTOR_ID = fixtureUuid(NS, 21);
const DOCTOR_TEAM_ID = fixtureUuid(NS, 22);
const CURATOR_ID = fixtureUuid(NS, 23);
const MARKETER_ID = fixtureUuid(NS, 24);
const CALL_CENTER_ID = fixtureUuid(NS, 25);
const NETWORK_CALL_CENTER_ID = fixtureUuid(NS, 32);
const ACCOUNTANT_ID = fixtureUuid(NS, 26);
const ADMINISTRATOR_ID = fixtureUuid(NS, 27);
const REGISTRAR_ID = fixtureUuid(NS, 28);
const REVOKED_OWNER_ID = fixtureUuid(NS, 29);
const DOCTOR_ONE_CHAIR_ID = fixtureUuid(NS, 30);
const DOCTOR_SOLO_ID = fixtureUuid(NS, 31);

const ACTIVE_PATIENT_ID = fixtureUuid(NS, 40);
const ARCHIVED_PATIENT_ID = fixtureUuid(NS, 41);
const FOREIGN_PATIENT_ID = fixtureUuid(NS, 42);

const APPT_ID = fixtureUuid(NS, 50);
const VISIT_ID = fixtureUuid(NS, 51);
const DIARY_ID = fixtureUuid(NS, 52);
const PLAN_ID = fixtureUuid(NS, 53);
const INVOICE_ID = fixtureUuid(NS, 54);
const DOC_ID = fixtureUuid(NS, 55);
const ACTIVE_RECLAMATION_ID = fixtureUuid(NS, 56);
const ARCHIVED_RECLAMATION_ID = fixtureUuid(NS, 57);
const PAYMENT_ID = fixtureUuid(NS, 58);
const FOREIGN_RECLAMATION_ID = fixtureUuid(NS, 59);
const FOREIGN_PHOTO_ID = fixtureUuid(NS, 60);
const FOREIGN_DIARY_ID = fixtureUuid(NS, 61);
const FOREIGN_VISIT_ID = fixtureUuid(NS, 62);
const FOREIGN_PLAN_ID = fixtureUuid(NS, 63);
const FOREIGN_DOC_ID = fixtureUuid(NS, 64);

const TEST_AUTH_SECRET = "b142-synthetic-auth-token-secret-0123456789abcdef";
const TEST_ENC_KEY = "b142-synthetic-clinic-enc-key-0123456789abcdef01";
const TEST_TG_ADMIN_SECRET = "b142-synthetic-tg-admin-secret-0123456789";

const errorBodySchema = z
	.object({
		error: z.string().optional(),
		permission: z.string().optional(),
		message: z.string().optional(),
	})
	.passthrough();

const portalResponseSchema = z
	.object({
		success: z.boolean(),
		patient: z.record(z.string(), z.unknown()),
		visits: z.array(z.record(z.string(), z.unknown())),
		plans: z.array(z.record(z.string(), z.unknown())),
		invoices: z.array(z.record(z.string(), z.unknown())),
		documents: z.array(z.record(z.string(), z.unknown())),
		appointments: z.array(z.record(z.string(), z.unknown())),
	})
	.passthrough();

const reclamationItemSchema = z
	.object({
		id: z.string(),
		toothNumber: z.number().nullable().optional(),
		defectType: z.string().nullable(),
		complicationDetails: z.string(),
		proposedAction: z.string().nullable(),
		formalResponseDecision: z.string().nullable(),
	})
	.passthrough();

const doctorsReportSchema = z
	.object({
		rows: z.array(z.record(z.string(), z.unknown())),
	})
	.passthrough();

const servicesReportSchema = z
	.object({
		rows: z.array(z.record(z.string(), z.unknown())),
	})
	.passthrough();

function parseJsonSafe<T>(body: string, schema: z.ZodType<T>): T {
	const raw: unknown = JSON.parse(body);
	return schema.parse(raw);
}

describe("Batch142: 152-FZ patient secrecy, executive reports PnL & Telegram control-plane guard (PG18 FORCE RLS)", () => {
	const originalEnv = { ...process.env };
	const originalFetch = globalThis.fetch;

	let app: FastifyInstance;
	let clinicTeamToken = "";
	let clinicOneChairToken = "";
	let clinicSoloToken = "";

	let ownerToken = "";
	let headDoctorToken = "";
	let doctorTeamToken = "";
	let curatorToken = "";
	let marketerToken = "";
	let callCenterToken = "";
	let networkCallCenterToken = "";
	let accountantToken = "";
	let administratorToken = "";
	let registrarToken = "";
	let revokedOwnerToken = "";
	let doctorOneChairToken = "";
	let doctorSoloToken = "";

	const staffHeaders = (clinicToken: string, staffToken: string): Record<string, string> => ({
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: staffToken,
		"idempotency-key": generateUuidV7(),
	});

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_AUTH_SECRET;
		process.env.CLINIC_ENCRYPTION_KEY = TEST_ENC_KEY;
		process.env.DENTAL_STATE_PERSISTENCE = "on";
		process.env.DENTE_TELEGRAM_ADMIN_SECRET = TEST_TG_ADMIN_SECRET;
		delete process.env.DENTE_TELEGRAM_ALLOW_UNGUARDED_CONTROL_PLANE;
		delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
		delete process.env.DENTE_DEV_ALLOW_HEADER_ORG;
		resetAuthSecretCacheForTests();
		resetKeyRingCacheForTests();
		TelegramBotBillingService.resetUsageForTesting();

		globalThis.fetch = async (input: string | URL | Request): Promise<Response> => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.includes("/getMe")) {
				return new Response(
					JSON.stringify({
						ok: true,
						result: { id: 420142, is_bot: true, username: "dente_b142_bot", first_name: "Dente B142" },
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			if (url.includes("/setWebhook")) {
				return new Response(JSON.stringify({ ok: true, result: true }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			return new Response(JSON.stringify({ ok: true, result: {} }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		};

		await purgeFixtureOrganizations([ORG_TEAM, ORG_ONE_CHAIR, ORG_SOLO, ORG_FOREIGN]);

		const period = currentMonthPeriod();
		const inPeriod = new Date(period.from.getTime() + 12 * 3_600_000);

		await withFixtureTenant(ORG_TEAM, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_TEAM,
				name: "Batch142 Team Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_TEAM,
				organizationId: ORG_TEAM,
				name: "Основной филиал B142",
				timezone: "Europe/Moscow",
			});
			await tx.insert(chairs).values({
				id: CHAIR_TEAM,
				organizationId: ORG_TEAM,
				clinicId: CLINIC_TEAM,
				name: "Кресло B142",
			});
			await tx.insert(users).values([
				{ id: OWNER_ID, organizationId: ORG_TEAM, fullName: "Владелец B142", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true, isActive: true },
				{ id: HEAD_DOCTOR_ID, organizationId: ORG_TEAM, fullName: "Главврач B142", role: "head_doctor", isMedicalWorker: true, canSignMedicalRecords: true, isActive: true },
				{ id: DOCTOR_TEAM_ID, organizationId: ORG_TEAM, fullName: "Врач Наёмный B142", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true, isActive: true },
				{ id: CURATOR_ID, organizationId: ORG_TEAM, fullName: "Куратор B142", role: "curator", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
				{ id: MARKETER_ID, organizationId: ORG_TEAM, fullName: "Маркетолог B142", role: "marketer", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
				{ id: CALL_CENTER_ID, organizationId: ORG_TEAM, fullName: "Оператор КЦ B142", role: "call_center_operator", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
				{ id: NETWORK_CALL_CENTER_ID, organizationId: ORG_TEAM, fullName: "Сетевой КЦ B142", role: "network_callcenter", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
				{ id: ACCOUNTANT_ID, organizationId: ORG_TEAM, fullName: "Бухгалтер B142", role: "accountant", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
				{ id: ADMINISTRATOR_ID, organizationId: ORG_TEAM, fullName: "Администратор Ресепшен B142", role: "administrator", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
				{ id: REGISTRAR_ID, organizationId: ORG_TEAM, fullName: "Регистратор B142", role: "registrar", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
				{ id: REVOKED_OWNER_ID, organizationId: ORG_TEAM, fullName: "Отозванный Владелец B142", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true, isActive: true },
			]);
			await tx.insert(patients).values([
				{
					id: ACTIVE_PATIENT_ID,
					organizationId: ORG_TEAM,
					fullName: "Активный Пациент B142",
					phone: "+79001420001",
					status: "active",
					notes: "K04.0 Пульпит зуба 36, ВИЧ-инфекция",
				},
				{
					id: ARCHIVED_PATIENT_ID,
					organizationId: ORG_TEAM,
					fullName: "Архивный Пациент B142",
					phone: "+79001420002",
					status: "archived",
					notes: "B20 ВИЧ-инфекция, K05.3 Пародонтит",
				},
			]);
			await tx.insert(appointments).values({
				id: APPT_ID,
				organizationId: ORG_TEAM,
				patientId: ACTIVE_PATIENT_ID,
				doctorUserId: DOCTOR_TEAM_ID,
				chairId: CHAIR_TEAM,
				status: "completed",
				startsAt: inPeriod,
				endsAt: new Date(inPeriod.getTime() + 3_600_000),
				reason: "K04.0 Острая боль зуба 36",
				comment: "Жалобы на пульпит и ночные боли",
			});
			await tx.insert(visits).values({
				id: VISIT_ID,
				organizationId: ORG_TEAM,
				patientId: ACTIVE_PATIENT_ID,
				appointmentId: APPT_ID,
				status: "signed",
				complaint: "Острая боль зуба 36",
				anamnesis: "Болит три ночи подряд",
				objectiveStatus: "Глубокая полость зуба 36",
				diagnosis: "K04.0 Пульпит",
				treatmentPlan: "Экстирпация пульпы",
				createdAt: inPeriod,
			});
			await tx.insert(visitDiaries).values({
				id: DIARY_ID,
				organizationId: ORG_TEAM,
				visitId: VISIT_ID,
				patientId: ACTIVE_PATIENT_ID,
				doctorId: DOCTOR_TEAM_ID,
				complaint: "Сильная боль от холодного",
				anamnesis: "Боли в течение 3 суток",
				statusLocalis: "Зуб 36 глубокая кариозная полость",
				diagnosisIcd10: "K04.0",
				diagnosisTooth: "36",
				treatmentDescription: "Эндодонтическое лечение зуба 36",
				complications: "Перфорация стенки канала",
				comorbidities: "ВИЧ-инфекция",
				content: "Закрытый клинический дневник K04.0",
				createdAt: inPeriod,
			});
			await tx.insert(treatmentPlans).values({
				id: PLAN_ID,
				organizationId: ORG_TEAM,
				patientId: ACTIVE_PATIENT_ID,
				doctorId: DOCTOR_TEAM_ID,
				title: "Лечение кариеса зуба 36",
				name: "Комплексный план B142",
				diagnosisIcd10: "K04.0",
				diagnosisTitle: "Пульпит хронический",
				declinedReason: "Пациент отложил лечение пульпита",
				curatorNotes: "Секретная заметка куратора",
				patientSignature: "data:image/png;base64,synthetic",
				totalPriceKopecks: 1_500_000n,
				status: "Draft",
			});
			await tx.insert(patientInvoices).values({
				id: INVOICE_ID,
				organizationId: ORG_TEAM,
				clinicId: CLINIC_TEAM,
				patientId: ACTIVE_PATIENT_ID,
				treatmentPlanId: PLAN_ID,
				visitId: VISIT_ID,
				totalPriceKopecks: 1_500_000n,
				status: "issued",
			});
			await tx.insert(generatedDocuments).values({
				id: DOC_ID,
				organizationId: ORG_TEAM,
				patientId: ACTIVE_PATIENT_ID,
				visitId: VISIT_ID,
				kind: "informed_consent",
				status: "issued",
				title: "Выписка по диагнозу K04.0",
				storagePath: "org/b142/secret-doc.pdf",
			});
			await tx.insert(patientPhotoProtocols).values({
				organizationId: ORG_TEAM,
				patientId: ACTIVE_PATIENT_ID,
				visitId: VISIT_ID,
				presetId: "express_6_slots",
				stage: "before",
				slots: {
					frontal_occlusion: {
						slotId: "frontal_occlusion",
						imageUrl: "/api/attachments/b142-photo/download",
					},
				},
			});
			await tx.insert(patientReclamations).values([
				{
					id: ACTIVE_RECLAMATION_ID,
					organizationId: ORG_TEAM,
					patientId: ACTIVE_PATIENT_ID,
					doctorId: DOCTOR_TEAM_ID,
					toothNumber: 36,
					defectType: "Осложнение эндодонтии (периодонтит)",
					complicationDetails: "K04.0 Пульпит и боль в зубе 36 после анестезии артикаин",
					proposedAction: "Повторное лечение зуба 36, артикаин",
					formalResponseDecision: "Исключить осложнение периодонтита",
					status: "under_review",
				},
				{
					id: ARCHIVED_RECLAMATION_ID,
					organizationId: ORG_TEAM,
					patientId: ARCHIVED_PATIENT_ID,
					doctorId: DOCTOR_TEAM_ID,
					toothNumber: 46,
					defectType: "Скол пломбы",
					complicationDetails: "Скол после депульпирования зуба 46",
					proposedAction: "Замена пломбы",
					status: "resolved",
				},
			]);
			await tx.insert(payments).values({
				id: PAYMENT_ID,
				organizationId: ORG_TEAM,
				clinicId: CLINIC_TEAM,
				patientId: ACTIVE_PATIENT_ID,
				visitId: VISIT_ID,
				amountKopecks: 1_500_000n,
				status: "paid",
				paidAt: inPeriod,
			});
			await tx.insert(treatmentItems).values({
				organizationId: ORG_TEAM,
				patientId: ACTIVE_PATIENT_ID,
				visitId: VISIT_ID,
				title: "Терапия B142",
				quantity: "1",
				priceKopecks: 1_500_000n,
				unitPriceKopecks: 1_500_000n,
				discountKopecks: 0n,
				status: "completed",
			});
		});

		await withFixtureTenant(ORG_ONE_CHAIR, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ONE_CHAIR,
				name: "Batch142 One Chair Clinic",
				clinicMode: "one_chair",
			});
			await tx.insert(users).values({
				id: DOCTOR_ONE_CHAIR_ID,
				organizationId: ORG_ONE_CHAIR,
				fullName: "Врач Один Кабинет B142",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_SOLO, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SOLO,
				name: "Batch142 Solo Doctor Clinic",
				clinicMode: "solo_doctor",
			});
			await tx.insert(users).values({
				id: DOCTOR_SOLO_ID,
				organizationId: ORG_SOLO,
				fullName: "Соло Врач B142",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_FOREIGN, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_FOREIGN,
				name: "Batch142 Foreign Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(patients).values({
				id: FOREIGN_PATIENT_ID,
				organizationId: ORG_FOREIGN,
				fullName: "Чужой Пациент B142",
				status: "active",
			});
			await tx.insert(visits).values({
				id: FOREIGN_VISIT_ID,
				organizationId: ORG_FOREIGN,
				patientId: FOREIGN_PATIENT_ID,
				status: "signed",
			});
			await tx.insert(visitDiaries).values({
				id: FOREIGN_DIARY_ID,
				organizationId: ORG_FOREIGN,
				visitId: FOREIGN_VISIT_ID,
				patientId: FOREIGN_PATIENT_ID,
				diagnosisIcd10: "K08.1",
				content: "Чужой дневник",
			});
			await tx.insert(treatmentPlans).values({
				id: FOREIGN_PLAN_ID,
				organizationId: ORG_FOREIGN,
				patientId: FOREIGN_PATIENT_ID,
				title: "Чужой план",
				name: "Чужой план",
				status: "Draft",
			});
			await tx.insert(generatedDocuments).values({
				id: FOREIGN_DOC_ID,
				organizationId: ORG_FOREIGN,
				patientId: FOREIGN_PATIENT_ID,
				visitId: FOREIGN_VISIT_ID,
				kind: "informed_consent",
				status: "issued",
				title: "Чужой документ",
			});
			await tx.insert(patientPhotoProtocols).values({
				id: FOREIGN_PHOTO_ID,
				organizationId: ORG_FOREIGN,
				patientId: FOREIGN_PATIENT_ID,
				presetId: "express_6_slots",
				stage: "before",
				slots: {},
			});
			await tx.insert(patientReclamations).values({
				id: FOREIGN_RECLAMATION_ID,
				organizationId: ORG_FOREIGN,
				patientId: FOREIGN_PATIENT_ID,
				complicationDetails: "Чужая рекламация",
				status: "under_review",
			});
		});

		clinicTeamToken = signToken({ organizationId: ORG_TEAM }, TEST_AUTH_SECRET, 3600);
		clinicOneChairToken = signToken({ organizationId: ORG_ONE_CHAIR }, TEST_AUTH_SECRET, 3600);
		clinicSoloToken = signToken({ organizationId: ORG_SOLO }, TEST_AUTH_SECRET, 3600);

		ownerToken = (await issueStaffSession({
			organizationId: ORG_TEAM,
			user: { id: OWNER_ID, fullName: "Владелец B142", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true },
		})).staffToken;
		headDoctorToken = (await issueStaffSession({
			organizationId: ORG_TEAM,
			user: { id: HEAD_DOCTOR_ID, fullName: "Главврач B142", role: "head_doctor", isMedicalWorker: true, canSignMedicalRecords: true },
		})).staffToken;
		doctorTeamToken = (await issueStaffSession({
			organizationId: ORG_TEAM,
			user: { id: DOCTOR_TEAM_ID, fullName: "Врач Наёмный B142", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true },
		})).staffToken;
		curatorToken = (await issueStaffSession({
			organizationId: ORG_TEAM,
			user: { id: CURATOR_ID, fullName: "Куратор B142", role: "curator", isMedicalWorker: false, canSignMedicalRecords: false },
		})).staffToken;
		marketerToken = (await issueStaffSession({
			organizationId: ORG_TEAM,
			user: { id: MARKETER_ID, fullName: "Маркетолог B142", role: "marketer", isMedicalWorker: false, canSignMedicalRecords: false },
		})).staffToken;
		callCenterToken = (await issueStaffSession({
			organizationId: ORG_TEAM,
			user: { id: CALL_CENTER_ID, fullName: "Оператор КЦ B142", role: "call_center_operator", isMedicalWorker: false, canSignMedicalRecords: false },
		})).staffToken;
		networkCallCenterToken = (await issueStaffSession({
			organizationId: ORG_TEAM,
			user: { id: NETWORK_CALL_CENTER_ID, fullName: "Сетевой КЦ B142", role: "network_callcenter", isMedicalWorker: false, canSignMedicalRecords: false },
		})).staffToken;
		accountantToken = (await issueStaffSession({
			organizationId: ORG_TEAM,
			user: { id: ACCOUNTANT_ID, fullName: "Бухгалтер B142", role: "accountant", isMedicalWorker: false, canSignMedicalRecords: false },
		})).staffToken;
		administratorToken = (await issueStaffSession({
			organizationId: ORG_TEAM,
			user: { id: ADMINISTRATOR_ID, fullName: "Администратор Ресепшен B142", role: "administrator", isMedicalWorker: false, canSignMedicalRecords: false },
		})).staffToken;
		registrarToken = (await issueStaffSession({
			organizationId: ORG_TEAM,
			user: { id: REGISTRAR_ID, fullName: "Регистратор B142", role: "registrar", isMedicalWorker: false, canSignMedicalRecords: false },
		})).staffToken;
		revokedOwnerToken = (await issueStaffSession({
			organizationId: ORG_TEAM,
			user: { id: REVOKED_OWNER_ID, fullName: "Отозванный Владелец B142", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true },
		})).staffToken;
		await revokeAllStaffSessionsForUser({
			organizationId: ORG_TEAM,
			userId: REVOKED_OWNER_ID,
			reason: "batch142_revoked_probe",
		});
		doctorOneChairToken = (await issueStaffSession({
			organizationId: ORG_ONE_CHAIR,
			user: { id: DOCTOR_ONE_CHAIR_ID, fullName: "Врач Один Кабинет B142", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true },
		})).staffToken;
		doctorSoloToken = (await issueStaffSession({
			organizationId: ORG_SOLO,
			user: { id: DOCTOR_SOLO_ID, fullName: "Соло Врач B142", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true },
		})).staffToken;

		app = Fastify({ logger: false });
		registerBigIntPreSerializationHook(app);
		registerMedicalSecrecyPayloadStripping(app);
		await registerPatientRoutes(app);
		await registerDoctorPerformancePayrollRoutes(app);
		await registerTelegramRoutes(app);
		await app.ready();
	});

	after(async () => {
		globalThis.fetch = originalFetch;
		await app?.close();
		invalidateStaffSessionCache();
		await purgeFixtureOrganizations([ORG_TEAM, ORG_ONE_CHAIR, ORG_SOLO, ORG_FOREIGN]);
		TelegramBotBillingService.resetUsageForTesting();
		for (const key of Object.keys(process.env)) {
			if (!(key in originalEnv)) {
				delete process.env[key];
			}
		}
		Object.assign(process.env, originalEnv);
		resetAuthSecretCacheForTests();
		resetKeyRingCacheForTests();
	});

	test("1. Live PG18 FORCE RLS under NOSUPERUSER NOBYPASSRLS isolates portal/photo/reclamation tables", async () => {
		const counts = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_TEAM,
				selectTables: [
					"patients",
					"visit_diaries",
					"treatment_plans",
					"generated_documents",
					"patient_photo_protocols",
					"patient_reclamations",
				],
			},
			async (tx) => {
				const foreignPatients = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(eq(patients.id, FOREIGN_PATIENT_ID));
				const foreignDiaries = await tx
					.select({ id: visitDiaries.id })
					.from(visitDiaries)
					.where(eq(visitDiaries.id, FOREIGN_DIARY_ID));
				const foreignPlans = await tx
					.select({ id: treatmentPlans.id })
					.from(treatmentPlans)
					.where(eq(treatmentPlans.id, FOREIGN_PLAN_ID));
				const foreignDocs = await tx
					.select({ id: generatedDocuments.id })
					.from(generatedDocuments)
					.where(eq(generatedDocuments.id, FOREIGN_DOC_ID));
				const foreignPhotos = await tx
					.select({ id: patientPhotoProtocols.id })
					.from(patientPhotoProtocols)
					.where(eq(patientPhotoProtocols.id, FOREIGN_PHOTO_ID));
				const foreignRecls = await tx
					.select({ id: patientReclamations.id })
					.from(patientReclamations)
					.where(eq(patientReclamations.id, FOREIGN_RECLAMATION_ID));
				const ownPatients = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(eq(patients.id, ACTIVE_PATIENT_ID));
				return {
					foreignPatients: foreignPatients.length,
					foreignDiaries: foreignDiaries.length,
					foreignPlans: foreignPlans.length,
					foreignDocs: foreignDocs.length,
					foreignPhotos: foreignPhotos.length,
					foreignRecls: foreignRecls.length,
					ownPatients: ownPatients.length,
				};
			},
		);

		assert.deepEqual(counts, {
			foreignPatients: 0,
			foreignDiaries: 0,
			foreignPlans: 0,
			foreignDocs: 0,
			foreignPhotos: 0,
			foreignRecls: 0,
			ownPatients: 1,
		});
	});

	test("2. GET /api/patients/:patientId/portal hides clinical secrecy from non-clinical roles and blocks archived patients with 403", async () => {
		for (const [roleLabel, token] of [
			["marketer", marketerToken],
			["call_center_operator", callCenterToken],
			["network_callcenter", networkCallCenterToken],
			["accountant", accountantToken],
		] as const) {
			const res = await app.inject({
				method: "GET",
				url: `/api/patients/${ACTIVE_PATIENT_ID}/portal`,
				headers: staffHeaders(clinicTeamToken, token),
			});
			assert.equal(res.statusCode, 200, `${roleLabel}: expected 200 on active portal, got ${res.statusCode} ${res.body}`);
			const parsed = parseJsonSafe(res.body, portalResponseSchema);
			assert.equal(parsed.visits.length, 0, `${roleLabel}: visits must be empty`);
			assert.equal(parsed.documents.length, 0, `${roleLabel}: documents must be empty`);
			assert.equal(parsed.plans.length, 1, `${roleLabel}: plan summary stays visible for operations`);
			assert.equal("diagnosisIcd10" in (parsed.plans[0] ?? {}), false);
			assert.equal("diagnosisTitle" in (parsed.plans[0] ?? {}), false);
			assert.equal("declinedReason" in (parsed.plans[0] ?? {}), false);
			assert.equal("curatorNotes" in (parsed.plans[0] ?? {}), false);
			assert.equal("patientSignature" in (parsed.plans[0] ?? {}), false);
			assert.equal(res.body.includes("K04.0"), false, `${roleLabel}: ICD-10 leaked`);
			assert.equal(res.body.includes("Пульпит"), false, `${roleLabel}: diagnosis leaked`);
			assert.equal(res.body.includes("Сильная боль от холодного"), false, `${roleLabel}: complaint leaked`);
			assert.equal(res.body.includes("Боли в течение 3 суток"), false, `${roleLabel}: anamnesis leaked`);
			assert.equal(res.body.includes("глубокая кариозная полость"), false, `${roleLabel}: statusLocalis leaked`);
			assert.equal(res.body.includes("Эндодонтическое лечение"), false, `${roleLabel}: treatmentDescription leaked`);
			assert.equal(res.body.includes("ВИЧ"), false, `${roleLabel}: comorbidity leaked`);
			assert.equal(res.body.includes("Перфорация"), false, `${roleLabel}: complication leaked`);
			assert.equal(res.body.includes("Секретная заметка"), false, `${roleLabel}: curatorNotes leaked`);

			const archRes = await app.inject({
				method: "GET",
				url: `/api/patients/${ARCHIVED_PATIENT_ID}/portal`,
				headers: staffHeaders(clinicTeamToken, token),
			});
			assert.equal(archRes.statusCode, 403, `${roleLabel}: archived portal must return 403`);
			const archErr = parseJsonSafe(archRes.body, errorBodySchema);
			assert.equal(archErr.permission, "patients.archived.portal");
		}

		// Bare clinic_token on archived patient -> 401 StaffAuthRequired (hardened by Batch448 da5cd24a94)
		const bareArchRes = await app.inject({
			method: "GET",
			url: `/api/patients/${ARCHIVED_PATIENT_ID}/portal`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicTeamToken },
		});
		assert.equal(bareArchRes.statusCode, 401);
		assert.equal(parseJsonSafe(bareArchRes.body, errorBodySchema).error, "StaffAuthRequired");

		// Clinical roles see full portal data
		for (const [roleLabel, token] of [
			["doctor", doctorTeamToken],
			["owner", ownerToken],
			["head_doctor", headDoctorToken],
		] as const) {
			const res = await app.inject({
				method: "GET",
				url: `/api/patients/${ACTIVE_PATIENT_ID}/portal`,
				headers: staffHeaders(clinicTeamToken, token),
			});
			assert.equal(res.statusCode, 200, `${roleLabel}: expected 200`);
			const parsed = parseJsonSafe(res.body, portalResponseSchema);
			assert.equal(parsed.visits.length, 1, `${roleLabel}: expected 1 visit diary`);
			assert.equal(parsed.documents.length, 1, `${roleLabel}: expected 1 issued document`);
			assert.equal(parsed.visits[0]?.diagnosisIcd10, "K04.0");
		}
	});

	test("3. photos and photo-protocol routes return 403 for non-clinical roles, 401 StaffAuthRequired for bare clinic_token, 200 for clinical roles", async () => {
		const nonClinicalCases: ReadonlyArray<readonly [string, Record<string, string>, number, string]> = [
			["marketer", staffHeaders(clinicTeamToken, marketerToken), 403, "PermissionDenied"],
			["call_center_operator", staffHeaders(clinicTeamToken, callCenterToken), 403, "PermissionDenied"],
			["network_callcenter", staffHeaders(clinicTeamToken, networkCallCenterToken), 403, "PermissionDenied"],
			["accountant", staffHeaders(clinicTeamToken, accountantToken), 403, "PermissionDenied"],
			["curator", staffHeaders(clinicTeamToken, curatorToken), 403, "PermissionDenied"],
			// Bare clinic_token rejected earlier by requireStaffToken: true (Batch448 da5cd24a94)
			["bare clinic_token", { [CLINIC_TOKEN_HEADER]: clinicTeamToken, "idempotency-key": generateUuidV7() }, 401, "StaffAuthRequired"],
		];

		for (const [label, headers, expectedStatus, expectedError] of nonClinicalCases) {
			for (const url of [
				`/api/patients/${ACTIVE_PATIENT_ID}/photos`,
				`/api/patients/${ACTIVE_PATIENT_ID}/photo-protocol`,
			]) {
				const res = await app.inject({ method: "GET", url, headers });
				assert.equal(res.statusCode, expectedStatus, `${label} GET ${url}: expected ${expectedStatus}, got ${res.statusCode} ${res.body}`);
				assert.equal(parseJsonSafe(res.body, errorBodySchema).error, expectedError);
			}
			const postRes = await app.inject({
				method: "POST",
				url: `/api/patients/${ACTIVE_PATIENT_ID}/photo-protocol`,
				headers,
				payload: { presetId: "express_6_slots", slots: {} },
			});
			assert.equal(postRes.statusCode, expectedStatus, `${label} POST photo-protocol: expected ${expectedStatus}`);
			assert.equal(parseJsonSafe(postRes.body, errorBodySchema).error, expectedError);
		}

		// Also non-clinical curator blocked on visit photo-protocol GET and POST (403); bare clinic_token blocked with 401 StaffAuthRequired
		const visitGetDenied = await app.inject({
			method: "GET",
			url: `/api/visits/${VISIT_ID}/photo-protocol`,
			headers: staffHeaders(clinicTeamToken, curatorToken),
		});
		assert.equal(visitGetDenied.statusCode, 403);
		const visitPostDenied = await app.inject({
			method: "POST",
			url: `/api/visits/${VISIT_ID}/photo-protocol`,
			headers: staffHeaders(clinicTeamToken, curatorToken),
			payload: { presetId: "express_6_slots", slots: {} },
		});
		assert.equal(visitPostDenied.statusCode, 403);
		const visitBareGetDenied = await app.inject({
			method: "GET",
			url: `/api/visits/${VISIT_ID}/photo-protocol`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicTeamToken },
		});
		assert.equal(visitBareGetDenied.statusCode, 401);
		assert.equal(parseJsonSafe(visitBareGetDenied.body, errorBodySchema).error, "StaffAuthRequired");
		const visitBarePostDenied = await app.inject({
			method: "POST",
			url: `/api/visits/${VISIT_ID}/photo-protocol`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTeamToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: { presetId: "express_6_slots", slots: {} },
		});
		assert.equal(visitBarePostDenied.statusCode, 401);
		assert.equal(parseJsonSafe(visitBarePostDenied.body, errorBodySchema).error, "StaffAuthRequired");

		// Clinical roles allowed
		for (const [label, token] of [
			["doctor", doctorTeamToken],
			["owner", ownerToken],
		] as const) {
			const res = await app.inject({
				method: "GET",
				url: `/api/patients/${ACTIVE_PATIENT_ID}/photos`,
				headers: staffHeaders(clinicTeamToken, token),
			});
			assert.equal(res.statusCode, 200, `${label}: expected 200 on photos, got ${res.statusCode} ${res.body}`);
		}
	});

	test("4. GET /api/patients/:patientId/reclamations blocks marketer/call_center/accountant/curator with 403, bare clinic_token with 401 StaffAuthRequired, and sanitizes ops roles", async () => {
		for (const [label, headers] of [
			["marketer", staffHeaders(clinicTeamToken, marketerToken)],
			["call_center_operator", staffHeaders(clinicTeamToken, callCenterToken)],
			["network_callcenter", staffHeaders(clinicTeamToken, networkCallCenterToken)],
			["accountant", staffHeaders(clinicTeamToken, accountantToken)],
			["curator", staffHeaders(clinicTeamToken, curatorToken)],
		] as const) {
			const activeRes = await app.inject({
				method: "GET",
				url: `/api/patients/${ACTIVE_PATIENT_ID}/reclamations`,
				headers,
			});
			assert.equal(activeRes.statusCode, 403, `${label}: active reclamations must return 403`);
			assert.equal(parseJsonSafe(activeRes.body, errorBodySchema).permission, "patients.reclamations.read");

			const archRes = await app.inject({
				method: "GET",
				url: `/api/patients/${ARCHIVED_PATIENT_ID}/reclamations`,
				headers,
			});
			assert.equal(archRes.statusCode, 403, `${label}: archived reclamations must return 403`);
			assert.equal(parseJsonSafe(archRes.body, errorBodySchema).permission, "patients.archived.reclamations");
		}

		// Bare clinic_token rejected earlier by requireStaffToken: true (Batch448 da5cd24a94)
		for (const url of [
			`/api/patients/${ACTIVE_PATIENT_ID}/reclamations`,
			`/api/patients/${ARCHIVED_PATIENT_ID}/reclamations`,
		]) {
			const bareRes = await app.inject({
				method: "GET",
				url,
				headers: { [CLINIC_TOKEN_HEADER]: clinicTeamToken },
			});
			assert.equal(bareRes.statusCode, 401, `bare clinic_token GET ${url}: expected 401 StaffAuthRequired`);
			assert.equal(parseJsonSafe(bareRes.body, errorBodySchema).error, "StaffAuthRequired");
		}

		// Non-clinical ops role (administrator) reads active reclamations sanitized, blocked on archived
		const adminActiveRes = await app.inject({
			method: "GET",
			url: `/api/patients/${ACTIVE_PATIENT_ID}/reclamations`,
			headers: staffHeaders(clinicTeamToken, administratorToken),
		});
		assert.equal(adminActiveRes.statusCode, 200, adminActiveRes.body);
		const adminItems = parseJsonSafe(adminActiveRes.body, z.array(reclamationItemSchema));
		assert.equal(adminItems.length, 1);
		assert.equal(
			adminItems[0]?.toothNumber === undefined || adminItems[0]?.toothNumber === null,
			true,
			"toothNumber must be stripped or null for non-clinical ops role",
		);
		assert.equal(adminActiveRes.body.includes("K04.0"), false);
		assert.equal(adminActiveRes.body.includes("Пульпит"), false);
		assert.equal(adminActiveRes.body.includes("периодонтит"), false);
		assert.equal(adminActiveRes.body.includes("артикаин"), false);
		assert.equal(adminActiveRes.body.includes("зубе 36"), false);

		const adminArchRes = await app.inject({
			method: "GET",
			url: `/api/patients/${ARCHIVED_PATIENT_ID}/reclamations`,
			headers: staffHeaders(clinicTeamToken, administratorToken),
		});
		assert.equal(adminArchRes.statusCode, 403);

		// Doctor reads full clinical reclamation fields on both active and archived patients
		const docActiveRes = await app.inject({
			method: "GET",
			url: `/api/patients/${ACTIVE_PATIENT_ID}/reclamations`,
			headers: staffHeaders(clinicTeamToken, doctorTeamToken),
		});
		assert.equal(docActiveRes.statusCode, 200);
		const docItems = parseJsonSafe(docActiveRes.body, z.array(reclamationItemSchema));
		assert.equal(docItems[0]?.toothNumber, 36);
		assert.equal(docItems[0]?.complicationDetails.includes("K04.0"), true);

		const docArchRes = await app.inject({
			method: "GET",
			url: `/api/patients/${ARCHIVED_PATIENT_ID}/reclamations`,
			headers: staffHeaders(clinicTeamToken, doctorTeamToken),
		});
		assert.equal(docArchRes.statusCode, 200);
	});

	test("5. /api/reports/doctors and /api/reports/services require executive P&L access and staffToken", async () => {
		const prevUnguarded = process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "1";
		try {
			for (const url of ["/api/reports/doctors", "/api/reports/services"]) {
				for (const [roleLabel, token] of [
					["curator", curatorToken],
					["marketer", marketerToken],
					["registrar", registrarToken],
					["administrator", administratorToken],
					["doctor (small_clinic)", doctorTeamToken],
				] as const) {
					const res = await app.inject({
						method: "GET",
						url,
						headers: staffHeaders(clinicTeamToken, token),
					});
					assert.equal(res.statusCode, 403, `${roleLabel} GET ${url}: expected 403, got ${res.statusCode} ${res.body}`);
				}

				// Bare clinic_token without staffToken -> 401 StaffAuthRequired even when unguarded flag is set
				const bareRes = await app.inject({
					method: "GET",
					url,
					headers: { [CLINIC_TOKEN_HEADER]: clinicTeamToken },
				});
				assert.equal(bareRes.statusCode, 401, `bare clinic_token GET ${url}: expected 401, got ${bareRes.statusCode} ${bareRes.body}`);
				assert.equal(parseJsonSafe(bareRes.body, errorBodySchema).error, "StaffAuthRequired");

				// Owner & head_doctor & solo_doctor -> 200
				for (const [label, cTok, sTok] of [
					["owner", clinicTeamToken, ownerToken],
					["head_doctor", clinicTeamToken, headDoctorToken],
					["solo_doctor", clinicSoloToken, doctorSoloToken],
				] as const) {
					const okRes = await app.inject({
						method: "GET",
						url,
						headers: staffHeaders(cTok, sTok),
					});
					assert.equal(okRes.statusCode, 200, `${label} GET ${url}: expected 200, got ${okRes.statusCode} ${okRes.body}`);
					if (url.endsWith("/doctors")) {
						const parsed = parseJsonSafe(okRes.body, doctorsReportSchema);
						if (label === "owner") assert.ok(parsed.rows.length >= 1);
					} else {
						const parsed = parseJsonSafe(okRes.body, servicesReportSchema);
						if (label === "owner") assert.ok(parsed.rows.length >= 1);
					}
				}
			}
		} finally {
			if (prevUnguarded === undefined) delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
			else process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = prevUnguarded;
		}
	});

	test("6. telegramControlPlaneGuard blocks bare clinic_token, non-solo/one_chair doctors, non-admins & revoked sessions even when unguarded flag is set", async () => {
		const prevUnguarded = process.env.DENTE_TELEGRAM_ALLOW_UNGUARDED_CONTROL_PLANE;
		process.env.DENTE_TELEGRAM_ALLOW_UNGUARDED_CONTROL_PLANE = "1";
		try {
			const mutations: ReadonlyArray<{
				readonly method: "PUT" | "POST";
				readonly url: string;
				readonly payload: Record<string, unknown>;
			}> = [
				{
					method: "PUT",
					url: "/api/settings/telegram",
					payload: { mode: "disabled" },
				},
				{
					method: "POST",
					url: "/api/telegram/billing/change-plan",
					payload: { planId: "pro" },
				},
				{
					method: "POST",
					url: "/api/telegram/bot/verify",
					payload: { token: "123456:SYNTHETIC_B142_TOKEN" },
				},
				{
					method: "POST",
					url: "/api/telegram/bot/setup-webhook",
					payload: {
						token: "123456:SYNTHETIC_B142_TOKEN",
						webhookUrl: "https://example.clinic/api/telegram/webhook",
					},
				},
			];

			for (const probe of mutations) {
				// 1. Bare clinic_token without staffToken -> 403
				const bareRes = await app.inject({
					method: probe.method,
					url: probe.url,
					headers: {
						[CLINIC_TOKEN_HEADER]: clinicTeamToken,
						"idempotency-key": generateUuidV7(),
					},
					payload: probe.payload,
				});
				assert.equal(bareRes.statusCode, 403, `bare clinic_token ${probe.url}: expected 403, got ${bareRes.statusCode} ${bareRes.body}`);
				assert.equal(parseJsonSafe(bareRes.body, errorBodySchema).error, "TelegramStaffAuthRequired");

				// 2. Non-solo doctor (small_clinic + one_chair) -> 403
				for (const [label, cTok, sTok] of [
					["small_clinic doctor", clinicTeamToken, doctorTeamToken],
					["one_chair doctor", clinicOneChairToken, doctorOneChairToken],
					["marketer", clinicTeamToken, marketerToken],
					["curator", clinicTeamToken, curatorToken],
					["accountant", clinicTeamToken, accountantToken],
				] as const) {
					const res = await app.inject({
						method: probe.method,
						url: probe.url,
						headers: staffHeaders(cTok, sTok),
						payload: probe.payload,
					});
					assert.equal(res.statusCode, 403, `${label} ${probe.url}: expected 403, got ${res.statusCode} ${res.body}`);
					assert.equal(parseJsonSafe(res.body, errorBodySchema).error, "TelegramControlPlaneForbidden");
				}

				// 3. Revoked owner session -> 401
				const revokedRes = await app.inject({
					method: probe.method,
					url: probe.url,
					headers: staffHeaders(clinicTeamToken, revokedOwnerToken),
					payload: probe.payload,
				});
				assert.equal(revokedRes.statusCode, 401, `revoked owner ${probe.url}: expected 401, got ${revokedRes.statusCode} ${revokedRes.body}`);

				// 4. solo_doctor -> allowed (200; setup-webhook may hit offline DNS SSRF 502 after passing guard)
				const soloRes = await app.inject({
					method: probe.method,
					url: probe.url,
					headers: staffHeaders(clinicSoloToken, doctorSoloToken),
					payload: probe.payload,
				});
				if (probe.url === "/api/telegram/bot/setup-webhook") {
					assert.equal(
						soloRes.statusCode !== 401 && soloRes.statusCode !== 403,
						true,
						`solo_doctor ${probe.url}: guard must allow request, got ${soloRes.statusCode} ${soloRes.body}`,
					);
				} else {
					assert.equal(soloRes.statusCode, 200, `solo_doctor ${probe.url}: expected 200, got ${soloRes.statusCode} ${soloRes.body}`);
				}

				// 5. owner -> allowed (200; setup-webhook may hit offline DNS SSRF 502 after passing guard)
				const ownerRes = await app.inject({
					method: probe.method,
					url: probe.url,
					headers: staffHeaders(clinicTeamToken, ownerToken),
					payload: probe.payload,
				});
				if (probe.url === "/api/telegram/bot/setup-webhook") {
					assert.equal(
						ownerRes.statusCode !== 401 && ownerRes.statusCode !== 403,
						true,
						`owner ${probe.url}: guard must allow request, got ${ownerRes.statusCode} ${ownerRes.body}`,
					);
				} else {
					assert.equal(ownerRes.statusCode, 200, `owner ${probe.url}: expected 200, got ${ownerRes.statusCode} ${ownerRes.body}`);
				}
			}

			// Non-mutation GET /api/telegram/outbox with bare clinic_token preserves VC-04 contract (200)
			const outboxReadRes = await app.inject({
				method: "GET",
				url: "/api/telegram/outbox?limit=10",
				headers: { [CLINIC_TOKEN_HEADER]: clinicTeamToken },
			});
			assert.equal(outboxReadRes.statusCode, 200, `GET /api/telegram/outbox bare clinic_token expected 200, got ${outboxReadRes.statusCode} ${outboxReadRes.body}`);
		} finally {
			if (prevUnguarded === undefined) delete process.env.DENTE_TELEGRAM_ALLOW_UNGUARDED_CONTROL_PLANE;
			else process.env.DENTE_TELEGRAM_ALLOW_UNGUARDED_CONTROL_PLANE = prevUnguarded;
		}
	});

	test("7. Route-layer defense-in-depth strips portal diagnosisIcd10 and reclamation toothNumber even without global warden hook", async () => {
		const isolatedApp = Fastify({ logger: false });
		registerBigIntPreSerializationHook(isolatedApp);
		registerPatientTimelineRoutes(isolatedApp);
		registerPatientReclamationRoutes(isolatedApp);
		await isolatedApp.ready();
		try {
			const portalRes = await isolatedApp.inject({
				method: "GET",
				url: `/api/patients/${ACTIVE_PATIENT_ID}/portal`,
				headers: staffHeaders(clinicTeamToken, marketerToken),
			});
			assert.equal(portalRes.statusCode, 200, portalRes.body);
			const parsedPortal = parseJsonSafe(portalRes.body, portalResponseSchema);
			assert.equal("diagnosisIcd10" in (parsedPortal.plans[0] ?? {}), false);
			assert.equal("diagnosisTitle" in (parsedPortal.plans[0] ?? {}), false);
			assert.equal("declinedReason" in (parsedPortal.plans[0] ?? {}), false);
			assert.equal("curatorNotes" in (parsedPortal.plans[0] ?? {}), false);
			assert.equal("patientSignature" in (parsedPortal.plans[0] ?? {}), false);

			const reclRes = await isolatedApp.inject({
				method: "GET",
				url: `/api/patients/${ACTIVE_PATIENT_ID}/reclamations`,
				headers: staffHeaders(clinicTeamToken, administratorToken),
			});
			assert.equal(reclRes.statusCode, 200, reclRes.body);
			const parsedRecl = parseJsonSafe(reclRes.body, z.array(reclamationItemSchema));
			assert.equal(parsedRecl.length, 1);
			assert.equal(parsedRecl[0]?.toothNumber, null);
		} finally {
			await isolatedApp.close();
		}
	});
});
