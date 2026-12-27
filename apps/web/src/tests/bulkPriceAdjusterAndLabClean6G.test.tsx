import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	BulkPriceAdjusterSheet,
	computeBulkAdjustedClientKopecks,
	resolveBulkAdjustResponseOutcome,
	validateBulkAdjustInputs,
} from "../components/catalog/pricelist/BulkPriceAdjusterSheet";
import { exportPricelistToCsv, UTF8_BOM } from "../components/catalog/pricelist/servicePricelist/csvExport";
import type { ServicePricelistItem } from "../components/catalog/pricelist/servicePricelistPresets";
import { formatLabConstructionTitle } from "../components/lab/definitions/dentalLabOrderHelpers";
import { DentalLabFinancialGate } from "../components/lab/DentalLabFinancialGate";
import {
	checkDentalLabFinancialGate,
	createChiefDoctorOverride,
	createDoctorClinicalOverride,
} from "../components/lab/dentalLabFinancialGateEngine";
import { DentalLabFinancialGateBanner } from "../components/lab/financialGateModules/DentalLabFinancialGateBanner";
import { DentalLabFinancialGateModal } from "../components/lab/financialGateModules/DentalLabFinancialGateModal";
import { LabAttachHeader } from "../components/lab/LabAttachScanModal";
import type { DentalLabOrderData } from "../components/lab/labMath";
import { MobileLabOrderCard } from "../components/lab/mobile/MobileLabOrderCard";
import { MobileSheetHeader } from "../components/lab/mobile/statusSheetModules/MobileSheetHeader";
import { LabOrderCardHeader } from "../components/lab/orderCardModules/LabOrderCardHeader";
import { createTechnicianCommentPrompt } from "../components/lab/ordersView/hooks/useLabOrderDialogs";
import { LabOrdersTableRow } from "../components/lab/ordersView/LabOrdersTableRow";
import { TimelineHeader } from "../components/lab/timelineModules/TimelineHeader";
import { LabTrackingDrawerHeader } from "../components/lab/trackingDrawerModules/LabTrackingDrawerHeader";
import { bulkAdjustPricelistApi } from "../services/pricelistApi";

describe("BulkPriceAdjusterSheet — BigInt half-up parity & strict validation", () => {
	it("computes exact BigInt half-up rounding matching server engine", () => {
		// 10050 * 1% = 100.50 -> half-up 101 -> 10151
		assert.equal(computeBulkAdjustedClientKopecks(10_050, 1, 0, "none"), 10_151);
		// 1500 kop (15 ₽) rounded to 10 ₽ (1000 kop) -> half-up 2000 kop (20 ₽)
		assert.equal(computeBulkAdjustedClientKopecks(1_500, 0, 0, "round_10"), 2_000);
		// 2500 kop (25 ₽) rounded to 50 ₽ (5000 kop) -> half-up 5000 kop (50 ₽)
		assert.equal(computeBulkAdjustedClientKopecks(2_500, 0, 0, "round_50"), 5_000);
		// 5000 kop (50 ₽) rounded to 100 ₽ (10000 kop) -> half-up 10000 kop (100 ₽)
		assert.equal(computeBulkAdjustedClientKopecks(5_000, 0, 0, "round_100"), 10_000);
		// Negative clip to 0, then positive fixed delta applied cleanly
		assert.equal(computeBulkAdjustedClientKopecks(50_000, -100, 0, "round_50"), 0);
		assert.equal(computeBulkAdjustedClientKopecks(50_000, -100, 120, "none"), 12_000);
		assert.equal(computeBulkAdjustedClientKopecks(5_000, 0, -100, "round_10"), 0);
		// Out-of-range percentage & safe integer overflow throw RangeError
		assert.throws(() => computeBulkAdjustedClientKopecks(10_000, 1_001, 0, "none"), RangeError);
		assert.throws(() => computeBulkAdjustedClientKopecks(10_000, -1_001, 0, "none"), RangeError);
		assert.throws(
			() => computeBulkAdjustedClientKopecks(Number.MAX_SAFE_INTEGER, 10, 0, "none"),
			RangeError,
		);
	});

	it("validates invalid strings and out-of-bounds values without falling back to 0%", () => {
		const garbage = validateBulkAdjustInputs("abc", "xyz");
		assert.equal(garbage.percent, null);
		assert.equal(garbage.fixedRub, null);
		assert.ok(garbage.percentError && garbage.percentError.includes("процент"));
		assert.ok(garbage.fixedRubError && garbage.fixedRubError.includes("сумму"));

		const tooHighPercent = validateBulkAdjustInputs("1500", "0");
		assert.equal(tooHighPercent.percent, null);
		assert.ok(tooHighPercent.percentError?.includes("-90"));

		const tooLowPercent = validateBulkAdjustInputs("-95", "0");
		assert.equal(tooLowPercent.percent, null);
		assert.ok(tooLowPercent.percentError?.includes("500"));

		const tooHighFixed = validateBulkAdjustInputs("0", "1 200 000");
		assert.equal(tooHighFixed.fixedRub, null);
		assert.ok(tooHighFixed.fixedRubError?.includes("1 000 000"));

		const validLocalized = validateBulkAdjustInputs("10,5", "1\u00a0250,50");
		assert.equal(validLocalized.percent, 10.5);
		assert.equal(validLocalized.fixedRub, 1250.5);
		assert.equal(validLocalized.percentError, undefined);
		assert.equal(validLocalized.fixedRubError, undefined);
	});

	it("renders proper Russian dative pluralization and clean preview without ellipsis", () => {
		const oneItemHtml = renderToStaticMarkup(
			React.createElement(BulkPriceAdjusterSheet, {
				open: true,
				onClose: () => {},
				allItems: [
					{ id: "svc-1", code: "A16.07.002", title: "Пломба световая", category: "therapy", priceKopecks: 450_000 },
				],
				visibleCategoryItems: [
					{ id: "svc-1", code: "A16.07.002", title: "Пломба световая", category: "therapy", priceKopecks: 450_000 },
				],
				selectedIds: ["svc-1"],
				activeCategory: "therapy",
				onApplied: () => {},
			}),
		);
		assert.ok(oneItemHtml.includes("Применить к 1 позиции"));
		assert.equal(oneItemHtml.includes("..."), false);

		const twoItemsHtml = renderToStaticMarkup(
			React.createElement(BulkPriceAdjusterSheet, {
				open: true,
				onClose: () => {},
				allItems: [
					{ id: "svc-1", code: "A1", title: "Услуга 1", category: "therapy", priceKopecks: 100_000 },
					{ id: "svc-2", code: "A2", title: "Услуга 2", category: "therapy", priceKopecks: 200_000 },
				],
				visibleCategoryItems: [],
				selectedIds: [],
				onApplied: () => {},
			}),
		);
		assert.ok(twoItemsHtml.includes("Применить к 2 позициям"));
	});
});

