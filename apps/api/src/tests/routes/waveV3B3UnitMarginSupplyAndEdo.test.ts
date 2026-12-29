import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	appointments,
	chairs,
	clinicSettingsV2,
	clinics,
	dentalLabPartners,
	doctorCommissions,
	inventoryItems,
	inventorySuppliers,
	inventoryTransactions,
	labOrderRevisions,
	labOrders,
	labSettlementActs,
	organizations,
	patientInvoices,
	patients,
	payments,
	procedureTechCardItems,
	procedureTechCards,
	purchaseOrderItems,
	purchaseOrders,
	serviceCatalogItems,
	supplierSkuMappings,
	treatmentItems,
	users,
	visits,
	visitUnitEconomics,
} from "../../db/schema.js";
import { registerSupplyEdoRoutes } from "../../routes/supplyEdo/index.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	recomputeVisitUnitEconomics,
	registerSupplyEdoTaskHandlers,
} from "../../services/supplyEdo/index.js";
import { TaskQueueService } from "../../services/tasks/TaskQueueService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const NS = "waveV3B3UnitMarginSupplyAndEdo";
const ORG_A_ID = fixtureUuid(NS, 1);
const ORG_B_ID = fixtureUuid(NS, 2);

const CLINIC_A_ID = fixtureUuid(NS, 10);
const CHAIR_A_ID = fixtureUuid(NS, 11);

const OWNER_A_ID = fixtureUuid(NS, 20);
const DOCTOR_A_ID = fixtureUuid(NS, 21);
const ADMIN_A_ID = fixtureUuid(NS, 22);
const REGISTRAR_A_ID = fixtureUuid(NS, 23);
const MARKETER_A_ID = fixtureUuid(NS, 24);
const CALLCENTER_A_ID = fixtureUuid(NS, 25);
const OWNER_B_ID = fixtureUuid(NS, 29);

const SESSION_OWNER_A_ID = fixtureUuid(NS, 30);
const SESSION_ADMIN_A_ID = fixtureUuid(NS, 31);
const SESSION_REGISTRAR_A_ID = fixtureUuid(NS, 32);
const SESSION_MARKETER_A_ID = fixtureUuid(NS, 33);
const SESSION_CALLCENTER_A_ID = fixtureUuid(NS, 34);
const SESSION_OWNER_B_ID = fixtureUuid(NS, 39);

const PATIENT_A_ID = fixtureUuid(NS, 40);
const SVC_IMPLANT_ID = fixtureUuid(NS, 50);
const SVC_ROP_TEST_ID = fixtureUuid(NS, 51);
const TECH_CARD_ROP_ID = fixtureUuid(NS, 52);

const ITEM_CARPULE_ID = fixtureUuid(NS, 60);
const ITEM_IMPLANT_ID = fixtureUuid(NS, 61);
const ITEM_ROP_GLOVES_ID = fixtureUuid(NS, 62);

const APPT_PROFIT_ID = fixtureUuid(NS, 70);
const VISIT_PROFIT_ID = fixtureUuid(NS, 71);
const INVOICE_PROFIT_ID = fixtureUuid(NS, 72);

const APPT_LOSS_ID = fixtureUuid(NS, 80);
const VISIT_LOSS_ID = fixtureUuid(NS, 81);
const INVOICE_LOSS_ID = fixtureUuid(NS, 82);

const APPT_UPCOMING_ID = fixtureUuid(NS, 85);

const LAB_PARTNER_ID = fixtureUuid(NS, 90);
const LAB_ACT_ID = fixtureUuid(NS, 91);
const LAB_ORDER_PROFIT_ID = fixtureUuid(NS, 92);
const LAB_ORDER_LOSS_ID = fixtureUuid(NS, 93);

function authHeaders(
	token: string,
	idempotencyKey?: string,
): Record<string, string> {
	return {
		authorization: `Bearer ${token}`,
		...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
	};
}

const unitEconomicsResponseSchema = z.object({
	ok: z.literal(true),
	data: z.object({
		summary: z.object({
			visitsCount: z.number().int(),
			netPaidKopecks: z.number().int(),
			materialsBomKopecks: z.number().int(),
			implantsLotKopecks: z.number().int(),
			labCostKopecks: z.number().int(),
			acquiringFeeKopecks: z.number().int(),
			estimatedTaxKopecks: z.number().int(),
			payrollCostKopecks: z.number().int(),
			netContributionKopecks: z.number().int(),
			lossVisitsCount: z.number().int(),
		}),
		visits: z.array(
			z.object({
				visitId: z.string().uuid(),
				grossBilledKopecks: z.number().int(),
				discountKopecks: z.number().int(),
				netPaidKopecks: z.number().int(),
				materialsBomKopecks: z.number().int(),
				implantsLotKopecks: z.number().int(),
				labCostKopecks: z.number().int(),
				acquiringFeeKopecks: z.number().int(),
				estimatedTaxKopecks: z.number().int(),
				payrollCostKopecks: z.number().int(),
				netContributionKopecks: z.number().int(),
				marginBps: z.number().int(),
				hasSoftNegativeMaterials: z.boolean(),
			}),
		),
	}),
});

const parseUpdResponseSchema = z.object({
	ok: z.literal(true),
	data: z.object({
		formatVersion: z.string(),
		updNumber: z.string(),
		updDate: z.string(),
		edoXmlSha256: z.string().length(64),
		supplier: z.object({
			matchedSupplierId: z.string().uuid().nullable(),
			name: z.string(),
			inn: z.string().nullable(),
			kpp: z.string().nullable(),
		}),
		totalWithVatKopecks: z.number().int(),
		lines: z.array(
			z.object({
				lineNumber: z.number().int(),
				supplierSku: z.string(),
				supplierItemName: z.string(),
				docQuantity: z.number(),
				lineTotalWithVatKopecks: z.number().int(),
				kizCodes: z.array(z.string()),
				match: z.object({
					strategy: z.enum(["exact_sku", "pg_trgm", "llm_zero_pii", "unmatched"]),
					inventoryItemId: z.string().uuid().nullable(),
					packMultiplier: z.number(),
					computedBaseUnits: z.number().int(),
					unitBaseCostKopecks: z.number().int(),
				}),
			}),
		),
	}),
});

const commitUpdResponseSchema = z.object({
	ok: z.literal(true),
	data: z.object({
		purchaseOrderId: z.string().uuid(),
		supplierId: z.string().uuid(),
		receivedLinesCount: z.number().int(),
		totalBaseUnitsAdded: z.number().int(),
		clearedOverdraftVisitsCount: z.number().int(),
		impactedVisitIds: z.array(z.string().uuid()),
	}),
});

