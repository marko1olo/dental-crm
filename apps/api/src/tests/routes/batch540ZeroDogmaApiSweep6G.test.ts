/**
 * batch540ZeroDogmaApiSweep6G.test.ts
 *
 * Verifies Batch540 Zero-Dogma API Sweep invariants against real PostgreSQL 18 + live modules:
 * 1. 0 active chairs never fabricates 1 chair across financialPnl, managerialPnlEngine,
 *    managerReportsRoutes, onboardingV2Routes, networkConsolidatedPnlService, and digestOpsFormatters.
 * 2. Missing expirationDate on acceptance-waybill & receiveGoodsReceiptInvoice never writes +3 years,
 *    flags metadata.expirationUnknown=true, and preserves explicit supplier dates.
 * 3. STERILIZATION_PACKAGING_TYPES uses neutral "Стерильная упаковка (...)" labels with unchanged keys.
 * 4. Timezone fallback modules use DEFAULT_CLINIC_TIMEZONE and preserve explicit non-MSK timezones.
 * 5. routeResolver parses amountRub strictly (rejects trailing garbage, >2 decimals, negatives).
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { DEFAULT_CLINIC_TIMEZONE, formatInClinicTz, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import { calculateManagerialPnl } from "../../../../../packages/shared/src/finance/managerialPnlEngine.js";
import { calculateExecutiveKpisSummary } from "../../../../../packages/shared/src/analytics/executiveModules/revenueKpiAggregator.js";
import { MARKETING_SOURCES } from "../../../../../packages/shared/src/marketing/marketingSources.js";
import { STERILIZATION_PACKAGING_TYPES } from "../../../../../packages/shared/src/schemas/labOrderAndSterilizationSchemas.js";
import { resolveClinicRoute } from "../../../../web/src/router/routeResolver.js";
import { registerFinancialPnlRoutes } from "../../routes/financialPnl.js";
import { registerManagerReportsRoutes } from "../../routes/managerReportsRoutes.js";
import { registerOnboardingV2Routes } from "../../routes/onboarding/onboardingV2Routes.js";
import { inventoryRoutes } from "../../routes/inventory.js";
import { inventoryQuery } from "../../db/inventoryQuery.js";
import {
	chairs,
	clinics,
	fiscalSagaAttempts,
	inventoryItems,
	inventoryTransactions,
	organizations,
	stockBatches,
	users,
} from "../../db/schema.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { generateUpd503Xml } from "../../services/edo/edoModules/upd503Xml.pure.js";
import { buildCommerceMlPackage } from "../../services/finance/commerceMl/modules/packageBuilder.js";
import { issueCorrectionReceiptForSaga } from "../../services/fiscal/paymentFiscalSagaService.js";
import { sanitizeDirtyMisExport } from "../../services/imports/dirtyDataSanitizer.js";
import {
	buildDryRunReconciliationReport,
	tortureImportRequestSchema,
} from "../../services/imports/dryRunReconciliationReport.js";
import { buildTrojanRevenueAuditFromSanitized } from "../../services/imports/trojanRevenueAuditPdf.js";
import {
	getDefaultExpirationDate,
	resolveUnknownExpirationPlaceholder,
} from "../../services/inventory/fefo/dateUtils.js";
import { loadClinicCloudKktContextInTx } from "../../services/kkt/providers/cloudKktFactory.js";
import { ModulKassaAdapter } from "../../services/kkt/providers/modulKassaAdapter.js";
import { isRussianBusinessDay } from "../../services/medlegal/egiszSlaAndBatchService.js";
import { getNetworkConsolidatedPnlInTx } from "../../services/network/networkConsolidatedPnlService.js";
import { formatChairOccupancyReportResult } from "../../services/telegram/staffCockpit/digestModules/digestOpsFormatters.pure.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const ORG_ZERO_CHAIRS = fixtureUuid("batch540ZeroDogmaApiSweep6G", 1);
const CLINIC_VLAT = fixtureUuid("batch540ZeroDogmaApiSweep6G", 2);
const OWNER_USER_ID = fixtureUuid("batch540ZeroDogmaApiSweep6G", 3);
const ITEM_UNKNOWN_EXP = fixtureUuid("batch540ZeroDogmaApiSweep6G", 4);
const ITEM_EXPLICIT_EXP = fixtureUuid("batch540ZeroDogmaApiSweep6G", 5);
const ITEM_DIRECT_GR = fixtureUuid("batch540ZeroDogmaApiSweep6G", 6);
const ALL_ORGS = [ORG_ZERO_CHAIRS];

describe("Batch540 Zero-Dogma API Sweep (6G PG18 + pure modules)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let staffToken = "";

	before(async () => {
		await purgeFixtureOrganizations(ALL_ORGS);

		await withFixtureTenant(ORG_ZERO_CHAIRS, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ZERO_CHAIRS,
				name: "Батч540 Тестовая клиника",
				inn: "7707083893",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_VLAT,
				organizationId: ORG_ZERO_CHAIRS,
				name: "Филиал Владивосток",
				timezone: "Asia/Vladivostok",
			});
			await tx.insert(users).values({
				id: OWNER_USER_ID,
				organizationId: ORG_ZERO_CHAIRS,
				fullName: "Тестов Руководитель",
				role: "owner",
				isActive: true,
			});
			await tx.insert(inventoryItems).values([
				{
					id: ITEM_UNKNOWN_EXP,
					organizationId: ORG_ZERO_CHAIRS,
					name: "Расходник без срока B540",
					unit: "шт",
					stockQuantity: "0",
					currentQty: "0",
					lotNumber: null,
					expirationDate: null,
				},
				{
					id: ITEM_EXPLICIT_EXP,
					organizationId: ORG_ZERO_CHAIRS,
					name: "Расходник с датой B540",
					unit: "шт",
					stockQuantity: "0",
					currentQty: "0",
					lotNumber: null,
					expirationDate: null,
				},
				{
					id: ITEM_DIRECT_GR,
					organizationId: ORG_ZERO_CHAIRS,
					name: "Расходник накладная B540",
					unit: "шт",
					stockQuantity: "0",
					currentQty: "0",
					lotNumber: null,
					expirationDate: null,
				},
			]);
		});

		clinicToken = signToken(
			{ organizationId: ORG_ZERO_CHAIRS, role: "clinic" },
			authTokenSecret(),
		);
		const session = await issueStaffSession({
			organizationId: ORG_ZERO_CHAIRS,
			user: {
				id: OWNER_USER_ID,
				role: "owner",
				fullName: "Тестов Руководитель",
			},
		});
		staffToken = session.staffToken;

		app = Fastify();
		await app.register(registerFinancialPnlRoutes);
		await app.register(registerManagerReportsRoutes);
		await app.register(registerOnboardingV2Routes);
		await app.register(inventoryRoutes, { prefix: "/api/inventory" });
		await app.ready();
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations(ALL_ORGS);
	});

	function authHeaders(extra?: Record<string, string>) {
		return {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
			...extra,
		};
	}

	it("1. 0 active chairs returns null ratios and [] chairs instead of fabricating 1 chair", async () => {
		// 1a. Pure shared managerialPnlEngine (live source)
		const emptyPnl = calculateManagerialPnl({
			period: { from: "2026-08-01", to: "2026-08-31" },
			payments: [{ amountRub: 10000, department: "therapy" }],
			expenses: [{ reasonId: 12, amountRub: 5000 }],
			chairEconomics: { activeChairsCount: 0, occupiedHours: 3, chairs: [] },
		});
		assert.equal(emptyPnl.chairEconomics.activeChairsCount, 0);
		assert.equal(emptyPnl.chairEconomics.totalOperatingHours, 0);
		assert.equal(emptyPnl.chairEconomics.totalOccupiedHours, 3);
		assert.equal(emptyPnl.chairEconomics.chairOccupancyRatePct, null);
		assert.equal(emptyPnl.chairEconomics.costPerAvailableChairHourRub, null);
		assert.equal(emptyPnl.chairEconomics.costPerOccupiedChairHourRub, null);
		assert.equal(emptyPnl.chairEconomics.revenuePerChairRub, null);
		assert.equal(emptyPnl.chairEconomics.profitPerChairRub, null);
		assert.deepEqual(emptyPnl.chairEconomics.chairs, []);

		const twoChairPnl = calculateManagerialPnl({
			period: { from: "2026-08-01", to: "2026-08-31" },
			payments: [{ amountRub: 10000, department: "therapy" }],
			expenses: [{ reasonId: 12, amountRub: 5000 }],
			chairEconomics: { activeChairsCount: 2, operatingDays: 20, operatingHoursPerDay: 10 },
		});
		assert.equal(twoChairPnl.chairEconomics.activeChairsCount, 2);
		assert.equal(twoChairPnl.chairEconomics.totalOperatingHours, 400);
		assert.equal(twoChairPnl.chairEconomics.revenuePerChairRub, 5000);

		// 1b. GET /api/reports/pnl on 0-chair PG18 org
		const pnlRes = await app.inject({
			method: "GET",
			url: "/api/reports/pnl?from=2026-08-01&to=2026-08-31",
			headers: authHeaders(),
		});
		assert.equal(pnlRes.statusCode, 200, pnlRes.body);
		const pnlCe = pnlRes.json<{
			data: {
				chairEconomics: {
					activeChairsCount: number;
					totalOperatingHours: number;
					chairOccupancyRatePct: number | null;
					costPerAvailableChairHourRub: number | null;
					costPerOccupiedChairHourRub: number | null;
					revenuePerChairRub: number | null;
					profitPerChairRub: number | null;
					chairs: unknown[];
				};
			};
		}>().data.chairEconomics;
		assert.equal(pnlCe.activeChairsCount, 0);
		assert.equal(pnlCe.totalOperatingHours, 0);
		assert.equal(pnlCe.chairOccupancyRatePct, null);
		assert.equal(pnlCe.costPerAvailableChairHourRub, null);
		assert.equal(pnlCe.costPerOccupiedChairHourRub, null);
		assert.equal(pnlCe.revenuePerChairRub, null);
		assert.equal(pnlCe.profitPerChairRub, null);
		assert.deepEqual(pnlCe.chairs, []);

		// 1c. GET /api/v1/manager/reports/chair-occupancy on 0-chair PG18 org
		const occRes = await app.inject({
			method: "GET",
			url: "/api/v1/manager/reports/chair-occupancy?from=2026-08-01&to=2026-08-31",
			headers: authHeaders(),
		});
		assert.equal(occRes.statusCode, 200, occRes.body);
		const occData = occRes.json<{
			data: {
				totalChairsCount: number;
				availableMinutes: number;
				chairOccupancyPercent: number | null;
				chairOccupancyStatus: string | null;
			};
		}>().data;
		assert.equal(occData.totalChairsCount, 0);
		assert.equal(occData.availableMinutes, 0);
		assert.equal(occData.chairOccupancyPercent, null);
		assert.equal(occData.chairOccupancyStatus, null);

		// 1d. POST /api/onboarding/v2/ai-preview with explicit empty chairs: []
		const previewEmptyRes = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/ai-preview",
			headers: authHeaders(),
			payload: { clinicName: "Пустая практика", chairs: [] },
		});
		assert.equal(previewEmptyRes.statusCode, 200, previewEmptyRes.body);
		const previewEmpty = previewEmptyRes.json<{ chairsCount: number; chairs: string[] }>();
		assert.equal(previewEmpty.chairsCount, 0);
		assert.deepEqual(previewEmpty.chairs, []);

		const previewPositiveRes = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/ai-preview",
			headers: authHeaders(),
			payload: { clinicName: "Практика 2", chairsCount: 2 },
		});
		assert.equal(previewPositiveRes.statusCode, 200, previewPositiveRes.body);
		assert.equal(previewPositiveRes.json<{ chairsCount: number }>().chairsCount, 2);

		// 1e. getNetworkConsolidatedPnlInTx: 0 chairs -> utilizationBps === null; 1 chair -> numeric bps
		const netZero = await withTenantReadCtx(ORG_ZERO_CHAIRS, (tx) =>
			getNetworkConsolidatedPnlInTx(tx, {
				organizationId: ORG_ZERO_CHAIRS,
				query: { from: "2026-08-01", to: "2026-08-31" },
			}),
		);
		assert.equal(netZero.branches[0]?.activeChairsCount, 0);
		assert.equal(netZero.branches[0]?.utilizationBps, null);

		const tempChairId = randomUUID();
		await withFixtureTenant(ORG_ZERO_CHAIRS, async (tx) => {
			await tx.insert(chairs).values({
				id: tempChairId,
				organizationId: ORG_ZERO_CHAIRS,
				clinicId: CLINIC_VLAT,
				name: "Кабинет B540",
				isActive: true,
			});
		});
		try {
			// Without explicit clinicSchedule -> utilizationBps stays null (no fabricated 12h/day dogma)
			const netOneNoSchedule = await withTenantReadCtx(ORG_ZERO_CHAIRS, (tx) =>
				getNetworkConsolidatedPnlInTx(tx, {
					organizationId: ORG_ZERO_CHAIRS,
					query: { from: "2026-08-01", to: "2026-08-31" },
				}),
			);
			assert.equal(netOneNoSchedule.branches[0]?.activeChairsCount, 1);
			assert.equal(netOneNoSchedule.branches[0]?.utilizationBps, null);

			// With explicit clinicSchedule -> numeric utilizationBps computed from working hours
			await withFixtureTenant(ORG_ZERO_CHAIRS, async (tx) => {
				await tx
					.update(organizations)
					.set({
						clinicSchedule: {
							workdayStart: "09:00",
							workdayEnd: "21:00",
							workingDays: [1, 2, 3, 4, 5, 6],
						},
					})
					.where(eq(organizations.id, ORG_ZERO_CHAIRS));
			});
			const netOne = await withTenantReadCtx(ORG_ZERO_CHAIRS, (tx) =>
				getNetworkConsolidatedPnlInTx(tx, {
					organizationId: ORG_ZERO_CHAIRS,
					query: { from: "2026-08-01", to: "2026-08-31" },
				}),
			);
			assert.equal(netOne.branches[0]?.activeChairsCount, 1);
			assert.equal(typeof netOne.branches[0]?.utilizationBps, "number");
		} finally {
			await withFixtureTenant(ORG_ZERO_CHAIRS, async (tx) => {
				await tx.delete(chairs).where(eq(chairs.id, tempChairId));
				await tx
					.update(organizations)
					.set({ clinicSchedule: null })
					.where(eq(organizations.id, ORG_ZERO_CHAIRS));
			});
		}

		// 1f. Telegram digestOpsFormatters.pure
		const zeroDigest = formatChairOccupancyReportResult({
			targetDate: "2026-08-15",
			crmBaseUrl: "https://crm.local",
			totalChairs: 0,
			totalBookedMinutes: 0,
			perChairStats: [],
			dbUnavailable: false,
		});
		assert.equal(zeroDigest.totalChairs, 0);
		assert.equal(zeroDigest.occupancyPercent, null);
		assert.match(zeroDigest.text, /не настроены/);

		const twoChairDigest = formatChairOccupancyReportResult({
			targetDate: "2026-08-15",
			crmBaseUrl: "https://crm.local",
			totalChairs: 2,
			totalBookedMinutes: 600,
			perChairStats: [{ name: "Кабинет 1", minutes: 600, count: 5 }],
			dbUnavailable: false,
		});
		assert.equal(twoChairDigest.occupancyPercent, 50);

		// 1g. Shared revenueKpiAggregator (live source from Batch535 tail)
		const zeroExecKpis = calculateExecutiveKpisSummary({
			period: "month",
			totalRevenueKopecks: 0,
			totalRevenuePlanKopecks: 0,
			primaryRevenueKopecks: 0,
			repeatRevenueKopecks: 0,
			primaryPatientsCount: 0,
			repeatPatientsCount: 0,
			totalMarketingSpendKopecks: 0,
			historicalCohortLtvKopecks: 0,
			totalOccupiedMinutes: 0,
			totalAvailableMinutes: 0,
			totalChairsCount: 0,
			totalLeadsCount: 0,
			aiExaminedLeadsCount: 0,
			totalSanitationCount: 0,
			totalCompletedVisits: 0,
			activeDoctorsCount: 0,
			cancelledVisitsCount: 0,
			noShowVisitsCount: 0,
		});
		assert.equal(zeroExecKpis.totalChairsCount, 0);
	});

	it("2. Missing expirationDate on acceptance-waybill & receiveGoodsReceiptInvoice never writes +3y and flags expirationUnknown", async () => {
		const expectedSentinel = resolveUnknownExpirationPlaceholder("Asia/Vladivostok");
		const fakePlus3Years = getDefaultExpirationDate(3, "Asia/Vladivostok");

		const res = await app.inject({
			method: "POST",
			url: `/api/inventory/${ORG_ZERO_CHAIRS}/acceptance-waybill`,
			headers: authHeaders({ "Idempotency-Key": randomUUID() }),
			payload: {
				waybillNumber: `WB-B540-${randomUUID().slice(0, 8)}`,
				supplierName: "Поставщик B540",
				receiptDate: "2026-12-30",
				items: [
					{
						inventoryItemId: ITEM_UNKNOWN_EXP,
						name: "Расходник без срока B540",
						unit: "шт",
						quantity: 3,
						unitPriceKopecks: 15000,
					},
					{
						inventoryItemId: ITEM_EXPLICIT_EXP,
						name: "Расходник с датой B540",
						unit: "шт",
						quantity: 2,
						unitPriceKopecks: 20000,
						expirationDate: "2029-07-15",
					},
				],
			},
		});
		assert.equal(res.statusCode, 201, res.body);
		const body = res.json<{
			items: Array<{
				inventoryItemId: string;
				batchId: string;
				expirationDate: string | null;
				expirationUnknown: boolean;
			}>;
		}>();
		const unknownItem = body.items.find((i) => i.inventoryItemId === ITEM_UNKNOWN_EXP);
		const explicitItem = body.items.find((i) => i.inventoryItemId === ITEM_EXPLICIT_EXP);
		assert.ok(unknownItem && explicitItem);
		assert.equal(unknownItem.expirationDate, null);
		assert.equal(unknownItem.expirationUnknown, true);
		assert.equal(explicitItem.expirationDate, "2029-07-15");
		assert.equal(explicitItem.expirationUnknown, false);

		await withFixtureTenant(ORG_ZERO_CHAIRS, async (tx) => {
			const [uBatch] = await tx
				.select()
				.from(stockBatches)
				.where(eq(stockBatches.id, unknownItem.batchId))
				.limit(1);
			assert.equal(uBatch?.expirationDate, expectedSentinel);
			assert.notEqual(uBatch?.expirationDate, fakePlus3Years);

			const [uTx] = await tx
				.select()
				.from(inventoryTransactions)
				.where(eq(inventoryTransactions.batchId, unknownItem.batchId))
				.limit(1);
			assert.equal(uTx?.metadata?.expirationUnknown, true);
			assert.match(uTx?.notes ?? "", /Срок годности не указан/);

			const [eBatch] = await tx
				.select()
				.from(stockBatches)
				.where(eq(stockBatches.id, explicitItem.batchId))
				.limit(1);
			assert.equal(eBatch?.expirationDate, "2029-07-15");

			const [eTx] = await tx
				.select()
				.from(inventoryTransactions)
				.where(eq(inventoryTransactions.batchId, explicitItem.batchId))
				.limit(1);
			assert.equal(eTx?.metadata?.expirationUnknown, undefined);

			const directRes = await inventoryQuery.receiveGoodsReceiptInvoice(tx, {
				organizationId: ORG_ZERO_CHAIRS,
				invoiceNumber: `WB-GR-${randomUUID().slice(0, 8)}`,
				items: [
					{
						inventoryItemId: ITEM_DIRECT_GR,
						batchNumber: "",
						expirationDate: "",
						quantity: 4,
						unitCostRub: 100,
					},
				],
			});
			const grBatch = directRes.batches[0];
			assert.ok(grBatch);
			assert.equal(grBatch.expirationDate, expectedSentinel);
			assert.notEqual(grBatch.expirationDate, fakePlus3Years);

			const fetchedBatches = await inventoryQuery.getStockBatches(
				ORG_ZERO_CHAIRS,
				{ itemIds: [ITEM_UNKNOWN_EXP, ITEM_EXPLICIT_EXP, ITEM_DIRECT_GR] },
				tx,
			);
			const fUnknown = fetchedBatches.find((b) => b.id === unknownItem.batchId);
			const fExplicit = fetchedBatches.find((b) => b.id === explicitItem.batchId);
			const fDirect = fetchedBatches.find((b) => b.id === grBatch.id);
			assert.equal(fUnknown?.expirationUnknown, true);
			assert.equal(fUnknown?.expirationDate, null);
			assert.equal(fExplicit?.expirationUnknown, false);
			assert.equal(fExplicit?.expirationDate, "2029-07-15");
			assert.equal(fDirect?.expirationUnknown, true);
			assert.equal(fDirect?.expirationDate, null);
		});
	});

	it("3. STERILIZATION_PACKAGING_TYPES uses neutral packaging labels and preserves keys", () => {
		assert.equal(
			STERILIZATION_PACKAGING_TYPES.kraft_heat_sealed.label,
			"Стерильная упаковка (термосварка)",
		);
		assert.equal(
			STERILIZATION_PACKAGING_TYPES.kraft_self_adhesive.label,
			"Стерильная упаковка (самоклеящаяся)",
		);
		assert.equal(STERILIZATION_PACKAGING_TYPES.kraft_heat_sealed.shelfLifeDays, 50);
		assert.equal(STERILIZATION_PACKAGING_TYPES.kraft_self_adhesive.shelfLifeDays, 30);
		for (const entry of Object.values(STERILIZATION_PACKAGING_TYPES)) {
			assert.equal(
				/крафт-пакет/i.test(entry.label),
				false,
				`Unexpected legacy label: ${entry.label}`,
			);
		}
		const igSource = MARKETING_SOURCES.find((s) => s.channelKey === "instagram");
		assert.ok(igSource);
		assert.equal(igSource.optInOnly, true);
		assert.equal(/инстаграм/i.test(igSource.nameRu), false);
	});

	it("4. Timezone fallbacks use DEFAULT_CLINIC_TIMEZONE and preserve explicit Asia/Vladivostok", async () => {
		// 4a. egiszSlaAndBatchService: Friday 2026-03-06T18:00:00Z is still Friday in Moscow (true), Saturday in Vladivostok (false)
		const boundaryInstant = new Date("2026-03-06T18:00:00.000Z");
		assert.equal(isRussianBusinessDay(boundaryInstant, { timeZone: "Asia/Vladivostok" }), false);
		assert.equal(isRussianBusinessDay(boundaryInstant, { timeZone: DEFAULT_CLINIC_TIMEZONE }), true);

		// 4b. dryRunReconciliationReport schema default & explicit TZ
		const parsedSchema = tortureImportRequestSchema.parse({});
		assert.equal(parsedSchema.clinicTimezone, DEFAULT_CLINIC_TIMEZONE);
		const recReport = buildDryRunReconciliationReport({
			clinicName: "Тест",
			sourceSystem: "ident",
			clinicTimezone: "Asia/Vladivostok",
			oldSnapshot: { advancesKopecks: 0n, debtsKopecks: 0n, patientsCount: 0, visitsCount: 0, plansCount: 0, imagingCount: 0 },
			dryRunSnapshot: { advancesKopecks: 0n, debtsKopecks: 0n, patientsCount: 0, visitsCount: 0, plansCount: 0, imagingCount: 0 },
		});
		assert.equal(recReport.generatedDateIso, getClinicTodayYmd("Asia/Vladivostok"));

		// 4c. dirtyDataSanitizer + trojanRevenueAuditPdf preserve Asia/Vladivostok
		const sanitized = await sanitizeDirtyMisExport({
			kind: "dataset",
			dataset: {
				sourceName: "b540",
				clinicTimezone: "Asia/Vladivostok",
				patients: [],
				visits: [],
				treatmentPlans: [],
			},
		});
		const audit = buildTrojanRevenueAuditFromSanitized({
			clinicName: "Тест",
			sourceSystem: "ident",
			clinicTimezone: "Asia/Vladivostok",
			sanitized,
		});
		assert.equal(audit.generatedDateIso, getClinicTodayYmd("Asia/Vladivostok"));

		// 4d. upd503Xml.pure
		const updRes = generateUpd503Xml({
			documentNumber: "UPD-B540",
			documentDateIso: "2026-12-30",
			documentFunction: "СЧФДОП",
			clinicTimeZone: "Asia/Vladivostok",
			seller: { kind: "legal", name: "ООО Продавец", inn: "7707083893" },
			buyer: { kind: "legal", name: "ООО Покупатель", inn: "7707083894" },
			signatoryName: "Иванов Иван",
			lines: [
				{
					name: "Услуга",
					quantity: 1,
					unitPriceExclVatKopecks: 10000n,
					netExclVatKopecks: 10000n,
					vatRateLabel: "без НДС",
					vatAmountKopecks: 0n,
					totalWithVatKopecks: 10000n,
				},
			],
		});
		assert.match(updRes.xml, /ВерсФорм="5\.03"/);

		// 4e. ModulKassaAdapter uses explicit Asia/Vladivostok checkoutDateTime
		let capturedCheckoutDateTime = "";
		const adapter = new ModulKassaAdapter({
			organizationId: ORG_ZERO_CHAIRS,
			username: "u",
			password: "p",
			transport: {
				fetchFn: async (_url, init) => {
					const parsed: unknown = JSON.parse(String(init?.body ?? "{}"));
					if (parsed && typeof parsed === "object" && "checkoutDateTime" in parsed) {
						const rawVal = Reflect.get(parsed, "checkoutDateTime");
						capturedCheckoutDateTime = typeof rawVal === "string" ? rawVal : "";
					}
					return new Response(
						JSON.stringify({ id: "mk-1", status: "PENDING" }),
						{ status: 200, headers: { "Content-Type": "application/json" } },
					);
				},
			},
		});
		await adapter.createReceipt({
			organizationId: ORG_ZERO_CHAIRS,
			externalRequestId: randomUUID(),
			operationType: "income",
			taxSystem: "usn_income",
			companyInn: "7707083893",
			customerContact: "patient@example.com",
			clinicTimeZone: "Asia/Vladivostok",
			items: [
				{
					name: "Консультация",
					quantity: 1,
					unitPriceKopecks: 10000n,
					vatRate: "none",
					paymentMethod: "full_payment",
					paymentSubject: "service",
				},
			],
			tenders: {
				cashKopecks: 10000n,
				cardKopecks: 0n,
				sbpKopecks: 0n,
				advanceKopecks: 0n,
				creditKopecks: 0n,
			},
		});
		const expectedVlatLocal = formatInClinicTz(new Date(), "Asia/Vladivostok", "ISO_LOCAL").slice(0, 13);
		assert.equal(capturedCheckoutDateTime.slice(0, 13), expectedVlatLocal);

		// 4f. cloudKktFactory loads explicit Asia/Vladivostok from clinics table
		const kktCtx = await withTenantReadCtx(ORG_ZERO_CHAIRS, (tx) =>
			loadClinicCloudKktContextInTx(tx, ORG_ZERO_CHAIRS, "cloud_kassir", {
				allowEnvFallback: true,
			}).catch((err: unknown) => err),
		);
		assert.ok(kktCtx instanceof Error, "Unconfigured cloud KKT must throw CloudKktConfigError without silent defaults");
		const origPub = process.env.CLOUDKASSIR_PUBLIC_ID;
		const origSec = process.env.CLOUDKASSIR_API_SECRET;
		process.env.CLOUDKASSIR_PUBLIC_ID = "pk_test_b540";
		process.env.CLOUDKASSIR_API_SECRET = "sk_test_b540";
		try {
			const loaded = await withTenantReadCtx(ORG_ZERO_CHAIRS, (tx) =>
				loadClinicCloudKktContextInTx(tx, ORG_ZERO_CHAIRS, "cloud_kassir", {
					allowEnvFallback: true,
				}),
			);
			assert.equal(loaded.clinicTimeZone, "Asia/Vladivostok");
		} finally {
			if (origPub === undefined) delete process.env.CLOUDKASSIR_PUBLIC_ID;
			else process.env.CLOUDKASSIR_PUBLIC_ID = origPub;
			if (origSec === undefined) delete process.env.CLOUDKASSIR_API_SECRET;
			else process.env.CLOUDKASSIR_API_SECRET = origSec;
		}

		// 4g. CommerceML packageBuilder runs cleanly with Asia/Vladivostok clinic
		const cml = await buildCommerceMlPackage(
			{
				organizationId: ORG_ZERO_CHAIRS,
				startDateIso: "2026-08-01",
				endDateIso: "2026-08-31",
				includeMedicalActs: false,
				includePayroll: false,
			},
			undefined,
			{ persistExportRecord: false },
		);
		assert.equal(cml.package.exportPeriodStartIso, "2026-08-01");

		// 4h. paymentFiscalSagaService issueCorrectionReceiptForSaga honors Asia/Vladivostok
		const sagaId = randomUUID();
		await withFixtureTenant(ORG_ZERO_CHAIRS, async (tx) => {
			await tx.insert(fiscalSagaAttempts).values({
				id: sagaId,
				organizationId: ORG_ZERO_CHAIRS,
				operationType: "sell",
				attemptEpoch: 1,
				externalRequestId: randomUUID(),
				idempotencyKey: `b540-saga-${randomUUID()}`,
				state: "KKT_UNKNOWN_TIMEOUT",
				receiptTotalKopecks: 10000n,
				payloadSha256: "a".repeat(64),
				receiptPayloadSnapshot: { test: true },
			});
		});
		let capturedTag1178 = "";
		await issueCorrectionReceiptForSaga({
			organizationId: ORG_ZERO_CHAIRS,
			sagaAttemptId: sagaId,
			clinicTimezone: "Asia/Vladivostok",
			runReadTx: (fn) => withTenantReadCtx(ORG_ZERO_CHAIRS, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_ZERO_CHAIRS, fn),
			request: { correctionBasis: "self_initiated" },
			transport: {
				sendReceipt: async ({ payload }) => {
					const basis = Reflect.get(payload, "tag1174_correctionBasis");
					if (basis && typeof basis === "object") {
						const rawDate = Reflect.get(basis, "tag1178_correctionDate");
						capturedTag1178 = typeof rawDate === "string" ? rawDate : "";
					}
					return { status: "confirmed", fnNumber: "9999", fdNumber: 1, fpd: "1234" };
				},
				probeUnknownReceipt: async () => ({ outcome: "still_pending_ambiguous" }),
			},
		});
		assert.equal(capturedTag1178, getClinicTodayYmd("Asia/Vladivostok"));
	});

	it("5. routeResolver parses amountRub strictly without parseFloat garbage truncation", () => {
		const validInt = resolveClinicRoute("", "#cashbox?amountRub=1500");
		assert.equal(validInt.studio?.kind === "cashbox" ? validInt.studio.amountKopecks : null, 150000);

		const validComma = resolveClinicRoute("", "#cashbox?amountRub=1500,50");
		assert.equal(validComma.studio?.kind === "cashbox" ? validComma.studio.amountKopecks : null, 150050);

		const validSpace = resolveClinicRoute("", "#cashbox?amountRub=1%20500,50");
		assert.equal(validSpace.studio?.kind === "cashbox" ? validSpace.studio.amountKopecks : null, 150050);

		const zero = resolveClinicRoute("", "#cashbox?amountRub=0");
		assert.equal(zero.studio?.kind === "cashbox" ? zero.studio.amountKopecks : null, 0);

		for (const bad of ["1500abc", "1500.555", "-100", "Infinity", "NaN"]) {
			const parsed = resolveClinicRoute("", `#cashbox?amountRub=${encodeURIComponent(bad)}`);
			assert.equal(
				parsed.studio?.kind === "cashbox" ? parsed.studio.amountKopecks : "WRONG",
				undefined,
				`Bad amountRub=${bad} must resolve to undefined`,
			);
		}
	});
});