describe("bulkAdjustPricelistApi & outcome resolution — zero fake success", () => {
	it("never fabricates local prices on empty items: [] or updatedCount === 0", () => {
		const emptyOutcome = resolveBulkAdjustResponseOutcome({
			success: true,
			updatedCount: 0,
			items: [],
		});
		assert.equal(emptyOutcome.kind, "empty");
		assert.equal(emptyOutcome.updatedMap.size, 0);

		const unchangedMatchedOutcome = resolveBulkAdjustResponseOutcome({
			success: true,
			updatedCount: 0,
			items: [{ id: "svc-1", priceKopecks: 450_000 }],
		});
		assert.equal(unchangedMatchedOutcome.kind, "empty");
		assert.equal(unchangedMatchedOutcome.updatedMap.size, 0);

		const incompleteOutcome = resolveBulkAdjustResponseOutcome({
			success: true,
			updatedCount: 2,
			items: [{ id: "svc-1" }],
		});
		assert.equal(incompleteOutcome.kind, "incomplete");
		assert.equal(incompleteOutcome.updatedMap.size, 0);

		const updatedOutcome = resolveBulkAdjustResponseOutcome({
			success: true,
			updatedCount: 1,
			items: [{ id: "svc-1", priceKopecks: 495_000 }],
		});
		assert.equal(updatedOutcome.kind, "updated");
		assert.equal(updatedOutcome.updatedMap.get("svc-1"), 495_000);
	});

	it("sends POST /api/pricelist/bulk-adjust with UUIDv7 Idempotency-Key, strips admin secret, and validates errors", async () => {
		const originalFetch = globalThis.fetch;
		let capturedUrl = "";
		let capturedHeaders: Record<string, string> = {};
		let capturedMethod = "";

		try {
			globalThis.fetch = async (input, init) => {
				capturedUrl = String(input);
				capturedMethod = init?.method ?? "GET";
				capturedHeaders = { ...(init?.headers as Record<string, string>) };
				return new Response(
					JSON.stringify({
						success: true,
						updatedCount: 1,
						items: [{ id: "01950000-0000-7000-8000-000000000001", priceKopecks: 11_050 }],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			};

			const res = await bulkAdjustPricelistApi(
				{ percentChange: 10, fixedKopecksChange: 0, roundMode: "none", dryRun: false },
				{ headers: { "x-dente-admin-secret": "must-be-stripped" } },
			);
			assert.equal(capturedUrl, "/api/pricelist/bulk-adjust");
			assert.equal(capturedMethod, "POST");
			assert.equal(capturedHeaders["x-dente-admin-secret"], undefined);
			assert.match(
				capturedHeaders["Idempotency-Key"] ?? "",
				/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
			);
			assert.equal(res.updatedCount, 1);
			assert.equal(res.items[0]?.priceKopecks, 11_050);

			globalThis.fetch = async () =>
				new Response(JSON.stringify({ message: "Диапазон процента превышен" }), {
					status: 400,
					headers: { "Content-Type": "application/json" },
				});
			await assert.rejects(
				() => bulkAdjustPricelistApi({ percentChange: 10, roundMode: "none" }),
				/Диапазон процента превышен/,
			);

			globalThis.fetch = async () =>
				new Response("not-json", { status: 200, headers: { "Content-Type": "application/json" } });
			await assert.rejects(
				() => bulkAdjustPricelistApi({ percentChange: 10, roundMode: "none" }),
				/повреждённый ответ сервера/,
			);

			globalThis.fetch = async () =>
				new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
			await assert.rejects(
				() => bulkAdjustPricelistApi({ percentChange: 10, roundMode: "none" }),
				/неожиданный формат ответа сервера/,
			);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});

describe("Pricelist CSV Export — SSOT escapeCsvCell formula neutralization", () => {
	it("neutralizes Excel formula triggers while preserving Cyrillic, numbers, and semicolon delimiter", () => {
		const dangerousItems: ServicePricelistItem[] = [
			{
				id: "csv-1",
				statutoryCode: "=CMD|' /C calc'!A0",
				code804n: "=CMD|' /C calc'!A0",
				statutoryTitle: "@SUM(1+1)",
				statutoryTitle804n: "@SUM(1+1)",
				commercialTitle: "+1+1; Пломба \"Премиум\"",
				category: "therapy",
				specialty: "therapist",
				basePriceRub: 4500,
				basePriceKopecks: 450_000,
				estimatedDurationMin: 30,
				icd10Indications: ["\t=HYPERLINK(\"http://evil\")"],
				vatRate: 0,
				vatExemptionArticle: "НДС не облагается",
				isActive: true,
				isArchived: false,
				tags: [],
			},
		];

		const csv = exportPricelistToCsv(dangerousItems, { delimiter: ";" });
		assert.ok(csv.startsWith(UTF8_BOM));
		assert.ok(csv.includes("'=CMD|' /C calc'!A0"));
		assert.ok(csv.includes("'@SUM(1+1)"));
		assert.ok(csv.includes(`"'+1+1; Пломба ""Премиум"""`));
		assert.ok(csv.includes(`'\t=HYPERLINK(""http://evil"")`));
		assert.ok(csv.includes(";4500;"));
		assert.ok(csv.includes("Терапия"));
	});
});

describe("Dental Lab — zero phantom actor fallbacks in overrides & UI", () => {
	const blankActorOrder: DentalLabOrderData = {
		id: "lab-blank-1",
		orderNumber: "ЗТЛ-777",
		patientName: "   ",
		doctorName: "",
		toothFdi: "26",
		constructionType: "Коронка",
		material: "Диоксид циркония",
		status: "in_progress",
		priceRub: 18_000,
		secureToken: "ZTL-BLANK-777",
	};

	it("financial gate overrides keep empty doctorName instead of fabricating actor titles", () => {
		const docOverride = createDoctorClinicalOverride("   ");
		assert.equal(docOverride.authorized, true);
		assert.equal(docOverride.doctorName, "");

		const chiefOverride = createChiefDoctorOverride("");
		assert.equal(chiefOverride.authorized, true);
		assert.equal(chiefOverride.doctorName, "");

		const namedOverride = createDoctorClinicalOverride("  Д-р Орлов А.В.  ");
		assert.equal(namedOverride.doctorName, "Д-р Орлов А.В.");

		const gateWithBlankChief = checkDentalLabFinancialGate({
			stageTotalKopecks: 200_000,
			paidKopecks: 0,
			chiefDoctorOverride: chiefOverride,
		});
		assert.equal(gateWithBlankChief.gateStatus, "CHIEF_DOCTOR_OVERRIDE");
		assert.equal(gateWithBlankChief.warningMessageRu.includes("Главврач"), false);
	});

	it("DentalLabFinancialGate forwards real doctorName and leaves empty string instead of 'Лечащий врач'", () => {
		const gateResult = checkDentalLabFinancialGate({
			stageTotalKopecks: 200_000,
			paidKopecks: 0,
		});

		const forwarded = DentalLabFinancialGate({
			gateResult,
			doctorName: "Д-р Соколов П.В.",
			variant: "banner",
		});
		assert.ok(React.isValidElement(forwarded) && typeof forwarded.props === "object" && forwarded.props !== null);
		assert.equal(Reflect.get(forwarded.props, "doctorName"), "Д-р Соколов П.В.");

		const emptyForwarded = DentalLabFinancialGate({
			gateResult,
			variant: "modal",
		});
		assert.ok(React.isValidElement(emptyForwarded) && typeof emptyForwarded.props === "object" && emptyForwarded.props !== null);
		assert.equal(Reflect.get(emptyForwarded.props, "doctorName"), "");

		const bannerHtml = renderToStaticMarkup(
			React.createElement(DentalLabFinancialGateBanner, {
				gateResult,
				isPaid: false,
				label: "Аванс ожидает внесения",
				onConfirmOverride: () => {},
			}),
		);
		assert.equal(bannerHtml.includes("Лечащий врач"), false);

		const modalHtml = renderToStaticMarkup(
			React.createElement(DentalLabFinancialGateModal, {
				isPaid: false,
				label: "Аванс ожидает внесения",
				onConfirmOverride: () => {},
			}),
		);
		assert.equal(modalHtml.includes("Лечащий врач"), false);
	});

	it("Lab UI components render honest em-dash instead of phantom actor labels", () => {
		const cardHeaderHtml = renderToStaticMarkup(
			React.createElement(LabOrderCardHeader, {
				order: blankActorOrder,
				getStatusBadge: () => React.createElement("span", null, "В работе"),
			}),
		);
		assert.equal(cardHeaderHtml.includes("Пациент"), false);
		assert.equal(cardHeaderHtml.includes("Не указан"), false);
		assert.ok(cardHeaderHtml.includes("—"));

		const attachHtml = renderToStaticMarkup(
			React.createElement(LabAttachHeader, {
				order: blankActorOrder,
				onClose: () => {},
			}),
		);
		assert.equal(attachHtml.includes("Пациент"), false);

		const mobileCardHtml = renderToStaticMarkup(
			React.createElement(MobileLabOrderCard, {
				order: blankActorOrder,
				onSelect: () => {},
			}),
		);
		assert.equal(mobileCardHtml.includes("Пациент"), false);
		assert.equal(mobileCardHtml.includes("Дежурный техник"), false);
		assert.equal(mobileCardHtml.includes("Центральная CAD/CAM лаборатория"), false);
		assert.equal(formatLabConstructionTitle("emax_lithium_disilicate"), "Прессованная керамика (дисиликат лития)");
		assert.equal(formatLabConstructionTitle("zirconia_multilayer"), "Диоксид циркония Multi-layer");

		const mobileSheetHtml = renderToStaticMarkup(
			React.createElement(MobileSheetHeader, {
				order: blankActorOrder,
				onClose: () => {},
			}),
		);
		assert.equal(mobileSheetHtml.includes("Пациент"), false);

		const tableRowHtml = renderToStaticMarkup(
			React.createElement(
				"table",
				null,
				React.createElement(
					"tbody",
					null,
					React.createElement(LabOrdersTableRow, {
						order: blankActorOrder,
						openMenuOrderId: null,
						setOpenMenuOrderId: () => {},
						onSelectTimelineOrder: () => {},
						onOpenReadyInClinicPrompt: () => {},
						onOpenTracking: () => {},
						getStatusBadge: () => React.createElement("span", null, "В работе"),
						onView3DScan: () => {},
						onPayFromCashbox: () => {},
						onMarkInstalled: () => {},
						onAttach3DScan: () => {},
						onAttachBitePhoto: () => {},
						onTechnicianComment: () => {},
						onOpenPrintOrder: () => {},
						onRepeatFitting: () => {},
						onReclamation: () => {},
						onOpenEditOrder: () => {},
						copyPortalLink: () => {},
					}),
				),
			),
		);
		assert.equal(tableRowHtml.includes(">Пациент<"), false);

		const timelineHtml = renderToStaticMarkup(
			React.createElement(TimelineHeader, {
				order: blankActorOrder,
				collision: { hasCollision: false },
			}),
		);
		assert.equal(timelineHtml.includes("Пациент: Пациент"), false);
		assert.ok(timelineHtml.includes("Пациент: —"));

		const drawerHeaderHtml = renderToStaticMarkup(
			React.createElement(LabTrackingDrawerHeader, {
				order: blankActorOrder,
				onClose: () => {},
			}),
		);
		assert.equal(drawerHeaderHtml.includes("Лечащий врач"), false);
		assert.equal(drawerHeaderHtml.includes(">Пациент<"), false);

		const prompt = createTechnicianCommentPrompt(blankActorOrder, () => {});
		assert.equal(prompt.description.includes("Пациент"), false);
		assert.equal(prompt.description, "Сообщение для техника ЗТЛ по наряду:");
	});
});
