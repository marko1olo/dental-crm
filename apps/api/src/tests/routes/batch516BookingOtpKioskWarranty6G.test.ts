import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	PUBLIC_BOOKING_SETTING_KEYS,
	generateUuidV7,
} from "@dental/shared";
import {
	appointments,
	chairs,
	clinicSettingsV2,
	clinics,
	inventoryItems,
	inventoryTransactions,
	labItems,
	labOrders,
	organizations,
	patientDrugAllergies,
	patients,
	portalOtpCodes,
	stockBatches,
	users,
} from "../../db/schema.js";
import { registerPortalKioskRoutes } from "../../routes/portal/kiosk/index.js";
import { resetKioskRateLimitsForTesting } from "../../routes/portal/kiosk/kioskRateLimiter.js";
import { registerPublicBookingRoutes } from "../../routes/publicBooking/publicBookingHandlers.js";
import {
	BookingVerificationEngine,
	getActiveCodeForTesting,
	issueBookingOtpProofToken,
	requestPhoneVerification,
	resetRateLimitsForTesting,
	verifyBookingOtpProofTokenClaims,
} from "../../routes/publicBooking/smsVerificationAndSpamGate.js";
import { calculateAvailableSlots } from "../../routes/publicBooking/bookingModules/publicBookingSlotEngine.js";
import { buildWarrantyPassportSnapshotInTx } from "../../routes/lab/pipelineModules/warrantyPassportHandler.js";
import { hashCredential } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch516BookingOtpKioskWarranty6G";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A_FIRST = fixtureUuid(NS, 10);
const CLINIC_A_SECOND = fixtureUuid(NS, 11);
const CLINIC_B = fixtureUuid(NS, 12);
const CHAIR_A = fixtureUuid(NS, 15);
const DOCTOR_A = fixtureUuid(NS, 20);
const DOCTOR_B = fixtureUuid(NS, 21);
const PATIENT_KIOSK_1 = fixtureUuid(NS, 30);
const PATIENT_KIOSK_2 = fixtureUuid(NS, 31);
const PATIENT_NO_APPT = fixtureUuid(NS, 32);
const LAB_ORDER_NO_TX = fixtureUuid(NS, 40);
const LAB_ORDER_WITH_TX = fixtureUuid(NS, 41);
const APPT_WITH_TX = fixtureUuid(NS, 42);
const INV_ITEM_ID = fixtureUuid(NS, 50);
const STOCK_BATCH_ID = fixtureUuid(NS, 51);
const STOCK_BATCH_VISIT_ID = fixtureUuid(NS, 52);

const fullWeekSchedule = {
	monday: { isWorking: true, startsAt: "08:00", endsAt: "20:00" },
	tuesday: { isWorking: true, startsAt: "08:00", endsAt: "20:00" },
	wednesday: { isWorking: true, startsAt: "08:00", endsAt: "20:00" },
	thursday: { isWorking: true, startsAt: "08:00", endsAt: "20:00" },
	friday: { isWorking: true, startsAt: "08:00", endsAt: "20:00" },
	saturday: { isWorking: true, startsAt: "08:00", endsAt: "20:00" },
	sunday: { isWorking: true, startsAt: "08:00", endsAt: "20:00" },
};

