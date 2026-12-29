import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useAppStore } from "../../../store/appStore.js";
import { enableDemoShowcaseMode, setRuntimeDemoMode } from "../../../utils/demoModeEngine.js";
import {
	createDraftAcceptanceWaybill,
	createWaybillItem,
	type AcceptanceWaybillDocument,
} from "../acceptanceWaybillsEngine.js";
import {
	generateDisposalActHtml,
	generateMaterialWaybillHtml,
	generateMaterialWriteoffActHtml,
} from "../writeoff/clinicalWriteoffEngine.js";
import { resolveWriteoffClinicLegalInfo } from "../clinicDateHelpers.js";
import { useExpressWaybillState } from "../waybillsTab/useExpressWaybillState.js";
import { WaybillDetailsView } from "../waybillsTab/WaybillDetailsView.js";
import { postWaybillToApi } from "../waybillsTab/waybillPostingUtils.js";

const initialProfileDraft = useAppStore.getState().clinicProfileDraft;
const initialDashboard = useAppStore.getState().dashboard;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

afterEach(() => {
	setRuntimeDemoMode(null);
	useAppStore.setState({
		clinicProfileDraft: initialProfileDraft,
		dashboard: initialDashboard,
	});
});

describe("Warehouse Layer-0 Blast Radius 3 (no phantom positions, batches, or dangling labels)", () => {
	it("resolveWriteoffClinicLegalInfo leaves chiefDoctorPosition and headNursePosition empty when unset", () => {
		setRuntimeDemoMode(false);
		useAppStore.setState({ clinicProfileDraft: null, dashboard: null });

		const emptyInfo = resolveWriteoffClinicLegalInfo();
		assert.equal(emptyInfo.chiefDoctorPosition, "");
		assert.equal(emptyInfo.headNursePosition, "");
		assert.equal(emptyInfo.chiefDoctorFullName, "");
		assert.equal(emptyInfo.headNurseFullName, "");

		useAppStore.setState({
			clinicProfileDraft: {
				clinicName: "Стоматология Север",
				legalName: "ООО «Север»",
				inn: "7701234567",
				kpp: "770101001",
				ogrn: "1187700000001",
				address: "Москва",
				phone: "+74950000000",
				timezone: "Europe/Moscow",
			},
		});
		const filledClinicInfo = resolveWriteoffClinicLegalInfo();
		assert.equal(filledClinicInfo.clinicNameRu, "ООО «Север»");
		assert.equal(filledClinicInfo.chiefDoctorPosition, "");
		assert.equal(filledClinicInfo.headNursePosition, "");

		useAppStore.setState({ clinicProfileDraft: null, dashboard: null });
		enableDemoShowcaseMode();
		const demoInfo = resolveWriteoffClinicLegalInfo();
		assert.equal(demoInfo.chiefDoctorPosition, "Главный врач");
		assert.equal(demoInfo.headNursePosition, "Главная медицинская сестра");
	});

	it("writeoff print acts render without dangling /, (), or phantom positions when profile lacks staff roles", () => {
		setRuntimeDemoMode(false);
		useAppStore.setState({ clinicProfileDraft: null, dashboard: null });
		const doc = {
			id: "w-1",
			actNumber: "АКТ-01",
			actDate: "2026-12-29",
			patientId: "pt-1",
			patientName: "Тест",
			doctorFullName: "",
			doctorSpecialty: "",
			cabinetId: "c1",
			cabinetNameRu: "Кабинет 1",
			completedServices: [],
			lines: [],
			totals: {
				totalServicesCount: 0,
				totalMaterialsCount: 0,
				totalMaterialsQuantity: 0,
				totalCostKopecks: 0,
				totalCostFormatted: "0,00 ₽",
				totalCostRubles: 0,
				totalDiscrepancyCostKopecks: 0,
				totalDiscrepancyCostFormatted: "0,00 ₽",
				totalDiscrepancyCostRubles: 0,
				expiringBatchesCount: 0,
				expiredBatchesCount: 0,
				deficitItemsCount: 0,
				hasDeficit: false,
				hasExpiringLots: false,
				hasExpiredLots: false,
			},
			statutoryFormType: "material_writeoff" as const,
			status: "confirmed" as const,
		};

		for (const html of [
			generateDisposalActHtml(doc),
			generateMaterialWriteoffActHtml(doc),
			generateMaterialWaybillHtml(doc),
		]) {
			assert.equal(html.includes("Главный врач"), false);
			assert.equal(html.includes("Главная медицинская сестра"), false);
			assert.equal(html.includes("________________ /"), false);
			assert.equal(html.includes(" ()"), false);
			assert.equal(html.includes("undefined"), false);
		}
	});

	it("postWaybillToApi omits empty/whitespace batchNumber, expirationDate, and warehouseName and sends trimmed values", async () => {
		const capturedBodies: Record<string, unknown>[] = [];
		const savedFetch = globalThis.fetch;
		const fakeFetch: typeof globalThis.fetch = async (_input, init) => {
			const rawBody = typeof init?.body === "string" ? init.body : "{}";
			const parsed: unknown = JSON.parse(rawBody);
			if (isRecord(parsed)) {
				capturedBodies.push(parsed);
			}
			return new Response(JSON.stringify({ success: true }), {
				status: 201,
				headers: { "Content-Type": "application/json" },
			});
		};
		globalThis.fetch = fakeFetch;

		try {
			const draft = createDraftAcceptanceWaybill();
			const waybill: AcceptanceWaybillDocument = {
				...draft,
				waybillNumber: "ПРХ-10",
				receiptDate: "2026-12-29",
				supplier: { id: "s1", name: "Поставщик Тест", inn: "7701234567", isPrimary: true },
				warehouseName: "   ",
				items: [
					createWaybillItem({
						name: "Перчатки нитриловые",
						sku: "GLV-1",
						unit: "упак.",
						category: "Расходные",
						quantity: 5,
						unitPriceKopecks: 50000,
						vatRate: 0,
						batchNumber: "   ",
						expirationDate: "",
					}),
					createWaybillItem({
						name: "Композит",
						sku: "CMP-1",
						unit: "шпр.",
						category: "Пломбировочные",
						quantity: 2,
						unitPriceKopecks: 250000,
						vatRate: 0,
						batchNumber: "  LOT-42  ",
						expirationDate: "  2028-05-01  ",
					}),
				],
			};

			await postWaybillToApi(waybill, "org-test-1");
			assert.equal(capturedBodies.length, 1);

			const body = capturedBodies[0];
			if (!body) assert.fail("Expected captured POST body");
			assert.equal("warehouseName" in body, false);
			const items = body.items;
			assert.ok(Array.isArray(items) && items.length === 2);

			const firstItem = items[0];
			if (!isRecord(firstItem)) assert.fail("Expected first item object");
			assert.equal("batchNumber" in firstItem, false);
			assert.equal("expirationDate" in firstItem, false);

			const secondItem = items[1];
			if (!isRecord(secondItem)) assert.fail("Expected second item object");
			assert.equal(secondItem.batchNumber, "LOT-42");
			assert.equal(secondItem.expirationDate, "2028-05-01");
		} finally {
			globalThis.fetch = savedFetch;
		}
	});

	it("useExpressWaybillState initializes empty fields and posts empty batchNumber and expirationDate", async () => {
		enableDemoShowcaseMode();
		const postedDocs: AcceptanceWaybillDocument[] = [];
		const holder: { state: ReturnType<typeof useExpressWaybillState> | null } = { state: null };

		function Harness() {
			holder.state = useExpressWaybillState([], async (wb) => {
				postedDocs.push(wb);
			});
			return null;
		}

		renderToStaticMarkup(React.createElement(Harness));
		const state = holder.state;
		if (!state) assert.fail("Expected hook state");

		assert.equal(state.expressWaybillNum, "");
		assert.equal(state.expressAmountRub, "");

		await state.handlePostExpressWaybill();
		assert.equal(postedDocs.length, 1);
		const postedItem = postedDocs[0]?.items[0];
		assert.ok(postedItem);
		assert.equal(postedItem.batchNumber, "");
		assert.equal(postedItem.expirationDate, "");
	});

	it("WaybillDetailsView renders 'Без номера' and hides dangling INN separator when empty", () => {
		const base = createDraftAcceptanceWaybill();
		const emptyHtml = renderToStaticMarkup(
			React.createElement(WaybillDetailsView, {
				waybill: {
					...base,
					waybillNumber: "   ",
					supplier: { id: "s1", name: "МедТест", inn: "   ", isPrimary: true },
				},
				onExportCsv: () => {},
			}),
		);
		assert.ok(emptyHtml.includes("Без номера"));
		assert.equal(emptyHtml.includes("Накладная №"), false);
		assert.equal(emptyHtml.includes("ИНН"), false);

		const filledHtml = renderToStaticMarkup(
			React.createElement(WaybillDetailsView, {
				waybill: {
					...base,
					waybillNumber: "ПРХ-2026/07",
					supplier: { id: "s1", name: "МедСнаб", inn: "7701234567", isPrimary: true },
				},
				onExportCsv: () => {},
			}),
		);
		assert.ok(filledHtml.includes("Накладная № ПРХ-2026/07"));
		assert.ok(filledHtml.includes("ИНН 7701234567"));
	});
});
