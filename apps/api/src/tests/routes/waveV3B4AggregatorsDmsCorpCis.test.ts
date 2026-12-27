import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import {
	formatMinorUnits,
	RU_MONEY_NBSP,
	todayDateKeyInTimeZone,
} from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { pool } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	appointments,
	bookingChannelConnections,
	cashBoxes,
	clinics,
	corporateContractMembers,
	corporateServiceContracts,
	currencyExchangeSnapshots,
	dmsCoverageRules,
	externalBookingLinks,
	fiscalReceiptQueue,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import { registerClinicProfileRoutes } from "../../routes/settings/clinicProfileRoutes.js";
import { registerV3B4Routes } from "../../routes/v3b4/index.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "waveV3B4AggregatorsDmsCorpCis";
const ORG_A_ID = fixtureUuid(NS, 1);
const ORG_B_ID = fixtureUuid(NS, 2);

const CLINIC_A_ID = fixtureUuid(NS, 11);
const CLINIC_B_ID = fixtureUuid(NS, 12);

const OWNER_A_ID = fixtureUuid(NS, 21);
const DOCTOR_A_ID = fixtureUuid(NS, 22);
const OWNER_B_ID = fixtureUuid(NS, 23);

const SESSION_OWNER_A_ID = fixtureUuid(NS, 31);
const SESSION_OWNER_B_ID = fixtureUuid(NS, 32);

const PATIENT_DMS_ID = fixtureUuid(NS, 41);
const PATIENT_CORP_ID = fixtureUuid(NS, 42);
const PATIENT_B_ID = fixtureUuid(NS, 43);

const CASHBOX_MAIN_A_ID = fixtureUuid(NS, 51);

const WEBHOOK_SECRET = "v3b4-test-hmac-secret-9876543210";

const webhookCreatedSchema = z.object({
	status: z.string(),
	appointmentId: z.string().uuid(),
	externalBookingLinkId: z.string().uuid(),
	patientId: z.string().uuid(),
	needsProfileCompletion: z.boolean(),
	attributedCommissionKopecks: z.number(),
});

const webhookConflictSchema = z.object({
	error: z.literal("SlotAlreadyTaken"),
	nearestAlternativeSlots: z.array(
		z.object({
			startsAt: z.string(),
			endsAt: z.string(),
			doctorUserId: z.string().uuid(),
		}),
	),
});

const parseDmsResponseSchema = z.object({
	letter: z.object({
		id: z.string().uuid(),
		letterNumber: z.string(),
		policyNumber: z.string(),
		maxCoverageKopecks: z.number(),
	}),
	rules: z.array(z.object({ id: z.string().uuid(), ruleKind: z.string() })),
});

const coverageCheckResponseSchema = z.object({
	hasActiveLetter: z.boolean(),
	isBlocking: z.literal(false),
	remainingLimitKopecks: z.number(),
	totalInsurerShareKopecks: z.number(),
	totalPatientCoPayKopecks: z.number(),
	items: z.array(
		z.object({
			serviceCode804n: z.string().nullable(),
			covered: z.boolean(),
			insurerShareKopecks: z.number(),
			patientCoPayKopecks: z.number(),
		}),
	),
});

const corporateContractCreatedSchema = z.object({
	contract: z.object({
		id: z.string().uuid(),
		depositBalanceKopecks: z.number(),
		defaultCopayCompanyBps: z.number(),
	}),
});

const corporateCopaySettleSchema = z.object({
	companyShareKopecks: z.number(),
	employeeShareKopecks: z.number(),
	remainingDepositKopecks: z.number(),
	memberSpentKopecks: z.number(),
	fiscalReceiptQueueId: z.string().uuid().nullable(),
	fiscalizedAmountKopecks: z.number(),
});