const forecastResponseSchema = z.object({
	ok: z.literal(true),
	data: z.object({
		items: z.array(
			z.object({
				inventoryItemId: z.string().uuid(),
				upcomingBom14d: z.number(),
				reorderPointUnits: z.number().int(),
				deficitBaseUnits: z.number().int(),
				suggestedOrderPacks: z.number().int(),
				suggestedOrderBaseUnits: z.number().int(),
			}),
		),
	}),
});

const generatePoResponseSchema = z.object({
	ok: z.literal(true),
	data: z.object({
		createdOrders: z.array(
			z.object({
				id: z.string().uuid(),
				orderNumber: z.string(),
				status: z.string(),
				totalKopecks: z.number().int(),
				itemsCount: z.number().int(),
			}),
		),
	}),
});

const implantScanResponseSchema = z.object({
	ok: z.literal(true),
	data: z.object({
		inventoryItemId: z.string().uuid(),
		gtin: z.string().nullable(),
		serialNumber: z.string().nullable(),
		implantUnitCostKopecks: z.number().int(),
		unitEconomics: z
			.object({
				implantsLotKopecks: z.number().int(),
				netContributionKopecks: z.number().int(),
				marginBps: z.number().int(),
			})
			.nullable(),
	}),
});

describe("Wave V3-B3: Visit Unit Margin, Smart Supply & ЭДО/УПД (DDL 0319, PG18 6G)", () => {
	let app: FastifyInstance;
	let ownerAToken = "";
	let adminAToken = "";
	let registrarAToken = "";
	let marketerAToken = "";
	let callcenterAToken = "";
	let ownerBToken = "";
	let parsedUpdSha256 = "";
	let createdSupplierId = "";

	before(async () => {
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";

		app = await createIdempotentTenantTestApp();
		await registerSupplyEdoRoutes(app);
		await app.ready();
		registerSupplyEdoTaskHandlers();

		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);

		await withTenantWriteCtx(ORG_A_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_A_ID,
					name: "ООО Дента Юнит Тест",
					inn: "7701234567",
					clinicMode: "network_clinic",
				})
				.onConflictDoNothing();

			await tx
				.insert(clinics)
				.values({
					id: CLINIC_A_ID,
					organizationId: ORG_A_ID,
					name: "Филиал Арбат",
					timezone: "Europe/Moscow",
					legalInn: "7701234567",
				})
				.onConflictDoNothing();

			await tx
				.insert(chairs)
				.values({
					id: CHAIR_A_ID,
					organizationId: ORG_A_ID,
					clinicId: CLINIC_A_ID,
					name: "Кресло №1 Хирургия",
					isActive: true,
				})
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values([
					{
						id: OWNER_A_ID,
						organizationId: ORG_A_ID,
						fullName: "Владелец Тестовый",
						role: "owner",
						email: `owner_${ORG_A_ID.slice(0, 8)}@dente.test`,
						isActive: true,
					},
					{
						id: DOCTOR_A_ID,
						organizationId: ORG_A_ID,
						fullName: "Хирург Волков А.С.",
						role: "doctor",
						email: `doctor_${ORG_A_ID.slice(0, 8)}@dente.test`,
						isActive: true,
					},
					{
						id: ADMIN_A_ID,
						organizationId: ORG_A_ID,
						fullName: "Админ Офис",
						role: "administrator",
						email: `admin_${ORG_A_ID.slice(0, 8)}@dente.test`,
						isActive: true,
					},
					{
						id: REGISTRAR_A_ID,
						organizationId: ORG_A_ID,
						fullName: "Регистратор Стойка",
						role: "registrar",
						email: `reg_${ORG_A_ID.slice(0, 8)}@dente.test`,
						isActive: true,
					},
					{
						id: MARKETER_A_ID,
						organizationId: ORG_A_ID,
						fullName: "Маркетолог Лиды",
						role: "marketer",
						email: `mkt_${ORG_A_ID.slice(0, 8)}@dente.test`,
						isActive: true,
					},
					{
						id: CALLCENTER_A_ID,
						organizationId: ORG_A_ID,
						fullName: "Оператор Колл-центра",
						role: "network_callcenter",
						email: `cc_${ORG_A_ID.slice(0, 8)}@dente.test`,
						isActive: true,
					},
				])
				.onConflictDoNothing();

			await tx.insert(doctorCommissions).values({
				organizationId: ORG_A_ID,
				userId: DOCTOR_A_ID,
				doctorId: DOCTOR_A_ID,
				commissionPct: "30",
				commissionPercent: "30",
				isActive: true,
			});

			await tx.insert(patients).values({
				id: PATIENT_A_ID,
				organizationId: ORG_A_ID,
				fullName: "Соколов Дмитрий Олегович",
				birthDate: "1988-03-14",
				phone: "+79992223344",
				homeClinicId: CLINIC_A_ID,
				isTrainingSandbox: false,
			});

			await tx.insert(serviceCatalogItems).values([
				{
					id: SVC_IMPLANT_ID,
					organizationId: ORG_A_ID,
					code: "IMP-001",
					title: "Имплантация с установкой формирователя",
					category: "surgery",
					priceKopecks: 10_000_000n,
					basePriceKopecks: 10_000_000n,
					durationMinutes: 60,
				},
				{
					id: SVC_ROP_TEST_ID,
					organizationId: ORG_A_ID,
					code: "TER-002",
					title: "Лечение кариеса (прогноз ROP)",
					category: "therapy",
					priceKopecks: 500_000n,
					basePriceKopecks: 500_000n,
					durationMinutes: 60,
				},
			]);

			await tx.insert(inventoryItems).values([
				{
					id: ITEM_CARPULE_ID,
					organizationId: ORG_A_ID,
					name: "Артикаин 4% 1:100000 (карпулы)",
					category: "Анестетики",
					unit: "шт.",
					stockQuantity: "0",
					currentQty: "0",
					criticalThreshold: "5",
					unitCostKopecks: 0n,
					pricePerUnitKopecks: 0n,
					sku: "MAT-ART-CARP",
				},
				{
					id: ITEM_IMPLANT_ID,
					organizationId: ORG_A_ID,
					name: "Имплантат дентальный конический 4.0x10",
					category: "Имплантология",
					unit: "шт.",
					stockQuantity: "5",
					currentQty: "5",
					criticalThreshold: "2",
					unitCostKopecks: 1_200_000n,
					pricePerUnitKopecks: 1_200_000n,
					sku: "IMP-TS-4010",
					barcode: "04607001234567",
				},
				{
					id: ITEM_ROP_GLOVES_ID,
					organizationId: ORG_A_ID,
					name: "Перчатки нитриловые нестерильные",
					category: "СИЗ",
					unit: "шт.",
					stockQuantity: "2",
					currentQty: "2",
					criticalThreshold: "10",
					unitCostKopecks: 1500n,
					pricePerUnitKopecks: 1500n,
					sku: "SIZ-GLV-01",
				},
			]);

			await tx.insert(procedureTechCards).values({
				id: TECH_CARD_ROP_ID,
				organizationId: ORG_A_ID,
				serviceId: SVC_ROP_TEST_ID,
				serviceCode: "TER-002",
				title: "Лечение кариеса (прогноз ROP)",
				status: "active",
			});
			await tx.insert(procedureTechCardItems).values({
				techCardId: TECH_CARD_ROP_ID,
				inventoryItemId: ITEM_ROP_GLOVES_ID,
				quantity: "12",
				unit: "шт.",
			});

			const now = new Date();
			const profitStart = new Date(now.getTime() - 2 * 60 * 60 * 1000);
			const profitEnd = new Date(profitStart.getTime() + 60 * 60 * 1000);
			const lossStart = new Date(now.getTime() - 5 * 60 * 60 * 1000);
			const lossEnd = new Date(lossStart.getTime() + 60 * 60 * 1000);
			const upcomingStart = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);
			const upcomingEnd = new Date(upcomingStart.getTime() + 60 * 60 * 1000);

			await tx.insert(appointments).values([
				{
					id: APPT_PROFIT_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					doctorUserId: DOCTOR_A_ID,
					chairId: CHAIR_A_ID,
					startsAt: profitStart,
					endsAt: profitEnd,
					status: "completed",
					isTrainingSandbox: false,
				},
				{
					id: APPT_LOSS_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					doctorUserId: DOCTOR_A_ID,
					chairId: CHAIR_A_ID,
					startsAt: lossStart,
					endsAt: lossEnd,
					status: "completed",
					isTrainingSandbox: false,
				},
				{
					id: APPT_UPCOMING_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					doctorUserId: DOCTOR_A_ID,
					chairId: CHAIR_A_ID,
					startsAt: upcomingStart,
					endsAt: upcomingEnd,
					status: "confirmed",
					isTrainingSandbox: false,
				},
			]);

			await tx.insert(visits).values([
				{
					id: VISIT_PROFIT_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					appointmentId: APPT_PROFIT_ID,
					status: "signed",
					isTrainingSandbox: false,
				},
				{
					id: VISIT_LOSS_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					appointmentId: APPT_LOSS_ID,
					status: "signed",
					isTrainingSandbox: false,
				},
			]);

			await tx.insert(patientInvoices).values([
				{
					id: INVOICE_PROFIT_ID,
					organizationId: ORG_A_ID,
					clinicId: CLINIC_A_ID,
					patientId: PATIENT_A_ID,
					visitId: VISIT_PROFIT_ID,
					totalPriceKopecks: 9_000_000n,
					status: "paid",
				},
				{
					id: INVOICE_LOSS_ID,
					organizationId: ORG_A_ID,
					clinicId: CLINIC_A_ID,
					patientId: PATIENT_A_ID,
					visitId: VISIT_LOSS_ID,
					totalPriceKopecks: 100_000n,
					status: "paid",
				},
			]);

			await tx.insert(treatmentItems).values([
				{
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					visitId: VISIT_PROFIT_ID,
					invoiceId: INVOICE_PROFIT_ID,
					serviceId: SVC_IMPLANT_ID,
					title: "Имплантация с установкой формирователя",
					quantity: "1",
					priceKopecks: 10_000_000n,
					unitPriceKopecks: 10_000_000n,
					discountKopecks: 1_000_000n,
					status: "completed",
					plannedDoctorUserId: DOCTOR_A_ID,
					plannedChairId: CHAIR_A_ID,
				},
				{
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					visitId: VISIT_LOSS_ID,
					invoiceId: INVOICE_LOSS_ID,
					serviceId: SVC_ROP_TEST_ID,
					title: "Убыточная переделка по смете",
					quantity: "1",
					priceKopecks: 100_000n,
					unitPriceKopecks: 100_000n,
					discountKopecks: 0n,
					status: "completed",
					plannedDoctorUserId: DOCTOR_A_ID,
					plannedChairId: CHAIR_A_ID,
				},
				{
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					visitId: null,
					serviceId: SVC_ROP_TEST_ID,
					title: "Запланированное лечение кариеса",
					quantity: "1",
					priceKopecks: 500_000n,
					unitPriceKopecks: 500_000n,
					discountKopecks: 0n,
					status: "approved",
					plannedDoctorUserId: DOCTOR_A_ID,
				},
			]);

			await tx.insert(payments).values([
				{
					organizationId: ORG_A_ID,
					clinicId: CLINIC_A_ID,
					patientId: PATIENT_A_ID,
					visitId: VISIT_PROFIT_ID,
					invoiceId: INVOICE_PROFIT_ID,
					amountKopecks: 6_000_000n,
					method: "card",
					status: "paid",
					paidAt: now,
				},
				{
					organizationId: ORG_A_ID,
					clinicId: CLINIC_A_ID,
					patientId: PATIENT_A_ID,
					visitId: VISIT_PROFIT_ID,
					invoiceId: INVOICE_PROFIT_ID,
					amountKopecks: 3_000_000n,
					method: "online",
					status: "paid",
					paidAt: now,
				},
				{
					organizationId: ORG_A_ID,
					clinicId: CLINIC_A_ID,
					patientId: PATIENT_A_ID,
					visitId: VISIT_LOSS_ID,
					invoiceId: INVOICE_LOSS_ID,
					amountKopecks: 100_000n,
					method: "cash",
					status: "paid",
					paidAt: now,
				},
			]);

			// Списание расходника в Soft Negative Stock (0 руб, isOverdraft=true)
			await tx.insert(inventoryTransactions).values({
				organizationId: ORG_A_ID,
				itemId: ITEM_CARPULE_ID,
				inventoryItemId: ITEM_CARPULE_ID,
				visitId: VISIT_PROFIT_ID,
				transactionType: "emergency_overdraft",
				qty: "-2",
				quantityChanged: "-2",
				unitCostKopecks: 0n,
				isOverdraft: true,
				notes: "Мягкое списание анестетика до прихода УПД",
			});

			// ЗТЛ наряд + ревизия в approved акте сверки (0318)
			await tx.insert(dentalLabPartners).values({
				id: LAB_PARTNER_ID,
				organizationId: ORG_A_ID,
				name: "Цифровая ЗТЛ Протез",
			});
			await tx.insert(labSettlementActs).values({
				id: LAB_ACT_ID,
				organizationId: ORG_A_ID,
				labPartnerId: LAB_PARTNER_ID,
				actNumber: "ACT-V3B3-01",
				periodYm: "2026-12",
				postingPeriodYm: "2026-12",
				status: "approved",
				grossCostKopecks: 1_700_000n,
				netPayableKopecks: 1_700_000n,
			});
			await tx.insert(labOrders).values([
				{
					id: LAB_ORDER_PROFIT_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					doctorId: DOCTOR_A_ID,
					labPartnerId: LAB_PARTNER_ID,
					linkedAppointmentId: APPT_PROFIT_ID,
					settledActId: LAB_ACT_ID,
					orderNumber: "LAB-V3B3-01",
					secureToken: `tok-${LAB_ORDER_PROFIT_ID}`,
					material: "Циркониевая коронка на имплантате",
					toothFdi: "36",
					labCostKopecks: 1_500_000n,
					status: "completed",
				},
				{
					id: LAB_ORDER_LOSS_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					doctorId: DOCTOR_A_ID,
					labPartnerId: LAB_PARTNER_ID,
					linkedAppointmentId: APPT_LOSS_ID,
					orderNumber: "LAB-V3B3-02",
					secureToken: `tok-${LAB_ORDER_LOSS_ID}`,
					material: "Абатмент индивидуальный",
					toothFdi: "36",
					labCostKopecks: 250_000n,
					status: "completed",
				},
			]);
			await tx.insert(labOrderRevisions).values({
				organizationId: ORG_A_ID,
				labOrderId: LAB_ORDER_PROFIT_ID,
				settledActId: LAB_ACT_ID,
				revisionNumber: 1,
				stage: "try_in",
				faultParty: "clinic_doctor",
				deltaCostKopecks: 200_000n,
			});
		});

		await withTenantWriteCtx(ORG_B_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_B_ID,
					name: "ООО Чужая Клиника Б",
					inn: "7709998887",
					clinicMode: "small_clinic",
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
		});

		const issuedOwnerA = await withTenantWriteCtx(ORG_A_ID, (tx) =>
			issueStaffSession({
				tx,
				sessionId: SESSION_OWNER_A_ID,
				organizationId: ORG_A_ID,
				user: {
					id: OWNER_A_ID,
					role: "owner",
					fullName: "Владелец Тестовый",
				},
			}),
		);
		ownerAToken = issuedOwnerA.staffToken;

		const issuedAdminA = await withTenantWriteCtx(ORG_A_ID, (tx) =>
			issueStaffSession({
				tx,
				sessionId: SESSION_ADMIN_A_ID,
				organizationId: ORG_A_ID,
				user: {
					id: ADMIN_A_ID,
					role: "administrator",
					fullName: "Админ Офис",
				},
			}),
		);
		adminAToken = issuedAdminA.staffToken;

		const issuedRegA = await withTenantWriteCtx(ORG_A_ID, (tx) =>
			issueStaffSession({
				tx,
				sessionId: SESSION_REGISTRAR_A_ID,
				organizationId: ORG_A_ID,
				user: {
					id: REGISTRAR_A_ID,
					role: "registrar",
					fullName: "Регистратор Стойка",
				},
			}),
		);
		registrarAToken = issuedRegA.staffToken;

		const issuedMktA = await withTenantWriteCtx(ORG_A_ID, (tx) =>
			issueStaffSession({
				tx,
				sessionId: SESSION_MARKETER_A_ID,
				organizationId: ORG_A_ID,
				user: {
					id: MARKETER_A_ID,
					role: "marketer",
					fullName: "Маркетолог Лиды",
				},
			}),
		);
		marketerAToken = issuedMktA.staffToken;

		const issuedCcA = await withTenantWriteCtx(ORG_A_ID, (tx) =>
			issueStaffSession({
				tx,
				sessionId: SESSION_CALLCENTER_A_ID,
				organizationId: ORG_A_ID,
				user: {
					id: CALLCENTER_A_ID,
					role: "network_callcenter",
					fullName: "Оператор Колл-центра",
				},
			}),
		);
		callcenterAToken = issuedCcA.staffToken;

		const issuedOwnerB = await withTenantWriteCtx(ORG_B_ID, (tx) =>
			issueStaffSession({
				tx,
				sessionId: SESSION_OWNER_B_ID,
				organizationId: ORG_B_ID,
				user: {
					id: OWNER_B_ID,
					role: "owner",
					fullName: "Владелец Б",
				},
			}),
		);
		ownerBToken = issuedOwnerB.staffToken;
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
	});

	test("1. Exact kopeck identity NetContributionKop & margin_bps + 1-sec implant scan + TaskQueue + negative loss visit", async () => {
		// 1-сек сканирование UDI/DataMatrix имплантата привязывает партию к визиту и пересчитывает маржу
		const scanRes = await app.inject({
			method: "POST",
			url: "/api/supply/implants/scan-margin",
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				visitId: VISIT_PROFIT_ID,
				patientId: PATIENT_A_ID,
				toothNumberFdi: 36,
				rawDataMatrix: "010460700123456721SN998877\u001d17281231\u001d10LOT42",
				costKopecks: 1_200_000,
			},
		});
		assert.equal(scanRes.statusCode, 200);
		const parsedScan = implantScanResponseSchema.parse(scanRes.json()).data;
		assert.equal(parsedScan.gtin, "04607001234567");
		assert.equal(parsedScan.serialNumber, "SN998877");
		assert.equal(parsedScan.unitEconomics?.implantsLotKopecks, 1_200_000);

		// Пересчитываем убыточный визит через TaskQueueService (recompute_visit_unit_margin)
		await TaskQueueService.enqueue({
			organizationId: ORG_A_ID,
			queueName: "analytics",
			taskName: "recompute_visit_unit_margin",
			payload: { visitId: VISIT_LOSS_ID, reason: "test_loss_visit" },
			idempotencyKey: `test-loss:${VISIT_LOSS_ID}`,
		});
		const processed = await TaskQueueService.processNext(
			"analytics",
			undefined,
			{ organizationId: ORG_A_ID },
		);
		assert.equal(processed.processed, true);

		// Досчитываем срез и проверяем тождество до копейки
		const econRes = await app.inject({
			method: "GET",
			url: "/api/analytics/unit-economics?groupBy=doctor",
			headers: authHeaders(ownerAToken),
		});
		assert.equal(econRes.statusCode, 200);
		const econ = unitEconomicsResponseSchema.parse(econRes.json()).data;
		const profitVisit = econ.visits.find((v) => v.visitId === VISIT_PROFIT_ID);
		const lossVisit = econ.visits.find((v) => v.visitId === VISIT_LOSS_ID);
		assert.ok(profitVisit, "Profit visit unit economics must exist");
		assert.ok(lossVisit, "Loss visit unit economics must exist");

		// Точная проверка: эквайринг 1.5% от 60_000₽ (90_000 коп) + 0.4% от 30_000₽ (12_000 коп) = 102_000 коп
		assert.equal(profitVisit.acquiringFeeKopecks, 102_000);
		// СНО УСН Доходы 6% от 9_000_000 коп = 540_000 коп
		assert.equal(profitVisit.estimatedTaxKopecks, 540_000);
		assert.equal(profitVisit.labCostKopecks, 1_700_000);
		assert.equal(profitVisit.implantsLotKopecks, 1_200_000);
		assert.equal(profitVisit.materialsBomKopecks, 0);
		assert.equal(profitVisit.hasSoftNegativeMaterials, true);
		// ЗП врача: 30% (3000 б.п.) от (9_000_000 - 1_200_000 - 1_700_000 = 6_100_000) = 1_830_000 коп (не 18_300!)
		assert.equal(profitVisit.payrollCostKopecks, 1_830_000);

		const expectedProfitNet =
			profitVisit.netPaidKopecks -
			profitVisit.materialsBomKopecks -
			profitVisit.implantsLotKopecks -
			profitVisit.labCostKopecks -
			profitVisit.acquiringFeeKopecks -
			profitVisit.estimatedTaxKopecks -
			profitVisit.payrollCostKopecks;
		assert.equal(profitVisit.netContributionKopecks, expectedProfitNet);
		assert.equal(
			profitVisit.marginBps,
			Math.round((expectedProfitNet * 10000) / profitVisit.netPaidKopecks),
		);

		// Убыточный визит сохраняет отрицательную маржу без обнуления
		assert.ok(
			lossVisit.netContributionKopecks < 0,
			`Expected negative netContributionKopecks, got ${lossVisit.netContributionKopecks}`,
		);
		assert.ok(
			lossVisit.marginBps < 0,
			`Expected negative marginBps, got ${lossVisit.marginBps}`,
		);
	});

	test("2. Streaming SAX УПД 5.03 (packMultiplier=50, КИЗ), XXE guard, atomic commit + Soft Negative Stock backfill + Idempotency + FORCE RLS", async () => {
		// XXE должен отклоняться с 400
		const xxeRes = await app.inject({
			method: "POST",
			url: "/api/supply/edo/upd/parse",
			headers: authHeaders(ownerAToken),
			payload: {
				xmlContent: `<?xml version="1.0" encoding="utf-8"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><Файл ВерсФорм="5.03"><Документ><ТаблСчФакт><СведТов НаимТов="&xxe;" КолТов="1" ЦенаТов="100.00"/></ТаблСчФакт></Документ></Файл>`,
				useLlmFallback: false,
			},
		});
		assert.equal(xxeRes.statusCode, 400);

		// Реальный поставщик с SKU-маппингом (1 упаковка = 50 карпул)
		const createSupplierRes = await app.inject({
			method: "POST",
			url: "/api/supply/suppliers",
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				name: "ООО Дентал Поставка",
				inn: "7707083893",
				kpp: "770701001",
				edoOperator: "diadoc",
				leadTimeDays: 5,
			},
		});
		assert.equal(createSupplierRes.statusCode, 201);
		createdSupplierId = z
			.object({ ok: z.literal(true), data: z.object({ id: z.string().uuid() }) })
			.parse(createSupplierRes.json()).data.id;

		const mapRes = await app.inject({
			method: "PUT",
			url: "/api/supply/sku-mappings",
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				supplierId: createdSupplierId,
				supplierSku: "ART-50-BOX",
				supplierItemName: "Артикаин 4% карпулы №50",
				inventoryItemId: ITEM_CARPULE_ID,
				packMultiplier: 50,
			},
		});
		assert.equal(mapRes.statusCode, 200);

		const updXml = [
			'<?xml version="1.0" encoding="utf-8"?>',
			'<Файл ВерсФорм="5.03" ИдФайл="ON_NSFDOPPR_20261205_001">',
			'  <Документ НомерДок="УПД-503-99" ДатаДок="05.12.2026">',
			'    <СвСчФ НомерСчФ="УПД-503-99" ДатаСчФ="05.12.2026">',
			"      <СвПрод><ИдСв>",
			'        <СвЮЛ НаимОрг="ООО Дентал Поставка" ИННЮЛ="7707083893" КПП="770701001" />',
			"      </ИдСв></СвПрод>",
			"    </СвСчФ>",
			"    <ТаблСчФакт>",
			'      <СведТов НомСтр="1" НаимТов="Артикаин 4% карпулы №50" ОКЕИ_Тов="778" НаимЕдИзм="упак" КолТов="2" ЦенаТов="5000.00" НалСт="10%" СтТовУчНал="10000.00">',
			'        <ДопСведТов КодТов="ART-50-BOX" GTIN="04607009999999" НомерПарт="LOT-ART-26" СрокГодн="31.12.2028" />',
			"        <НомСредИдентТов><КИЗ>010460700999999921KIZ0001</КИЗ></НомСредИдентТов>",
			"        <СумНал><СумНал>909.09</СумНал></СумНал>",
			"      </СведТов>",
			'      <ВсегоОпл СтТовУчНалВсего="10000.00"><СумНалВсего><СумНал>909.09</СумНал></СумНалВсего></ВсегоОпл>',
			"    </ТаблСчФакт>",
			"  </Документ>",
			"</Файл>",
		].join("\n");

		const parseRes = await app.inject({
			method: "POST",
			url: "/api/supply/edo/upd/parse",
			headers: authHeaders(ownerAToken),
			payload: { xmlContent: updXml, useLlmFallback: false },
		});
		assert.equal(parseRes.statusCode, 200);
		const parsedUpd = parseUpdResponseSchema.parse(parseRes.json()).data;
		parsedUpdSha256 = parsedUpd.edoXmlSha256;

		assert.equal(parsedUpd.updNumber, "УПД-503-99");
		assert.equal(parsedUpd.updDate, "2026-12-05");
		assert.equal(parsedUpd.supplier.matchedSupplierId, createdSupplierId);
		assert.equal(parsedUpd.totalWithVatKopecks, 1_000_000);
		assert.equal(parsedUpd.lines.length, 1);
		assert.equal(parsedUpd.lines[0]?.match.strategy, "exact_sku");
		assert.equal(parsedUpd.lines[0]?.match.packMultiplier, 50);
		assert.equal(parsedUpd.lines[0]?.match.computedBaseUnits, 100);
		assert.equal(parsedUpd.lines[0]?.match.unitBaseCostKopecks, 10_000);
		assert.deepEqual(parsedUpd.lines[0]?.kizCodes, [
			"010460700999999921KIZ0001",
		]);

		const commitIdempKey = crypto.randomUUID();
		const commitPayload = {
			supplierId: createdSupplierId,
			clinicId: CLINIC_A_ID,
			edoUpdNumber: parsedUpd.updNumber,
			edoUpdDate: parsedUpd.updDate,
			edoXmlSha256: parsedUpdSha256,
			lines: [
				{
					lineNumber: 1,
					supplierSku: "ART-50-BOX",
					supplierItemName: "Артикаин 4% карпулы №50",
					inventoryItemId: ITEM_CARPULE_ID,
					packMultiplier: 50,
					docQuantity: 2,
					lineTotalWithVatKopecks: 1_000_000,
					batchNumber: "LOT-ART-26",
					expiryDate: "2028-12-31",
					gtin: "04607009999999",
					kizCodes: ["010460700999999921KIZ0001"],
				},
			],
		};

		const commitRes = await app.inject({
			method: "POST",
			url: "/api/supply/edo/upd/commit",
			headers: authHeaders(ownerAToken, commitIdempKey),
			payload: commitPayload,
		});
		assert.equal(commitRes.statusCode, 200);
		const committed = commitUpdResponseSchema.parse(commitRes.json()).data;
		assert.equal(committed.totalBaseUnitsAdded, 100);
		assert.ok(committed.impactedVisitIds.includes(VISIT_PROFIT_ID));

		// Повторный запрос с тем же Idempotency-Key -> replay без повторного оприходования
		const replayRes = await app.inject({
			method: "POST",
			url: "/api/supply/edo/upd/commit",
			headers: authHeaders(ownerAToken, commitIdempKey),
			payload: commitPayload,
		});
		assert.equal(replayRes.statusCode, 200);
		assert.equal(replayRes.headers["x-idempotency-replayed"], "true");

		// Повторный SHA-256 с новым Idempotency-Key -> 409 DuplicateEdoUpd
		const dupShaRes = await app.inject({
			method: "POST",
			url: "/api/supply/edo/upd/commit",
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: commitPayload,
		});
		assert.equal(dupShaRes.statusCode, 409);

		// После закрытия Soft Negative Stock маржа визита автоматически пересчиталась (2 * 10_000 = 20_000 коп)
		const econAfterRes = await app.inject({
			method: "GET",
			url: "/api/analytics/unit-economics",
			headers: authHeaders(ownerAToken),
		});
		assert.equal(econAfterRes.statusCode, 200);
		const econAfter = unitEconomicsResponseSchema.parse(econAfterRes.json()).data;
		const updatedProfit = econAfter.visits.find(
			(v) => v.visitId === VISIT_PROFIT_ID,
		);
		assert.ok(updatedProfit);
		assert.equal(updatedProfit.materialsBomKopecks, 20_000);
		assert.equal(updatedProfit.hasSoftNegativeMaterials, false);
		// ЗП врача после дозаписи 20_000 коп расходников: 30% от (9_000_000 - 20_000 - 1_200_000 - 1_700_000 = 6_080_000) = 1_824_000 коп
		assert.equal(updatedProfit.payrollCostKopecks, 1_824_000);
		assert.equal(
			updatedProfit.netContributionKopecks,
			updatedProfit.netPaidKopecks -
				updatedProfit.materialsBomKopecks -
				updatedProfit.implantsLotKopecks -
				updatedProfit.labCostKopecks -
				updatedProfit.acquiringFeeKopecks -
				updatedProfit.estimatedTaxKopecks -
				updatedProfit.payrollCostKopecks,
		);

		// FORCE RLS под tx-local непривилегированной ролью: ORG_A видит свои строки, ORG_B и unscoped видят 0 строк
		const rlsTables = [
			"inventory_suppliers",
			"supplier_sku_mappings",
			"purchase_orders",
			"purchase_order_items",
			"visit_unit_economics",
		] as const;

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A_ID, selectTables: rlsTables, insertTables: ["inventory_suppliers"] },
			async (tx) => {
				const roleRes = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(roleRes.rows[0], { rolsuper: false, rolbypassrls: false });
				const grantRes = await tx.execute<{ can_select: boolean; can_insert: boolean }>(
					sql`SELECT has_table_privilege(current_user, 'public.inventory_suppliers', 'SELECT') AS can_select, has_table_privilege(current_user, 'public.inventory_suppliers', 'INSERT') AS can_insert`,
				);
				assert.deepEqual(grantRes.rows[0], { can_select: true, can_insert: true });
				assert.ok((await tx.select().from(inventorySuppliers)).length >= 1);
				assert.ok((await tx.select().from(visitUnitEconomics)).length >= 1);
			},
		);

		await assert.rejects(
			() =>
				withTxLocalRlsTesterRole(
					{
						tenantId: ORG_B_ID,
						selectTables: ["inventory_suppliers"],
						insertTables: ["inventory_suppliers"],
					},
					async (tx) => {
						await tx.insert(inventorySuppliers).values({
							organizationId: ORG_A_ID,
							name: "Cross-tenant Evil Supplier",
						});
					},
				),
			(err: unknown) => {
				const cause =
					err !== null && typeof err === "object" ? Reflect.get(err, "cause") : undefined;
				const code =
					(err !== null && typeof err === "object" ? Reflect.get(err, "code") : undefined) ??
					(cause !== null && typeof cause === "object" ? Reflect.get(cause, "code") : undefined);
				const msg = `${err instanceof Error ? err.message : ""} ${
					cause instanceof Error ? cause.message : ""
				}`;
				return code === "42501" && /row-level security|политику защиты на уровне строк/i.test(msg);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B_ID, selectTables: rlsTables },
			async (tx) => {
				assert.equal((await tx.select().from(inventorySuppliers)).length, 0);
				assert.equal((await tx.select().from(supplierSkuMappings)).length, 0);
				assert.equal((await tx.select().from(purchaseOrders)).length, 0);
				assert.equal((await tx.select().from(purchaseOrderItems)).length, 0);
				assert.equal((await tx.select().from(visitUnitEconomics)).length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: "", selectTables: ["visit_unit_economics"] },
			async (tx) => {
				const unscoped = await tx
					.select({ visitId: visitUnitEconomics.visitId })
					.from(visitUnitEconomics)
					.where(eq(visitUnitEconomics.organizationId, ORG_A_ID));
				assert.equal(unscoped.length, 0);
			},
		);
	});

	test("3. Demand-Driven ROP forecast & suggested purchase_orders generation", async () => {
		const forecastRes = await app.inject({
			method: "GET",
			url: "/api/supply/procurement/forecast?onlyDeficit=true",
			headers: authHeaders(ownerAToken),
		});
		assert.equal(forecastRes.statusCode, 200);
		const forecast = forecastResponseSchema.parse(forecastRes.json()).data;
		const glovesForecast = forecast.items.find(
			(i) => i.inventoryItemId === ITEM_ROP_GLOVES_ID,
		);
		assert.ok(glovesForecast, "Gloves deficit must appear in ROP forecast");
		// Upcoming confirmed appointment BOM = 12 + safety threshold = 10 -> ROP >= 22, stock = 2 -> deficit >= 20
		assert.equal(glovesForecast.upcomingBom14d, 12);
		assert.ok(glovesForecast.reorderPointUnits >= 22);
		assert.ok(glovesForecast.deficitBaseUnits >= 20);

		const genPoRes = await app.inject({
			method: "POST",
			url: "/api/supply/purchase-orders/generate-suggested",
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				clinicId: CLINIC_A_ID,
				itemIds: [ITEM_ROP_GLOVES_ID],
			},
		});
		assert.equal(genPoRes.statusCode, 200);
		const generated = generatePoResponseSchema.parse(genPoRes.json()).data;
		assert.equal(generated.createdOrders.length, 1);
		assert.equal(generated.createdOrders[0]?.status, "suggested");
		assert.equal(generated.createdOrders[0]?.itemsCount, 1);

		const listPoRes = await app.inject({
			method: "GET",
			url: "/api/supply/purchase-orders?status=suggested",
			headers: authHeaders(ownerAToken),
		});
		assert.equal(listPoRes.statusCode, 200);
		const listed = z
			.object({
				ok: z.literal(true),
				data: z.array(
					z.object({
						id: z.string().uuid(),
						status: z.literal("suggested"),
						items: z.array(z.object({ inventoryItemId: z.string().uuid() })),
					}),
				),
			})
			.parse(listPoRes.json());
		assert.ok(
			listed.data.some((po) =>
				po.items.some((it) => it.inventoryItemId === ITEM_ROP_GLOVES_ID),
			),
		);
	});

	test("4. Strict RBAC 403 on /api/analytics/unit-economics for administrator/registrar/marketer/callcenter & cross-tenant isolation", async () => {
		for (const deniedToken of [
			adminAToken,
			registrarAToken,
			marketerAToken,
			callcenterAToken,
		]) {
			const res = await app.inject({
				method: "GET",
				url: "/api/analytics/unit-economics",
				headers: authHeaders(deniedToken),
			});
			assert.equal(
				res.statusCode,
				403,
				`Expected 403 Forbidden for restricted role, got ${res.statusCode}`,
			);
		}

		// Другой тенант ORG_B не видит ни одной строки маржинальности ORG_A
		const crossRes = await app.inject({
			method: "GET",
			url: "/api/analytics/unit-economics",
			headers: authHeaders(ownerBToken),
		});
		assert.equal(crossRes.statusCode, 200);
		const crossEcon = unitEconomicsResponseSchema.parse(crossRes.json()).data;
		assert.equal(crossEcon.summary.visitsCount, 0);
		assert.equal(crossEcon.visits.length, 0);
	});

	test("5. Doctor payroll basis-point regression: 30% of 100 000 ₽ = 30 000 ₽ (item & itemless branches) and fractional 32.5% commission respected", async () => {
		const docFracId = fixtureUuid(NS, 26);
		const apptItem30Id = fixtureUuid(NS, 101);
		const visitItem30Id = fixtureUuid(NS, 102);
		const apptItemless30Id = fixtureUuid(NS, 103);
		const visitItemless30Id = fixtureUuid(NS, 104);
		const apptFracId = fixtureUuid(NS, 105);
		const visitFracId = fixtureUuid(NS, 106);

		await withTenantWriteCtx(ORG_A_ID, async (tx) => {
			await tx.insert(users).values({
				id: docFracId,
				organizationId: ORG_A_ID,
				fullName: "Ортопед Дробный Тест",
				role: "doctor",
				email: `docfrac_${ORG_A_ID.slice(0, 8)}@dente.test`,
				isActive: true,
			});
			await tx.insert(doctorCommissions).values({
				organizationId: ORG_A_ID,
				userId: docFracId,
				doctorId: docFracId,
				commissionPct: "32.5",
				commissionPercent: "32.5",
				isActive: true,
			});

			const nowMs = Date.now();
			const start1 = new Date(nowMs - 10 * 60 * 60 * 1000);
			const end1 = new Date(start1.getTime() + 60 * 60 * 1000);
			const start2 = new Date(nowMs - 12 * 60 * 60 * 1000);
			const end2 = new Date(start2.getTime() + 60 * 60 * 1000);
			const start3 = new Date(nowMs - 14 * 60 * 60 * 1000);
			const end3 = new Date(start3.getTime() + 60 * 60 * 1000);
			await tx.insert(appointments).values([
				{
					id: apptItem30Id,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					doctorUserId: DOCTOR_A_ID,
					chairId: CHAIR_A_ID,
					startsAt: start1,
					endsAt: end1,
					status: "completed",
					isTrainingSandbox: false,
				},
				{
					id: apptItemless30Id,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					doctorUserId: DOCTOR_A_ID,
					chairId: CHAIR_A_ID,
					startsAt: start2,
					endsAt: end2,
					status: "completed",
					isTrainingSandbox: false,
				},
				{
					id: apptFracId,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					doctorUserId: docFracId,
					chairId: CHAIR_A_ID,
					startsAt: start3,
					endsAt: end3,
					status: "completed",
					isTrainingSandbox: false,
				},
			]);

			await tx.insert(visits).values([
				{
					id: visitItem30Id,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					appointmentId: apptItem30Id,
					status: "signed",
					isTrainingSandbox: false,
				},
				{
					id: visitItemless30Id,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					appointmentId: apptItemless30Id,
					status: "signed",
					isTrainingSandbox: false,
				},
				{
					id: visitFracId,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					appointmentId: apptFracId,
					status: "signed",
					isTrainingSandbox: false,
				},
			]);

			await tx.insert(treatmentItems).values([
				{
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					visitId: visitItem30Id,
					title: "Восстановление культи",
					quantity: "1",
					priceKopecks: 10_000_000n,
					unitPriceKopecks: 10_000_000n,
					discountKopecks: 0n,
					status: "completed",
					plannedDoctorUserId: DOCTOR_A_ID,
					plannedChairId: CHAIR_A_ID,
				},
				{
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					visitId: visitFracId,
					title: "Коронка циркониевая",
					quantity: "1",
					priceKopecks: 10_000_000n,
					unitPriceKopecks: 10_000_000n,
					discountKopecks: 0n,
					status: "completed",
					plannedDoctorUserId: docFracId,
					plannedChairId: CHAIR_A_ID,
				},
			]);

			await tx.insert(payments).values([
				{
					organizationId: ORG_A_ID,
					clinicId: CLINIC_A_ID,
					patientId: PATIENT_A_ID,
					visitId: visitItem30Id,
					amountKopecks: 10_000_000n,
					method: "cash",
					status: "paid",
					paidAt: start1,
				},
				{
					organizationId: ORG_A_ID,
					clinicId: CLINIC_A_ID,
					patientId: PATIENT_A_ID,
					visitId: visitItemless30Id,
					amountKopecks: 10_000_000n,
					method: "cash",
					status: "paid",
					paidAt: start2,
				},
				{
					organizationId: ORG_A_ID,
					clinicId: CLINIC_A_ID,
					patientId: PATIENT_A_ID,
					visitId: visitFracId,
					amountKopecks: 10_000_000n,
					method: "cash",
					status: "paid",
					paidAt: start3,
				},
			]);

			const item30 = await recomputeVisitUnitEconomics(tx, ORG_A_ID, visitItem30Id);
			assert.ok(item30);
			assert.equal(item30.payrollCostKopecks, 3_000_000);

			const itemless30 = await recomputeVisitUnitEconomics(tx, ORG_A_ID, visitItemless30Id);
			assert.ok(itemless30);
			assert.equal(itemless30.payrollCostKopecks, 3_000_000);

			const fracRes = await recomputeVisitUnitEconomics(tx, ORG_A_ID, visitFracId);
			assert.ok(fracRes);
			assert.equal(fracRes.payrollCostKopecks, 3_250_000);
		});
	});

	test("6. Unconfigured doctor commission MUST NOT fabricate 30% in visit unit economics (defaults to 0 until configured)", async () => {
		const docUnconfId = fixtureUuid(NS, 110);
		const apptUnconfId = fixtureUuid(NS, 111);
		const visitUnconfId = fixtureUuid(NS, 112);

		await withTenantWriteCtx(ORG_A_ID, async (tx) => {
			await tx
				.delete(clinicSettingsV2)
				.where(
					and(
						eq(clinicSettingsV2.organizationId, ORG_A_ID),
						eq(clinicSettingsV2.settingKey, "finance.payroll.default_doctor_commission_percent"),
					),
				);
			await tx.insert(users).values({
				id: docUnconfId,
				organizationId: ORG_A_ID,
				fullName: "Врач Без Ставки Тест",
				role: "doctor",
				email: `docunconf_${ORG_A_ID.slice(0, 8)}@dente.test`,
				isActive: true,
			});

			const start = new Date(Date.now() - 16 * 60 * 60 * 1000);
			const end = new Date(start.getTime() + 60 * 60 * 1000);
			await tx.insert(appointments).values({
				id: apptUnconfId,
				organizationId: ORG_A_ID,
				patientId: PATIENT_A_ID,
				doctorUserId: docUnconfId,
				chairId: CHAIR_A_ID,
				startsAt: start,
				endsAt: end,
				status: "completed",
				isTrainingSandbox: false,
			});
			await tx.insert(visits).values({
				id: visitUnconfId,
				organizationId: ORG_A_ID,
				patientId: PATIENT_A_ID,
				appointmentId: apptUnconfId,
				status: "signed",
				isTrainingSandbox: false,
			});
			await tx.insert(treatmentItems).values({
				organizationId: ORG_A_ID,
				patientId: PATIENT_A_ID,
				visitId: visitUnconfId,
				title: "Пломба без настроенной ставки",
				quantity: "1",
				priceKopecks: 10_000_000n,
				unitPriceKopecks: 10_000_000n,
				discountKopecks: 0n,
				status: "completed",
				plannedDoctorUserId: docUnconfId,
				plannedChairId: CHAIR_A_ID,
			});
			await tx.insert(payments).values({
				organizationId: ORG_A_ID,
				clinicId: CLINIC_A_ID,
				patientId: PATIENT_A_ID,
				visitId: visitUnconfId,
				amountKopecks: 10_000_000n,
				method: "cash",
				status: "paid",
				paidAt: start,
			});

			// Neither doctorCommissions nor org default setting exists -> MUST be 0, NEVER 30% (3_000_000)!
			const unconfRes = await recomputeVisitUnitEconomics(tx, ORG_A_ID, visitUnconfId);
			assert.ok(unconfRes);
			assert.equal(unconfRes.payrollCostKopecks, 0);
			assert.notEqual(unconfRes.payrollCostKopecks, 3_000_000);

			// Explicit org default 25% MUST be respected
			await tx.insert(clinicSettingsV2).values({
				organizationId: ORG_A_ID,
				scopeType: "org",
				scopeId: ORG_A_ID,
				settingKey: "finance.payroll.default_doctor_commission_percent",
				valueJson: 25,
			});
			const explicit25 = await recomputeVisitUnitEconomics(tx, ORG_A_ID, visitUnconfId);
			assert.ok(explicit25);
			assert.equal(explicit25.payrollCostKopecks, 2_500_000);

			// Explicit org default 0% MUST stay 0 (not treated as falsy/unset)
			await tx
				.update(clinicSettingsV2)
				.set({ valueJson: 0 })
				.where(
					and(
						eq(clinicSettingsV2.organizationId, ORG_A_ID),
						eq(clinicSettingsV2.settingKey, "finance.payroll.default_doctor_commission_percent"),
					),
				);
			const explicit0 = await recomputeVisitUnitEconomics(tx, ORG_A_ID, visitUnconfId);
			assert.ok(explicit0);
			assert.equal(explicit0.payrollCostKopecks, 0);

			await tx
				.delete(clinicSettingsV2)
				.where(
					and(
						eq(clinicSettingsV2.organizationId, ORG_A_ID),
						eq(clinicSettingsV2.settingKey, "finance.payroll.default_doctor_commission_percent"),
					),
				);
		});
	});
});
