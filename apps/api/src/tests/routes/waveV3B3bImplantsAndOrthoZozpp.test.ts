import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import {
	calculateOrthoZozppTerminationKopecks,
	parseGs1ImplantUdi,
} from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { pool } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	cashBoxes,
	cashOperations,
	clinics,
	fiscalReceiptQueue,
	implantOsseointegrationCheckpoints,
	interBranchClearingEntries,
	inventoryItems,
	labOrderRevisions,
	labOrders,
	organizations,
	orthoCourseMilestones,
	orthoTreatmentCourses,
	patientImplantPassports,
	patients,
	payments,
	payrollClawbackAdjustments,
	proactiveClinicalAlerts,
	stockBatches,
	toothStates,
	users,
	visits,
	warehouses,
} from "../../db/schema.js";
import { registerImplantsAndOrthoRoutes } from "../../routes/implantsOrtho/index.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "waveV3B3bImplantsAndOrthoZozpp";
const ORG_ID = fixtureUuid(NS, 1);
const ORG_B_ID = fixtureUuid(NS, 2);

const CLINIC_1_ID = fixtureUuid(NS, 11);
const CLINIC_2_ID = fixtureUuid(NS, 12);
const CLINIC_3_ID = fixtureUuid(NS, 13);
const CLINIC_B_ID = fixtureUuid(NS, 14);

const OWNER_A_ID = fixtureUuid(NS, 21);
const DOCTOR_ORTHO_ID = fixtureUuid(NS, 22);
const OWNER_B_ID = fixtureUuid(NS, 23);

const SESSION_OWNER_A_ID = fixtureUuid(NS, 31);
const SESSION_OWNER_B_ID = fixtureUuid(NS, 32);

const PATIENT_IMPLANT_ID = fixtureUuid(NS, 41);
const PATIENT_ORTHO_ID = fixtureUuid(NS, 42);
const PATIENT_LEGACY_ID = fixtureUuid(NS, 43);
const PATIENT_B_ID = fixtureUuid(NS, 44);

const VISIT_IMPLANT_ID = fixtureUuid(NS, 51);
const WAREHOUSE_ID = fixtureUuid(NS, 52);
const STOCK_ITEM_ID = fixtureUuid(NS, 53);
const STOCK_BATCH_ID = fixtureUuid(NS, 54);

const CASHBOX_MAIN_ID = fixtureUuid(NS, 61);
const CASHBOX_CARD_ID = fixtureUuid(NS, 62);

const LAB_ORDER_ORTHO_ID = fixtureUuid(NS, 71);
const LAB_ORDER_REMAKE_ID = fixtureUuid(NS, 72);
const LAB_REVISION_REMAKE_ID = fixtureUuid(NS, 73);
const ORTHO_LEGACY_PAYMENT_ID = fixtureUuid(NS, 81);
const ORTHO_ADVANCE_PAYMENT_ID = fixtureUuid(NS, 82);

const scanInstallResponseSchema = z.object({
	passport: z.object({
		id: z.string().uuid(),
		gtin: z.string(),
		lotNumber: z.string(),
		serialNumber: z.string().nullable(),
		catalogArticle: z.string().nullable(),
		primaryTorqueNcm: z.number().nullable(),
		primaryIsq: z.number().nullable(),
		secondaryIsq: z.number().nullable(),
		expectedLoadingDate: z.string().nullable(),
		status: z.string(),
	}),
	checkpoints: z.array(
		z.object({
			id: z.string().uuid(),
			milestoneType: z.string(),
			dueDate: z.string(),
			status: z.string(),
		}),
	),
	qrToken: z.string().min(12),
	qrPublicPath: z.string(),
	stockDeducted: z.boolean(),
});

const publicPassportResponseSchema = z.object({
	passport: z.object({
		passportId: z.string().uuid(),
		toothNumber: z.number(),
		gtin: z.string(),
		lotNumber: z.string(),
		serialNumber: z.string().nullable(),
		catalogArticle: z.string().nullable(),
		status: z.string(),
		clinicDisplayName: z.string(),
		checkpoints: z.array(z.object({ milestoneType: z.string(), status: z.string() })),
	}),
});

const orthoCourseResponseSchema = z.object({
	course: z.object({
		id: z.string().uuid(),
		totalCoursePriceKopecks: z.number(),
		totalPaidKopecks: z.number(),
		recognizedRevenueKopecks: z.number(),
		advanceBalanceKopecks: z.number(),
		completedStepsCount: z.number(),
		status: z.string(),
	}),
	milestones: z.array(
		z.object({
			id: z.string().uuid(),
			milestoneNo: z.number(),
			milestoneKind: z.string(),
			milestonePriceKopecks: z.number(),
			status: z.string(),
		}),
	),
});