const corporateMonthlyActSchema = z.object({
	actNumber: z.string(),
	excludedFromCashDrawerMain: z.literal(true),
	excludedFrom54Fz: z.literal(true),
	totalB2bCoveredKopecks: z.number(),
	depositRemainingKopecks: z.number(),
	operationsCount: z.number(),
});

const consolidateResponseSchema = z.object({
	targetCurrency: z.literal("RUB"),
	totalTargetMinor: z.number(),
	formattedTotalTarget: z.string(),
	lines: z.array(
		z.object({
			branchLabel: z.string(),
			targetAmountMinor: z.number(),
		}),
	),
});

function authHeaders(token: string, idempotencyKey?: string): Record<string, string> {
	return {
		authorization: `Bearer ${token}`,
		...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
	};
}

function signWebhookPayload(payload: unknown, secret: string): string {
	const body = JSON.stringify(payload);
	const hex = crypto.createHmac("sha256", secret).update(body, "utf8").digest("hex");
	return `sha256=${hex}`;
}

describe("Wave V3-B4: BookingHub (6 channels + 2-Phase Lock), Automated DMS, Corporate B2B Co-Pay & CIS Multi-Currency", () => {
	let app: FastifyInstance;
	let ownerAToken = "";
	let ownerBToken = "";
	let createdContractId = "";
	let createdDmsLetterId = "";

	before(async () => {
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";

		app = await createIdempotentTenantTestApp();
		await registerV3B4Routes(app);
		await registerClinicProfileRoutes(app);
		await app.ready();

		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);

		await withTenantWriteCtx(ORG_A_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A_ID,
				name: "V3-B4 Клиника Альфа",
				clinicMode: "network_clinic",
				currencyCode: "RUB",
				minorUnitDigits: 2,
				displayFractionDigits: 2,
				regulatoryProfile: "rf_323fz",
			});
			await tx.insert(clinics).values({
				id: CLINIC_A_ID,
				organizationId: ORG_A_ID,
				name: "Филиал Центральный",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: OWNER_A_ID,
					organizationId: ORG_A_ID,
					email: "owner-a@v3b4.local",
					fullName: "Владелец Альфа",
					role: "owner",
					isActive: true,
				},
				{
					id: DOCTOR_A_ID,
					organizationId: ORG_A_ID,
					email: "doc-a@v3b4.local",
					fullName: "Доктор Смирнов",
					role: "doctor",
					isActive: true,
				},
			]);
			await tx.insert(patients).values([
				{
					id: PATIENT_DMS_ID,
					organizationId: ORG_A_ID,
					fullName: "Петров Алексей Сергеевич",
					phone: "+79170000101",
					birthDate: "1990-05-15",
				},
				{
					id: PATIENT_CORP_ID,
					organizationId: ORG_A_ID,
					fullName: "Сидорова Мария Ивановна",
					phone: "+79170000102",
					birthDate: "1988-03-11",
				},
			]);
			await tx.insert(cashBoxes).values({
				id: CASHBOX_MAIN_A_ID,
				organizationId: ORG_A_ID,
				name: "Основная касса",
				type: "main",
				balanceKopecks: 100_000n,
				isMain: true,
				isCashless: false,
			});
		});

		await withTenantWriteCtx(ORG_B_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B_ID,
				name: "V3-B4 Клиника Бета",
				clinicMode: "solo_doctor",
				currencyCode: "RUB",
				minorUnitDigits: 2,
				displayFractionDigits: 2,
				regulatoryProfile: "rf_323fz",
			});
			await tx.insert(clinics).values({
				id: CLINIC_B_ID,
				organizationId: ORG_B_ID,
				name: "Филиал Ташкент",
				timezone: "Asia/Tashkent",
			});
			await tx.insert(users).values({
				id: OWNER_B_ID,
				organizationId: ORG_B_ID,
				email: "owner-b@v3b4.local",
				fullName: "Владелец Бета",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_B_ID,
				organizationId: ORG_B_ID,
				fullName: "Каримов Рустам",
				phone: "+998901234567",
			});
		});

		ownerAToken = (
			await issueStaffSession({
				sessionId: SESSION_OWNER_A_ID,
				organizationId: ORG_A_ID,
				user: {
					id: OWNER_A_ID,
					fullName: "Владелец Альфа",
					role: "owner",
				},
			})
		).staffToken;

		ownerBToken = (
			await issueStaffSession({
				sessionId: SESSION_OWNER_B_ID,
				organizationId: ORG_B_ID,
				user: {
					id: OWNER_B_ID,
					fullName: "Владелец Бета",
					role: "owner",
				},
			})
		).staffToken;
	});

	after(async () => {
		if (app) {
			await app.close();
		}
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
	});

	test("1. BookingHub: 6 channels, HMAC check, E.164 dedup + 10 parallel webhooks -> 1x201 + 9x409 SlotAlreadyTaken", async () => {
		const configRes = await app.inject({
			method: "PUT",
			url: "/api/integrations/booking-channels/prodoctorov_medflex",
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				clinicId: CLINIC_A_ID,
				externalClinicId: "ext-pd-clinic-a",
				webhookSecret: WEBHOOK_SECRET,
				commissionModel: "fixed_per_visit",
				commissionValue: 45_000,
				slotHorizonDays: 30,
				isEnabled: true,
			},
		});
		assert.equal(configRes.statusCode, 200, configRes.body);

		const listChannelsRes = await app.inject({
			method: "GET",
			url: "/api/integrations/booking-channels",
			headers: authHeaders(ownerAToken),
		});
		assert.equal(listChannelsRes.statusCode, 200, listChannelsRes.body);
		const listedBody = z
			.object({
				channels: z.array(z.object({ channelCode: z.string() })),
			})
			.parse(listChannelsRes.json());
		assert.equal(listedBody.channels.length, 6);

		const slotStart = "2027-05-10T10:00:00.000Z";
		const slotEnd = "2027-05-10T10:30:00.000Z";

		// Неверная подпись HMAC обязана возвращать 401
		const invalidSigPayload = {
			externalClinicId: "ext-pd-clinic-a",
			externalBookingId: "pd-invalid-sig-1",
			action: "create" as const,
			doctorUserId: DOCTOR_A_ID,
			startsAt: slotStart,
			endsAt: slotEnd,
			patient: { fullName: "Иван", phone: "+79171234567" },
		};
		const badSigRes = await app.inject({
			method: "POST",
			url: "/api/webhooks/booking/prodoctorov_medflex",
			headers: { "x-medflex-signature": "sha256=deadbeef" },
			payload: invalidSigPayload,
		});
		assert.equal(badSigRes.statusCode, 401, badSigRes.body);

		// Гонка 10 параллельных вебхуков на ОДИН и тот же слот с разными externalBookingId
		const racePayloads = Array.from({ length: 10 }, (_, idx) => ({
			externalClinicId: "ext-pd-clinic-a",
			externalBookingId: `pd-race-booking-${idx + 1}`,
			action: "create" as const,
			doctorUserId: DOCTOR_A_ID,
			startsAt: slotStart,
			endsAt: slotEnd,
			patient: {
				fullName: "Иван",
				phone: idx % 2 === 0 ? "+79171234567" : "8 (917) 123-45-67",
			},
		}));

		const raceResponses = await Promise.all(
			racePayloads.map((payload) =>
				app.inject({
					method: "POST",
					url: "/api/webhooks/booking/prodoctorov_medflex",
					headers: {
						"x-medflex-signature": signWebhookPayload(payload, WEBHOOK_SECRET),
					},
					payload,
				}),
			),
		);

		const createdResponses = raceResponses.filter((r) => r.statusCode === 201);
		const conflictResponses = raceResponses.filter((r) => r.statusCode === 409);

		assert.equal(createdResponses.length, 1, "Ровно 1 вебхук должен занять слот");
		assert.equal(conflictResponses.length, 9, "Остальные 9 обязаны получить 409");

		const winner = webhookCreatedSchema.parse(createdResponses[0]?.json());
		assert.equal(winner.needsProfileCompletion, true);
		assert.equal(winner.attributedCommissionKopecks, 45_000);

		const loser = webhookConflictSchema.parse(conflictResponses[0]?.json());
		assert.equal(loser.error, "SlotAlreadyTaken");
		assert.ok(loser.nearestAlternativeSlots.length >= 1);

		// Находим выигравший payload и шлём дубликат с тем же externalBookingId -> 200 deduplicated без дублей пациента/приёма
		const winnerIdx = raceResponses.findIndex((r) => r.statusCode === 201);
		const winnerPayload = racePayloads[winnerIdx];
		assert.ok(winnerPayload);
		const replayRes = await app.inject({
			method: "POST",
			url: "/api/webhooks/booking/prodoctorov_medflex",
			headers: {
				"x-medflex-signature": signWebhookPayload(winnerPayload, WEBHOOK_SECRET),
			},
			payload: winnerPayload,
		});
		assert.equal(replayRes.statusCode, 200, replayRes.body);
		const replayParsed = z
			.object({
				status: z.literal("deduplicated"),
				appointmentId: z.string().uuid(),
			})
			.parse(replayRes.json());
		assert.equal(replayParsed.appointmentId, winner.appointmentId);

		await withTenantReadCtx(ORG_A_ID, async (tx) => {
			const orgPatients = await tx
				.select()
				.from(patients)
				.where(eq(patients.organizationId, ORG_A_ID));
			// 2 сидовых + 1 созданный победителем (без дублей)
			assert.equal(orgPatients.length, 3);

			const orgAppts = await tx
				.select()
				.from(appointments)
				.where(eq(appointments.organizationId, ORG_A_ID));
			assert.equal(orgAppts.length, 1);
		});

		const resyncRes = await app.inject({
			method: "POST",
			url: "/api/integrations/booking-channels/prodoctorov_medflex/resync-slots",
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: { clinicId: CLINIC_A_ID, horizonDays: 14 },
		});
		assert.equal(resyncRes.statusCode, 200, resyncRes.body);

		// BOLA check: ORG_A owner MUST NOT configure a booking channel for ORG_B's clinicId
		const foreignClinicRes = await app.inject({
			method: "PUT",
			url: "/api/integrations/booking-channels/sberhealth",
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				clinicId: CLINIC_B_ID,
				externalClinicId: "ext-spoofed-b",
				webhookSecret: WEBHOOK_SECRET,
				commissionModel: "none",
				commissionValue: 0,
				slotHorizonDays: 14,
				isEnabled: true,
			},
		});
		assert.equal(foreignClinicRes.statusCode, 404, foreignClinicRes.body);
		assert.equal(
			z.object({ error: z.string() }).parse(foreignClinicRes.json()).error,
			"ClinicNotFound",
		);

		// SSRF check: resync-slots MUST reject loopback/cloud metadata URLs before making outbound fetch
		for (const badUrl of [
			"http://127.0.0.1:8080/internal",
			"http://169.254.169.254/latest/meta-data",
		]) {
			const ssrfRes = await app.inject({
				method: "POST",
				url: "/api/integrations/booking-channels/prodoctorov_medflex/resync-slots",
				headers: authHeaders(ownerAToken, crypto.randomUUID()),
				payload: {
					clinicId: CLINIC_A_ID,
					horizonDays: 7,
					outboundWebhookUrl: badUrl,
				},
			});
			assert.equal(ssrfRes.statusCode, 400, ssrfRes.body);
			assert.equal(
				z.object({ error: z.string() }).parse(ssrfRes.json()).error,
				"WEBHOOK_SSRF_BLOCKED",
			);
		}

		// DoS guard: booking webhook > 1 MiB MUST return 413
		const oversizedWebhookRes = await app.inject({
			method: "POST",
			url: "/api/webhooks/booking/prodoctorov_medflex",
			headers: {
				"content-type": "application/json",
				"x-medflex-signature": "sha256=deadbeef",
			},
			payload: JSON.stringify({
				externalClinicId: "ext-pd-clinic-a",
				externalBookingId: "oversized-1",
				padding: "x".repeat(1024 * 1024 + 128),
			}),
		});
		assert.equal(oversizedWebhookRes.statusCode, 413, oversizedWebhookRes.body);
	});

	test("2. Automated DMS Clearinghouse (parse-document + READ ONLY coverage-check) & Corporate B2B Co-Pay (70% B2B / 30% 54-FZ)", async () => {
		// Idempotency replay with same UUIDv7 Idempotency-Key on stream route parse-document
		const dmsIdemKey = crypto.randomUUID();
		const dmsPayload = {
			patientId: PATIENT_DMS_ID,
			fileName: "gp-idem.txt",
			mimeType: "text/plain",
			documentText: "Гарантийное письмо № GP-IDEM-1\nПолис № 770099988877\nЛимит: 50000 руб",
		};
		const idemFirst = await app.inject({
			method: "POST",
			url: "/api/insurance/guarantee-letters/parse-document",
			headers: authHeaders(ownerAToken, dmsIdemKey),
			payload: dmsPayload,
		});
		assert.equal(idemFirst.statusCode, 201, idemFirst.body);
		const idemReplay = await app.inject({
			method: "POST",
			url: "/api/insurance/guarantee-letters/parse-document",
			headers: authHeaders(ownerAToken, dmsIdemKey),
			payload: dmsPayload,
		});
		assert.equal(idemReplay.statusCode, 201, idemReplay.body);
		assert.equal(idemReplay.headers["idempotency-replayed"], "true");

		// Reusing same Idempotency-Key with different payload (even just reordered/modified value) -> 409
		const idemMismatch = await app.inject({
			method: "POST",
			url: "/api/insurance/guarantee-letters/parse-document",
			headers: authHeaders(ownerAToken, dmsIdemKey),
			payload: { ...dmsPayload, documentText: `${dmsPayload.documentText}\nСооплата: 10%` },
		});
		assert.equal(idemMismatch.statusCode, 409, idemMismatch.body);

		// Reusing same Idempotency-Key with identical object in different key order -> replay (canonical hash)
		const idemReordered = await app.inject({
			method: "POST",
			url: "/api/insurance/guarantee-letters/parse-document",
			headers: authHeaders(ownerAToken, dmsIdemKey),
			payload: {
				documentText: dmsPayload.documentText,
				mimeType: dmsPayload.mimeType,
				fileName: dmsPayload.fileName,
				patientId: dmsPayload.patientId,
			},
		});
		assert.equal(idemReordered.statusCode, 201, idemReordered.body);
		assert.equal(idemReordered.headers["idempotency-replayed"], "true");

		const parseRes = await app.inject({
			method: "POST",
			url: "/api/insurance/guarantee-letters/parse-document",
			headers: authHeaders(ownerAToken),
			payload: {
				patientId: PATIENT_DMS_ID,
				fileName: "gp-sogaz.txt",
				mimeType: "text/plain",
				documentText: [
					"Гарантийное письмо № GP-2027-881",
					"СК: СОГАЗ Мед",
					"Полис № 770012345678",
					"Период действия: 2026-01-01 по 2027-12-31",
					"Лимит: 150000 руб",
					"Сооплата: 20%",
					"Разрешено: A16.07.002 K02.1",
					"Исключить: A16.07.006",
				].join("\n"),
			},
		});
		assert.equal(parseRes.statusCode, 201, parseRes.body);
		const parsedDms = parseDmsResponseSchema.parse(parseRes.json());
		createdDmsLetterId = parsedDms.letter.id;
		assert.equal(parsedDms.letter.maxCoverageKopecks, 15_000_000);
		assert.ok(parsedDms.rules.length >= 3);

		const checkStartMs = Date.now();
		const coverageRes = await app.inject({
			method: "POST",
			url: "/api/insurance/coverage-check",
			headers: authHeaders(ownerAToken),
			payload: {
				patientId: PATIENT_DMS_ID,
				guaranteeLetterId: createdDmsLetterId,
				items: [
					{
						serviceCode804n: "A16.07.002",
						icd10Code: "K02.1",
						serviceTitle: "Лечение глубокого кариеса",
						quantity: 1,
						unitPriceKopecks: 1_000_000,
					},
					{
						serviceCode804n: "A16.07.006",
						icd10Code: "K04.7",
						serviceTitle: "Сложное протезирование",
						quantity: 1,
						unitPriceKopecks: 2_000_000,
					},
				],
			},
		});
		const elapsedMs = Date.now() - checkStartMs;
		assert.equal(coverageRes.statusCode, 200, coverageRes.body);
		assert.ok(elapsedMs < 2000, `Expected fast READ ONLY check, got ${elapsedMs}ms`);
		const covBody = coverageCheckResponseSchema.parse(coverageRes.json());
		assert.equal(covBody.hasActiveLetter, true);
		assert.equal(covBody.isBlocking, false);
		assert.equal(covBody.items[0]?.covered, true);
		// 20% сооплата от 1_000_000 = 200_000; страховая = 800_000
		assert.equal(covBody.items[0]?.insurerShareKopecks, 800_000);
		assert.equal(covBody.items[0]?.patientCoPayKopecks, 200_000);
		// A16.07.006 исключена правилом
		assert.equal(covBody.items[1]?.covered, false);

		// Корпоративный B2B-договор: компания 70%, сотрудник 30%
		const today = todayDateKeyInTimeZone("Europe/Moscow");
		const createContractRes = await app.inject({
			method: "POST",
			url: "/api/corporate-contracts",
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				companyName: "ООО ТехноПром",
				companyInn: "7701234567",
				depositBalanceKopecks: 1_000_000,
				defaultEmployeeLimitKopecks: 500_000,
				defaultCopayCompanyBps: 7000,
				validFrom: today,
				validTo: "2028-12-31",
				isActive: true,
				members: [
					{
						patientId: PATIENT_CORP_ID,
						personalLimitKopecks: 300_000,
						isActive: true,
					},
				],
			},
		});
		assert.equal(createContractRes.statusCode, 201, createContractRes.body);
		const contractCreated = corporateContractCreatedSchema.parse(
			createContractRes.json(),
		);
		createdContractId = contractCreated.contract.id;

		const settleRes = await app.inject({
			method: "POST",
			url: `/api/corporate-contracts/${createdContractId}/settle-copay`,
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				patientId: PATIENT_CORP_ID,
				clinicId: CLINIC_A_ID,
				totalAmountKopecks: 100_000,
				employeePaymentMethod: "card",
				note: "Тест 70/30 сооплаты",
			},
		});
		assert.equal(settleRes.statusCode, 200, settleRes.body);
		const settle = corporateCopaySettleSchema.parse(settleRes.json());
		assert.equal(settle.companyShareKopecks, 70_000);
		assert.equal(settle.employeeShareKopecks, 30_000);
		assert.equal(settle.remainingDepositKopecks, 930_000);
		assert.equal(settle.memberSpentKopecks, 70_000);
		assert.equal(settle.fiscalizedAmountKopecks, 30_000);
		assert.ok(settle.fiscalReceiptQueueId);

		// Проверка: чек 54-ФЗ выставлен СТРОГО на 30_000 (доля сотрудника), а ящик "main" не затронут B2B долей
		await withTenantReadCtx(ORG_A_ID, async (tx) => {
			const receipts = await tx
				.select()
				.from(fiscalReceiptQueue)
				.where(eq(fiscalReceiptQueue.organizationId, ORG_A_ID));
			assert.equal(receipts.length, 1);
			const payloadRec = z
				.object({
					amountKopecks: z.number(),
					b2bExcludedShareKopecks: z.number(),
				})
				.parse(receipts[0]?.payloadJson);
			assert.equal(payloadRec.amountKopecks, 30_000);
			assert.equal(payloadRec.b2bExcludedShareKopecks, 70_000);

			const [mainBox] = await tx
				.select({ balanceKopecks: cashBoxes.balanceKopecks })
				.from(cashBoxes)
				.where(eq(cashBoxes.id, CASHBOX_MAIN_A_ID));
			assert.equal(mainBox?.balanceKopecks, 100_000n);
		});

		const actRes = await app.inject({
			method: "POST",
			url: `/api/corporate-contracts/${createdContractId}/monthly-act`,
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				periodStart: today,
				periodEnd: today,
			},
		});
		assert.equal(actRes.statusCode, 200, actRes.body);
		const actBody = corporateMonthlyActSchema.parse(actRes.json());
		assert.equal(actBody.excludedFromCashDrawerMain, true);
		assert.equal(actBody.excludedFrom54Fz, true);
		assert.equal(actBody.totalB2bCoveredKopecks, 70_000);
		assert.equal(actBody.operationsCount, 1);
	});

	test("3. CIS Multi-Currency (UZS/KZT/RUB/BYN/AMD), 409 CurrencyImmutableAfterTransactions & rate_micros Consolidation", async () => {
		// Проверка форматирования СНГ на целочисленной BigInt-арифметике
		assert.equal(
			formatMinorUnits(125_000_000, "UZS"),
			`1${RU_MONEY_NBSP}250${RU_MONEY_NBSP}000${RU_MONEY_NBSP}сўм`,
		);
		assert.equal(
			formatMinorUnits(150_500, "KZT"),
			`1${RU_MONEY_NBSP}505${RU_MONEY_NBSP}₸`,
		);
		assert.equal(
			formatMinorUnits(150_050, "RUB"),
			`1${RU_MONEY_NBSP}500,50${RU_MONEY_NBSP}₽`,
		);
		assert.equal(
			formatMinorUnits(42_550, "BYN"),
			`425,50${RU_MONEY_NBSP}Br`,
		);
		assert.equal(
			formatMinorUnits(500_000, "AMD"),
			`5${RU_MONEY_NBSP}000${RU_MONEY_NBSP}֏`,
		);

		// Клиника БЕТА без платежей может переключиться с RUB на UZS (uz_mz)
		const switchBetaRes = await app.inject({
			method: "PUT",
			url: "/api/settings/clinic/currency",
			headers: authHeaders(ownerBToken, crypto.randomUUID()),
			payload: {
				currencyCode: "UZS",
			},
		});
		assert.equal(switchBetaRes.statusCode, 200, switchBetaRes.body);
		const betaCurrency = z
			.object({
				currencyCode: z.literal("UZS"),
				regulatoryProfile: z.literal("uz_mz"),
				usesRfEgiszAndMdlp: z.literal(false),
			})
			.parse(switchBetaRes.json());
		assert.equal(betaCurrency.regulatoryProfile, "uz_mz");

		// Клиника АЛЬФА уже имеет проведённые платежи -> 409 CurrencyImmutableAfterTransactions
		const blockedSwitchRes = await app.inject({
			method: "PUT",
			url: "/api/settings/clinic/currency",
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				currencyCode: "KZT",
			},
		});
		assert.equal(blockedSwitchRes.statusCode, 409, blockedSwitchRes.body);
		assert.equal(
			z.object({ error: z.string() }).parse(blockedSwitchRes.json()).error,
			"CurrencyImmutableAfterTransactions",
		);

		// То же самое через PUT /api/settings/clinic/profile
		const blockedProfileSwitchRes = await app.inject({
			method: "PUT",
			url: "/api/settings/clinic/profile",
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				currencyCode: "KZT",
			},
		});
		assert.equal(
			blockedProfileSwitchRes.statusCode,
			409,
			blockedProfileSwitchRes.body,
		);
		assert.equal(
			z.object({ error: z.string() }).parse(blockedProfileSwitchRes.json())
				.error,
			"CurrencyImmutableAfterTransactions",
		);

		// Снимки курсов и консолидация (1 KZT = 0.200000 RUB = 200_000 micros)
		const snapRes = await app.inject({
			method: "POST",
			url: "/api/currency/exchange-snapshots",
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				baseCurrency: "KZT",
				quoteCurrency: "RUB",
				rateMicros: 200_000,
				effectiveDate: "2027-05-01",
				sourceCode: "cbr_manual",
			},
		});
		assert.equal(snapRes.statusCode, 201, snapRes.body);

		const consolidateRes = await app.inject({
			method: "POST",
			url: "/api/currency/consolidate",
			headers: authHeaders(ownerAToken),
			payload: {
				targetCurrency: "RUB",
				effectiveDate: "2027-05-10",
				entries: [
					{
						branchLabel: "Москва (HQ)",
						currencyCode: "RUB",
						amountMinor: 100_000,
					},
					{
						branchLabel: "Алматы",
						currencyCode: "KZT",
						amountMinor: 500_000,
					},
				],
			},
		});
		assert.equal(consolidateRes.statusCode, 200, consolidateRes.body);
		const consolidated = consolidateResponseSchema.parse(consolidateRes.json());
		// 100_000 RUB + (500_000 * 0.2 = 100_000 RUB) = 200_000 копеек (2 000,00 ₽)
		assert.equal(consolidated.totalTargetMinor, 200_000);
	});

	test("4. FORCE RLS isolation verification under tx-local non-superuser role on all 6 V3-B4 tables", async () => {
		const v3b4Tables = [
			"booking_channel_connections",
			"external_booking_links",
			"dms_coverage_rules",
			"corporate_service_contracts",
			"corporate_contract_members",
			"currency_exchange_snapshots",
		] as const;

		// Positive control: ORG_A sees its own rows under tx-local non-superuser role
		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A_ID, selectTables: v3b4Tables },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				assert.ok((await tx.select().from(bookingChannelConnections)).length >= 1);
				assert.ok((await tx.select().from(currencyExchangeSnapshots)).length >= 1);
			},
		);

		// Под контекстом ORG_B не должны быть видны записи ORG_A ни в одной из 6 таблиц
		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B_ID, selectTables: v3b4Tables },
			async (tx) => {
				assert.equal(
					(await tx.select().from(bookingChannelConnections)).length,
					0,
				);
				assert.equal((await tx.select().from(externalBookingLinks)).length, 0);
				assert.equal((await tx.select().from(dmsCoverageRules)).length, 0);
				assert.equal(
					(await tx.select().from(corporateServiceContracts)).length,
					0,
				);
				assert.equal(
					(await tx.select().from(corporateContractMembers)).length,
					0,
				);
				assert.equal(
					(await tx.select().from(currencyExchangeSnapshots)).length,
					0,
				);
			},
		);

		// Запрос без app.current_tenant должен возвращать 0 строк во всех 6 таблицах
		await withTxLocalRlsTesterRole(
			{ tenantId: "", selectTables: v3b4Tables },
			async (tx) => {
				for (const tableName of v3b4Tables) {
					const res = await tx.execute(
						sql.raw(`SELECT id FROM "${tableName}" WHERE organization_id = '${ORG_A_ID}'`),
					);
					assert.equal(
						res.rows.length,
						0,
						`Таблица ${tableName} не должна отдавать строки без app.current_tenant`,
					);
				}
			},
		);
	});
});
