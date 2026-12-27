/**
 * usePerioStudioState.test.tsx — Юнит-тесты канонического хука состояния пародонтологии (DEF-PERIO-03, DEF-PERIO-05).
 * Проверяет:
 * - Инициализацию состояния и расчет индексов PSR
 * - Конвертер результатов скрининга PSR в PsrScreeningMap
 * - Zero-Leak Draft Invariant (Мандат 8zq / DEF-PERIO-05): очистку v2 и legacy черновиков при handleClose
 * - Клиническую автономию врача и сброс к норме (handleSetAllIntact)
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { calculatePerioIndices } from "@dental/shared";
import {
	clearInMemoryStorageCache,
	safeLocalStorageGetItem,
	safeLocalStorageSetItem,
} from "../../../lib/safeLocalStorage";
import { resolvePerioDraftV1StorageKey, resolvePerioDraftV2StorageKey } from "../perioStorageKeys";
import {
	applyUpperJawNormPreset,
	applyZeroBopPreset,
} from "../perioCatalogData";
import {
	applyPerioSextantChange,
	buildIntactPerioResetState,
	convertPsrResultsToScreeningMap,
	usePerioStudioState,
	type UsePerioStudioStateProps,
} from "../usePerioStudioState";

function renderPerioHook(props: UsePerioStudioStateProps) {
	let hookResult: ReturnType<typeof usePerioStudioState> | null = null;
	function Probe() {
		hookResult = usePerioStudioState(props);
		return createElement("span", null, "probe");
	}
	renderToStaticMarkup(createElement(Probe));
	if (!hookResult) {
		throw new Error("Failed to render hook in probe component");
	}
	return hookResult;
}

describe("usePerioStudioState Hook & Zero-Leak Invariants (DEF-PERIO-03, DEF-PERIO-05)", () => {
	it("1. convertPsrResultsToScreeningMap builds valid PsrScreeningMap across all 6 sextants", () => {
		const raw = {
			S1: { code: 1 as const, asterisk: false },
			S2: { code: 2 as const, asterisk: true },
			S3: { code: 0 as const, asterisk: false },
			S4: { code: 3 as const, asterisk: false },
			S5: { code: 4 as const, asterisk: true },
			S6: { code: 2 as const, asterisk: false },
		};
		const map = convertPsrResultsToScreeningMap(raw);
		assert.strictEqual(map.S1.code, 1);
		assert.strictEqual(map.S1.asterisk, false);
		assert.strictEqual(map.S2.code, 2);
		assert.strictEqual(map.S2.asterisk, true);
		assert.strictEqual(map.S4.code, 3);
		assert.strictEqual(map.S5.code, 4);
		assert.strictEqual(map.S5.asterisk, true);
	});

	it("2. initializes with 32 teeth, default S1..S6 all 0 and prophy protocol", () => {
		const state = renderPerioHook({
			patientId: "patient-test-01",
			patientName: "Сидоров С. С.",
			doctorName: "Д-р Смирнова",
		});

		assert.strictEqual(state.teeth.length, 32);
		assert.strictEqual(state.screeningMap.S1.code, 0);
		assert.strictEqual(state.screeningMap.S6.code, 0);
		assert.strictEqual(state.selectedProtocolId, "prophy_airflow_ultrasound");
		assert.strictEqual(state.selectedToothNum, null);
		assert.strictEqual(state.syncStatus, "idle");
		assert.strictEqual(state.psrSummary.psrFormula, "PSR: 0 / 0 / 0 / 0 / 0 / 0");
		assert.strictEqual(state.isDetailedExpanded, false);
	});

	it("3. respects initialSelectedTooth and initialTier3Expanded", () => {
		const state = renderPerioHook({
			patientId: "patient-test-02",
			initialSelectedTooth: 24,
			initialTier3Expanded: true,
		});

		assert.strictEqual(state.selectedToothNum, 24);
		assert.strictEqual(state.isDetailedExpanded, true);
	});

	it("4. Zero-Leak Draft Purge (DEF-PERIO-05 / Mandate 8zq): removes both v2 and legacy drafts (org-scoped and unscoped) on handleClose", () => {
		const patientId = "patient-purge-test";
		const orgId = "org-perio-a";
		const scopedV2 = resolvePerioDraftV2StorageKey(patientId, orgId);
		const scopedV1 = resolvePerioDraftV1StorageKey(patientId, orgId);
		safeLocalStorageSetItem(scopedV2, JSON.stringify({ teeth: [], screeningMap: {} }));
		safeLocalStorageSetItem(scopedV1, JSON.stringify({ teeth: [], screeningMap: {} }));
		safeLocalStorageSetItem(
			`dente_perio_draft_v2_${patientId}`,
			JSON.stringify({ teeth: [], screeningMap: {} }),
		);
		safeLocalStorageSetItem(
			`dente_perio_draft_${patientId}`,
			JSON.stringify({ teeth: [], screeningMap: {} }),
		);

		assert.ok(safeLocalStorageGetItem(scopedV2));
		assert.ok(safeLocalStorageGetItem(scopedV1));
		assert.ok(safeLocalStorageGetItem(`dente_perio_draft_v2_${patientId}`));
		assert.ok(safeLocalStorageGetItem(`dente_perio_draft_${patientId}`));

		let closed = false;
		const state = renderPerioHook({
			patientId,
			organizationId: orgId,
			onClose: () => {
				closed = true;
			},
		});

		state.handleClose();

		assert.strictEqual(closed, true, "onClose callback must be called");
		assert.strictEqual(safeLocalStorageGetItem(scopedV2), null, "Must purge org-scoped v2 draft");
		assert.strictEqual(safeLocalStorageGetItem(scopedV1), null, "Must purge org-scoped v1 draft");
		assert.strictEqual(
			safeLocalStorageGetItem(`dente_perio_draft_v2_${patientId}`),
			null,
			"Must purge legacy unscoped dente_perio_draft_v2_${patientId}",
		);
		assert.strictEqual(
			safeLocalStorageGetItem(`dente_perio_draft_${patientId}`),
			null,
			"Must purge legacy unscoped dente_perio_draft_${patientId}",
		);
		clearInMemoryStorageCache();
	});

	it("5. presets and action handlers mutate perio state, BOP, and reset to intact PSR 0", () => {
		const initial = renderPerioHook({ patientId: "" });
		const afterS1 = applyPerioSextantChange(initial.teeth, initial.screeningMap, "S1", 4, true);
		assert.equal(afterS1.screeningMap.S1.code, 4, "applyPerioSextantChange must set S1 PSR code to 4");
		assert.equal(afterS1.screeningMap.S1.asterisk, true, "applyPerioSextantChange must preserve asterisk flag");
		assert.equal(afterS1.shouldExpandDetailed, true, "PSR >= 3 must expand detailed chart automatically");
		assert.ok(calculatePerioIndices(afterS1.teeth).deepPocketsCount > 0, "PSR 4 must populate deep periodontal pockets");

		const afterZeroBop = applyZeroBopPreset(afterS1.teeth);
		assert.equal(calculatePerioIndices(afterZeroBop).fmbsPercent, 0, "applyZeroBopPreset must clear all bleeding on probing");

		const afterUpperNorm = applyUpperJawNormPreset(afterZeroBop);
		const upperTooth16 = afterUpperNorm.find((t) => t.toothNumber === 16);
		assert.ok(upperTooth16 !== undefined, "Upper molar 16 must exist in dentition");
		const upperSites = [
			upperTooth16.distoBuccal,
			upperTooth16.buccal,
			upperTooth16.mesioBuccal,
			upperTooth16.distoLingual,
			upperTooth16.lingual,
			upperTooth16.mesioLingual,
		];
		assert.ok(
			upperSites.every((s) => (s?.probingDepthMm ?? 0) <= 2),
			"applyUpperJawNormPreset must normalize upper jaw probing depths to 1-2 mm",
		);

		const intact = buildIntactPerioResetState();
		assert.equal(intact.screeningMap.S1.code, 0, "buildIntactPerioResetState must reset S1 PSR code to 0");
		assert.equal(intact.screeningMap.S1.asterisk, false, "buildIntactPerioResetState must clear S1 asterisk");
		assert.equal(intact.selectedProtocolId, null, "buildIntactPerioResetState must clear selected protocol");
		assert.equal(calculatePerioIndices(intact.teeth).fmbsPercent, 0, "Intact dentition must have 0% BOP");
	});
});
