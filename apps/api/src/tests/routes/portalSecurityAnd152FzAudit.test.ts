import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import { z } from "zod";
import Fastify, { type FastifyInstance } from "fastify";
import { requireAuthTokenSecret } from "../../accessGuard.js";
import {
	appointments,
	organizations,
	patientConsents,
	patientDrugAllergies,
	patients,
	portalOtpCodes,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
} from "../../db/schema.js";
import {
	PORTAL_TOKEN_TTL_SECONDS,
	portalRoutes,
	resetPortalOtpRateLimitsForTesting,
	resetPortalRevokedTokensForTesting,
} from "../../routes/portal/index.js";
import { publicBudgetRoutes } from "../../routes/publicBudgetRoutes.js";
import { issuePepSmsOtpInTx } from "../../routes/documents/pepOtpCore.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { normalizePatientAdministrativeProfile } from "../../utils/patientAdministrativeProfile.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const FIXTURE = "portalSecAudit";
const ORG_A = fixtureUuid(FIXTURE, 1);
const ORG_B = fixtureUuid(FIXTURE, 2);
const PATIENT_A = fixtureUuid(FIXTURE, 3);
const PATIENT_B = fixtureUuid(FIXTURE, 4);
const PLAN_A = fixtureUuid(FIXTURE, 5);
const PLAN_B = fixtureUuid(FIXTURE, 6);
const ITEM_A = fixtureUuid(FIXTURE, 7);
const DOCTOR_A = fixtureUuid(FIXTURE, 8);

const SHARED_PHONE = "+7 999 123-45-67";
const SENSITIVE_INTERNAL_NOTE = "Склочный пациент, жаловался в Росздравнадзор, неплатежеспособен";