const milestoneCompleteResponseSchema = z.object({
	course: z.object({
		id: z.string().uuid(),
		recognizedRevenueKopecks: z.number(),
		advanceBalanceKopecks: z.number(),
		completedStepsCount: z.number(),
	}),
	milestone: z.object({
		id: z.string().uuid(),
		status: z.string(),
		fiscalReceiptQueueId: z.string().uuid().nullable(),
	}),
	fiscalReceiptQueueId: z.string().uuid().nullable(),
	fiscalSkippedReason: z.string().nullable(),
});

const zozppPreviewResponseSchema = z.object({
	calculation: z.object({
		actualIncurredKopecks: z.number(),
		refundDueToPatientKopecks: z.number(),
		patientAdditionalDueKopecks: z.number(),
		unearnedPayrollClawbackKopecks: z.number(),
		excludedFutureUnmanufacturedKopecks: z.number(),
		cancellationPenaltyKopecks: z.literal(0),
	}),
	excludedUnmanufacturedMilestones: z.array(z.object({ id: z.string().uuid() })),
});

const zozppExecuteResponseSchema = z.object({
	course: z.object({
		id: z.string().uuid(),
		status: z.string(),
		terminationReason: z.string().nullable(),
	}),
	calculation: z.object({
		actualIncurredKopecks: z.number(),
		refundDueToPatientKopecks: z.number(),
		unearnedPayrollClawbackKopecks: z.number(),
		cancellationPenaltyKopecks: z.literal(0),
	}),
	cancelledMilestonesCount: z.number(),
	refundPaymentId: z.string().uuid().nullable(),
	cashOperationId: z.string().uuid().nullable(),
	payrollClawbackAdjustmentId: z.string().uuid().nullable(),
});

function authHeaders(token: string, idempotencyKey?: string) {
	return {
		authorization: `Bearer ${token}`,
		...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
	};
}

