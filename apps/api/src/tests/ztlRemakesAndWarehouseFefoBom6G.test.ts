/**
 * Wave 08X — Zones #11 (ZTL Warranty Remakes, Fault Clearing & Strict FSM) &
 * #12 (Warehouse BOM, Units/Packs, FEFO Clinic-Timezone Concurrency & Soft Negative Stock).
 *
 * Real PostgreSQL 18 6G integration suite (zero mocks of SUT, strict BIGINT kopecks,
 * Promise.all concurrency locks, BOLA tenant isolation, mutation-resistant assertions).
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	clinics,
	dentalLabPartners,
	interBranchClearingEntries,
	inventoryItems,
	inventoryTransactions,
	labItems,
	labOrderRevisions,
	labOrders,
	organizations,
	patients,
	procedureTechCardItems,
	procedureTechCards,
	serviceCatalogItems,
	stockBatches,
	users,
	warehouses,
} from "../db/schema.js";
import { registerImplantsAndOrthoRoutes } from "../routes/implantsOrtho/index.js";
import { registerLabRoutes } from "../routes/lab/index.js";
import { registerTechnicianPortalRoutes } from "../routes/lab/technicianPortalRoutes.js";
import { registerLabExchangeRoutes } from "../routes/labExchange/index.js";
import { DENTE_FASTIFY_MAX_PARAM_LENGTH } from "../serverModules/index.js";
import { isPermittedLabStatusTransition } from "../routes/lab/ordersCrudModules/labOrderStatusTransitions.js";
import { inventoryRoutes } from "../routes/inventory.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import {
	ImplantOrthoDomainError,
	recordWarrantyRemakeClearingRechargeInTx,
} from "../services/implantsOrtho/index.js";
import { generateLabSettlementAct } from "../services/labExchange/labSettlementService.js";
import { addLabOrderRevision } from "../services/labExchange/labExchangePortalService.js";
import { fefoStockService } from "../services/inventory/fefoStockService.js";
import { resolveItemsToDeductForProcedure } from "../services/inventory/fefoModules/procedureBomResolver.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "./support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "./support/tenantTestApp.js";

const NS = "wave08XZtlAndWarehouseFefoBom6G";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);

const CLINIC_A1 = fixtureUuid(NS, 11);
const CLINIC_A2 = fixtureUuid(NS, 12);
const CLINIC_B1 = fixtureUuid(NS, 13);

const OWNER_A = fixtureUuid(NS, 21);
const DOCTOR_A = fixtureUuid(NS, 22);
const OWNER_B = fixtureUuid(NS, 23);

const SESSION_OWNER_A = fixtureUuid(NS, 31);
const SESSION_OWNER_B = fixtureUuid(NS, 32);

const PATIENT_A = fixtureUuid(NS, 41);
const PATIENT_B = fixtureUuid(NS, 42);

const PARTNER_A = fixtureUuid(NS, 51);
const WH_MAIN = fixtureUuid(NS, 61);
const WH_CHAIR1 = fixtureUuid(NS, 62);

const ITEM_CARPULES = fixtureUuid(NS, 71);
const ITEM_COMPOSITE = fixtureUuid(NS, 72);
const ITEM_OVERDRAFT = fixtureUuid(NS, 73);
const ITEM_FEFO_RACE = fixtureUuid(NS, 74);
const ITEM_SCRAP = fixtureUuid(NS, 75);

const SERVICE_FILLING = fixtureUuid(NS, 81);
const TECH_CARD_FILLING = fixtureUuid(NS, 82);

function bearerHeaders(token: string, idempotencyKey?: string): Record<string, string> {
	return {
		authorization: `Bearer ${token}`,
		...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
	};
}

function clinicMonthYm(timeZone: string, now: Date = new Date()): string {
	return getClinicTodayYmd(timeZone, now).slice(0, 7);
}

describe("Wave 08X Zones #11 & #12: ZTL Warranty Remakes/FSM + Warehouse FEFO/BOM/Soft Negative Stock (6G PG18)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let portalApp: FastifyInstance;
	let ownerAToken = "";
	let ownerBToken = "";

	before(async () => {
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";

		app = await createIdempotentTenantTestApp();
		await registerLabRoutes(app);
		await registerLabExchangeRoutes(app);
		await registerImplantsAndOrthoRoutes(app);
		await app.register(inventoryRoutes, { prefix: "/api/inventory" });
		await app.ready();

		portalApp = Fastify({
			routerOptions: { maxParamLength: DENTE_FASTIFY_MAX_PARAM_LENGTH },
		});
		await registerTechnicianPortalRoutes(portalApp);
		await portalApp.ready();

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_A,
					name: "Клиника 08X ЗТЛ и Склад А",
					inn: "7707001122",
					clinicMode: "network_clinic",
				})
				.onConflictDoNothing();

			await tx
				.insert(clinics)
				.values([
					{
						id: CLINIC_A1,
						organizationId: ORG_A,
						name: "Филиал-1 Владивосток",
						legalInn: "7707001122",
						timezone: "Asia/Vladivostok",
					},
					{
						id: CLINIC_A2,
						organizationId: ORG_A,
						name: "Филиал-2 Ортопедия",
						legalInn: "7707001122",
						timezone: "Asia/Vladivostok",
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values([
					{
						id: OWNER_A,
						organizationId: ORG_A,
						fullName: "Владелец А 08X",
						role: "owner",
						email: `owner_a_08x_${ORG_A.slice(0, 8)}@dente.test`,
						isActive: true,
					},
					{
						id: DOCTOR_A,
						organizationId: ORG_A,
						fullName: "Ортопед Волков А.И.",
						role: "doctor",
						email: `doc_a_08x_${ORG_A.slice(0, 8)}@dente.test`,
						isActive: true,
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(patients)
				.values({
					id: PATIENT_A,
					organizationId: ORG_A,
					fullName: "Пациент Гарантийный А",
					phone: "+79010001122",
					status: "active",
				})
				.onConflictDoNothing();

			await tx
				.insert(dentalLabPartners)
				.values({
					id: PARTNER_A,
					organizationId: ORG_A,
					name: "ООО Эталон ЗТЛ 08X",
					defaultSlaDays: 5,
					anonymizePatientFio: true,
					status: "active",
				})
				.onConflictDoNothing();

			await tx
				.insert(warehouses)
				.values([
					{
						id: WH_MAIN,
						organizationId: ORG_A,
						clinicId: CLINIC_A1,
						name: "Главный склад",
						code: "MAIN",
						isDefault: true,
					},
					{
						id: WH_CHAIR1,
						organizationId: ORG_A,
						clinicId: CLINIC_A1,
						name: "У кресла 1",
						code: "CHAIR-1",
						isDefault: false,
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(inventoryItems)
				.values([
					{
						id: ITEM_CARPULES,
						organizationId: ORG_A,
						name: "Убистезин Форте 4%",
						category: "anesthesia",
						unit: "carpule",
						packageMultiplier: "50.000",
						stockQuantity: "0.000",
						currentQty: "0.000",
						unitCostKopecks: 12000n,
						pricePerUnitKopecks: 12000n,
					},
					{
						id: ITEM_COMPOSITE,
						organizationId: ORG_A,
						name: "Filtek Ultimate A2 Body",
						category: "composites",
						unit: "gram",
						packageMultiplier: "4.000",
						stockQuantity: "0.000",
						currentQty: "0.000",
						unitCostKopecks: 150000n,
						pricePerUnitKopecks: 150000n,
					},
					{
						id: ITEM_OVERDRAFT,
						organizationId: ORG_A,
						name: "Перчатки нитриловые S (овердрафт)",
						category: "disposables",
						unit: "pcs",
						packageMultiplier: "100.000",
						stockQuantity: "0.000",
						currentQty: "0.000",
						unitCostKopecks: 2500n,
						pricePerUnitKopecks: 2500n,
					},
					{
						id: ITEM_FEFO_RACE,
						organizationId: ORG_A,
						name: "Иглы карпульные 30G (FEFO race)",
						category: "disposables",
						unit: "pcs",
						packageMultiplier: "100.000",
						stockQuantity: "13.000",
						currentQty: "13.000",
						unitCostKopecks: 1500n,
						pricePerUnitKopecks: 1500n,
					},
					{
						id: ITEM_SCRAP,
						organizationId: ORG_A,
						name: "Адгезив Optibond (списание брака)",
						category: "composites",
						unit: "ml",
						packageMultiplier: "5.000",
						stockQuantity: "10.000",
						currentQty: "10.000",
						unitCostKopecks: 80000n,
						pricePerUnitKopecks: 80000n,
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(serviceCatalogItems)
				.values({
					id: SERVICE_FILLING,
					organizationId: ORG_A,
					code: "A16.07.002.08X",
					order804nCode: "A16.07.002",
					title: "Пломбирование композитом 08X",
					category: "therapy",
					basePriceKopecks: 550000n,
					priceKopecks: 550000n,
					isActive: true,
				})
				.onConflictDoNothing();

			await tx
				.insert(procedureTechCards)
				.values({
					id: TECH_CARD_FILLING,
					organizationId: ORG_A,
					serviceId: SERVICE_FILLING,
					serviceCode: "A16.07.002.08X",
					title: "Техкарта пломбы 08X",
					status: "active",
				})
				.onConflictDoNothing();

			await tx
				.insert(procedureTechCardItems)
				.values([
					{
						techCardId: TECH_CARD_FILLING,
						inventoryItemId: ITEM_CARPULES,
						quantity: "2.000",
						unit: "carpule",
					},
					{
						techCardId: TECH_CARD_FILLING,
						inventoryItemId: ITEM_COMPOSITE,
						quantity: "0.500",
						unit: "gram",
					},
				])
				.onConflictDoNothing();
		});

		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_B,
					name: "Чужая Клиника Б 08X",
					inn: "7708009988",
					clinicMode: "solo_doctor",
				})
				.onConflictDoNothing();

			await tx
				.insert(clinics)
				.values({
					id: CLINIC_B1,
					organizationId: ORG_B,
					name: "Филиал Б",
					legalInn: "7708009988",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values({
					id: OWNER_B,
					organizationId: ORG_B,
					fullName: "Владелец Б 08X",
					role: "owner",
					email: `owner_b_08x_${ORG_B.slice(0, 8)}@dente.test`,
					isActive: true,
				})
				.onConflictDoNothing();

			await tx
				.insert(patients)
				.values({
					id: PATIENT_B,
					organizationId: ORG_B,
					fullName: "Чужой Пациент Б",
					phone: "+79020009988",
					status: "active",
				})
				.onConflictDoNothing();
		});

		ownerAToken = (
			await issueStaffSession({
				organizationId: ORG_A,
				sessionId: SESSION_OWNER_A,
				user: { id: OWNER_A, fullName: "Владелец А 08X", role: "owner" },
			})
		).staffToken;

		ownerBToken = (
			await issueStaffSession({
				organizationId: ORG_B,
				sessionId: SESSION_OWNER_B,
				user: { id: OWNER_B, fullName: "Владелец Б 08X", role: "owner" },
			})
		).staffToken;
	});

	after(async () => {
		await portalApp.close();
		await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	test("A1. Warranty remake 0 RUB to patient, partial 1-of-4 crown lab_fault clearing in BIGINT kopecks & Promise.all anti-double-clearing", async () => {
		// 1. Multi-unit order: 4 crowns = 80,000 RUB lab cost (8_000_000 kop), 160,000 RUB patient price
		const multiUnitOrderId = fixtureUuid(NS, 101);
		const singleLabFaultOrderId = fixtureUuid(NS, 102);
		const clinicFaultOrderId = fixtureUuid(NS, 103);

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(labOrders).values([
				{
					id: multiUnitOrderId,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					doctorId: DOCTOR_A,
					doctorName: "Ортопед Волков А.И.",
					labPartnerId: PARTNER_A,
					orderNumber: "ЗТЛ-08X-4CR",
					secureToken: `sec_${multiUnitOrderId}`,
					toothFdi: "11,12,21,22",
					material: "Диоксид циркония",
					colorVita: "A1",
					status: "in_progress",
					priceKopecks: 16_000_000n,
					labCostKopecks: 8_000_000n,
					isWarranty: false,
				},
				{
					id: singleLabFaultOrderId,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					doctorId: DOCTOR_A,
					doctorName: "Ортопед Волков А.И.",
					labPartnerId: PARTNER_A,
					orderNumber: "ЗТЛ-08X-LF",
					secureToken: `sec_${singleLabFaultOrderId}`,
					toothFdi: "36",
					material: "E.max",
					colorVita: "A2",
					status: "completed",
					isLockedInstalled: true,
					priceKopecks: 4_000_000n,
					labCostKopecks: 1_500_000n,
					isWarranty: false,
				},
				{
					id: clinicFaultOrderId,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					doctorId: DOCTOR_A,
					doctorName: "Ортопед Волков А.И.",
					labPartnerId: PARTNER_A,
					orderNumber: "ЗТЛ-08X-CF",
					secureToken: `sec_${clinicFaultOrderId}`,
					toothFdi: "46",
					material: "ZrO2",
					colorVita: "A3",
					status: "completed",
					isLockedInstalled: true,
					priceKopecks: 4_000_000n,
					labCostKopecks: 2_000_000n,
					isWarranty: false,
				},
			]);

			// 4 crowns in lab_items (20_000 RUB = 2_000_000 kop lab cost per crown)
			await tx.insert(labItems).values(
				[11, 12, 21, 22].map((toothFdi) => ({
					organizationId: ORG_A,
					labOrderId: multiUnitOrderId,
					toothFdi,
					restorationType: "crown_monolithic",
					material: "zirconia_multilayer_gradient",
					shadeSystem: "VITA_CLASSICAL",
					shadeFinal: "A1",
					priceKopecks: 4_000_000n,
				})),
			);
		});

		// 2. Partial remake on 4-crown order: 1 crown credit (-2_000_000 kop) preserves 6_000_000 kop owed for 3 healthy crowns
		const partialCreditRev = await withTenantWriteCtx(ORG_A, async (tx) =>
			addLabOrderRevision(tx, ORG_A, multiUnitOrderId, "clinic_staff", OWNER_A, null, {
				stage: "correction",
				faultParty: "lab",
				deltaCostKopecks: -2_000_000,
				comment: "Скол керамики на 1 из 4 коронок (зуб 11) по вине лаборатории",
			}),
		);
		assert.equal(partialCreditRev.deltaCostKopecks, -2_000_000n);

		// 3. Create warranty satellite for completed order with lab_defect: patient pays 0, lab cost = 0
		const labFaultPatchRes = await app.inject({
			method: "PATCH",
			url: `/api/lab/orders/${singleLabFaultOrderId}`,
			headers: bearerHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				stage: "warranty_rework",
				isWarranty: true,
				warrantyLiabilityType: "lab_defect",
				remakeReason: "Нарушение краевого прилегания (брак лаборатории)",
			},
		});
		assert.equal(labFaultPatchRes.statusCode, 200, labFaultPatchRes.body);
		const labFaultBody = labFaultPatchRes.json() as {
			satelliteOrder?: {
				id: string;
				priceKopecks: string | number;
				labCostKopecks: string | number;
				isWarranty: boolean;
				warrantyLiabilityType: string;
				labPartnerId: string | null;
			};
		};
		assert.ok(labFaultBody.satelliteOrder, "Satellite remake order must be created");
		assert.equal(BigInt(labFaultBody.satelliteOrder.priceKopecks), 0n, "Patient price must be 0 RUB");
		assert.equal(BigInt(labFaultBody.satelliteOrder.labCostKopecks), 0n, "Lab defect remake cost must be 0 RUB");
		assert.equal(labFaultBody.satelliteOrder.labPartnerId, PARTNER_A, "Satellite must inherit labPartnerId");

		// Adding a lab item to warranty order must keep patient priceKopecks = 0
		const addItemOnWarranty = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${labFaultBody.satelliteOrder.id}/items`,
			headers: bearerHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				toothFdi: 36,
				restorationType: "crown_monolithic",
				material: "zirconia_multilayer_gradient",
				shadeSystem: "VITA_CLASSICAL",
				priceKopecks: 4_000_000,
			},
		});
		assert.equal(addItemOnWarranty.statusCode, 201, addItemOnWarranty.body);
		const addedItemBody = addItemOnWarranty.json() as { item: { priceKopecks: string | number } };
		assert.equal(BigInt(addedItemBody.item.priceKopecks), 0n, "Warranty lab_item must stay 0 kopecks for patient");

		// 4. Create warranty satellite with clinic_warranty: patient pays 0, clinic absorbs 2_000_000 kop lab cost
		const clinicFaultPatchRes = await app.inject({
			method: "PATCH",
			url: `/api/lab/orders/${clinicFaultOrderId}`,
			headers: bearerHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				stage: "warranty_rework",
				isWarranty: true,
				warrantyLiabilityType: "clinic_warranty",
				remakeReason: "Оттяжка оттиска — гарантия клиники",
			},
		});
		assert.equal(clinicFaultPatchRes.statusCode, 200, clinicFaultPatchRes.body);
		const clinicFaultBody = clinicFaultPatchRes.json() as {
			satelliteOrder?: {
				id: string;
				priceKopecks: string | number;
				labCostKopecks: string | number;
				warrantyLiabilityType: string;
			};
		};
		assert.ok(clinicFaultBody.satelliteOrder);
		assert.equal(BigInt(clinicFaultBody.satelliteOrder.priceKopecks), 0n, "Patient pays 0 RUB");
		assert.equal(
			BigInt(clinicFaultBody.satelliteOrder.labCostKopecks),
			2_000_000n,
			"Clinic warranty remake carries original 2_000_000 kop lab cost onto clinic expense",
		);

		// 5. Settlement Act math + concurrent Promise.all double-settlement guard
		// Unsettled orders for PARTNER_A:
		// - multiUnitOrderId: 8_000_000 kop + partial lab credit (-2_000_000 kop) => net 6_000_000 kop (3 healthy crowns intact!)
		// - singleLabFaultOrderId (original): 1_500_000 kop
		// - satellite lab_defect: 0 kop (does NOT double-charge clinic!)
		// - clinicFaultOrderId (original): 2_000_000 kop
		// - satellite clinic_warranty: 2_000_000 kop (clinic absorbs remake lab cost)
		// Total gross = 8_000_000 + 1_500_000 + 0 + 2_000_000 + 2_000_000 = 13_500_000 kop
		// Total deduction = 2_000_000 kop (1 defective crown only)
		// Total net payable = 11_500_000 kop
		const periodYm = clinicMonthYm("Asia/Vladivostok");
		const settlementRace = await Promise.allSettled([
			withTenantWriteCtx(ORG_A, (tx) =>
				generateLabSettlementAct(tx, ORG_A, OWNER_A, {
					labPartnerId: PARTNER_A,
					periodYm,
				}),
			),
			withTenantWriteCtx(ORG_A, (tx) =>
				generateLabSettlementAct(tx, ORG_A, OWNER_A, {
					labPartnerId: PARTNER_A,
					periodYm,
				}),
			),
		]);

		const fulfilledActs = settlementRace.filter((r) => r.status === "fulfilled");
		const rejectedActs = settlementRace.filter((r) => r.status === "rejected");
		assert.equal(fulfilledActs.length, 1, "Exactly 1 concurrent settlement act must succeed");
		assert.equal(rejectedActs.length, 1, "Second concurrent settlement act must fail with conflict (no double-clearing)");
		const act = fulfilledActs[0]!.value;
		assert.equal(act.grossCostKopecks, 13_500_000n);
		assert.equal(act.warrantyDeductionKopecks, 2_000_000n);
		assert.equal(act.netPayableKopecks, 11_500_000n);

		// 6. Inter-branch warranty clearing: lab_fault rejected (422), clinic_doctor accepted once, Promise.all double-clearing rejected (409)
		const labFaultRevId = fixtureUuid(NS, 111);
		const clinicFaultRevId = fixtureUuid(NS, 112);

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(labOrderRevisions).values([
				{
					id: labFaultRevId,
					organizationId: ORG_A,
					labOrderId: multiUnitOrderId,
					labPartnerId: PARTNER_A,
					revisionNumber: 2,
					stage: "remake_warranty",
					faultParty: "lab",
					deltaCostKopecks: 0n,
					comment: "Бесплатная переделка ЗТЛ",
				},
				{
					id: clinicFaultRevId,
					organizationId: ORG_A,
					labOrderId: clinicFaultBody.satelliteOrder!.id,
					labPartnerId: PARTNER_A,
					revisionNumber: 1,
					stage: "remake_warranty",
					faultParty: "clinic_doctor",
					deltaCostKopecks: 2_000_000n,
					comment: "Переделка по вине клиники (20 000 ₽)",
				},
			]);
		});

		// lab_fault clearing must be rejected (422)
		await assert.rejects(
			withTenantWriteCtx(ORG_A, (tx) =>
				recordWarrantyRemakeClearingRechargeInTx(tx, {
					organizationId: ORG_A,
					actorUserId: OWNER_A,
					fromClinicId: CLINIC_A2,
					toClinicId: CLINIC_A1,
					patientId: PATIENT_A,
					labRevisionId: labFaultRevId,
					responsibleDoctorUserId: DOCTOR_A,
					amountKopecks: 500_000,
					idempotencyKey: crypto.randomUUID(),
				}),
			),
			(err: unknown) =>
				err instanceof ImplantOrthoDomainError &&
				err.statusCode === 422 &&
				err.code === "LabFaultNoBranchClearing",
		);

		// Over-limit clearing (> 2_000_000 kop revision delta) must be rejected (400)
		await assert.rejects(
			withTenantWriteCtx(ORG_A, (tx) =>
				recordWarrantyRemakeClearingRechargeInTx(tx, {
					organizationId: ORG_A,
					actorUserId: OWNER_A,
					fromClinicId: CLINIC_A2,
					toClinicId: CLINIC_A1,
					patientId: PATIENT_A,
					labRevisionId: clinicFaultRevId,
					responsibleDoctorUserId: DOCTOR_A,
					amountKopecks: 2_500_000,
					idempotencyKey: crypto.randomUUID(),
				}),
			),
			(err: unknown) =>
				err instanceof ImplantOrthoDomainError &&
				err.statusCode === 400 &&
				err.code === "ClearingAmountExceedsRevisionCost",
		);

		// Concurrent Promise.all clearing with different idempotency keys: exactly 1 succeeds, 2nd fails 409
		const clearingRace = await Promise.allSettled([
			withTenantWriteCtx(ORG_A, (tx) =>
				recordWarrantyRemakeClearingRechargeInTx(tx, {
					organizationId: ORG_A,
					actorUserId: OWNER_A,
					fromClinicId: CLINIC_A2,
					toClinicId: CLINIC_A1,
					patientId: PATIENT_A,
					labRevisionId: clinicFaultRevId,
					responsibleDoctorUserId: DOCTOR_A,
					amountKopecks: 2_000_000,
					idempotencyKey: crypto.randomUUID(),
				}),
			),
			withTenantWriteCtx(ORG_A, (tx) =>
				recordWarrantyRemakeClearingRechargeInTx(tx, {
					organizationId: ORG_A,
					actorUserId: OWNER_A,
					fromClinicId: CLINIC_A2,
					toClinicId: CLINIC_A1,
					patientId: PATIENT_A,
					labRevisionId: clinicFaultRevId,
					responsibleDoctorUserId: DOCTOR_A,
					amountKopecks: 2_000_000,
					idempotencyKey: crypto.randomUUID(),
				}),
			),
		]);

		const clearingOk = clearingRace.filter((r) => r.status === "fulfilled");
		const clearingFail = clearingRace.filter((r) => r.status === "rejected");
		assert.equal(clearingOk.length, 1, "Only 1 concurrent clearing entry may be posted");
		assert.equal(clearingFail.length, 1, "Duplicate concurrent clearing must be rejected");
		const clearingErr = clearingFail[0]!.reason;
		assert.ok(
			clearingErr instanceof ImplantOrthoDomainError &&
				clearingErr.statusCode === 409 &&
				clearingErr.code === "WarrantyClearingAlreadyPosted",
		);

		await withTenantReadCtx(ORG_A, async (tx) => {
			const entries = await tx
				.select()
				.from(interBranchClearingEntries)
				.where(
					and(
						eq(interBranchClearingEntries.organizationId, ORG_A),
						eq(interBranchClearingEntries.labRevisionId, clinicFaultRevId),
					),
				);
			assert.equal(entries.length, 1);
			assert.equal(entries[0]!.amountKopecks, 2_000_000n);
		});
	});

	test("A2. Strict FSM blocks backward transitions from completed/cancelled, portal cannot tamper fields, and BOLA isolates tenants", async () => {
		// Unit FSM invariants
		assert.equal(isPermittedLabStatusTransition("completed", "in_progress"), false);
		assert.equal(isPermittedLabStatusTransition("completed", "received"), false);
		assert.equal(isPermittedLabStatusTransition("completed", "cancelled"), false);
		assert.equal(isPermittedLabStatusTransition("completed", "draft"), false);
		assert.equal(isPermittedLabStatusTransition("cancelled", "draft"), false);
		assert.equal(isPermittedLabStatusTransition("cancelled", "sent"), false);
		assert.equal(isPermittedLabStatusTransition("cancelled", "in_progress"), false);
		assert.equal(isPermittedLabStatusTransition("completed", "refitting"), true);

		// Create an order via HTTP and cancel it
		const createRes = await app.inject({
			method: "POST",
			url: "/api/lab/orders",
			headers: bearerHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				patientId: PATIENT_A,
				doctorId: DOCTOR_A,
				toothFdi: "24",
				material: "ZrO2",
				priceKopecks: 2_500_000,
				labCostKopecks: 900_000,
			},
		});
		assert.equal(createRes.statusCode, 201, createRes.body);
		const created = createRes.json() as { id: string; secureToken: string };
		const orderId = created.id;

		// Move draft -> cancelled
		const cancelRes = await app.inject({
			method: "PATCH",
			url: `/api/lab/orders/${orderId}`,
			headers: bearerHeaders(ownerAToken, crypto.randomUUID()),
			payload: { status: "cancelled" },
		});
		assert.equal(cancelRes.statusCode, 200, cancelRes.body);

		// Attempt to reopen cancelled -> sent or draft via PATCH -> 409 InvalidStateTransition
		const reopenRes = await app.inject({
			method: "PATCH",
			url: `/api/lab/orders/${orderId}`,
			headers: bearerHeaders(ownerAToken, crypto.randomUUID()),
			payload: { status: "sent" },
		});
		assert.equal(reopenRes.statusCode, 409, `Cancelled order reopen must fail 409, got ${reopenRes.statusCode}: ${reopenRes.body}`);

		// Attempt to override cancelled order via pipeline stage endpoint -> 409
		const pipelineReopenRes = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${orderId}/pipeline-stage`,
			headers: bearerHeaders(ownerAToken, crypto.randomUUID()),
			payload: { stage: "cad_modeling" },
		});
		assert.equal(pipelineReopenRes.statusCode, 409, pipelineReopenRes.body);

		// BOLA: Org B tries to PATCH Org A's order -> 404 LabOrderNotFound
		const bolaPatchRes = await app.inject({
			method: "PATCH",
			url: `/api/lab/orders/${orderId}`,
			headers: bearerHeaders(ownerBToken, crypto.randomUUID()),
			payload: { clinicalNotes: "Cross-tenant tampering" },
		});
		assert.equal(bolaPatchRes.statusCode, 404, bolaPatchRes.body);

		// Technician portal cannot tamper priceKopecks / faultParty / warrantyLiabilityType (strict Zod -> 400)
		const portalTamperRes = await portalApp.inject({
			method: "POST",
			url: `/api/portal/lab-order/${created.secureToken}/status`,
			headers: { "idempotency-key": crypto.randomUUID() },
			payload: {
				status: "in_progress",
				priceKopecks: 1,
				warrantyLiabilityType: "clinic_warranty",
			},
		});
		assert.equal(portalTamperRes.statusCode, 400, portalTamperRes.body);

		// Technician portal cannot advance a cancelled order (409 InvalidTechnicianStateTransition)
		const portalCancelledRes = await portalApp.inject({
			method: "POST",
			url: `/api/portal/lab-order/${created.secureToken}/status`,
			headers: { "idempotency-key": crypto.randomUUID() },
			payload: { status: "in_progress" },
		});
		assert.equal(portalCancelledRes.statusCode, 409, portalCancelledRes.body);

		// Technician portal rejects tampered/invalid HMAC token (404 anti-oracle OrderNotFound)
		const portalForgedRes = await portalApp.inject({
			method: "POST",
			url: `/api/portal/lab-order/${created.secureToken}tampered/status`,
			headers: { "idempotency-key": crypto.randomUUID() },
			payload: { status: "in_progress" },
		});
		assert.equal(
			portalForgedRes.statusCode,
			404,
			`Forged portal token must be rejected 404, got ${portalForgedRes.statusCode}: ${portalForgedRes.body}`,
		);
	});

	test("B1. FEFO skips expired batches in clinicTimezone (Asia/Vladivostok midnight) and serializes Promise.all 2-chair race without deadlock or double-deduction", async () => {
		// Reference instant: 2026-12-25T15:00:00Z = 2026-12-26 01:00:00 in Asia/Vladivostok (UTC+10)!
		// In UTC it's still 2026-12-25, so a batch expiring 2026-12-25 would look VALID in UTC,
		// but in Asia/Vladivostok it EXPIRED 1 hour ago and MUST be skipped!
		const referenceNow = new Date("2026-12-25T15:00:00.000Z");

		const expiredBatchId = fixtureUuid(NS, 201);
		const soonBatchId = fixtureUuid(NS, 202);
		const farBatchId = fixtureUuid(NS, 203);

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(stockBatches).values([
				{
					id: expiredBatchId,
					organizationId: ORG_A,
					warehouseId: WH_CHAIR1,
					inventoryItemId: ITEM_FEFO_RACE,
					batchNumber: "LOT-EXPIRED-VLADIVOSTOK",
					expirationDate: "2026-12-25",
					initialQty: "10.000",
					remainingQty: "10.000",
					purchasePricePerUnitKopecks: 1400n,
					status: "active",
				},
				{
					id: soonBatchId,
					organizationId: ORG_A,
					warehouseId: WH_CHAIR1,
					inventoryItemId: ITEM_FEFO_RACE,
					batchNumber: "LOT-SOON-30D",
					expirationDate: "2027-01-25",
					initialQty: "3.000",
					remainingQty: "3.000",
					purchasePricePerUnitKopecks: 1500n,
					status: "active",
				},
				{
					id: farBatchId,
					organizationId: ORG_A,
					warehouseId: WH_CHAIR1,
					inventoryItemId: ITEM_FEFO_RACE,
					batchNumber: "LOT-FAR-180D",
					expirationDate: "2027-06-25",
					initialQty: "10.000",
					remainingQty: "10.000",
					purchasePricePerUnitKopecks: 1600n,
					status: "active",
				},
			]);
		});

		// 2 chairs deduct simultaneously: Chair 1 takes 5 pcs, Chair 2 takes 4 pcs (total 9 of 13 non-expired pcs)
		const [resChair1, resChair2] = await Promise.all([
			withTenantWriteCtx(ORG_A, (tx) =>
				fefoStockService.deductFefo(tx, {
					organizationId: ORG_A,
					inventoryItemId: ITEM_FEFO_RACE,
					warehouseId: WH_CHAIR1,
					requiredQty: 5,
					now: referenceNow,
					notes: "Списание кресло 1",
				}),
			),
			withTenantWriteCtx(ORG_A, (tx) =>
				fefoStockService.deductFefo(tx, {
					organizationId: ORG_A,
					inventoryItemId: ITEM_FEFO_RACE,
					warehouseId: WH_CHAIR1,
					requiredQty: 4,
					now: referenceNow,
					notes: "Списание кресло 2",
				}),
			),
		]);

		const allUsedBatches = [...resChair1.batchesUsed, ...resChair2.batchesUsed];
		assert.equal(
			allUsedBatches.some((b) => b.batchId === expiredBatchId),
			false,
			"Batch expired in Asia/Vladivostok must NEVER be selected even when still valid in UTC",
		);
		assert.equal(resChair1.isOverdraft, false);
		assert.equal(resChair2.isOverdraft, false);

		await withTenantReadCtx(ORG_A, async (tx) => {
			const [expB] = await tx.select().from(stockBatches).where(eq(stockBatches.id, expiredBatchId));
			const [soonB] = await tx.select().from(stockBatches).where(eq(stockBatches.id, soonBatchId));
			const [farB] = await tx.select().from(stockBatches).where(eq(stockBatches.id, farBatchId));
			const [item] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, ITEM_FEFO_RACE));

			assert.equal(Number(expB!.remainingQty), 10, "Expired batch must remain untouched (10)");
			assert.equal(Number(soonB!.remainingQty), 0, "Soonest valid batch (3) must be depleted first");
			assert.equal(soonB!.status, "depleted");
			assert.equal(Number(farB!.remainingQty), 4, "Far batch (10) must lose 6 units -> 4 remaining (3 + 6 = 9 total)");
			assert.equal(farB!.status, "active");
			assert.equal(Number(item!.stockQuantity), 4, "Item stock must be 13 - 9 = 4 with zero lost updates");
		});
	});

	test("B2. Pack <-> Base unit conversion, fractional BOM deduction, <=0 guard (400/RangeError), and scrapWriteOff tenant/location scope", async () => {
		// 1. Receive 1 pack of 50 carpules via HTTP -> base stock becomes 50 carpules
		const recvPackRes = await app.inject({
			method: "POST",
			url: "/api/inventory/receive-batch",
			headers: bearerHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				inventoryItemId: ITEM_CARPULES,
				warehouseId: WH_MAIN,
				batchNumber: "LOT-PACK-50",
				expirationDate: "2028-06-01",
				quantity: 1,
				unit: "pack",
				unitsPerPack: 50,
				purchasePricePerUnitKopecks: 12000,
			},
		});
		assert.equal(recvPackRes.statusCode, 201, recvPackRes.body);

		// 2. Receive 1 syringe (4g) of composite -> base stock becomes 4.000 grams
		const recvSyringeRes = await app.inject({
			method: "POST",
			url: "/api/inventory/receive-batch",
			headers: bearerHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				inventoryItemId: ITEM_COMPOSITE,
				warehouseId: WH_MAIN,
				batchNumber: "LOT-SYR-4G",
				expirationDate: "2028-06-01",
				quantity: 1,
				unit: "syringe_g",
				purchasePricePerUnitKopecks: 150000,
			},
		});
		assert.equal(recvSyringeRes.statusCode, 201, recvSyringeRes.body);

		// 3. Guard: unitsPerPack <= 0 or quantity <= 0 must return 400 (HTTP) and throw RangeError (service)
		const badPackRes = await app.inject({
			method: "POST",
			url: "/api/inventory/receive-batch",
			headers: bearerHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				inventoryItemId: ITEM_CARPULES,
				batchNumber: "LOT-BAD-PACK",
				expirationDate: "2028-06-01",
				quantity: 1,
				unit: "pack",
				unitsPerPack: 0,
			},
		});
		assert.equal(badPackRes.statusCode, 400, badPackRes.body);

		const negQtyRes = await app.inject({
			method: "POST",
			url: "/api/inventory/receive-batch",
			headers: bearerHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				inventoryItemId: ITEM_CARPULES,
				batchNumber: "LOT-NEG",
				expirationDate: "2028-06-01",
				quantity: -5,
			},
		});
		assert.equal(negQtyRes.statusCode, 400, negQtyRes.body);

		await assert.rejects(
			withTenantWriteCtx(ORG_A, (tx) =>
				fefoStockService.deductFefo(tx, {
					organizationId: ORG_A,
					inventoryItemId: ITEM_CARPULES,
					requiredQty: 0,
				}),
			),
			RangeError,
		);
		await assert.rejects(
			withTenantWriteCtx(ORG_A, (tx) =>
				fefoStockService.deductFefo(tx, {
					organizationId: ORG_A,
					inventoryItemId: ITEM_CARPULES,
					requiredQty: -2,
				}),
			),
			RangeError,
		);

		// 4. Resolve BOM for filling (2 carpules + 0.5 g composite) and deduct via FEFO
		await withTenantWriteCtx(ORG_A, async (tx) => {
			const bomItems = await resolveItemsToDeductForProcedure(tx, ORG_A, SERVICE_FILLING, 1);
			assert.equal(bomItems.length, 2);

			for (const bomItem of bomItems) {
				const res = await fefoStockService.deductFefo(tx, {
					organizationId: ORG_A,
					inventoryItemId: bomItem.inventoryItemId,
					warehouseId: WH_MAIN,
					requiredQty: bomItem.quantity,
					unit: bomItem.unit,
				});
				assert.equal(res.isOverdraft, false);
			}
		});

		await withTenantReadCtx(ORG_A, async (tx) => {
			const [carp] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, ITEM_CARPULES));
			const [comp] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, ITEM_COMPOSITE));
			assert.equal(Number(carp!.stockQuantity), 48, "50 carpules - 2 carpules = 48");
			assert.equal(Number(comp!.stockQuantity), 3.5, "4.0 g - 0.5 g = 3.5 g (exact fractional deduction)");
		});

		// 5. scrapWriteOff location & tenant isolation
		const scrapBatchMain = fixtureUuid(NS, 211);
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(stockBatches).values({
				id: scrapBatchMain,
				organizationId: ORG_A,
				warehouseId: WH_MAIN,
				inventoryItemId: ITEM_SCRAP,
				batchNumber: "LOT-SCRAP-OLD",
				expirationDate: "2026-01-01",
				initialQty: "10.000",
				remainingQty: "10.000",
				purchasePricePerUnitKopecks: 80000n,
				status: "active",
			});
		});

		// Wrong warehouseId must reject
		await assert.rejects(
			withTenantWriteCtx(ORG_A, (tx) =>
				fefoStockService.writeOffExpiredOrScrap(tx, {
					organizationId: ORG_A,
					inventoryItemId: ITEM_SCRAP,
					warehouseId: WH_CHAIR1,
					batchId: scrapBatchMain,
					quantity: 2,
					reason: "expired",
					actNumber: "АКТ-08X-WRONG-WH",
				}),
			),
			/Партия с ID/,
		);

		// Correct warehouseId succeeds and updates batch & item
		const scrapRes = await withTenantWriteCtx(ORG_A, (tx) =>
			fefoStockService.writeOffExpiredOrScrap(tx, {
				organizationId: ORG_A,
				inventoryItemId: ITEM_SCRAP,
				warehouseId: WH_MAIN,
				batchId: scrapBatchMain,
				quantity: 10,
				reason: "expired",
				actNumber: "АКТ-08X-OK",
			}),
		);
		assert.equal(scrapRes.success, true);
		assert.equal(scrapRes.writtenOffQty, 10);

		await withTenantReadCtx(ORG_A, async (tx) => {
			const [b] = await tx.select().from(stockBatches).where(eq(stockBatches.id, scrapBatchMain));
			assert.equal(Number(b!.remainingQty), 0);
			assert.equal(b!.status, "expired");
		});
	});

	test("B3. Soft Negative Stock (Mandate 8v/8aa): deducts at 0 stock without blocking doctor (-3), then next-day receipt (+50) cleanly nets to +47", async () => {
		// 1. Deduct 3 pcs when stock = 0 (no batches) -> MUST NOT throw or block; goes to -3 with emergency_overdraft tx
		const overdraftRes = await withTenantWriteCtx(ORG_A, (tx) =>
			fefoStockService.deductFefo(tx, {
				organizationId: ORG_A,
				inventoryItemId: ITEM_OVERDRAFT,
				warehouseId: WH_MAIN,
				requiredQty: 3,
				allowOverdraft: true,
				notes: "Списание перчаток по техкарте при пустом остатке",
			}),
		);

		assert.equal(overdraftRes.deductedQty, 3);
		assert.equal(overdraftRes.isOverdraft, true);
		assert.equal(overdraftRes.isNegativeStock, true);
		assert.equal(overdraftRes.deficitQty, 3);

		await withTenantReadCtx(ORG_A, async (tx) => {
			const [item] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, ITEM_OVERDRAFT));
			assert.equal(Number(item!.stockQuantity), -3, "Stock must cleanly move to -3");
			const txs = await tx
				.select()
				.from(inventoryTransactions)
				.where(
					and(
						eq(inventoryTransactions.organizationId, ORG_A),
						eq(inventoryTransactions.inventoryItemId, ITEM_OVERDRAFT),
						eq(inventoryTransactions.transactionType, "emergency_overdraft"),
					),
				);
			assert.equal(txs.length, 1, "Deficit must be logged in inventory_transactions as emergency_overdraft");
		});

		// 2. Next day receipt of +50 pcs -> clears -3 deficit, leaving +47 stock & 47 remaining in new batch!
		const receivedBatch = await withTenantWriteCtx(ORG_A, (tx) =>
			fefoStockService.receiveBatch(tx, {
				organizationId: ORG_A,
				inventoryItemId: ITEM_OVERDRAFT,
				warehouseId: WH_MAIN,
				batchNumber: "LOT-REPLENISH-50",
				expirationDate: "2028-12-31",
				quantity: 50,
				purchasePricePerUnitKopecks: 2500n,
				notes: "Приходная накладная на следующий день",
			}),
		);

		assert.equal(Number(receivedBatch.initialQty), 50);
		assert.equal(Number(receivedBatch.remainingQty), 47, "Batch remainingQty must absorb -3 deficit (50 - 3 = 47)");
		assert.equal(receivedBatch.status, "active");

		await withTenantReadCtx(ORG_A, async (tx) => {
			const [item] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, ITEM_OVERDRAFT));
			assert.equal(Number(item!.stockQuantity), 47, "Item stock must cleanly net to +47 (no phantom negative debt)");
			assert.equal(Number(item!.currentQty), 47);
		});
	});

	test("B4. Settlement periodYm respects clinicTimezone rollover across Europe/Moscow, Europe/Samara, and Asia/Vladivostok", async () => {
		// 2026-12-31T14:30:00Z = 17:30 Moscow (2026-12), 18:30 Samara (2026-12), 00:30+1 Vladivostok (2027-01)
		const vladivostokNewYear = new Date("2026-12-31T14:30:00.000Z");
		assert.equal(clinicMonthYm("Europe/Moscow", vladivostokNewYear), "2026-12");
		assert.equal(clinicMonthYm("Europe/Samara", vladivostokNewYear), "2026-12");
		assert.equal(clinicMonthYm("Asia/Vladivostok", vladivostokNewYear), "2027-01");

		// 2026-12-31T20:30:00Z = 23:30 Moscow (2026-12), 00:30+1 Samara (2027-01), 06:30+1 Vladivostok (2027-01)
		const samaraNewYear = new Date("2026-12-31T20:30:00.000Z");
		assert.equal(clinicMonthYm("Europe/Moscow", samaraNewYear), "2026-12");
		assert.equal(clinicMonthYm("Europe/Samara", samaraNewYear), "2027-01");
		assert.equal(clinicMonthYm("Asia/Vladivostok", samaraNewYear), "2027-01");

		// Real PG18 settlement proof: ORG_A (Asia/Vladivostok) order created at 2026-12-31T14:30:00Z
		// MUST NOT appear in 2026-12 (UTC month) and MUST settle cleanly in 2027-01 (Vladivostok month).
		const tzPartnerId = fixtureUuid(NS, 301);
		const tzOrderId = fixtureUuid(NS, 302);
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(dentalLabPartners).values({
				id: tzPartnerId,
				organizationId: ORG_A,
				name: "ООО Таймзона ЗТЛ 08X",
				defaultSlaDays: 5,
				anonymizePatientFio: true,
				status: "active",
			});
			await tx.insert(labOrders).values({
				id: tzOrderId,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				doctorId: DOCTOR_A,
				doctorName: "Ортопед Волков А.И.",
				labPartnerId: tzPartnerId,
				orderNumber: "ЗТЛ-08X-TZ",
				secureToken: `sec_${tzOrderId}`,
				toothFdi: "16",
				material: "ZrO2",
				colorVita: "A2",
				status: "completed",
				priceKopecks: 3_000_000n,
				labCostKopecks: 1_200_000n,
				isWarranty: false,
				createdAt: vladivostokNewYear,
			});
		});

		await assert.rejects(
			withTenantWriteCtx(ORG_A, (tx) =>
				generateLabSettlementAct(tx, ORG_A, OWNER_A, {
					labPartnerId: tzPartnerId,
					periodYm: "2026-12",
				}),
			),
			/Нет неучтённых нарядов/,
		);

		const act = await withTenantWriteCtx(ORG_A, (tx) =>
			generateLabSettlementAct(tx, ORG_A, OWNER_A, {
				labPartnerId: tzPartnerId,
				periodYm: clinicMonthYm("Asia/Vladivostok", vladivostokNewYear),
			}),
		);
		assert.equal(act.periodYm, "2027-01");
		assert.equal(act.grossCostKopecks, 1_200_000n);
		assert.equal(act.netPayableKopecks, 1_200_000n);
	});
});
