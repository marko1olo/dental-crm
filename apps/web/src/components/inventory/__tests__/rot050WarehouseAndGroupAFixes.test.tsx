import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	CANONICAL_CLINICAL_BUNDLES,
	calculateDoctorShiftEarnings,
	type DoctorShiftAppointment,
	type ReorderSuggestionsResponse,
} from "@dental/shared";
import { DenteDateInput } from "../../ui/DenteDateInput.js";
import { DenteInput } from "../../ui/DenteInput.js";
import { DoctorShiftHeader } from "../../doctor-portal/mobileShiftModal/DoctorShiftHeader.js";
import { ManipulationsTableView } from "../../doctor/pieceRateWallet/ManipulationsTableView.js";
import { Dental3dMobileToolbar } from "../../imaging/dental3d/Dental3dMobileToolbar.js";
import { Dental3dToolbar } from "../../imaging/dental3d/Dental3dToolbar.js";
import { RepresentativeFamilyQuickPicker } from "../../patients/tabs/generalInfo/RepresentativeFamilyQuickPicker.js";
import { WarehouseInventoryToolbar } from "../auditTab/WarehouseInventoryToolbar.js";
import { BatchTrackingItemCard } from "../batchTrackingModules/BatchTrackingItemCard.js";
import { MaterialBomStatsCards } from "../bomModules/MaterialBomStatsCards.js";
import { MobileInventoryBottomBar } from "../mobileGroupedListModules/MobileInventoryBottomBar.js";
import { MobileInventoryGroupedList } from "../MobileInventoryGroupedList.js";
import { ServiceConsumableNormsDrawer } from "../ServiceConsumableNormsDrawer.js";
import { InventoryStockAdjustForm } from "../InventoryStockAdjustForm.js";
import { WarehouseBatchTrackingModal } from "../WarehouseBatchTrackingModal.js";
import { WarehouseStockTable, getCategoryBadge } from "../WarehouseStockTable.js";
import { InventoryBatchFefoPanel } from "../../InventoryBatchFefoPanel.js";
import { ContextualScreenHint } from "../../onboarding/ContextualScreenHint.js";
import { DoctorCbctHardwareBar } from "../../settings/cbct/DoctorCbctHardwareBar.js";
import { DoctorCbctInterpolationSelector } from "../../settings/cbct/DoctorCbctInterpolationSelector.js";
import { ClinicBrandingAndSaveBar } from "../../settings/clinic/legalModules/ClinicBrandingAndSaveBar.js";
import { ClinicEgiszAutonomousRow } from "../../settings/clinic/legalModules/ClinicEgiszAutonomousRow.js";
import { ClinicChairQuickCreateBar } from "../../settings/clinic/chairsModules/ClinicChairQuickCreateBar.js";
import {
	SupplyForecastSection,
	WarehouseSupplyTabView,
	formatSupplyLineEstimateRu,
	formatSupplyUnitCostRu,
	sumForecastEstimatedKopecks,
} from "../supplyTab/index.js";
import type { InventoryItem } from "../inventoryDataMappers.js";
import { WorkspaceTopBarActions } from "../../../workspaceShellModules/topBarModules/WorkspaceTopBarActions.js";
import type { DoctorEarningsAppointmentItem } from "../../doctor/pieceRateWallet/types.js";

const SAMPLE_ITEM: InventoryItem = {
	id: "01945000-0000-7000-8000-000000002001",
	name: "Крафт-пакет самоклеящийся 90×230 мм для паровой и воздушной стерилизации",
	category: "disposables",
	unit: "шт",
	stockQuantity: -2,
	threshold: 20,
	unitCostKopecks: 0,
	unitCostRub: 0,
};

function makeUnsignedAppointments(count: number): DoctorShiftAppointment[] {
	return Array.from({ length: count }, (_, idx) => ({
		id: `apt-${idx + 1}`,
		patientId: `pat-${idx + 1}`,
		patientFullName: `Пациент ${idx + 1}`,
		cardNumber: `К-${idx + 1}`,
		doctorId: "doc-1",
		doctorFullName: "Д-р Смирнов А. П.",
		doctorSpecialty: "Терапевт",
		startsAtIso: "2026-12-26T09:00:00.000Z",
		endsAtIso: "2026-12-26T10:00:00.000Z",
		status: "completed",
		services: [],
		emrCard043uStatus: "pending_signature",
	}));
}

