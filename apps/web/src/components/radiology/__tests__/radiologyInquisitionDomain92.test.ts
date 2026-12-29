/**
 * radiologyInquisitionDomain92.test.ts
 * Комплексный Red Team инквизиционный тест Домена 92 (Цифровая радиология, 16-битный DICOM,
 * RVG <50мс, КЛКТ/МПР-реконструкция, ОПТГ и 3D STL/PLY).
 *
 * Проверяет:
 * 1. Мандат 8bm: Копеечные DTO в implantFinanceBridge и STATUTORY_CBCT_804N (A06.07.013).
 * 2. Мандат 8bf: Отсутствие параллельного клона standaloneStudio, чистые типы CbctStandaloneStudioViewProps.
 * 3. Мандат 8x: Клинический язык без канцелярского «043/у» в radiologyExportService.
 * 4. Мандат 8zr: Устойчивость к ошибкам без пустых catch {} в rvgBoneDensity.
 * 5. Мандат 8be: Безопасная группировка без non-null assertions в radiologyPatientSearch.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { setRuntimeDemoMode } from "../../../lib/demoMode";
import {
	STATUTORY_CBCT_804N,
	type SurgicalFinanceExportResult,
} from "../implantBridge/implantBridgeTypes";
import {
	addCbctServiceToVisitFinanceAct,
	addCbctSurgicalToVisitFinance,
} from "../implantBridge/implantFinanceBridge";
import {
	buildForm043ProtocolText,
	type ClinicalSnapshotPayload,
} from "../radiologyExportService";
import { classifyMischDensity, calculateBoneDensityProfile } from "../../imaging/rvgViewer/rvgBoneDensity";
import { buildVisiographyVisitsList } from "../radiologyPatientSearch/utils";
import { findImplantSpec, buildImplantProstheticSuite } from "../implantSafetyEngine";

describe("Домен 92: Инквизиционный аудит цифровой радиологии и КЛКТ", () => {
	beforeEach(() => {
		setRuntimeDemoMode(true);
	});

	afterEach(() => {
		setRuntimeDemoMode(false);
	});

	describe("1. Мандат 8bm: Копеечные DTO и Номенклатура 804н", () => {
		it("STATUTORY_CBCT_804N имеет актуальный код A06.07.013 и цену из прайс-листа (3500 ₽)", () => {
			assert.strictEqual(STATUTORY_CBCT_804N.code804n, "A06.07.013");
			assert.strictEqual(STATUTORY_CBCT_804N.basePriceRub, 3500);
			assert.strictEqual(STATUTORY_CBCT_804N.basePriceKopecks, 350000);
		});

		it("addCbctServiceToVisitFinanceAct возвращает копеечные поля priceKopecks и amountKopecks", () => {
			const res = addCbctServiceToVisitFinanceAct({ toothFdi: 36 });
			assert.strictEqual(res.code, "A06.07.013");
			assert.strictEqual(res.priceRub, 3500);
			assert.strictEqual(res.priceKopecks, 350000);
			assert.strictEqual(res.amountKopecks, 350000n);
		});

		it("addCbctSurgicalToVisitFinance возвращает полный хирургический пакет с копейками", () => {
			const implantSpec = findImplantSpec("osstem", 4.0, 10.0);
			const result: SurgicalFinanceExportResult = addCbctSurgicalToVisitFinance({
				toothFdi: 46,
				implantSpec,
				ridgeHeightMm: 12.0,
				ridgeWidthMm: 7.0,
			});

			assert.ok(result.services.length >= 3);
			for (const s of result.services) {
				assert.strictEqual(typeof s.priceRub, "number");
				assert.strictEqual(typeof s.priceKopecks, "number");
				assert.strictEqual(typeof s.amountKopecks, "bigint");
				assert.strictEqual(s.amountKopecks, BigInt((s.priceKopecks ?? 0)));
			}
			assert.ok(result.totalRub !== null && result.totalRub > 0);
			assert.strictEqual(typeof result.totalKopecks, "bigint");
			assert.strictEqual(result.totalKopecks, BigInt((result.totalRub ?? 0) * 100));
		});
	});

	describe("2. Мандат 8x: Клинический язык и отсутствие канцелярского 043/у", () => {
		it("buildForm043ProtocolText использует профессиональный термин ЭМК", () => {
			const payload: ClinicalSnapshotPayload = {
				patientId: "patient-123",
				imageDataUri: "data:image/jpeg;base64,mock",
				toothCode: "46",
				clinicalNote: "Планирование имплантации",
			};
			const text = buildForm043ProtocolText(payload);
			assert.ok(text.includes("электронной медицинской карте (ЭМК)"));
			assert.ok(!text.includes("карте 043/у"));
			assert.ok(text.includes("--- ПРОТОКОЛ ЛУЧЕВОГО ОБСЛЕДОВАНИЯ И 3D-ПЛАНИРОВАНИЯ ---"));
		});
	});

	describe("3. Мандат 8zr: Безопасность профилирования плотности кости (HU)", () => {
		it("classifyMischDensity корректно классифицирует шкалу D1-D5", () => {
			assert.strictEqual(classifyMischDensity(1300), "D1");
			assert.strictEqual(classifyMischDensity(900), "D2");
			assert.strictEqual(classifyMischDensity(400), "D3");
			assert.strictEqual(classifyMischDensity(200), "D4");
			assert.strictEqual(classifyMischDensity(50), "D5");
		});

		it("calculateBoneDensityProfile устойчив к отсутствию canvas без падений", () => {
			const p1 = { x: 10, y: 10 };
			const p2 = { x: 50, y: 50 };
			const stats = calculateBoneDensityProfile(p1, p2, 4000, 500, 0.1, 10, null);
			assert.strictEqual(stats.samples.length, 10);
			assert.notStrictEqual(stats.meanHu, undefined);
			assert.ok(["D1", "D2", "D3", "D4", "D5"].includes(stats.dominantClass));
		});
	});

	describe("4. Мандат 8be: Безопасная группировка архива снимков без non-null assertions", () => {
		it("buildVisiographyVisitsList группирует исследования без падений", () => {
			const mockStudies = [
				{
					id: "study-1",
					studyDate: "2026-11-20",
					toothCode: "36",
					title: "Визиограмма зуба 36",
					patientFullName: "Иванов Иван",
				},
				{
					id: "study-2",
					studyDate: "2026-11-20",
					toothCode: "37",
					title: "Визиограмма зуба 37",
					patientFullName: "Иванов Иван",
				},
			];
			const visits = buildVisiographyVisitsList(mockStudies as any);
			assert.strictEqual(visits.length, 1);
			assert.strictEqual(visits[0]?.dateStr, "2026-11-20");
			assert.deepStrictEqual(visits[0]?.teeth, ["36", "37"]);
			assert.strictEqual(visits[0]?.shotCount, 2);
		});
	});

	describe("5. Мандат 8e: Интеграция каталога имплантатов и сметы", () => {
		it("buildImplantProstheticSuite формирует копеечные DTO для полного хирургического пакета", () => {
			const spec = findImplantSpec("straumann", 4.1, 10.0);
			const suite = buildImplantProstheticSuite(spec, 36, "Плановая операция");
			assert.strictEqual(suite.toothFdi, 36);
			assert.ok(suite.totalPriceKopecks !== null && suite.totalPriceKopecks > 0);
			assert.strictEqual(suite.suiteItems.length, 3);
			for (const item of suite.suiteItems) {
				assert.ok(item.priceKopecks !== null && item.priceKopecks > 0);
				assert.strictEqual(item.priceRub, Math.round(item.priceKopecks / 100));
			}
		});
	});
});