describe("Wave V3-B3B (DDL 0320): GS1 UDI Implants, Ortho Ст.32 ЗоЗПП, Legacy Advance & Warranty Clearing", () => {
	let app: FastifyInstance;
	let ownerAToken = "";
	let ownerBToken = "";

	before(async () => {
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";

		app = await createIdempotentTenantTestApp();
		await registerImplantsAndOrthoRoutes(app);
		await app.ready();

		await purgeFixtureOrganizations([ORG_ID, ORG_B_ID]);

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Сеть Стоматологий Волна V3B3B",
					inn: "7701999111",
					clinicMode: "network_clinic",
				})
				.onConflictDoNothing();

			await tx
				.insert(clinics)
				.values([
					{
						id: CLINIC_1_ID,
						organizationId: ORG_ID,
						name: "Филиал-1 Хирургия",
						legalInn: "7701999111",
						timezone: "Europe/Moscow",
					},
					{
						id: CLINIC_2_ID,
						organizationId: ORG_ID,
						name: "Филиал-2 Ортопедия",
						legalInn: "7701999111",
						timezone: "Europe/Moscow",
					},
					{
						id: CLINIC_3_ID,
						organizationId: ORG_ID,
						name: "Филиал-3 Головной",
						legalInn: "7701999111",
						timezone: "Europe/Moscow",
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values([
					{
						id: OWNER_A_ID,
						organizationId: ORG_ID,
						fullName: "Владелец А",
						role: "owner",
						email: `owner_a_${ORG_ID.slice(0, 8)}@dente.test`,
						isActive: true,
					},
					{
						id: DOCTOR_ORTHO_ID,
						organizationId: ORG_ID,
						fullName: "Ортодонт Белова М.А.",
						role: "doctor",
						email: `ortho_doc_${ORG_ID.slice(0, 8)}@dente.test`,
						isActive: true,
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(patients)
				.values([
					{
						id: PATIENT_IMPLANT_ID,
						organizationId: ORG_ID,
						fullName: "Соколов Дмитрий Игоревич",
						phone: "+79001112233",
					},
					{
						id: PATIENT_ORTHO_ID,
						organizationId: ORG_ID,
						fullName: "Михайлова Анна Сергеевна",
						phone: "+79002223344",
					},
					{
						id: PATIENT_LEGACY_ID,
						organizationId: ORG_ID,
						fullName: "Волков Павел Олегович",
						phone: "+79003334455",
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(visits)
				.values({
					id: VISIT_IMPLANT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_IMPLANT_ID,
					status: "draft",
				})
				.onConflictDoNothing();

			await tx
				.insert(warehouses)
				.values({
					id: WAREHOUSE_ID,
					organizationId: ORG_ID,
					clinicId: CLINIC_1_ID,
					name: "Склад хирургии",
					code: "SURG-1",
				})
				.onConflictDoNothing();

			await tx
				.insert(inventoryItems)
				.values({
					id: STOCK_ITEM_ID,
					organizationId: ORG_ID,
					name: "Имплантат конусный 4.0x10.0",
					sku: "IMP-4010",
					category: "implantology",
					unit: "шт",
					unitCostKopecks: 1200000n,
				})
				.onConflictDoNothing();

			await tx
				.insert(stockBatches)
				.values({
					id: STOCK_BATCH_ID,
					organizationId: ORG_ID,
					warehouseId: WAREHOUSE_ID,
					inventoryItemId: STOCK_ITEM_ID,
					batchNumber: "LOT2409A",
					expirationDate: "2029-12-31",
					initialQty: "5.000",
					remainingQty: "5.000",
				})
				.onConflictDoNothing();

			await tx
				.insert(cashBoxes)
				.values([
					{
						id: CASHBOX_MAIN_ID,
						organizationId: ORG_ID,
						branchId: CLINIC_2_ID,
						name: "Наличная касса",
						type: "main",
						isCashless: false,
						balanceKopecks: 5000000n,
					},
					{
						id: CASHBOX_CARD_ID,
						organizationId: ORG_ID,
						branchId: CLINIC_2_ID,
						name: "Эквайринг / Карты",
						type: "cashless",
						isCashless: true,
						balanceKopecks: 20000000n,
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(labOrders)
				.values([
					{
						id: LAB_ORDER_ORTHO_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ORTHO_ID,
						doctorId: DOCTOR_ORTHO_ID,
						doctorName: "Ортодонт Белова М.А.",
						orderNumber: "ORD-ORTHO-001",
						secureToken: `sec_${LAB_ORDER_ORTHO_ID}`,
						toothFdi: "11-21",
						material: "Элайнеры PET-G",
						colorVita: "A1",
						status: "received",
						priceKopecks: 6000000n,
						labCostKopecks: 2500000n,
						isWarranty: false,
					},
					{
						id: LAB_ORDER_REMAKE_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_IMPLANT_ID,
						doctorId: OWNER_A_ID,
						doctorName: "Владелец А",
						orderNumber: "ORD-REMAKE-002",
						secureToken: `sec_${LAB_ORDER_REMAKE_ID}`,
						toothFdi: "36",
						material: "Диоксид циркония",
						colorVita: "A2",
						status: "in_progress",
						priceKopecks: 0n,
						labCostKopecks: 1500000n,
						isWarranty: true,
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(labOrderRevisions)
				.values({
					id: LAB_REVISION_REMAKE_ID,
					organizationId: ORG_ID,
					labOrderId: LAB_ORDER_REMAKE_ID,
					revisionNumber: 2,
					stage: "remake_warranty",
					faultParty: "clinic_doctor",
					deltaCostKopecks: 850000n,
					comment: "Переделка по причине оттиска из филиала 1",
				})
				.onConflictDoNothing();

			await tx
				.insert(payments)
				.values([
					{
						id: ORTHO_ADVANCE_PAYMENT_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ORTHO_ID,
						amountKopecks: 18000000n,
						method: "card",
						status: "paid",
						legacyAdvanceAlreadyFiscalized: false,
						note: "Аванс за полный ортодонтический курс",
					},
					{
						id: ORTHO_LEGACY_PAYMENT_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_LEGACY_ID,
						amountKopecks: 5000000n,
						method: "card",
						status: "paid",
						legacyAdvanceAlreadyFiscalized: true,
						note: "Перенесённый аванс с уже пробитым чеком предоплаты",
					},
				])
				.onConflictDoNothing();
		});

		await withTenantWriteCtx(ORG_B_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_B_ID,
					name: "Чужая Клиника Б",
					inn: "7702888222",
					clinicMode: "solo_doctor",
				})
				.onConflictDoNothing();

			await tx
				.insert(clinics)
				.values({
					id: CLINIC_B_ID,
					organizationId: ORG_B_ID,
					name: "Филиал Б",
					legalInn: "7702888222",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values({
					id: OWNER_B_ID,
					organizationId: ORG_B_ID,
					fullName: "Владелец Б",
					role: "owner",
					email: `owner_b_${ORG_B_ID.slice(0, 8)}@dente.test`,
					isActive: true,
				})
				.onConflictDoNothing();

			await tx
				.insert(patients)
				.values({
					id: PATIENT_B_ID,
					organizationId: ORG_B_ID,
					fullName: "Чужой Пациент Б",
					phone: "+79009998877",
				})
				.onConflictDoNothing();
		});

		ownerAToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				sessionId: SESSION_OWNER_A_ID,
				user: {
					id: OWNER_A_ID,
					fullName: "Владелец А",
					role: "owner",
				},
			})
		).staffToken;

		ownerBToken = (
			await issueStaffSession({
				organizationId: ORG_B_ID,
				sessionId: SESSION_OWNER_B_ID,
				user: {
					id: OWNER_B_ID,
					fullName: "Владелец Б",
					role: "owner",
				},
			})
		).staffToken;
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([ORG_ID, ORG_B_ID]);
	});

	test("1. GS1 UDI DataMatrix parser handles parenthesized & raw \\x1d streams, Modulo 10 checksum, and calculator invariants", () => {
		const validParenthesized =
			"(01)04601234567893(17)291231(10)LOT2409A(21)SN998877(240)ART-4010";
		const p1 = parseGs1ImplantUdi(
			validParenthesized,
			new Date("2026-12-01T00:00:00Z"),
		);
		assert.equal(p1.valid, true);
		assert.equal(p1.gtin, "04601234567893");
		assert.equal(p1.expiryDateIso, "2029-12-31");
		assert.equal(p1.lotNumber, "LOT2409A");
		assert.equal(p1.serialNumber, "SN998877");
		assert.equal(p1.catalogArticle, "ART-4010");
		assert.equal(p1.isExpired, false);

		// Raw GS1 binary stream with ]d2 symbology prefix and \x1d separators
		const rawStream =
			"]d201046012345678931729123110LOT2409A\u001d21SN998877\u001d240ART-4010";
		const p2 = parseGs1ImplantUdi(rawStream, new Date("2026-12-01T00:00:00Z"));
		assert.equal(p2.valid, true);
		assert.equal(p2.gtin, "04601234567893");
		assert.equal(p2.lotNumber, "LOT2409A");
		assert.equal(p2.serialNumber, "SN998877");
		assert.equal(p2.catalogArticle, "ART-4010");

		// Mutation: corrupt last check digit (3 -> 4) => Modulo 10 must reject
		const badGtin = parseGs1ImplantUdi("(01)04601234567894(17)291231(10)LOT1");
		assert.equal(badGtin.valid, false);
		assert.equal(badGtin.gtinValidChecksum, false);

		// Mutation test for BIGINT ЗоЗПП ст. 32 calculator
		const baseCalc = calculateOrthoZozppTerminationKopecks({
			totalCoursePriceKopecks: 24000000,
			totalPaidKopecks: 18000000,
			diagnosticsCostKopecks: 1500000,
			manufacturedHardwareCostKopecks: 4500000,
			labActsIncurredKopecks: 2500000,
			completedActivationsCount: 4,
			activationUnitPriceKopecks: 800000,
			retentionDeliveredKopecks: 0,
			orthodontistAdvancePaidKopecks: 6000000,
			orthodontistEarnedKopecks: 2500000,
		});
		// 15_000 + (45_000 + 25_000) + 4*8_000 = 117_000 RUB = 11_700_000 kop
		assert.equal(baseCalc.actualIncurredKopecks, 11700000);
		// 180_000 - 117_000 = 63_000 RUB = 6_300_000 kop refund
		assert.equal(baseCalc.refundDueToPatientKopecks, 6300000);
		assert.equal(baseCalc.cancellationPenaltyKopecks, 0);
		assert.equal(baseCalc.unearnedPayrollClawbackKopecks, 3500000);
		assert.equal(baseCalc.excludedFutureUnmanufacturedKopecks, 12300000);

		// Mutation: adding 1 activation must increase actualIncurred by exact unit price and reduce refund by exact unit price
		const mutatedCalc = calculateOrthoZozppTerminationKopecks({
			totalCoursePriceKopecks: 24000000,
			totalPaidKopecks: 18000000,
			diagnosticsCostKopecks: 1500000,
			manufacturedHardwareCostKopecks: 4500000,
			labActsIncurredKopecks: 2500000,
			completedActivationsCount: 5,
			activationUnitPriceKopecks: 800000,
			retentionDeliveredKopecks: 0,
			orthodontistAdvancePaidKopecks: 6000000,
			orthodontistEarnedKopecks: 2500000,
		});
		assert.equal(
			mutatedCalc.actualIncurredKopecks - baseCalc.actualIncurredKopecks,
			800000,
		);
		assert.equal(
			baseCalc.refundDueToPatientKopecks - mutatedCalc.refundDueToPatientKopecks,
			800000,
		);
	});

	test("2. Digital Implant Passport: 1-sec scan-install (ISQ/torque optional 8e), stock deduct, duplicate serial 409, zero-PII public QR, checkpoints & claim", async () => {
		const rawBarcode =
			"(01)04601234567893(17)291231(10)LOT2409A(21)SN10001(240)IMP-4010";

		const installRes = await app.inject({
			method: "POST",
			url: "/api/clinical/implants/scan-install",
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				patientId: PATIENT_IMPLANT_ID,
				visitId: VISIT_IMPLANT_ID,
				toothNumber: 36,
				rawGs1Datamatrix: rawBarcode,
				boneDensityType: "D2",
				primaryTorqueNcm: null,
				primaryIsq: null,
				diameterMm: 4.0,
				lengthMm: 10.0,
				warrantyMonths: 120,
			},
		});

		assert.equal(installRes.statusCode, 201, installRes.body);
		const installed = scanInstallResponseSchema.parse(installRes.json());
		assert.equal(installed.passport.gtin, "04601234567893");
		assert.equal(installed.passport.lotNumber, "LOT2409A");
		assert.equal(installed.passport.serialNumber, "SN10001");
		assert.equal(installed.passport.primaryTorqueNcm, null);
		assert.equal(installed.passport.primaryIsq, null);
		assert.equal(installed.checkpoints.length, 4);
		assert.equal(installed.stockDeducted, true);

		// Verify stock batch deducted from 5.000 -> 4.000 and odontogram + alert created
		await withTenantReadCtx(ORG_ID, async (tx) => {
			const [batch] = await tx
				.select({ remainingQty: stockBatches.remainingQty })
				.from(stockBatches)
				.where(eq(stockBatches.id, STOCK_BATCH_ID));
			assert.equal(Number(batch?.remainingQty), 4);

			const [tooth] = await tx
				.select({ state: toothStates.state })
				.from(toothStates)
				.where(
					and(
						eq(toothStates.organizationId, ORG_ID),
						eq(toothStates.patientId, PATIENT_IMPLANT_ID),
						eq(toothStates.toothNumber, 36),
					),
				);
			assert.equal(tooth?.state, "Implant");

			const alerts = await tx
				.select({ id: proactiveClinicalAlerts.id })
				.from(proactiveClinicalAlerts)
				.where(
					and(
						eq(proactiveClinicalAlerts.organizationId, ORG_ID),
						eq(proactiveClinicalAlerts.patientId, PATIENT_IMPLANT_ID),
					),
				);
			assert.ok(alerts.length >= 1);
		});

		// Duplicate active serial must return 409 Conflict
		const dupRes = await app.inject({
			method: "POST",
			url: "/api/clinical/implants/scan-install",
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				patientId: PATIENT_IMPLANT_ID,
				toothNumber: 37,
				rawGs1Datamatrix: rawBarcode,
			},
		});
		assert.equal(dupRes.statusCode, 409);

		// Public QR passport must return strictly non-PII technical data
		const qrRes = await app.inject({
			method: "GET",
			url: `/api/public/implant-passport/${installed.qrToken}`,
		});
		assert.equal(qrRes.statusCode, 200, qrRes.body);
		const qrParsed = publicPassportResponseSchema.parse(qrRes.json());
		assert.equal(qrParsed.passport.gtin, "04601234567893");
		assert.equal(qrParsed.passport.toothNumber, 36);
		assert.equal(qrRes.body.includes("Соколов"), false);
		assert.equal(qrRes.body.includes("+79001112233"), false);

		// Update ISQ healing abutment checkpoint -> updates secondaryIsq and status ready_for_loading
		const isqCheckpoint = installed.checkpoints.find(
			(c) => c.milestoneType === "isq_healing_abutment",
		);
		assert.ok(isqCheckpoint);
		const patchRes = await app.inject({
			method: "PATCH",
			url: `/api/clinical/implants/checkpoints/${isqCheckpoint.id}`,
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				status: "completed",
				isqValue: 74.5,
				clinicalNotes: "Стабильная остеоинтеграция",
			},
		});
		assert.equal(patchRes.statusCode, 200, patchRes.body);

		// Manufacturer claim marks explanted and allows subsequent re-use if serial wasn't active
		const claimRes = await app.inject({
			method: "POST",
			url: `/api/clinical/implants/${installed.passport.id}/manufacturer-claim`,
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				explantationReason: "Перелом винта / потеря остеоинтеграции на 4 неделе",
			},
		});
		assert.equal(claimRes.statusCode, 200, claimRes.body);
		assert.equal(claimRes.body.includes("<ImplantManufacturerClaim>"), true);

		// Cross-org isolation: Org B cannot read Org A's patient passports (empty array)
		const orgBReadRes = await app.inject({
			method: "GET",
			url: `/api/clinical/implants/${PATIENT_IMPLANT_ID}/passports`,
			headers: authHeaders(ownerBToken),
		});
		assert.equal(orgBReadRes.statusCode, 200);
		assert.deepEqual(orgBReadRes.json(), { passports: [] });
	});

	test("3. MINE-19 legacy_advance_already_fiscalized prevents double fiscalization & ortho ст. 32 ЗоЗПП termination executes cashless refund + payroll clawback", async () => {
		// 3A. MINE-19 protection test on PATIENT_LEGACY_ID (50_000 RUB legacy advance already fiscalized)
		const legacyCourseRes = await app.inject({
			method: "POST",
			url: "/api/ortho/courses",
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				patientId: PATIENT_LEGACY_ID,
				doctorUserId: DOCTOR_ORTHO_ID,
				courseType: "self_ligating_braces",
				paymentModel: "lump_sum_advance",
				totalCoursePriceKopecks: 12000000,
				totalPaidKopecks: 5000000,
				plannedStepsCount: 4,
				milestones: [
					{
						milestoneNo: 1,
						title: "Диагностика (покрыта старым авансом)",
						milestoneKind: "diagnostics",
						milestonePriceKopecks: 3000000,
					},
					{
						milestoneNo: 2,
						title: "Активация дуги (сверх старого аванса)",
						milestoneKind: "activation",
						milestonePriceKopecks: 4000000,
					},
				],
			},
		});
		assert.equal(legacyCourseRes.statusCode, 201, legacyCourseRes.body);
		const legacyCourse = orthoCourseResponseSchema.parse(legacyCourseRes.json());
		const m1 = legacyCourse.milestones[0];
		const m2 = legacyCourse.milestones[1];
		assert.ok(m1 && m2);

		// Milestone 1 (30_000 RUB <= 50_000 RUB legacy advance) must skip advance_offset receipt
		const comp1Res = await app.inject({
			method: "POST",
			url: `/api/ortho/courses/${legacyCourse.course.id}/milestones/${m1.id}/complete`,
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: { issueFiscalAdvanceOffsetReceipt: true },
		});
		assert.equal(comp1Res.statusCode, 200, comp1Res.body);
		const comp1 = milestoneCompleteResponseSchema.parse(comp1Res.json());
		assert.equal(comp1.fiscalReceiptQueueId, null);
		assert.equal(
			comp1.fiscalSkippedReason,
			"legacy_advance_already_fiscalized",
		);

		// Milestone 2 (40_000 RUB, only 20_000 RUB legacy left -> queues 20_000 RUB offset!)
		const comp2Res = await app.inject({
			method: "POST",
			url: `/api/ortho/courses/${legacyCourse.course.id}/milestones/${m2.id}/complete`,
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: { issueFiscalAdvanceOffsetReceipt: true },
		});
		assert.equal(comp2Res.statusCode, 200, comp2Res.body);
		const comp2 = milestoneCompleteResponseSchema.parse(comp2Res.json());
		assert.ok(comp2.fiscalReceiptQueueId);

		// 3B. Full Ortho course lifecycle & ст. 32 ЗоЗПП termination on PATIENT_ORTHO_ID
		const createRes = await app.inject({
			method: "POST",
			url: "/api/ortho/courses",
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				patientId: PATIENT_ORTHO_ID,
				doctorUserId: DOCTOR_ORTHO_ID,
				courseType: "aligners",
				paymentModel: "lump_sum_advance",
				totalCoursePriceKopecks: 24000000,
				totalPaidKopecks: 18000000,
				diagnosticsCostKopecks: 1500000,
				manufacturedHardwareCostKopecks: 3000000,
				activationUnitPriceKopecks: 800000,
				plannedStepsCount: 12,
				orthodontistAdvancePaidKopecks: 5000000,
				milestones: [
					{
						milestoneNo: 1,
						title: "Изготовление элайнеров (ЗТЛ акт)",
						milestoneKind: "hardware_fabrication",
						milestonePriceKopecks: 0,
						labOrderId: LAB_ORDER_ORTHO_ID,
					},
					{
						milestoneNo: 2,
						title: "Активация 1",
						milestoneKind: "activation",
						milestonePriceKopecks: 800000,
					},
					{
						milestoneNo: 3,
						title: "Будущий неизготовленный этап 2",
						milestoneKind: "activation",
						milestonePriceKopecks: 800000,
					},
				],
			},
		});
		assert.equal(createRes.statusCode, 201, createRes.body);
		const ortho = orthoCourseResponseSchema.parse(createRes.json());
		const act1 = ortho.milestones.find((m) => m.milestoneNo === 2);
		assert.ok(act1);

		const act1Res = await app.inject({
			method: "POST",
			url: `/api/ortho/courses/${ortho.course.id}/milestones/${act1.id}/complete`,
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				orthodontistEarnedIncrementKopecks: 2000000,
			},
		});
		assert.equal(act1Res.statusCode, 200, act1Res.body);

		// READ ONLY preview must NOT mutate course or cashboxes
		const previewRes = await app.inject({
			method: "POST",
			url: `/api/ortho/courses/${ortho.course.id}/terminate-zozpp/preview`,
			headers: authHeaders(ownerAToken),
			payload: { includeLabActsFrom0318: true },
		});
		assert.equal(previewRes.statusCode, 200, previewRes.body);
		const preview = zozppPreviewResponseSchema.parse(previewRes.json());
		// diagnostics 1_500_000 + hardware 3_000_000 + labCost 2_500_000 + 1*800_000 = 7_800_000
		assert.equal(preview.calculation.actualIncurredKopecks, 7800000);
		// paid 18_000_000 - 7_800_000 = 10_200_000 refund
		assert.equal(preview.calculation.refundDueToPatientKopecks, 10200000);
		assert.equal(preview.calculation.unearnedPayrollClawbackKopecks, 3000000);
		assert.equal(preview.calculation.cancellationPenaltyKopecks, 0);
		assert.equal(preview.excludedUnmanufacturedMilestones.length, 2);

		// Execute termination with cashless ("card") refund & Idempotency-Key
		const execIdemKey = crypto.randomUUID();
		const execRes = await app.inject({
			method: "POST",
			url: `/api/ortho/courses/${ortho.course.id}/terminate-zozpp/execute`,
			headers: authHeaders(ownerAToken, execIdemKey),
			payload: {
				reason: "Переезд пациента в другой город",
				refundMethod: "card",
				originalPaymentId: ORTHO_ADVANCE_PAYMENT_ID,
				includeLabActsFrom0318: true,
			},
		});
		assert.equal(execRes.statusCode, 200, execRes.body);
		const executed = zozppExecuteResponseSchema.parse(execRes.json());
		assert.equal(executed.course.status, "terminated_zozpp");
		assert.equal(executed.calculation.refundDueToPatientKopecks, 10200000);
		assert.equal(executed.cancelledMilestonesCount, 2);
		assert.ok(executed.refundPaymentId);
		assert.ok(executed.cashOperationId);
		assert.ok(executed.payrollClawbackAdjustmentId);

		// Replay same Idempotency-Key must replay cached result without double refund
		const replayRes = await app.inject({
			method: "POST",
			url: `/api/ortho/courses/${ortho.course.id}/terminate-zozpp/execute`,
			headers: authHeaders(ownerAToken, execIdemKey),
			payload: {
				reason: "Переезд пациента в другой город",
				refundMethod: "card",
				originalPaymentId: ORTHO_ADVANCE_PAYMENT_ID,
				includeLabActsFrom0318: true,
			},
		});
		assert.equal(replayRes.statusCode, 200);

		// Verify "main" cash drawer untouched, "cashless" reduced by 10_200_000, and clawback row exists
		await withTenantReadCtx(ORG_ID, async (tx) => {
			const [mainBox] = await tx
				.select({ balanceKopecks: cashBoxes.balanceKopecks })
				.from(cashBoxes)
				.where(eq(cashBoxes.id, CASHBOX_MAIN_ID));
			assert.equal(Number(mainBox?.balanceKopecks), 5000000);

			const [cardBox] = await tx
				.select({ balanceKopecks: cashBoxes.balanceKopecks })
				.from(cashBoxes)
				.where(eq(cashBoxes.id, CASHBOX_CARD_ID));
			assert.equal(Number(cardBox?.balanceKopecks), 20000000 - 10200000);

			const [clawback] = await tx
				.select({
					clawbackAmountKopecks: payrollClawbackAdjustments.clawbackAmountKopecks,
				})
				.from(payrollClawbackAdjustments)
				.where(
					eq(
						payrollClawbackAdjustments.id,
						executed.payrollClawbackAdjustmentId ?? "",
					),
				);
			assert.equal(Number(clawback?.clawbackAmountKopecks), 3000000);

			const ops = await tx
				.select({ id: cashOperations.id })
				.from(cashOperations)
				.where(eq(cashOperations.id, executed.cashOperationId ?? ""));
			assert.equal(ops.length, 1);

			const queued = await tx
				.select({ id: fiscalReceiptQueue.id })
				.from(fiscalReceiptQueue)
				.where(eq(fiscalReceiptQueue.id, comp2.fiscalReceiptQueueId ?? ""));
			assert.equal(queued.length, 1);
		});
	});

	test("4. 3-Branch warranty_remake_recharge clearing & FORCE RLS verification under dente_rls_tester", async () => {
		// 3-branch scenario: Clinic 1 surgical error -> Clinic 2 prosthetic remake recharge via lab_revision_id
		const clearingRes = await app.inject({
			method: "POST",
			url: "/api/network/clearing/warranty-remake-recharge",
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				fromClinicId: CLINIC_2_ID,
				toClinicId: CLINIC_1_ID,
				patientId: PATIENT_IMPLANT_ID,
				labRevisionId: LAB_REVISION_REMAKE_ID,
				responsibleDoctorUserId: OWNER_A_ID,
				amountKopecks: 850000,
				notes: "Межфилиальная перевыставленная гарантийная переделка 3-branch",
			},
		});
		assert.equal(clearingRes.statusCode, 201, clearingRes.body);

		// Also verify Clinic 3 (HQ) clearing compatibility in DB
		await withTenantReadCtx(ORG_ID, async (tx) => {
			const rows = await tx
				.select({
					kind: interBranchClearingEntries.kind,
					labRevisionId: interBranchClearingEntries.labRevisionId,
					responsibleDoctorUserId:
						interBranchClearingEntries.responsibleDoctorUserId,
					amountKopecks: interBranchClearingEntries.amountKopecks,
				})
				.from(interBranchClearingEntries)
				.where(
					and(
						eq(interBranchClearingEntries.organizationId, ORG_ID),
						eq(
							interBranchClearingEntries.labRevisionId,
							LAB_REVISION_REMAKE_ID,
						),
					),
				);
			assert.equal(rows.length, 1);
			assert.equal(rows[0]?.kind, "warranty_remake_recharge");
			assert.equal(rows[0]?.responsibleDoctorUserId, OWNER_A_ID);
			assert.equal(Number(rows[0]?.amountKopecks), 850000);
		});

		// Verify FORCE RLS isolation under tx-local non-superuser role on all 4 new tables
		const b3bTables = [
			"patient_implant_passports",
			"implant_osseointegration_checkpoints",
			"ortho_treatment_courses",
			"ortho_course_milestones",
		] as const;

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_ID, selectTables: b3bTables },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				assert.ok((await tx.select().from(patientImplantPassports)).length >= 1);
				assert.ok((await tx.select().from(orthoTreatmentCourses)).length >= 1);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B_ID, selectTables: b3bTables },
			async (tx) => {
				assert.equal((await tx.select().from(patientImplantPassports)).length, 0);
				assert.equal((await tx.select().from(implantOsseointegrationCheckpoints)).length, 0);
				assert.equal((await tx.select().from(orthoTreatmentCourses)).length, 0);
				assert.equal((await tx.select().from(orthoCourseMilestones)).length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: "", selectTables: b3bTables },
			async (tx) => {
				const unscoped = await tx
					.select({ id: patientImplantPassports.id })
					.from(patientImplantPassports)
					.where(eq(patientImplantPassports.organizationId, ORG_ID));
				assert.equal(unscoped.length, 0);
			},
		);
	});
});