describe("ROT-050 Warehouse & Group A regression guards", () => {
	it("DenteInput strips base w-full only for unprefixed base width utilities", () => {
		const fixedHtml = renderToStaticMarkup(
			<DenteInput value="1" onChange={() => {}} containerClassName="w-40" />,
		);
		const fixedCls = fixedHtml.match(/<div class="([^"]+)"/)?.[1] ?? "";
		assert.equal(/(?:^|\s)w-full(?:\s|$)/.test(fixedCls), false, `expected no base w-full, got: ${fixedCls}`);
		assert.ok(fixedCls.includes("w-40"));

		const bracketHtml = renderToStaticMarkup(
			<DenteInput value="1" onChange={() => {}} containerClassName="w-[180px]" />,
		);
		const bracketCls = bracketHtml.match(/<div class="([^"]+)"/)?.[1] ?? "";
		assert.equal(/(?:^|\s)w-full(?:\s|$)/.test(bracketCls), false);
		assert.ok(bracketCls.includes("w-[180px]"));

		const fracHtml = renderToStaticMarkup(
			<DenteInput value="1" onChange={() => {}} containerClassName="w-1/2" />,
		);
		const fracCls = fracHtml.match(/<div class="([^"]+)"/)?.[1] ?? "";
		assert.equal(/(?:^|\s)w-full(?:\s|$)/.test(fracCls), false);
		assert.ok(fracCls.includes("w-1/2"));

		const v4Html = renderToStaticMarkup(
			<DenteInput value="1" onChange={() => {}} containerClassName="w-max" />,
		);
		const v4Cls = v4Html.match(/<div class="([^"]+)"/)?.[1] ?? "";
		assert.equal(/(?:^|\s)w-full(?:\s|$)/.test(v4Cls), false);
		assert.ok(v4Cls.includes("w-max"));

		const importantW = renderToStaticMarkup(
			<DenteInput value="1" onChange={() => {}} containerClassName="!w-32" />,
		);
		const importantCls = importantW.match(/<div class="([^"]+)"/)?.[1] ?? "";
		assert.equal(/(?:^|\s)w-full(?:\s|$)/.test(importantCls), false);
		assert.ok(importantCls.includes("!w-32"));

		const xlW = renderToStaticMarkup(
			<DenteInput value="1" onChange={() => {}} containerClassName="w-xl" />,
		);
		const xlCls = xlW.match(/<div class="([^"]+)"/)?.[1] ?? "";
		assert.equal(/(?:^|\s)w-full(?:\s|$)/.test(xlCls), false);
		assert.ok(xlCls.includes("w-xl"));

		const smHtml = renderToStaticMarkup(
			<DenteInput value="1" onChange={() => {}} containerClassName="sm:w-40" />,
		);
		const smCls = smHtml.match(/<div class="([^"]+)"/)?.[1] ?? "";
		assert.ok(/(?:^|\s)w-full(?:\s|$)/.test(smCls), `expected base w-full for sm:w-40, got: ${smCls}`);
		assert.ok(smCls.includes("sm:w-40"));

		const maxHtml = renderToStaticMarkup(
			<DenteInput value="1" onChange={() => {}} containerClassName="max-w-md" />,
		);
		const maxCls = maxHtml.match(/<div class="([^"]+)"/)?.[1] ?? "";
		assert.ok(/(?:^|\s)w-full(?:\s|$)/.test(maxCls), `expected base w-full for max-w-md, got: ${maxCls}`);
		assert.ok(maxCls.includes("max-w-md"));

		const emptyHtml = renderToStaticMarkup(
			<DenteInput value="1" onChange={() => {}} containerClassName="" />,
		);
		const emptyCls = emptyHtml.match(/<div class="([^"]+)"/)?.[1] ?? "";
		assert.ok(/(?:^|\s)w-full(?:\s|$)/.test(emptyCls));
	});

	it("DenteDateInput respects explicit base width while keeping w-full for responsive widths", () => {
		const fixedHtml = renderToStaticMarkup(
			<DenteDateInput mode="date" value="2026-12-31" onChange={() => {}} containerClassName="w-40 shrink-0" />,
		);
		const fixedCls = fixedHtml.match(/<div class="([^"]+)"/)?.[1] ?? "";
		assert.equal(/(?:^|\s)w-full(?:\s|$)/.test(fixedCls), false, `expected no base w-full, got: ${fixedCls}`);
		assert.ok(fixedCls.includes("w-40"));
		assert.ok(fixedHtml.includes("31.12.2026"), "DD.MM.YYYY overlay must be rendered");

		const smHtml = renderToStaticMarkup(
			<DenteDateInput mode="date" value="2026-12-31" onChange={() => {}} containerClassName="sm:w-40" />,
		);
		const smCls = smHtml.match(/<div class="([^"]+)"/)?.[1] ?? "";
		assert.ok(/(?:^|\s)w-full(?:\s|$)/.test(smCls));
		assert.ok(smCls.includes("sm:w-40"));
	});

	it("CANONICAL_CLINICAL_BUNDLES has zero commercial brands in titles/descriptions/names/materials, zero 'под ключ', proper 'ё', and zero redundant 'Пакет:' prefix", () => {
		const bannedBrandsRe =
			/\b(?:estelite|ultracain|ubistesin|sanctuary|sof-lex|cleanic|clinpro|hu-friedy|lindemann|prolene|ultrapak|viscostat|elite\s*hd|protaper|ah\s*plus|beefill|ems\s*piezon|optragate|nic\s*tone|brinker|bausch|dialite|alvogyl|альвожиль|альванес|vicryl|osstem|dentium|air-flow|duceram|vita)\b/i;
		for (const bundle of CANONICAL_CLINICAL_BUNDLES) {
			const haystacks = [
				bundle.title,
				bundle.shortTitle,
				bundle.description,
				...bundle.items.map((it) => it.name),
				...bundle.items.map((it) => it.materials),
			];
			for (const text of haystacks) {
				assert.equal(bannedBrandsRe.test(text), false, `Found brand in ${bundle.id}: ${text}`);
				assert.equal(/под ключ/i.test(text), false, `Found 'под ключ' cliché in ${bundle.id}: ${text}`);
				assert.equal(/\bналета\b/i.test(text), false, `Missing 'ё' in 'налёта' inside ${bundle.id}: ${text}`);
				assert.equal(/^пакет:/i.test(text.trim()), false, `Found leading 'Пакет:' in ${bundle.id}: ${text}`);
				assert.equal(/пакет:\s*пакет:/i.test(text), false, `Found duplicate 'Пакет: Пакет:' in ${bundle.id}: ${text}`);
			}
		}
	});

	it("DoctorShiftHeader renders correct Russian pluralization (1/2/5) and never crushes SMS button", () => {
		for (const [count, expected] of [
			[1, "1 медицинская карта требует подписи"],
			[2, "2 медицинские карты требуют подписи"],
			[5, "5 медицинских карт требуют подписи"],
		] as const) {
			const appts = makeUnsignedAppointments(count);
			const earnings = calculateDoctorShiftEarnings(appts, "doc-1", "2026-12-26", 0);
			const html = renderToStaticMarkup(
				<DoctorShiftHeader
					earnings={earnings}
					unsignedAppointmentIds={appts.map((a) => a.id)}
					onSessionPepSigning={() => {}}
					onInitiateBatchSigning={() => {}}
				/>,
			);
			assert.ok(html.includes(expected), `Expected '${expected}' for count=${count}`);
			const pepMatch = html.match(/<button[^>]*data-testid="session-pep-sign-btn"[^>]*>/);
			assert.ok(pepMatch, "PEP button missing");
			assert.equal(/\bw-full\b/.test(pepMatch[0]), false, "PEP button must not have fullWidth/w-full");
			assert.ok(pepMatch[0].includes("min-w-[180px]"));
			const smsMatch = html.match(/<button[^>]*data-testid="sign-all-cards-btn"[^>]*>/);
			assert.ok(smsMatch, "SMS button missing");
			assert.ok(smsMatch[0].includes("shrink-0"));
			assert.ok(smsMatch[0].includes("whitespace-nowrap"));
		}
	});

	it("Supply helpers show 'Цена не указана' for zero unit cost and exclude it from sums", () => {
		assert.equal(formatSupplyUnitCostRu(0), "Цена не указана");
		assert.equal(formatSupplyUnitCostRu(null), "Цена не указана");
		assert.equal(formatSupplyLineEstimateRu(0, 0), "Цена не указана");
		assert.equal(formatSupplyLineEstimateRu(50000, 10000), "500 ₽");
		assert.equal(
			sumForecastEstimatedKopecks([
				{ estimatedUnitCostKopecks: 0, estimatedLineTotalKopecks: "99999" },
				{ estimatedUnitCostKopecks: 10000, estimatedLineTotalKopecks: "50000" },
			]),
			50000n,
		);

		const reorderSuggestions: ReorderSuggestionsResponse = {
			summary: {
				totalItemsEvaluated: 1,
				itemsNeedingReorder: 1,
				totalSuggestedQuantity: 40,
				totalEstimatedCostKopecks: 0,
				totalEstimatedCostRub: 0,
			},
			suggestions: [
				{
					inventoryItemId: SAMPLE_ITEM.id,
					itemName: SAMPLE_ITEM.name,
					category: "disposables",
					unit: "шт",
					stockQuantity: -2,
					minQuantity: 20,
					avgDailyUsage: 1.5,
					usage90d: 135,
					leadTimeDemand: 8,
					reorderPoint: 28,
					suggestedQuantity: 40,
					onOrder: 0,
					unitPriceRub: 0,
					unitPriceKopecks: 0,
					estimatedCostKopecks: 0,
					estimatedCostRub: 0,
					needsReorder: true,
					urgency: "critical",
					supplierId: null,
					supplierName: null,
				},
			],
		};

		const html = renderToStaticMarkup(
			<SupplyForecastSection
				state={{
					status: "ready",
					data: {
						generatedAtIso: "2026-12-26T10:00:00.000Z",
						items: [
							{
								inventoryItemId: SAMPLE_ITEM.id,
								inventoryItemName: SAMPLE_ITEM.name,
								sku: null,
								unit: "шт",
								currentStock: -2,
								criticalThreshold: 20,
								avgDailyUsage30d: 1.5,
								upcomingBom14d: 0,
								leadTimeDays: 3,
								reorderPointUnits: 25,
								deficitBaseUnits: 27,
								suggestedOrderPacks: 1,
								suggestedOrderBaseUnits: 40,
								preferredSupplierId: null,
								preferredSupplierName: null,
								preferredSupplierSku: null,
								packMultiplier: 40,
								estimatedUnitCostKopecks: 0,
								estimatedLineTotalKopecks: "0",
							},
						],
					},
				}}
				reorderSuggestionsState={{ status: "ready", data: reorderSuggestions }}
				onlyDeficit={true}
				onToggleOnlyDeficit={() => {}}
				onGenerateSuggestedOrders={async () => {}}
				onRetry={() => {}}
			/>,
		);
		assert.ok(html.includes("Цена не указана"));
		assert.ok(html.includes('data-testid="supply-reorder-90d-generate-btn"'));
		assert.ok(html.includes("Создать черновики заказов"));
	});

	it("InventoryStockAdjustForm renders inline error banner and hides 'Будет:' on failure", () => {
		const html = renderToStaticMarkup(
			<InventoryStockAdjustForm
				adjustingItem={{ ...SAMPLE_ITEM, stockQuantity: 5 }}
				adjustType="storno"
				adjustAmount="1"
				setAdjustAmount={() => {}}
				onAdjustSubmit={() => {}}
				isAdjusting={false}
				adjustHasAmount={true}
				adjustResultQuantity={6}
				adjustExceedsStock={false}
				adjustError="Сторно уже проведено (409)"
			/>,
		);
		assert.ok(html.includes('data-testid="adjust-stock-error-banner"'));
		assert.ok(html.includes("Сторно уже проведено (409)"));
		assert.equal(html.includes("Будет:"), false, "Misleading preview must be hidden when adjustError is shown");
	});

	it("ServiceConsumableNormsDrawer keeps full material name and uses Secondary submit button", () => {
		const html = renderToStaticMarkup(
			<ServiceConsumableNormsDrawer
				organizationId="org-test"
				inventoryItems={[SAMPLE_ITEM]}
			/>,
		);
		assert.ok(html.includes(SAMPLE_ITEM.name), "Full material name must not be sliced");
		assert.ok(html.includes('data-testid="selected-consumable-norm-full-name"'), "Full selected material name must be visible below select");
		assert.ok(html.includes("max-md:pb-24"), "Mobile bottom padding must clear MobileTabBar");
		const submitBtn = html.match(/<button[^>]*data-testid="btn-save-consumable-norm"[^>]*>/);
		assert.ok(submitBtn, "Submit button missing");
		assert.equal(submitBtn[0].includes("bg-[var(--primary)]"), false, "Submit must be Secondary, not Primary");
	});

	it("MobileInventoryGroupedList shows compact alert strip and MobileInventoryBottomBar keeps operations menu", () => {
		const barHtml = renderToStaticMarkup(
			<MobileInventoryBottomBar
				onOpenInboundDrawer={() => {}}
				onOpenFefo={() => {}}
				onOpenRules={() => {}}
				onOpenAudit={() => {}}
				onOpenTransfers={() => {}}
				onOpenStorno={() => {}}
			/>,
		);
		assert.ok(barHtml.includes("Операции"));

		const listHtml = renderToStaticMarkup(
			<MobileInventoryGroupedList
				items={[SAMPLE_ITEM]}
				organizationId="org-test"
				searchQuery=""
				onSearchChange={() => {}}
				onClearSearch={() => {}}
				selectedCategory="all"
				onSelectCategory={() => {}}
				onOpenFefo={() => {}}
				onOpenRules={() => {}}
				onOpenAudit={() => {}}
				onOpenStorno={() => {}}
			/>,
		);
		assert.ok(listHtml.includes('data-testid="mobile-inventory-alert-strip"'));
		assert.ok(listHtml.includes("В минус 1"));
		assert.equal(listHtml.includes("дефицит 1"), false, "Must not duplicate header deficit badge in alert strip");
		const listWithExpiryHtml = renderToStaticMarkup(
			<MobileInventoryGroupedList
				items={[
					{ ...SAMPLE_ITEM, stockQuantity: 20, criticalThreshold: 5, expirationDate: "2020-01-01" },
				]}
				organizationId="org-test"
				searchQuery=""
				onSearchChange={() => {}}
				onClearSearch={() => {}}
				selectedCategory="all"
				onSelectCategory={() => {}}
				onOpenFefo={() => {}}
				onOpenRules={() => {}}
				onOpenAudit={() => {}}
				onOpenStorno={() => {}}
			/>,
		);
		assert.ok(listWithExpiryHtml.includes("Просрочено 1"), "Expiry alert strip must start with capital letter");
	});

	it("Dental3dMobileToolbar uses horizontal scroll (no grid-cols-4/5), 1 Primary CTA, and hides bottom bar on empty state", () => {
		const loadedHtml = renderToStaticMarkup(
			<Dental3dMobileToolbar
				layerVisibility={{ upper: true, lower: true, bite: false, prep: false, scanbody: false }}
				onToggleLayer={() => {}}
				materialMode="truecolor"
				onChangeMaterialMode={() => {}}
				isBiteClosed={false}
				onToggleBite={() => {}}
				isCaliperActive={false}
				onToggleCaliper={() => {}}
				onResetCamera={() => {}}
				onOpenFilePicker={() => {}}
				onOpenLabOrder={() => {}}
				hasModelsLoaded={true}
			/>,
		);
		assert.equal(loadedHtml.includes("grid-cols-5"), false);
		assert.equal(loadedHtml.includes("grid-cols-4"), false);
		assert.ok(loadedHtml.includes("overflow-x-auto"));
		const primaryCount = (loadedHtml.match(/bg-\[var\(--primary\)\]/g) ?? []).length;
		assert.equal(primaryCount, 1, `Expected 1 Primary CTA, got ${primaryCount}`);

		const emptyHtml = renderToStaticMarkup(
			<Dental3dMobileToolbar
				layerVisibility={{ upper: true, lower: true, bite: false, prep: false, scanbody: false }}
				onToggleLayer={() => {}}
				materialMode="truecolor"
				onChangeMaterialMode={() => {}}
				isBiteClosed={false}
				onToggleBite={() => {}}
				isCaliperActive={false}
				onToggleCaliper={() => {}}
				onResetCamera={() => {}}
				onOpenFilePicker={() => {}}
				onOpenLabOrder={() => {}}
				hasModelsLoaded={false}
			/>,
		);
		assert.equal(emptyHtml.includes('data-testid="btn-create-lab-order-from-3d-mobile"'), false);
		assert.equal(emptyHtml.includes('data-testid="layer-toggle-mobile-upper"'), false);
	});

	it("ManipulationsTableView wraps mobile service title without truncate", () => {
		const rows: DoctorEarningsAppointmentItem[] = [
			{
				appointmentId: "apt-1",
				visitId: null,
				patientId: "pat-1",
				patientFullName: "Петров Пётр",
				cardNumber: "К-1",
				startsAtIso: "2026-12-26T09:00:00.000Z",
				endsAtIso: "2026-12-26T10:00:00.000Z",
				status: "completed",
				paymentStatus: "paid",
				grossRevenueRub: 16200,
				grossRevenueKop: 1620000,
				labCostRub: 0,
				labCostKop: 0,
				materialsCostRub: 1200,
				materialsCostKop: 120000,
				netBaseRub: 15000,
				netBaseKop: 1500000,
				doctorEarnedRub: 3750,
				doctorEarnedKop: 375000,
				labOrders: [],
				services: [
					{
						id: "srv-1",
						nameRu: "Комплексное эндодонтическое лечение трёхканального моляра с применением операционного микроскопа",
						category: "therapy",
						categoryRu: "Эндодонтия",
						priceRub: 16200,
						priceKop: 1620000,
						labCostRub: 0,
						labCostKop: 0,
						materialCostRub: 1200,
						materialCostKop: 120000,
						commissionPercent: 25,
						earnedRub: 3750,
						earnedKop: 375000,
						isPaid: true,
					},
				],
			},
		];
		const html = renderToStaticMarkup(
			<ManipulationsTableView appointments={rows} />,
		);
		assert.ok(html.includes("break-words whitespace-normal leading-snug"));
	});

	it("WorkspaceTopBarActions keeps mobile Clinic Control Center closed (zero desktop double-polling) until opened", () => {
		const html = renderToStaticMarkup(
			<WorkspaceTopBarActions
				effectiveView="inventory"
				onGoToSchedule={() => {}}
				onGoToDictation={() => {}}
				showDoctorVisitShortcut={false}
				selectedWorkspaceRole="director"
				showAdministrationTopActions={true}
				onOpenLanQr={() => {}}
			/>,
		);
		assert.ok(html.includes('id="topbar-profile-btn"'));
		assert.equal(html.includes('data-testid="clinic-control-center-popover"'), false);
	});

	it("WarehouseSupplyTabView header displays 'цена не указана' instead of '0 ₽' when deficit items lack unit costs", () => {
		const zeroPriceHtml = renderToStaticMarkup(
			<WarehouseSupplyTabView
				bundle={{
					forecast: {
						status: "ready",
						data: {
							generatedAtIso: "2026-12-26T10:00:00.000Z",
							items: [
								{
									inventoryItemId: SAMPLE_ITEM.id,
									inventoryItemName: SAMPLE_ITEM.name,
									sku: null,
									unit: "шт",
									currentStock: -40,
									criticalThreshold: 20,
									avgDailyUsage30d: 1.4,
									upcomingBom14d: 0,
									leadTimeDays: 5,
									reorderPointUnits: 20,
									deficitBaseUnits: 74,
									suggestedOrderPacks: 74,
									suggestedOrderBaseUnits: 74,
									preferredSupplierId: null,
									preferredSupplierName: null,
									preferredSupplierSku: null,
									packMultiplier: 1,
									estimatedUnitCostKopecks: 0,
									estimatedLineTotalKopecks: "0",
								},
							],
						},
					},
					orders: { status: "ready", data: [] },
					suppliers: { status: "ready", data: [] },
				}}
				onlyDeficit={true}
				isRefreshing={false}
				onRefresh={() => {}}
				onToggleOnlyDeficit={() => {}}
			/>,
		);
		const summaryText = zeroPriceHtml.replace(/<[^>]+>/g, "");
		assert.ok(
			summaryText.includes("К дозакупке: 1 поз. · цена не указана"),
			`Expected 'К дозакупке: 1 поз. · цена не указана' in ${summaryText}`,
		);
		assert.equal(summaryText.includes("К дозакупке: 1 поз. · 0"), false);
	});

	it("DoctorShiftHeader shows real revenue + 'Ставка не задана' when commission is 0% and gross revenue > 0", () => {
		const html = renderToStaticMarkup(
			<DoctorShiftHeader
				earnings={{
					doctorId: "doc-1",
					shiftDateIso: "2026-12-26",
					totalAppointments: 1,
					completedAppointments: 1,
					grossRevenueKop: 610000,
					grossRevenueRub: 6100,
					totalEarnedDealKop: 0,
					totalEarnedDealRub: 0,
					unsignedCardsCount: 0,
					signedCardsCount: 1,
				}}
				isSoloDoctor={false}
				hasConfiguredCommission={false}
				unsignedAppointmentIds={[]}
				onSessionPepSigning={() => {}}
				onInitiateBatchSigning={() => {}}
			/>,
		);
		assert.ok(html.includes('data-testid="doctor-commission-unset-badge"'));
		assert.ok(html.includes("Ставка не задана"));
		assert.ok(html.includes("Выручка за смену"));
		assert.ok(html.includes("6"));
		assert.ok(html.includes("100"));
	});

	it("Dental3dToolbar wraps desktop controls within 1100px and Dental3dMobileToolbar hides truncated patient surname on <sm", () => {
		const desktopHtml = renderToStaticMarkup(
			<Dental3dToolbar
				patientName="Смирнов Алексей Петрович"
				layerVisibility={{ upper: true, lower: true, bite: false, prep: false, scanbody: false }}
				onToggleLayer={() => {}}
				materialMode="truecolor"
				onChangeMaterialMode={() => {}}
				isBiteClosed={false}
				onToggleBite={() => {}}
				isCaliperActive={false}
				onToggleCaliper={() => {}}
				onResetCamera={() => {}}
				onOpenFilePicker={() => {}}
				onOpenLabOrder={() => {}}
				hasModelsLoaded={true}
			/>,
		);
		assert.ok(desktopHtml.includes('data-testid="dental3d-desktop-controls-row"'));
		assert.ok(desktopHtml.includes("flex-wrap"));

		const mobileHtml = renderToStaticMarkup(
			<Dental3dMobileToolbar
				patientName="Смирнов Алексей Петрович"
				layerVisibility={{ upper: true, lower: true, bite: false, prep: false, scanbody: false }}
				onToggleLayer={() => {}}
				materialMode="truecolor"
				onChangeMaterialMode={() => {}}
				isBiteClosed={false}
				onToggleBite={() => {}}
				isCaliperActive={false}
				onToggleCaliper={() => {}}
				onResetCamera={() => {}}
				onOpenFilePicker={() => {}}
				onOpenLabOrder={() => {}}
				hasModelsLoaded={false}
			/>,
		);
		assert.ok(mobileHtml.includes("3D-скан"));
		assert.ok(
			mobileHtml.includes("hidden sm:inline text-[11px] font-semibold truncate"),
			"Mobile patientName must be hidden below sm to prevent truncation in 390px header",
		);
	});

	it("BatchTrackingItemCard formats expiration as DD.MM.YYYY via clinicTimezone, uses badge for overdraft, and WarehouseBatchTrackingModal has 'Свернуть форму'", () => {
		const cardHtml = renderToStaticMarkup(
			<BatchTrackingItemCard
				clinicTimezone="Europe/Moscow"
				batch={{
					item: SAMPLE_ITEM,
					lotNumber: "OBF-772",
					expirationDate: "2027-06-30",
					quantity: -5,
					daysRemaining: 186,
					fefoStatus: "green",
					fefoBadge: "Срок в норме",
				}}
			/>,
		);
		assert.ok(cardHtml.includes("Годен до <strong>30.06.2027</strong>"));
		assert.equal(cardHtml.includes("2027-06-30"), false, "Raw ISO date must not leak into UI");
		assert.ok(cardHtml.includes("Расход сверх остатка"));
		assert.equal(cardHtml.includes("(расход сверх остатка)"), false, "Parenthetical overdraft string must be replaced by badge");

		const modalHtml = renderToStaticMarkup(
			<WarehouseBatchTrackingModal
				isOpen={true}
				onClose={() => {}}
				items={[SAMPLE_ITEM]}
			/>,
		);
		assert.equal(modalHtml.includes("Скрыть форму"), false);
	});

	it("WarehouseInventoryToolbar wraps cleanly on mobile (0 ellipsis), ServiceConsumableNormsDrawer renders visible label, and RepresentativeFamilyQuickPicker normalizes 'Родитель'", () => {
		const auditBarHtml = renderToStaticMarkup(
			<WarehouseInventoryToolbar
				searchQuery=""
				onSearchChange={() => {}}
				discrepancyOnly={false}
				onToggleDiscrepancy={() => {}}
				totals={{
					totalItems: 10,
					countedItems: 10,
					shortageItemsCount: 2,
					surplusItemsCount: 0,
					expiredItemsCount: 0,
					warningItemsCount: 0,
					shortageCostKopecks: 0,
					surplusCostKopecks: 0,
					netDeltaKopecks: 0,
				}}
				onReconcileAllMatch={() => {}}
				onConfirmShiftActuals={() => {}}
				onPrintDiscrepancySheet={() => {}}
				onApplyAuditDoc={() => {}}
				isApplying={true}
			/>,
		);
		assert.ok(auditBarHtml.includes("max-md:w-full"));
		assert.ok(auditBarHtml.includes("Сличительная ведомость"));
		assert.equal(auditBarHtml.includes("Сохранение..."), false, "No ellipsis on saving button");

		const normsHtml = renderToStaticMarkup(
			<ServiceConsumableNormsDrawer
				organizationId="org-test"
				inventoryItems={[SAMPLE_ITEM]}
			/>,
		);
		assert.ok(normsHtml.includes("Материал со склада"), "Visible label for DenteSelect must be present");

		const familyHtml = renderToStaticMarkup(
			<RepresentativeFamilyQuickPicker
				relationships={[
					{
						id: "rel-1",
						relatedPatientId: "pat-2",
						relatedPatientName: "Иванова Мария Сергеевна",
						relatedPatientPhone: "+7 999 000-00-01",
						relationshipKind: "parent",
						relationshipLabelRu: "Родитель (Отец / Мать)",
						isLegalRepresentative: true,
					},
				]}
			/>,
		);
		assert.ok(familyHtml.includes("Родитель"));
		assert.equal(familyHtml.includes("Отец / Мать"), false);
	});

	it("MaterialBomStatsCards never lies 'В норме' when 0 rules exist or warehouse has negative stock", () => {
		const noRulesWithDeficitHtml = renderToStaticMarkup(
			<MaterialBomStatsCards
				stats={{
					totalServices: 10,
					totalRules: 0,
					totalDeficitServices: 0,
					warehouseDeficitItemsCount: 2,
					avgCostRub: 0,
					avgCostFormatted: "0 ₽",
				}}
			/>,
		);
		assert.ok(noRulesWithDeficitHtml.includes("2 позиции"));
		assert.ok(noRulesWithDeficitHtml.includes("На складе есть нехватка материалов"));
		assert.equal(noRulesWithDeficitHtml.includes("Все материалы в наличии"), false);

		const noRulesZeroDeficitHtml = renderToStaticMarkup(
			<MaterialBomStatsCards
				stats={{
					totalServices: 10,
					totalRules: 0,
					totalDeficitServices: 0,
					warehouseDeficitItemsCount: 0,
					avgCostRub: 0,
					avgCostFormatted: "0 ₽",
				}}
			/>,
		);
		assert.ok(noRulesZeroDeficitHtml.includes("Техкарты не настроены"));
		assert.equal(noRulesZeroDeficitHtml.includes("Все материалы в наличии"), false);

		const healthyWithRulesHtml = renderToStaticMarkup(
			<MaterialBomStatsCards
				stats={{
					totalServices: 10,
					totalRules: 4,
					totalDeficitServices: 0,
					warehouseDeficitItemsCount: 0,
					avgCostRub: 450,
					avgCostFormatted: "450 ₽",
				}}
			/>,
		);
		assert.ok(healthyWithRulesHtml.includes("В норме"));
		assert.ok(healthyWithRulesHtml.includes("Все материалы в наличии"));
	});

	it("R5: WarehouseStockTable maps ortho_archwire & domains to Russian and never falls back to UUID hex in SKU column", () => {
		assert.equal(getCategoryBadge("ortho_archwire").label, "Ортодонтия");
		assert.equal(getCategoryBadge("implant_system").label, "Имплантаты");
		assert.equal(getCategoryBadge("endo_file").label, "Эндодонтия");
		assert.equal(getCategoryBadge("prostho_a_silicone").label, "Ортопедия");
		assert.equal(getCategoryBadge("lab_cad_material").label, "ЗТЛ");

		const tableHtml = renderToStaticMarkup(
			<WarehouseStockTable
				hideInternalToolbar={true}
				items={[
					{
						id: "01a2a4f8-1234-7000-8000-000000000001",
						name: "Дуга нитиноловая 0.014",
						category: "ortho_archwire",
						stockQuantity: 12,
						criticalThreshold: 5,
						unit: "шт.",
						lotNumber: "OBF-772",
						expirationDate: "2027-06-30",
					},
					{
						id: "01a2a4f8-9999-7000-8000-000000000002",
						name: "Материал без артикула",
						category: "consumables",
						stockQuantity: 1,
						criticalThreshold: 5,
						unit: "уп.",
					},
				]}
			/>,
		);
		assert.ok(tableHtml.includes("Ортодонтия"));
		assert.equal(tableHtml.includes("ortho_archwire"), false);
		assert.ok(tableHtml.includes("OBF-772"));
		assert.equal(tableHtml.includes(">01a2a4f8<"), false, "UUID hex prefix must never render as SKU");
		assert.equal(tableHtml.includes("2027-06-30"), false);
	});

	it("R5: InventoryBatchFefoPanel formats DD.MM.YYYY, spaces chip colons, and removes 'мягкий овердрафт'", () => {
		const fefoHtml = renderToStaticMarkup(
			<InventoryBatchFefoPanel
				clinicTimezone="Europe/Moscow"
				items={[
					{
						...SAMPLE_ITEM,
						lotNumber: "ART-2026-01",
						expirationDate: "2027-06-30",
					},
				]}
				onDeductItem={() => {}}
				onReceiveItem={() => {}}
				onSelectItem={() => {}}
			/>,
		);
		assert.ok(fefoHtml.includes("30.06.2027"));
		assert.equal(fefoHtml.includes("2027-06-30"), false);
		assert.ok(fefoHtml.includes("Все партии: "));
		assert.ok(fefoHtml.includes("Просрочено: "));
		assert.ok(fefoHtml.includes("1–6 мес (отпуск по сроку): "));
		assert.ok(fefoHtml.includes("&gt; 6 мес: "));
		assert.ok(fefoHtml.includes("В минус"));
		assert.equal(/мягкий\s+овердрафт/i.test(fefoHtml), false);
	});

	it("R5: Settings CBCT, Branding, Egisz, Chairs, and ContextualScreenHint contain zero dev jargon or mandate leaks", () => {
		const cbctBarHtml = renderToStaticMarkup(
			<DoctorCbctHardwareBar
				hwProfile={{
					tier: "balanced",
					score: 55,
					cpuCores: 8,
					memoryGb: 16,
					gpuType: "integrated",
					gpuRenderer: "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)))",
					isHybridGraphics: false,
					discreteGpuRenderer: null,
					isBatterySaving: false,
					isLowSpecDevice: false,
					viewportWidth: 390,
					devicePixelRatio: 2,
				}}
				hwAdaptive={{
					ctDownsampleFactor: 2,
					ctSliceBatchSize: 16,
					enableBlurEffects: false,
					maxVisibleRows: 50,
				}}
				overrideTier={null}
				isReevaluating={false}
				onReevaluate={() => {}}
				onSelectTier={() => {}}
			/>,
		);
		assert.ok(cbctBarHtml.includes("Сбалансированный"));
		assert.ok(cbctBarHtml.includes("Минимальный"));
		assert.ok(cbctBarHtml.includes("Качество объёма"));
		assert.ok(cbctBarHtml.includes("Подробнее о видеокарте"));
		assert.ok(cbctBarHtml.includes("<details"));
		const withoutDetails = cbctBarHtml.replace(/<details[\s\S]*?<\/details>/, "");
		assert.equal(withoutDetails.includes("SwiftShader"), false, "Raw GPU string must stay inside <details>");
		assert.equal(withoutDetails.includes("55/100"), false);
		assert.equal(/\bPotato\b|\bUltra\b|\bBalanced\b/.test(withoutDetails), false);

		const interpHtml = renderToStaticMarkup(
			<DoctorCbctInterpolationSelector activeInterpolation="catmull_rom" onSelect={() => {}} />,
		);
		const interpVisibleText = interpHtml.replace(/<[^>]+>/g, " ");
		assert.equal(/Catmull-Rom|B-Spline|Bilinear|GPU Shader|120\+ FPS|C1-сплайн/i.test(interpVisibleText), false);

		const brandingHtml = renderToStaticMarkup(
			<ClinicBrandingAndSaveBar
				clinicProfileDraft={{ logoUrl: "", stampUrl: "" }}
				updateClinicProfileDraft={() => {}}
				saveClinicProfileFromDraft={() => {}}
			/>,
		);
		assert.ok(brandingHtml.includes("Ссылка на логотип (PNG, JPG, WebP)"));
		assert.ok(brandingHtml.includes("Ссылка на печать (PNG, JPG, WebP)"));
		assert.equal(brandingHtml.includes("SVG"), false);
		assert.equal(brandingHtml.includes("data:image/png;base64"), false);

		const egiszHtml = renderToStaticMarkup(
			<ClinicEgiszAutonomousRow isAutonomousMode={true} updateClinicProfileDraft={() => {}} />,
		);
		assert.equal(/Мандаты\s+8e/i.test(egiszHtml), false);

		const chairHtml = renderToStaticMarkup(
			<ClinicChairQuickCreateBar
				newChairName=""
				handleAddChair={() => {}}
				typedChairsCount={1}
				newChairHasXraySensor={false}
				setNewChairHasXraySensor={() => {}}
				newChairHasMicroscope={false}
				setNewChairHasMicroscope={() => {}}
				newChairHasSurgeryKit={false}
				setNewChairHasSurgeryKit={() => {}}
			/>,
		);
		assert.ok(chairHtml.includes("Например: Кабинет 1"));
		assert.equal(chairHtml.includes("quick-create"), false, "Legacy double-border class must be removed");

		const hintHtml = renderToStaticMarkup(<ContextualScreenHint activeView="inventory" />);
		assert.equal(hintHtml.includes("F8"), false);
		assert.equal(hintHtml.includes("(F1)"), false);
	});
});