describe("Patient Portal Security, Multi-Tenant Isolation & 152-FZ Audit", () => {
	let app: FastifyInstance;
	let databaseAvailable = true;
	let tokenA: string;
	let tokenB: string;
	const originalEnv = { ...process.env };

	before(async () => {
		process.env.NODE_ENV = "development";
		process.env.DENTE_AUTH_TOKEN_SECRET =
			process.env.DENTE_AUTH_TOKEN_SECRET || "portal-audit-secret-32-chars-key!!";

		tokenA = signToken(
			{ sub: PATIENT_A, organizationId: ORG_A, kind: "portal" },
			requireAuthTokenSecret(),
			3600,
		);
		tokenB = signToken(
			{ sub: PATIENT_B, organizationId: ORG_B, kind: "portal" },
			requireAuthTokenSecret(),
			3600,
		);

		app = Fastify({ logger: false });
		await app.register(portalRoutes, { prefix: "/api/portal" });
		await app.register(publicBudgetRoutes);
		await app.ready();

		try {
			await purgeFixtureOrganizations([ORG_A, ORG_B]);

			// Seed Clinic A
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_A,
					name: "Клиника А (Премиум)",
				});

				await tx.insert(users).values({
					id: DOCTOR_A,
					organizationId: ORG_A,
					fullName: "Доктор Смирнов Алексей Петрович",
					email: "doctor.smirnov@portal-sec-test.ru",
					role: "doctor",
					isActive: true,
				});

				await tx.insert(patients).values({
					id: PATIENT_A,
					organizationId: ORG_A,
					fullName: "Иванов Иван Иванович (Клиника А)",
					phone: SHARED_PHONE,
					notes: SENSITIVE_INTERNAL_NOTE,
					administrativeProfile: normalizePatientAdministrativeProfile({
						curatorCommissionPercent: 12.5,
						curatorNotes: "Комиссия куратора 12.5% от чека",
						dataProcessingBasisNote: "Заявка через сайт",
						preferredAppointmentNote: "Пациент просит звонить после 18:00",
					}),
				});

				await tx.insert(treatmentPlans).values({
					id: PLAN_A,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					name: "План лечения Клиники А",
					title: "Имплантация и ортопедия",
					status: "Active",
					totalPriceKopecks: 15_000_000n,
					totalPrice: "150000.00",
				});

				await tx.insert(treatmentPlanItemsNew).values({
					id: ITEM_A,
					organizationId: ORG_A,
					planId: PLAN_A,
					toothNumber: 16,
					priceId: "service-straumann-implant-16",
					quantity: 1,
					price: "85000.00",
					discount: "0.00",
					phase: 1,
					isBundle: false,
					commissionAmount: "15000.00", // Зарплатное начисление врачу (коммерческая тайна)
				});
			});

			// Seed Clinic B with patient sharing the SAME phone
			await withFixtureTenant(ORG_B, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_B,
					name: "Клиника Б (Эконом)",
				});

				await tx.insert(patients).values({
					id: PATIENT_B,
					organizationId: ORG_B,
					fullName: "Иванов Иван Иванович (Клиника Б)",
					phone: SHARED_PHONE,
					notes: "Внутренний комментарий клиники Б",
				});

				await tx.insert(treatmentPlans).values({
					id: PLAN_B,
					organizationId: ORG_B,
					patientId: PATIENT_B,
					name: "План лечения Клиники Б",
					title: "Терапевтическая санация",
					status: "Active",
					totalPriceKopecks: 2_500_000n,
					totalPrice: "25000.00",
				});
			});
		} catch (error) {
			if (!isDatabaseUnavailable(error)) throw error;
			databaseAvailable = false;
		}
	});

	after(async () => {
		if (databaseAvailable) {
			await purgeFixtureOrganizations([ORG_A, ORG_B]);
		}
		await app?.close();
		process.env = originalEnv;
	});

	test("1. Multi-Tenant Isolation: OTP request with organizationId disambiguates shared phone number", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		// Request OTP specifically for Clinic A
		const sendOtpResA = await app.inject({
			method: "POST",
			url: "/api/portal/auth/send-otp",
			payload: {
				phone: SHARED_PHONE,
				organizationId: ORG_A,
			},
		});
		assert.equal(sendOtpResA.statusCode, 202);
		const sendOtpBodyA = z
			.object({ status: z.string(), message: z.string() })
			.parse(sendOtpResA.json());
		assert.equal(sendOtpBodyA.status, "accepted");

		// Verify OTP record was created in tenant A context
		const otpRows = await withFixtureTenant(ORG_A, async (tx) =>
			tx
				.select()
				.from(portalOtpCodes)
				.where(eq(portalOtpCodes.organizationId, ORG_A)),
		);
		assert.ok(otpRows.length >= 1, "OTP code must be generated for tenant A");
		assert.equal(otpRows[0]?.patientId, PATIENT_A);
	});

	test("2. Medical Secrecy: GET /me strictly strips doctor/staff internal notes and curator commissions", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const res = await app.inject({
			method: "GET",
			url: "/api/portal/me",
			headers: { authorization: `Bearer ${tokenA}` },
		});
		assert.equal(res.statusCode, 200);
		const body = z
			.object({
				patient: z.object({
					id: z.string(),
					notes: z.string().nullable(),
					administrativeProfile: z.record(z.string(), z.unknown()).optional(),
				}),
			})
			.parse(res.json());

		// 1. Staff internal notes must NEVER leak to patient
		assert.equal(
			body.patient.notes,
			null,
			"Internal doctor/staff notes must be sanitized to null in patient portal",
		);

		// 2. Curator commission and private CRM flags must be stripped
		const adminProfile = body.patient.administrativeProfile;
		assert.ok(adminProfile, "Administrative profile object should exist");
		assert.equal(
			adminProfile.curatorCommissionPercent,
			undefined,
			"Curator commission percent must be stripped from patient portal",
		);
		assert.equal(
			adminProfile.curatorNotes,
			undefined,
			"Curator notes must be stripped from patient portal",
		);
		assert.equal(
			adminProfile.dataProcessingBasisNote,
			undefined,
			"Internal data processing basis notes must be stripped",
		);
		// Public appointment preferences allowed
		assert.equal(adminProfile.preferredAppointmentNote, "Пациент просит звонить после 18:00");
	});

	test("3. Commercial Secrecy: GET /treatment-plans strips doctor salary commission rate from items", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const res = await app.inject({
			method: "GET",
			url: "/api/portal/treatment-plans",
			headers: { authorization: `Bearer ${tokenA}` },
		});
		assert.equal(res.statusCode, 200);
		const body = z
			.object({
				plans: z.array(
					z.object({
						id: z.string(),
						items: z.array(
							z.object({
								id: z.string(),
								name: z.string(),
								commissionAmount: z.unknown().optional(),
							}),
						),
					}),
				),
			})
			.parse(res.json());

		assert.ok(Array.isArray(body.plans));
		const plan = body.plans.find((p) => p.id === PLAN_A);
		assert.ok(plan, "Plan A must be returned for patient A");
		assert.ok(plan.items.length >= 1, "Plan A must have items");

		const item = plan.items[0];
		assert.ok(item);
		assert.equal(
			item.commissionAmount,
			undefined,
			"Doctor salary commissionAmount MUST NOT be leaked to patient portal",
		);
	});

	test("4. 152-FZ Compliance: Statutory consent catalog and 63-FZ cryptographic PEP vector signing", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		// Catalog verification: must contain pd_152
		const catalogRes = await app.inject({
			method: "GET",
			url: "/api/portal/consents",
			headers: { authorization: `Bearer ${tokenA}` },
		});
		assert.equal(catalogRes.statusCode, 200);
		const catalogBody = z
			.object({
				consents: z.array(
					z.object({
						id: z.string(),
						code: z.string(),
						titleRu: z.string(),
						statutoryBasis: z.string(),
					}),
				),
			})
			.parse(catalogRes.json());
		const pdConsent = catalogBody.consents.find((c) => c.id === "pd_152");
		assert.ok(pdConsent, "Mandatory 152-FZ consent (pd_152) must exist in consents catalog");
		assert.equal(pdConsent.statutoryBasis, "152-ФЗ");
		assert.equal(pdConsent.titleRu, "Согласие на обработку персональных данных");

		// Sign consent via SMS OTP + vector SVG signature & verify 63-FZ cryptographic integrity hash + HTML snapshot
		const issuedOtp = await withFixtureTenant(ORG_A, (tx) =>
			issuePepSmsOtpInTx({
				tx,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				phone: SHARED_PHONE,
				dedupeScopeKey: "pd_152_audit",
				smsBody: (code) => `Код: ${code}`,
				enforceCooldown: false,
			}),
		);
		assert.equal(issuedOtp.status, "sent");
		if (issuedOtp.status !== "sent") return;

		const sampleSvg =
			'<svg viewBox="0 0 400 200"><path d="M 10 50 Q 80 10 150 70 T 300 80" stroke="#000" /></svg>';
		const signRes = await app.inject({
			method: "POST",
			url: "/api/portal/consents/pd_152/sign",
			headers: {
				authorization: `Bearer ${tokenA}`,
				"x-forwarded-for": "203.0.113.195",
			},
			payload: {
				signatureSvg: sampleSvg,
				signatureMethod: "sms_otp",
				pepCode: issuedOtp.otpCode,
			},
		});
		assert.equal(signRes.statusCode, 200);
		const signBody = z
			.object({
				success: z.boolean(),
				consentId: z.string(),
				documentId: z.string(),
				status: z.string(),
				ipAddress: z.string(),
				integrityHash: z.string(),
			})
			.parse(signRes.json());
		assert.equal(signBody.success, true);
		assert.equal(signBody.consentId, "pd_152");
		assert.equal(signBody.status, "signed");
		assert.equal(signBody.ipAddress, "127.0.0.1");
		assert.equal(
			signBody.integrityHash.length,
			64,
			"SHA-256 integrity hash must be exactly 64 hex characters",
		);
		const htmlRes = await app.inject({
			method: "GET",
			url: `/api/portal/documents/${signBody.documentId}/html`,
			headers: { authorization: `Bearer ${tokenA}` },
		});
		assert.equal(htmlRes.statusCode, 200);

		// Check database persistence
		const consentInDb = await withFixtureTenant(ORG_A, async (tx) =>
			tx
				.select()
				.from(patientConsents)
				.where(
					eq(patientConsents.patientId, PATIENT_A),
				),
		);
		assert.ok(
			consentInDb.some((c) => c.kind === "pd_152" && c.grantedAt !== null),
			"Consent pd_152 must be recorded with timestamp in patientConsents table",
		);
	});

	test("5. Cross-Tenant IDOR Prevention: Portal Budget rejects arbitrary treatment plan UUIDs", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		// An attacker attempts to query Clinic B's treatment plan ID directly via budget endpoint
		const idorRes = await app.inject({
			method: "GET",
			url: `/api/portal/budget/${PLAN_B}`,
		});
		// Must return 404 Not Found since it's not a legitimate registered budget token
		assert.equal(
			idorRes.statusCode,
			404,
			"Arbitrary treatment plan UUID must NOT be accessible without a registered portal budget token",
		);
	});

	test("6. Multi-Tenant Strict Isolation: Token for Tenant A cannot access Tenant B patient data", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		// Tenant A user attempts to request me endpoint with token A
		const resA = await app.inject({
			method: "GET",
			url: "/api/portal/me",
			headers: { authorization: `Bearer ${tokenA}` },
		});
		assert.equal(resA.statusCode, 200);
		const bodyA = z
			.object({ patient: z.object({ id: z.string(), fullName: z.string() }) })
			.parse(resA.json());
		assert.equal(bodyA.patient.id, PATIENT_A);
		assert.notEqual(bodyA.patient.id, PATIENT_B);

		// With Tenant B token
		const resB = await app.inject({
			method: "GET",
			url: "/api/portal/me",
			headers: { authorization: `Bearer ${tokenB}` },
		});
		assert.equal(resB.statusCode, 200);
		const bodyB = z
			.object({ patient: z.object({ id: z.string(), fullName: z.string() }) })
			.parse(resB.json());
		assert.equal(bodyB.patient.id, PATIENT_B);
		assert.equal(bodyB.patient.fullName, "Иванов Иван Иванович (Клиника Б)");
	});

	test("7. SMS Rate Limiting & Telecom Flood Prevention (IP & Phone Limits)", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		resetPortalOtpRateLimitsForTesting();

		const testIp = "198.51.100.42";

		// 1. IP rate limit test: 5 requests succeed, 6th request triggers 429 TooManyRequests
		for (let i = 1; i <= 5; i++) {
			const res = await app.inject({
				method: "POST",
				url: "/api/portal/auth/send-otp",
				remoteAddress: testIp,
				headers: { "x-forwarded-for": testIp },
				payload: { phone: `+7 999 111-00-0${i}`, organizationId: ORG_A },
			});
			assert.equal(res.statusCode, 202, `Request ${i} from IP must be accepted`);
		}

		// 6th request from the same IP MUST be rejected with 429
		const rateLimitedRes = await app.inject({
			method: "POST",
			url: "/api/portal/auth/send-otp",
			remoteAddress: testIp,
			headers: { "x-forwarded-for": testIp },
			payload: { phone: "+7 999 111-00-99", organizationId: ORG_A },
		});
		assert.equal(rateLimitedRes.statusCode, 429, "6th request from same IP must be rate-limited with 429");
		const errBody = z.object({ error: z.string() }).parse(rateLimitedRes.json());
		assert.equal(errBody.error, "TooManyRequests");

		// 2. Phone rate limit test: Max 3 requests per phone within 10 minutes (even from different IPs)
		const targetPhone = "+7 999 777-66-55";
		resetPortalOtpRateLimitsForTesting();

		for (let i = 1; i <= 3; i++) {
			const res = await app.inject({
				method: "POST",
				url: "/api/portal/auth/send-otp",
				remoteAddress: `198.51.100.${10 + i}`,
				headers: { "x-forwarded-for": `198.51.100.${10 + i}` },
				payload: { phone: targetPhone, organizationId: ORG_A },
			});
			assert.equal(res.statusCode, 202);
		}

		// Count OTP records in DB
		const beforeCount = await withFixtureTenant(ORG_A, async (tx) => {
			const rows = await tx
				.select()
				.from(portalOtpCodes)
				.where(eq(portalOtpCodes.organizationId, ORG_A));
			return rows.length;
		});

		// 4th request to the same phone within 10 minutes: must return 202 without creating new code or dispatching SMS
		const fourthRes = await app.inject({
			method: "POST",
			url: "/api/portal/auth/send-otp",
			remoteAddress: "198.51.100.99",
			headers: { "x-forwarded-for": "198.51.100.99" },
			payload: { phone: targetPhone, organizationId: ORG_A },
		});
		assert.equal(fourthRes.statusCode, 202);

		const afterCount = await withFixtureTenant(ORG_A, async (tx) => {
			const rows = await tx
				.select()
				.from(portalOtpCodes)
				.where(eq(portalOtpCodes.organizationId, ORG_A));
			return rows.length;
		});
		assert.equal(
			afterCount,
			beforeCount,
			"4th request must NOT insert additional OTP code, protecting telecom balance",
		);
	});

	test("8. Double-Booking Prevention & Pessimistic Concurrency Locking in Patient Portal", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const startsAt = "2029-10-23T10:00:00.000Z";
		const endsAt = "2029-10-23T11:00:00.000Z";

		// 1. Patient A books slot with DOCTOR_A
		const bookRes1 = await app.inject({
			method: "POST",
			url: "/api/portal/appointments",
			headers: { authorization: `Bearer ${tokenA}` },
			payload: {
				doctorId: DOCTOR_A,
				startsAt,
				endsAt,
				reason: "Консультация ортопеда",
			},
		});
		assert.equal(bookRes1.statusCode, 201, "First booking must succeed with 201 Created");
		const bookBody1 = z
			.object({ success: z.boolean(), appointment: z.object({ id: z.string() }) })
			.parse(bookRes1.json());
		assert.equal(bookBody1.success, true);
		assert.ok(bookBody1.appointment.id);

		// 2. Overlapping booking attempt with the same doctor (starts 10:30, ends 11:30)
		const overlappingStarts = "2029-10-23T10:30:00.000Z";
		const overlappingEnds = "2029-10-23T11:30:00.000Z";

		const conflictRes = await app.inject({
			method: "POST",
			url: "/api/portal/appointments",
			headers: { authorization: `Bearer ${tokenA}` },
			payload: {
				doctorId: DOCTOR_A,
				startsAt: overlappingStarts,
				endsAt: overlappingEnds,
				reason: "Повторная запись на то же время",
			},
		});
		assert.equal(
			conflictRes.statusCode,
			409,
			"Conflicting slot must be rejected with 409 Conflict",
		);
		const conflictBody = z
			.object({ error: z.string(), message: z.string() })
			.parse(conflictRes.json());
		assert.equal(conflictBody.error, "SlotConflict");

		// 3. Verify Patient Appointments listing
		const listRes = await app.inject({
			method: "GET",
			url: "/api/portal/appointments",
			headers: { authorization: `Bearer ${tokenA}` },
		});
		assert.equal(listRes.statusCode, 200);
		const listBody = z
			.object({
				appointments: z.array(z.object({ id: z.string(), doctorUserId: z.string() })),
			})
			.parse(listRes.json());
		assert.ok(Array.isArray(listBody.appointments));
		assert.ok(listBody.appointments.some((a) => a.id === bookBody1.appointment.id));
	});

	test("9. Somatic Health Questionnaire & Penicillin/Beta-Lactam Risk Evaluation", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		// Submit questionnaire for Patient A with penicillin allergy, asthma and cardiovascular history
		const questionnairePayload = {
			allergies: {
				hasAllergies: true,
				antibioticsAllergy: true,
				details: "Отек Квинке в анамнезе на Амоксиклав (пенициллиновый ряд)",
				drugList: ["Амоксиклав"],
			},
			cardiovascular: {
				hasRisk: true,
				hypertension: true,
				details: "Артериальная гипертензия 2 ст.",
			},
			respiratory: {
				bronchialAsthma: true,
				details: "Бронхиальная астма, контролируемая",
			},
			currentMedications: ["Бисопролол 5мг", "Сальбутамол"],
			additionalNotes: "Категорический запрет на пенициллины",
		};

		const submitRes = await app.inject({
			method: "POST",
			url: "/api/portal/health-questionnaire",
			headers: { authorization: `Bearer ${tokenA}` },
			payload: questionnairePayload,
		});

		assert.equal(submitRes.statusCode, 200, "Submission must return 200 OK");
		const submitBody = z
			.object({
				success: z.boolean(),
				riskLevel: z.string(),
				somaticProfile: z.object({
					hasPenicillinAllergy: z.boolean(),
					hasCardiovascularRisk: z.boolean(),
					hasBronchialAsthma: z.boolean(),
				}),
				alerts: z.array(
					z.object({
						id: z.string(),
						severity: z.string(),
						title: z.string(),
						message: z.string(),
						recommendedAction: z.string(),
					}),
				),
			})
			.parse(submitRes.json());

		assert.equal(submitBody.success, true);
		assert.equal(submitBody.riskLevel, "high", "Penicillin allergy must elevate somaticRiskLevel to 'high'");
		assert.equal(submitBody.somaticProfile.hasPenicillinAllergy, true);
		assert.equal(submitBody.somaticProfile.hasCardiovascularRisk, true);
		assert.equal(submitBody.somaticProfile.hasBronchialAsthma, true);

		// Assert penicillin alert
		const penicillinAlert = submitBody.alerts.find((a) => a.id === "alert_penicillin_allergy");
		assert.ok(penicillinAlert, "Must generate alert_penicillin_allergy");
		assert.equal(penicillinAlert.severity, "danger", "Penicillin alert must be of 'danger' severity");
		assert.ok(penicillinAlert.title.includes("пенициллин"), "Title must state penicillin allergy");

		// Assert cardio alert
		const cardioAlert = submitBody.alerts.find((a) => a.id === "alert_cardio_pathology");
		assert.ok(cardioAlert, "Must generate alert_cardio_pathology");
		assert.equal(cardioAlert.severity, "warning");

		// Verify database sync into patientDrugAllergies table
		const savedAllergies = await withFixtureTenant(ORG_A, async (tx) =>
			tx
				.select()
				.from(patientDrugAllergies)
				.where(eq(patientDrugAllergies.patientId, PATIENT_A)),
		);
		assert.ok(savedAllergies.length >= 1, "Must sync allergy to patientDrugAllergies table");
		assert.ok(
			savedAllergies.some((a) => a.drugInnLatin?.includes("Амоксиклав")),
			"Must record specific penicillin drug in patientDrugAllergies",
		);

		// Verify GET /health-questionnaire returns persisted risk profile & alerts
		const getRes = await app.inject({
			method: "GET",
			url: "/api/portal/health-questionnaire",
			headers: { authorization: `Bearer ${tokenA}` },
		});
		assert.equal(getRes.statusCode, 200);
		const getBody = z
			.object({
				riskLevel: z.string(),
				somaticProfile: z.object({ hasPenicillinAllergy: z.boolean() }),
				alerts: z.array(z.object({ id: z.string() })),
			})
			.parse(getRes.json());
		assert.equal(getBody.riskLevel, "high");
		assert.equal(getBody.somaticProfile.hasPenicillinAllergy, true);
		assert.ok(getBody.alerts.some((a) => a.id === "alert_penicillin_allergy"));
	});

	test("10. Session Security, Logout Invalidation & Token Revocation", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		// 1. Verify token lifespan constant compliance (<= 30 days for mobile PWA)
		assert.ok(
			PORTAL_TOKEN_TTL_SECONDS <= 30 * 24 * 60 * 60,
			"Portal token lifespan must not exceed 30 days per clinical security policy",
		);
		assert.ok(
			PORTAL_TOKEN_TTL_SECONDS >= 3600,
			"Portal token lifespan must be at least 1 hour for usable patient experience",
		);

		// 2. Issue a fresh dedicated token for Patient A (distinct jti prevents same-second hash collisions)
		const sessionToken = signToken(
			{ sub: PATIENT_A, organizationId: ORG_A, kind: "portal", jti: randomUUID() },
			requireAuthTokenSecret(),
			3600,
		);

		// Verify session token works before logout
		const preLogoutRes = await app.inject({
			method: "GET",
			url: "/api/portal/me",
			headers: { authorization: `Bearer ${sessionToken}` },
		});
		assert.equal(preLogoutRes.statusCode, 200, "Active session token must return 200 OK");

		// 3. Unauthorized logout attempt (no header or empty token)
		const noAuthLogoutRes = await app.inject({
			method: "POST",
			url: "/api/portal/auth/logout",
		});
		assert.equal(noAuthLogoutRes.statusCode, 401, "Logout without token must return 401 Unauthorized");

		// 4. Authorized logout
		const logoutRes = await app.inject({
			method: "POST",
			url: "/api/portal/auth/logout",
			headers: { authorization: `Bearer ${sessionToken}` },
		});
		assert.equal(logoutRes.statusCode, 200, "Logout with valid token must succeed with 200 OK");
		const logoutBody = z
			.object({ success: z.boolean(), message: z.string(), revokedAt: z.string() })
			.parse(logoutRes.json());
		assert.equal(logoutBody.success, true);
		assert.ok(logoutBody.revokedAt, "Logout response must include revokedAt timestamp");

		// 5. Subsequent access to /me with the revoked token must be rejected with 401
		const postLogoutMeRes = await app.inject({
			method: "GET",
			url: "/api/portal/me",
			headers: { authorization: `Bearer ${sessionToken}` },
		});
		assert.equal(
			postLogoutMeRes.statusCode,
			401,
			"Revoked token must be rejected on /me with 401 Unauthorized",
		);
		const errBody = z.object({ error: z.string() }).parse(postLogoutMeRes.json());
		assert.equal(errBody.error, "SessionRevoked");

		// 6. Subsequent access to /health-questionnaire with revoked token must also be rejected
		const postLogoutQRes = await app.inject({
			method: "GET",
			url: "/api/portal/health-questionnaire",
			headers: { authorization: `Bearer ${sessionToken}` },
		});
		assert.equal(
			postLogoutQRes.statusCode,
			401,
			"Revoked token must be rejected on protected routes with 401 Unauthorized",
		);

		// 7. Verify persistent revocation audit in patient administrativeProfile
		const patientInDb = await withFixtureTenant(ORG_A, async (tx) => {
			const rows = await tx
				.select({ administrativeProfile: patients.administrativeProfile })
				.from(patients)
				.where(eq(patients.id, PATIENT_A));
			return rows[0];
		});
		const profileObj = patientInDb?.administrativeProfile;
		assert.ok(
			typeof profileObj === "object" &&
				profileObj !== null &&
				Reflect.get(profileObj, "portalSessionRevokedAt"),
			"Patient record must persist portalSessionRevokedAt timestamp",
		);

		// 8. Re-attempting logout with already revoked token must return 401
		const reLogoutRes = await app.inject({
			method: "POST",
			url: "/api/portal/auth/logout",
			headers: { authorization: `Bearer ${sessionToken}` },
		});
		assert.equal(reLogoutRes.statusCode, 401, "Second logout with revoked token must return 401");
	});

	test("11. Portal Booking Invariants: Rejects past time and night slots outside working hours (SEV-2)", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		// Reset revocation for patient A to allow authenticated booking check
		resetPortalRevokedTokensForTesting();
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.update(patients).set({ administrativeProfile: null }).where(eq(patients.id, PATIENT_A));
		});

		const freshToken = signToken(
			{ sub: PATIENT_A, organizationId: ORG_A, kind: "portal", jti: randomUUID() },
			requireAuthTokenSecret(),
			3600,
		);

		// 1. Попытка записи в прошлое должна отвергаться с 400
		const pastRes = await app.inject({
			method: "POST",
			url: "/api/portal/appointments",
			headers: { authorization: `Bearer ${freshToken}` },
			payload: {
				doctorId: DOCTOR_A,
				startsAt: "2020-01-01T10:00:00.000Z",
				endsAt: "2020-01-01T10:30:00.000Z",
				reason: "Запись в прошлое",
			},
		});
		assert.equal(pastRes.statusCode, 400, "Booking in the past must be rejected with 400");
		const pastJson = z.object({ error: z.string() }).parse(pastRes.json());
		assert.equal(pastJson.error, "InvalidAppointmentTime");

		// 2. Попытка записи глубокой ночью (03:00) должна отвергаться с 409 OutsideWorkingHours
		const nightRes = await app.inject({
			method: "POST",
			url: "/api/portal/appointments",
			headers: { authorization: `Bearer ${freshToken}` },
			payload: {
				doctorId: DOCTOR_A,
				startsAt: "2029-10-23T03:00:00.000Z",
				endsAt: "2029-10-23T03:30:00.000Z",
				reason: "Ночная запись",
			},
		});
		assert.equal(nightRes.statusCode, 409, "Night booking outside working hours must be rejected with 409");
		const nightJson = z.object({ error: z.string() }).parse(nightRes.json());
		assert.equal(nightJson.error, "OutsideWorkingHours");
	});

	test("12. Multi-Tenant Isolation: rejects 'default', omitted, and invalid organizationId on OTP routes without cross-tenant leak", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		resetPortalOtpRateLimitsForTesting();
		const { findPatientsByPhone, findPendingRegistrationOtp } = await import(
			"../../routes/portal/portalAuthStore.js"
		);

		// Phone shared or stored under ORG_A must NEVER be discoverable via "default", omitted, or malformed orgId in multi-org DB
		const defaultFound = await findPatientsByPhone(SHARED_PHONE, "default");
		assert.equal(defaultFound.length, 0, "findPatientsByPhone('default') must return empty under multi-org DB");

		const omittedFound = await findPatientsByPhone(SHARED_PHONE, undefined);
		assert.equal(omittedFound.length, 0, "findPatientsByPhone(undefined) must return empty under multi-org DB");

		const invalidFound = await findPatientsByPhone(SHARED_PHONE, "not-a-uuid");
		assert.equal(invalidFound.length, 0, "findPatientsByPhone('not-a-uuid') must return empty");

		const defaultPending = await findPendingRegistrationOtp("1234567", "default", new Date());
		assert.equal(defaultPending, undefined, "findPendingRegistrationOtp('default') must return undefined under multi-org DB");

		const sendDefaultRes = await app.inject({
			method: "POST",
			url: "/api/portal/auth/send-otp",
			payload: { phone: SHARED_PHONE, organizationId: "default" },
		});
		assert.equal(sendDefaultRes.statusCode, 202);

		const sendInvalidRes = await app.inject({
			method: "POST",
			url: "/api/portal/auth/send-otp",
			payload: { phone: SHARED_PHONE, organizationId: "bad-org-id" },
		});
		assert.equal(sendInvalidRes.statusCode, 202);

		const verifyDefaultRes = await app.inject({
			method: "POST",
			url: "/api/portal/auth/verify-otp",
			payload: { phone: SHARED_PHONE, code: "123456", organizationId: "default" },
		});
		assert.equal(verifyDefaultRes.statusCode, 401);
		const verifyBody = z
			.object({ error: z.string(), token: z.string().optional() })
			.parse(verifyDefaultRes.json());
		assert.equal(verifyBody.error, "InvalidOtp");
		assert.equal(verifyBody.token, undefined);

		// Explicit ORG_B query must NOT see PATIENT_A (who shares phone or belongs to ORG_A)
		const orgBFound = await findPatientsByPhone(SHARED_PHONE, ORG_B);
		assert.ok(orgBFound.every((p) => p.organizationId === ORG_B), "ORG_B lookup must stay strictly in ORG_B");
	});
});