describe("Batch516 — P0 Audit35-RO Booking OTP Proof, Kiosk BOLA, FlashCall, Waitlist, TZ & Warranty Batch (PG18 6G)", () => {
	let app: FastifyInstance;
	let dbAvailable = true;
	const savedEnv = { NODE_ENV: process.env.NODE_ENV };

	before(async () => {
		try {
			await purgeFixtureOrganizations([ORG_A, ORG_B]);
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_A,
					name: "Клиника А (Batch516)",
					clinicMode: "small_clinic",
					clinicSchedule: fullWeekSchedule,
				});
				// Deliberately insert two clinics with different createdAt & timezones
				await tx.insert(clinics).values([
					{
						id: CLINIC_A_FIRST,
						organizationId: ORG_A,
						name: "Головной филиал Владивосток",
						timezone: "Asia/Vladivostok",
						createdAt: new Date("2025-01-01T00:00:00.000Z"),
					},
					{
						id: CLINIC_A_SECOND,
						organizationId: ORG_A,
						name: "Второй филиал Москва",
						timezone: "Europe/Moscow",
						createdAt: new Date("2026-01-01T00:00:00.000Z"),
					},
				]);
				await tx.insert(clinicSettingsV2).values({
					organizationId: ORG_A,
					scopeType: "org",
					scopeId: ORG_A,
					settingKey: PUBLIC_BOOKING_SETTING_KEYS.requirePhoneOtp,
					valueJson: true,
				});
				await tx.insert(chairs).values({
					id: CHAIR_A,
					organizationId: ORG_A,
					clinicId: CLINIC_A_FIRST,
					name: "Кресло А1",
					isActive: true,
				});
				await tx.insert(users).values({
					id: DOCTOR_A,
					organizationId: ORG_A,
					fullName: "Врач А Б516",
					role: "doctor",
					isActive: true,
					specialties: ["Терапевт"],
				});
				await tx.insert(patients).values([
					{
						id: PATIENT_KIOSK_1,
						organizationId: ORG_A,
						fullName: "Петрова Анна Ивановна",
						phone: "+79141114321",
						status: "active",
					},
					{
						id: PATIENT_KIOSK_2,
						organizationId: ORG_A,
						fullName: "Сидоров Павел Олегович",
						phone: "+79142224321",
						status: "active",
					},
					{
						id: PATIENT_NO_APPT,
						organizationId: ORG_A,
						fullName: "Секретный Пациент Холла",
						phone: "+79143339988",
						status: "active",
					},
				]);
				await tx.insert(appointments).values([
					{
						id: APPT_WITH_TX,
						organizationId: ORG_A,
						patientId: PATIENT_KIOSK_1,
						doctorUserId: DOCTOR_A,
						chairId: CHAIR_A,
						status: "planned",
						startsAt: new Date("2029-09-10T03:00:00.000Z"),
						endsAt: new Date("2029-09-10T03:30:00.000Z"),
					},
				]);
				await tx.insert(inventoryItems).values({
					id: INV_ITEM_ID,
					organizationId: ORG_A,
					name: "Диоксид циркония блок",
					unit: "шт",
					currentQuantity: 10,
				});
				await tx.insert(stockBatches).values([
					{
						id: STOCK_BATCH_ID,
						organizationId: ORG_A,
						inventoryItemId: INV_ITEM_ID,
						batchNumber: "WRONG-UNRELATED-BATCH",
						status: "active",
						initialQuantity: 5,
						remainingQuantity: 5,
						unitCostKopecks: 100000,
						expirationDate: "2030-01-01",
					},
					{
						id: STOCK_BATCH_VISIT_ID,
						organizationId: ORG_A,
						inventoryItemId: INV_ITEM_ID,
						batchNumber: "REAL-VISIT-BATCH-42",
						status: "active",
						initialQuantity: 3,
						remainingQuantity: 2,
						unitCostKopecks: 120000,
						expirationDate: "2031-01-01",
					},
				]);
				await tx.insert(inventoryTransactions).values({
					organizationId: ORG_A,
					inventoryItemId: INV_ITEM_ID,
					batchId: STOCK_BATCH_VISIT_ID,
					visitId: APPT_WITH_TX,
					type: "write_off",
					quantityDelta: -1,
				});
				await tx.insert(labOrders).values([
					{
						id: LAB_ORDER_NO_TX,
						organizationId: ORG_A,
						patientId: PATIENT_KIOSK_1,
						doctorId: DOCTOR_A,
						orderNumber: "ЛО-2029-B516NO",
						secureToken: `tok-${LAB_ORDER_NO_TX}`,
						toothFdi: "16",
						material: "Диоксид циркония",
						status: "completed",
					},
					{
						id: LAB_ORDER_WITH_TX,
						organizationId: ORG_A,
						patientId: PATIENT_KIOSK_1,
						doctorId: DOCTOR_A,
						appointmentId: APPT_WITH_TX,
						orderNumber: "ЛО-2029-B516OK",
						secureToken: `tok-${LAB_ORDER_WITH_TX}`,
						toothFdi: "26",
						material: "Диоксид циркония",
						status: "completed",
					},
				]);
				await tx.insert(labItems).values({
					organizationId: ORG_A,
					labOrderId: LAB_ORDER_NO_TX,
					toothFdi: 16,
					restorationType: "crown_monolithic",
					material: "Диоксид циркония",
					shadeFinal: "A2",
				});
			});

			await withFixtureTenant(ORG_B, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_B,
					name: "Клиника Б (Batch516)",
					clinicMode: "small_clinic",
					clinicSchedule: fullWeekSchedule,
				});
				await tx.insert(clinics).values({
					id: CLINIC_B,
					organizationId: ORG_B,
					name: "Филиал Б (битая TZ)",
					timezone: "Invalid/Broken_Zone",
				});
				await tx.insert(users).values({
					id: DOCTOR_B,
					organizationId: ORG_B,
					fullName: "Врач Б Б516",
					role: "doctor",
					isActive: true,
					specialties: ["Терапевт"],
				});
			});
		} catch (err) {
			if (!isDatabaseUnavailable(err)) throw err;
			dbAvailable = false;
		}

		app = createTenantTestApp();
		await app.register(
			async (inst) => {
				await registerPublicBookingRoutes(inst);
			},
			{ prefix: "/api/public/booking" },
		);
		await app.register(
			async (inst) => {
				await registerPortalKioskRoutes(inst);
			},
			{ prefix: "/api/portal" },
		);
		await app.ready();
	});

	after(async () => {
		if (dbAvailable) {
			await purgeFixtureOrganizations([ORG_A, ORG_B]);
		}
		await app?.close();
		resetRateLimitsForTesting();
		resetKioskRateLimitsForTesting();
		if (savedEnv.NODE_ENV === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = savedEnv.NODE_ENV;
	});

	it("1. [Blocker] /verify-otp issues bookingOtpProofToken without burning consumedAt; /book succeeds once, concurrent replay yields strictly [200, 400]", async () => {
		assert.ok(dbAvailable, "DB unavailable");
		resetRateLimitsForTesting();

		const phone = "+7 (914) 555-66-77";
		const sendRes = await app.inject({
			method: "POST",
			url: `/api/public/booking/${ORG_A}/send-otp`,
			remoteAddress: "198.51.100.1",
			payload: { phone, method: "sms" },
		});
		assert.equal(sendRes.statusCode, 200, sendRes.body);
		const code = getActiveCodeForTesting(phone, ORG_A);
		assert.ok(code, "OTP code must be generated");

		const verifyRes = await app.inject({
			method: "POST",
			url: `/api/public/booking/${ORG_A}/verify-otp`,
			remoteAddress: "198.51.100.1",
			payload: { phone, code },
		});
		assert.equal(verifyRes.statusCode, 200, verifyRes.body);
		const proofToken = verifyRes.json().bookingOtpProofToken as string;
		assert.ok(typeof proofToken === "string" && proofToken.length > 30, "bookingOtpProofToken must be returned");

		// Layer-1 claim check: token bound to ORG_A + full normalized +7 phone must reject ORG_B & +375 (same last 10)
		const claimSame = verifyBookingOtpProofTokenClaims({
			token: proofToken,
			organizationId: ORG_A,
			phone,
		});
		assert.equal(claimSame.valid, true);
		const claimCrossOrg = verifyBookingOtpProofTokenClaims({
			token: proofToken,
			organizationId: ORG_B,
			phone,
		});
		assert.equal(claimCrossOrg.valid, false, "Claim check must reject foreign organizationId");
		const claimCrossCountry = verifyBookingOtpProofTokenClaims({
			token: proofToken,
			organizationId: ORG_A,
			phone: "+3759145556677",
		});
		assert.equal(claimCrossCountry.valid, false, "Claim check must reject +375 with same last 10 digits");

		// Cross-org & country-code (+375 same last10) rejection at HTTP level too
		const wrongOrgBook = await app.inject({
			method: "POST",
			url: `/api/public/booking/${ORG_B}/book`,
			remoteAddress: "198.51.100.2",
			payload: {
				doctorId: DOCTOR_B,
				startsAt: "2029-09-12T06:00:00.000Z",
				endsAt: "2029-09-12T06:30:00.000Z",
				patientName: "Тест Кросс-Орг",
				patientPhone: phone,
				bookingOtpProofToken: proofToken,
			},
		});
		assert.equal(wrongOrgBook.statusCode, 400, "Proof token from ORG_A must fail in ORG_B");

		const wrongCountryBook = await app.inject({
			method: "POST",
			url: `/api/public/booking/${ORG_A}/book`,
			remoteAddress: "198.51.100.2",
			payload: {
				doctorId: DOCTOR_A,
				startsAt: "2029-09-12T02:00:00.000Z",
				endsAt: "2029-09-12T02:30:00.000Z",
				patientName: "Тест Беларусь",
				patientPhone: "+3759145556677",
				bookingOtpProofToken: proofToken,
			},
		});
		assert.equal(wrongCountryBook.statusCode, 400, "Proof token for +7 must fail for +375 with same last 10 digits");

		// Parallel replay race: 2 concurrent POST /book with same proof token -> strictly [200, 400]
		const [race1, race2] = await Promise.all([
			app.inject({
				method: "POST",
				url: `/api/public/booking/${ORG_A}/book`,
				remoteAddress: "198.51.100.3",
				payload: {
					doctorId: DOCTOR_A,
					startsAt: "2029-09-12T02:00:00.000Z",
					endsAt: "2029-09-12T02:30:00.000Z",
					patientName: "Гонка Пруф Первый",
					patientPhone: phone,
					bookingOtpProofToken: proofToken,
					idempotencyKey: generateUuidV7(),
				},
			}),
			app.inject({
				method: "POST",
				url: `/api/public/booking/${ORG_A}/book`,
				remoteAddress: "198.51.100.4",
				payload: {
					doctorId: DOCTOR_A,
					startsAt: "2029-09-12T03:00:00.000Z",
					endsAt: "2029-09-12T03:30:00.000Z",
					patientName: "Гонка Пруф Второй",
					patientPhone: phone,
					bookingOtpProofToken: proofToken,
					idempotencyKey: generateUuidV7(),
				},
			}),
		]);
		const statuses = [race1.statusCode, race2.statusCode].sort((a, b) => a - b);
		assert.deepEqual(statuses, [200, 400], `Expected [200, 400] on proof replay race, got [${race1.statusCode}:${race1.body}, ${race2.statusCode}:${race2.body}]`);

		// Expired proof token must be rejected
		const expiredToken = issueBookingOtpProofToken({
			organizationId: ORG_A,
			phone,
			otpId: generateUuidV7(),
			ttlMs: 1000,
		});
		const expiredBad = await app.inject({
			method: "POST",
			url: `/api/public/booking/${ORG_A}/book`,
			remoteAddress: "198.51.100.5",
			payload: {
				doctorId: DOCTOR_A,
				startsAt: "2029-09-12T04:00:00.000Z",
				endsAt: "2029-09-12T04:30:00.000Z",
				patientName: "Истёкший Пруф",
				patientPhone: phone,
				bookingOtpProofToken: expiredToken,
			},
		});
		assert.equal(expiredBad.statusCode, 400);
	});

	it("2. [Critical] Kiosk blocks unverified emergency/firstTime appointments & patientDrugAllergies writes and refuses ambiguous last4 lookup", async () => {
		assert.ok(dbAvailable, "DB unavailable");
		resetKioskRateLimitsForTesting();

		// Ambiguous last4 ("4321" shared by 2 patients) must NOT disclose patientName
		const ambigRes = await app.inject({
			method: "POST",
			url: "/api/portal/kiosk/checkin",
			remoteAddress: "198.51.100.20",
			payload: { organizationId: ORG_A, phoneLast4: "4321" },
		});
		assert.equal(ambigRes.statusCode, 200, ambigRes.body);
		assert.equal(ambigRes.json().requiresVerification, true);
		assert.equal(ambigRes.json().patientName, undefined, "Ambiguous last4 must NOT reveal patientName");

		// Unverified emergency on foreign patientId (no OTP, no full phone) -> virtual guest ticket, 0 DB appointments & 0 allergies
		const beforeAppts = await withFixtureTenant(ORG_A, (tx) =>
			tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.patientId, PATIENT_NO_APPT)),
		);
		const emgRes = await app.inject({
			method: "POST",
			url: "/api/portal/kiosk/emergency-checkin",
			remoteAddress: "198.51.100.21",
			payload: {
				organizationId: ORG_A,
				patientId: PATIENT_NO_APPT,
				isEmergency: true,
				somaticProfile: {
					allergies: { hasAllergies: true, details: "Фейковая аллергия без OTP" },
					isNorm: false,
				},
			},
		});
		assert.equal(emgRes.statusCode, 200, emgRes.body);
		assert.equal(emgRes.json().patientName, "Экстренный посетитель");
		assert.match(emgRes.json().queueTicket as string, /^Талон № Э-[A-Z0-9]{6}$/);

		const afterAppts = await withFixtureTenant(ORG_A, (tx) =>
			tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.patientId, PATIENT_NO_APPT)),
		);
		const afterAllergies = await withFixtureTenant(ORG_A, (tx) =>
			tx.select({ id: patientDrugAllergies.id }).from(patientDrugAllergies).where(eq(patientDrugAllergies.patientId, PATIENT_NO_APPT)),
		);
		assert.equal(afterAppts.length, beforeAppts.length, "Must NOT insert persistent appointment for unverified patient");
		assert.equal(afterAllergies.length, 0, "Must NOT insert unverified kiosk allergy into patient_drug_allergies");

		// Full phone ONLY (without SMS OTP) also must NOT write patient_drug_allergies or persistent emergency appointment
		await app.inject({
			method: "POST",
			url: "/api/portal/kiosk/checkin",
			remoteAddress: "198.51.100.22",
			payload: {
				organizationId: ORG_A,
				patientPhone: "+79143339988",
				isFirstTime: true,
				somaticProfile: {
					allergies: { hasAllergies: true, details: "Лидокаин со слов по телефону" },
					isNorm: false,
				},
			},
		});
		const afterPhoneOnlyAppts = await withFixtureTenant(ORG_A, (tx) =>
			tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.patientId, PATIENT_NO_APPT)),
		);
		const afterPhoneOnlyAllergies = await withFixtureTenant(ORG_A, (tx) =>
			tx.select({ id: patientDrugAllergies.id }).from(patientDrugAllergies).where(eq(patientDrugAllergies.patientId, PATIENT_NO_APPT)),
		);
		assert.equal(afterPhoneOnlyAppts.length, 0, "Phone-only firstTime must NOT create persistent appointment");
		assert.equal(afterPhoneOnlyAllergies.length, 0, "Phone-only kiosk must NOT write patient_drug_allergies");

		// Real OTP code verified in single FOR UPDATE write TX -> writes kioskAllergyDraft (NOT patient_drug_allergies)
		const otpHash = await hashCredential("774411");
		await withFixtureTenant(ORG_A, (tx) =>
			tx.insert(portalOtpCodes).values({
				organizationId: ORG_A,
				patientId: PATIENT_NO_APPT,
				phone: "79143339988",
				codeHash: otpHash,
				channel: "sms",
				deliveryStatus: "sent",
				expiresAt: new Date(Date.now() + 300_000),
			}),
		);
		const otpOkRes = await app.inject({
			method: "POST",
			url: "/api/portal/kiosk/checkin",
			remoteAddress: "198.51.100.23",
			payload: {
				organizationId: ORG_A,
				patientId: PATIENT_NO_APPT,
				checkinCode: "774411",
				isFirstTime: true,
				somaticProfile: {
					allergies: { hasAllergies: true, details: "Пенициллин (на проверку врачу)" },
					isNorm: false,
				},
			},
		});
		assert.equal(otpOkRes.statusCode, 200, otpOkRes.body);
		const directAllergiesAfterOtp = await withFixtureTenant(ORG_A, (tx) =>
			tx.select({ id: patientDrugAllergies.id }).from(patientDrugAllergies).where(eq(patientDrugAllergies.patientId, PATIENT_NO_APPT)),
		);
		assert.equal(directAllergiesAfterOtp.length, 0, "Even OTP kiosk allergy goes to somaticQuestionnaire draft for doctor confirmation");
		const [patAfter] = await withFixtureTenant(ORG_A, (tx) =>
			tx.select({ administrativeProfile: patients.administrativeProfile }).from(patients).where(eq(patients.id, PATIENT_NO_APPT)),
		);
		const sq = (patAfter?.administrativeProfile as { somaticQuestionnaire?: { kioskAllergyDraft?: { details?: string } } } | null)?.somaticQuestionnaire;
		assert.equal(sq?.kioskAllergyDraft?.details, "Пенициллин (на проверку врачу)");
	});

	it("3. [Major] flash_call returns 503 not_configured; phone cooldown does NOT burn IP limit; family phones keep distinct cards", async () => {
		assert.ok(dbAvailable, "DB unavailable");
		resetRateLimitsForTesting();

		const flashRes = await app.inject({
			method: "POST",
			url: `/api/public/booking/${ORG_A}/send-otp`,
			remoteAddress: "198.51.100.40",
			payload: { phone: "+79147770011", method: "flash_call" },
		});
		assert.equal(flashRes.statusCode, 503, flashRes.body);
		assert.equal(flashRes.json().errorClass, "not_configured");

		// Phone cooldown must NOT burn IP limit (5 sends per 10 min)
		const engine = new BookingVerificationEngine({
			resolveOrganizationId: async () => ORG_A,
			persistOtpChallenge: async () => ({ id: generateUuidV7(), clinicLabel: "Тест" }),
			resolveCredentials: async () => ({ sms: undefined }),
		});
		const first = await engine.requestPhoneVerification("+79147770022", "sms", "198.51.100.41", ORG_A);
		assert.equal(first.allowed, true);
		for (let i = 0; i < 6; i++) {
			const cd = await engine.requestPhoneVerification("+79147770022", "sms", "198.51.100.41", ORG_A);
			assert.equal(cd.allowed, false);
			assert.ok(cd.cooldownSeconds && cd.cooldownSeconds > 0, "Must return phone cooldown, NOT IP block");
		}
		// Different phone from same IP still allowed!
		const otherPhone = await engine.requestPhoneVerification("+79147770033", "sms", "198.51.100.41", ORG_A);
		assert.equal(otherPhone.allowed, true, "Repeated cooldown hits must NOT exhaust IP quota");

		// Disable OTP temporarily to verify family phone booking creates separate card for child
		await withFixtureTenant(ORG_A, (tx) =>
			tx.update(clinicSettingsV2)
				.set({ valueJson: false })
				.where(
					and(
						eq(clinicSettingsV2.organizationId, ORG_A),
						eq(clinicSettingsV2.settingKey, PUBLIC_BOOKING_SETTING_KEYS.requirePhoneOtp),
					),
				),
		);
		const familyPhone = "+79148889900";
		const motherBook = await app.inject({
			method: "POST",
			url: `/api/public/booking/${ORG_A}/book`,
			remoteAddress: "198.51.100.50",
			payload: {
				doctorId: DOCTOR_A,
				startsAt: "2029-09-14T02:00:00.000Z",
				endsAt: "2029-09-14T02:30:00.000Z",
				patientName: "Иванова Мария Петровна",
				patientPhone: familyPhone,
			},
		});
		assert.equal(motherBook.statusCode, 200, motherBook.body);

		const childBook = await app.inject({
			method: "POST",
			url: `/api/public/booking/${ORG_A}/book`,
			remoteAddress: "198.51.100.50",
			payload: {
				doctorId: DOCTOR_A,
				startsAt: "2029-09-14T03:00:00.000Z",
				endsAt: "2029-09-14T03:30:00.000Z",
				patientName: "Иванов Тимофей Сергеевич",
				patientPhone: familyPhone,
			},
		});
		assert.equal(childBook.statusCode, 200, childBook.body);

		const familyRows = await withFixtureTenant(ORG_A, (tx) =>
			tx.select({ fullName: patients.fullName }).from(patients).where(eq(patients.phone, familyPhone)),
		);
		assert.equal(familyRows.length, 2, "Mother and child sharing one phone must have 2 distinct patient cards");

		// Waitlist must NOT attach to mother when child shares the phone
		const childWaitlist = await app.inject({
			method: "POST",
			url: `/api/public/booking/${ORG_A}/waitlist`,
			remoteAddress: "198.51.100.51",
			payload: {
				patientName: "Иванова Алиса Сергеевна",
				patientPhone: familyPhone,
			},
		});
		assert.equal(childWaitlist.statusCode, 200, childWaitlist.body);
		const afterWlRows = await withFixtureTenant(ORG_A, (tx) =>
			tx.select({ fullName: patients.fullName }).from(patients).where(eq(patients.phone, familyPhone)),
		);
		assert.equal(afterWlRows.length, 3, "Waitlist child must NOT merge into mother card");

		// Restore OTP requirement
		await withFixtureTenant(ORG_A, (tx) =>
			tx.update(clinicSettingsV2)
				.set({ valueJson: true })
				.where(
					and(
						eq(clinicSettingsV2.organizationId, ORG_A),
						eq(clinicSettingsV2.settingKey, PUBLIC_BOOKING_SETTING_KEYS.requirePhoneOtp),
					),
				),
		);
	});

	it("4. [Major] publicBookingSlotEngine orders clinics deterministically (Asia/Vladivostok) and sanitizes broken timezone; warrantyPassport returns null batchCode when no write-off", async () => {
		assert.ok(dbAvailable, "DB unavailable");

		// ORG_A has 2 clinics: Vladivostok (+10, older createdAt) and Moscow (+3, newer createdAt).
		// 08:00 Vladivostok = 22:00Z previous day.
		const slotsA = await withFixtureTenant(ORG_A, (tx) =>
			calculateAvailableSlots(tx, {
				organizationId: ORG_A,
				date: "2029-09-17",
				requestedDoctorId: DOCTOR_A,
			}),
		);
		assert.equal(slotsA.success, true);
		if (slotsA.success) {
			assert.equal(slotsA.slots[0]?.startsAt, "2029-09-16T22:00:00.000Z", "Must deterministically use earliest clinic TZ (Asia/Vladivostok UTC+10)");
		}

		// ORG_B has broken timezone "Invalid/Broken_Zone" -> must not crash, falls back cleanly
		const slotsB = await withFixtureTenant(ORG_B, (tx) =>
			calculateAvailableSlots(tx, {
				organizationId: ORG_B,
				date: "2029-09-17",
				requestedDoctorId: DOCTOR_B,
			}),
		);
		assert.equal(slotsB.success, true);
		if (slotsB.success) {
			assert.ok(slotsB.slots.length > 0);
		}

		// Warranty passport: order WITHOUT inventory write-off must return batchCode: null (NOT WRONG-UNRELATED-BATCH!)
		const noTxSnap = await withFixtureTenant(ORG_A, (tx) =>
			buildWarrantyPassportSnapshotInTx(tx, ORG_A, LAB_ORDER_NO_TX),
		);
		assert.equal(noTxSnap.kind, "ok");
		if (noTxSnap.kind === "ok") {
			assert.equal(noTxSnap.passport.batchCode, null, "Must return null batchCode without real write-off");
			assert.notEqual(noTxSnap.passport.batchCode, "WRONG-UNRELATED-BATCH");
		}

		// Warranty passport: order WITH inventory write-off returns exact REAL-VISIT-BATCH-42
		const withTxSnap = await withFixtureTenant(ORG_A, (tx) =>
			buildWarrantyPassportSnapshotInTx(tx, ORG_A, LAB_ORDER_WITH_TX),
		);
		assert.equal(withTxSnap.kind, "ok");
		if (withTxSnap.kind === "ok") {
			assert.equal(withTxSnap.passport.batchCode, "REAL-VISIT-BATCH-42");
		}

		// Also verify requestPhoneVerification in non-test does not lie on flash_call
		const directRes = await requestPhoneVerification("+79146667788", "flash_call", "198.51.100.60", ORG_A);
		assert.equal(directRes.allowed, false);
		assert.equal(directRes.errorClass, "not_configured");
	});
});
