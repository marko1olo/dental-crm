import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { BackgroundSlicerSliceItem, ScoutDetectedTooth } from "@dental/shared/radiology";
import {
	CbctInitialScoutPanel,
	CbctOpgBatchSummaryCard,
	CbctSanityReviewNotice,
	CbctSlicerOutcomeCard,
	SANITY_FLAG_BADGE_RU,
	TOOTH_PRESENCE_BADGE_RU,
	buildLocalSlicerMeasurement,
	buildOpgBatchViewState,
	buildToothChipTitle,
	formatSliceCountRu,
	resolveBackgroundSlicerOutcome,
	resolveSanityFlagBadges,
} from "../mpr/sidebar/CbctInitialScoutPanel";

function makeSlice(overrides: Partial<BackgroundSlicerSliceItem> = {}): BackgroundSlicerSliceItem {
	return {
		sliceIndex: 0,
		distanceAlongArchMm: 20,
		offsetFromCenterMm: 0,
		nearestToothFdi: "36",
		widthPx: 200,
		heightPx: 200,
		widthMm: 24,
		heightMm: 28,
		buccalSideLabel: "B",
		lingualSideLabel: "L",
		ridgeWidthW2Mm: null,
		ridgeWidthW4Mm: null,
		ridgeWidthW6Mm: null,
		availableHeightMm: null,
		meanBoneHu: null,
		...overrides,
	};
}

describe("CbctInitialScoutPanel — honest sanity badges, no phantom D2/5.5/12.0, editorial copy", () => {
	it("maps all known sanity flags strictly from typed TS dictionary, deduplicates coord flags, and handles future unknown flags", () => {
		const badges = resolveSanityFlagBadges([
			"CONTRADICTION_NEEDS_REVIEW",
			"LR_INVERSION_DETECTED",
			"ECHO_BANNER_MISMATCH",
			"QUADRANT_COUNT_MISMATCH",
			"COORD_SCALE_UNIT_FLOAT",
			"COORD_SCALE_MIXED_INVALID",
			"COORD_OUT_OF_RANGE",
			"INVALID_FDI_CODE",
			"FUTURE_FLAG_V99",
		]);
		assert.deepEqual(badges, [
			SANITY_FLAG_BADGE_RU.CONTRADICTION_NEEDS_REVIEW,
			SANITY_FLAG_BADGE_RU.LR_INVERSION_DETECTED,
			SANITY_FLAG_BADGE_RU.ECHO_BANNER_MISMATCH,
			SANITY_FLAG_BADGE_RU.QUADRANT_COUNT_MISMATCH,
			SANITY_FLAG_BADGE_RU.COORD_SCALE_UNIT_FLOAT,
			SANITY_FLAG_BADGE_RU.INVALID_FDI_CODE,
			"Есть замечания — проверьте разметку вручную",
		]);
		assert.equal(badges.includes("FUTURE_FLAG_V99"), false);
		assert.deepEqual(resolveSanityFlagBadges(undefined), []);
		assert.deepEqual(resolveSanityFlagBadges([]), []);
	});

	it("renders calm amber notice on needsDoctorReview and honest 3D measurement caption when required", () => {
		const html = renderToStaticMarkup(
			React.createElement(CbctSanityReviewNotice, {
				needsDoctorReview: true,
				sanityBadges: [
					SANITY_FLAG_BADGE_RU.ECHO_BANNER_MISMATCH,
					SANITY_FLAG_BADGE_RU.LR_INVERSION_DETECTED,
				],
				requiresDoctor3dMeasurement: true,
			}),
		);
		assert.ok(html.includes('data-testid="cbct-sanity-review-notice"'));
		assert.ok(html.includes("var(--warning-soft)"));
		assert.ok(html.includes("var(--warning)"));
		assert.ok(html.includes("Требуется ручная проверка разметки"));
		assert.ok(html.includes("Сторона в заголовке не совпала с координатами"));
		assert.ok(html.includes("Возможна путаница сторон — сверьте с 3D"));
		assert.ok(html.includes('data-testid="cbct-requires-3d-measurement-note"'));
		assert.ok(html.includes("Точные расстояния и углы измеряйте по 3D-срезам."));

		const cleanHtml = renderToStaticMarkup(
			React.createElement(CbctSanityReviewNotice, {
				needsDoctorReview: false,
				sanityBadges: [],
				requiresDoctor3dMeasurement: false,
			}),
		);
		assert.equal(cleanHtml, "");
	});

	it("keeps raw VLM Russian text out of primary badges and tooth chip titles while preserving preliminary secondary details", () => {
		const garbledText = "Зуд мудрости Зертифицированный";
		const tooth: ScoutDetectedTooth = {
			fdiCode: 38,
			jaw: "mandible",
			presenceStatus: "impacted",
			confidence: 0.62,
			xNorm: 780,
			yNorm: 620,
			findingsRu: [garbledText],
			needsHighResSlicer: true,
		};
		assert.equal(
			buildToothChipTitle(tooth),
			`Зуб #38: ${TOOTH_PRESENCE_BADGE_RU.impacted} (предварительно)`,
		);
		assert.equal(buildToothChipTitle(tooth).includes(garbledText), false);

		const state = buildOpgBatchViewState(
			{
				frameCount: 4,
				degradedFallback: false,
				degradedReasonRu: null,
				detectedTeeth: [tooth],
				edentulousZonesRu: [],
				clinicalSummaryRu: garbledText,
				sanityFlags: ["CONTRADICTION_NEEDS_REVIEW", "ECHO_BANNER_MISMATCH"],
				needsDoctorReview: true,
				requiresDoctor3dMeasurement: true,
				sanityNotesRu: ["Подписи сторон на снимке расходятся с ориентацией кадра."],
			},
			4,
		);
		assert.ok(state !== null);
		assert.equal(state.needsDoctorReview, true);
		assert.equal(state.requiresDoctor3dMeasurement, true);
		assert.equal(state.detectedTeeth.length, 1);

		const html = renderToStaticMarkup(
			React.createElement(CbctOpgBatchSummaryCard, { result: state }),
		);
		// Primary badge block & tooth chips contain ONLY typed enum labels, never garbled VLM text
		const badgesIdx = html.indexOf('data-testid="cbct-sanity-flag-badges"');
		const detailsIdx = html.indexOf("<details");
		assert.ok(badgesIdx > -1 && detailsIdx > badgesIdx);
		const primarySlice = html.slice(0, detailsIdx);
		assert.equal(primarySlice.includes(garbledText), false);
		assert.ok(primarySlice.includes("Есть противоречие — проверьте вручную"));
		assert.ok(primarySlice.includes("Сторона в заголовке не совпала с координатами"));
		assert.ok(primarySlice.includes("Точные расстояния и углы измеряйте по 3D-срезам."));
		assert.ok(primarySlice.includes(`title="Зуб #38: Ретинирован (предварительно)"`));
		assert.ok(html.includes("Подробности проверки"));
		// No raw details open by default
		assert.equal(html.includes("<details open"), false);

		// Forward-compatibility: wrapped Fastify envelope { success: true, data: ... } parses cleanly
		const wrappedState = buildOpgBatchViewState(
			{
				success: true,
				data: {
					frameCount: 4,
					sanityFlags: ["ECHO_BANNER_MISMATCH"],
					needsDoctorReview: true,
					requiresDoctor3dMeasurement: true,
					clinicalSummaryRu: "Обзор.",
				},
			},
			4,
		);
		assert.ok(wrappedState !== null);
		assert.equal(wrappedState.needsDoctorReview, true);
		assert.equal(wrappedState.requiresDoctor3dMeasurement, true);
		assert.deepEqual(wrappedState.sanityBadges, [SANITY_FLAG_BADGE_RU.ECHO_BANNER_MISMATCH]);

		// Forward-compatibility: response without optional sanity fields still parses cleanly
		const legacyState = buildOpgBatchViewState({ clinicalSummaryRu: "Обзор готов." }, 6);
		assert.ok(legacyState !== null);
		assert.equal(legacyState.needsDoctorReview, false);
		assert.equal(legacyState.requiresDoctor3dMeasurement, false);
		assert.equal(legacyState.frameCount, 6);

		// Forward-compatibility: out-of-range fdiCode is filtered out while valid tooth remains
		const filteredState = buildOpgBatchViewState(
			{
				frameCount: 4,
				detectedTeeth: [tooth, { ...tooth, fdiCode: 99 }, { ...tooth, fdiCode: 5 }],
				clinicalSummaryRu: "Обзор.",
			},
			4,
		);
		assert.ok(filteredState !== null);
		assert.deepEqual(filteredState.detectedTeeth.map((t) => t.fdiCode), [38]);

		// Malformed non-object payload returns null
		assert.equal(buildOpgBatchViewState("broken", 4), null);
	});

	it("never fabricates D2, 5.5, 12.0, or implant diameter/length on slicer server error or invalid response", () => {
		const slicesWithNulls = [makeSlice(), makeSlice({ sliceIndex: 1 }), makeSlice({ sliceIndex: 2 })];
		assert.equal(
			buildLocalSlicerMeasurement({ toothFdi: 36, sliceCount: 9, stepMm: 1.5, slices: slicesWithNulls }),
			null,
		);

		const failedNoMeasures = resolveBackgroundSlicerOutcome({
			ok: false,
			rawJson: null,
			toothFdi: 36,
			sliceCount: 9,
			stepMm: 1.5,
			slices: slicesWithNulls,
		});
		assert.equal(failedNoMeasures.kind, "local_only");
		assert.equal(failedNoMeasures.localMeasurement, null);
		assert.equal(failedNoMeasures.errorNoticeRu.includes("status"), false);
		assert.equal(failedNoMeasures.errorNoticeRu.includes("500"), false);
		assert.ok(failedNoMeasures.errorNoticeRu.includes("Повторить"));

		const noMeasuresHtml = renderToStaticMarkup(
			React.createElement(CbctSlicerOutcomeCard, {
				proposal: null,
				localMeasurement: failedNoMeasures.localMeasurement,
			}),
		);
		assert.equal(noMeasuresHtml, "");

		// When center slice has real width & height, show ONLY those measured numbers and NO D2/Ø
		const slicesMeasured = [
			makeSlice({ sliceIndex: 0 }),
			makeSlice({ sliceIndex: 1, ridgeWidthW4Mm: 6.4, availableHeightMm: 10.8 }),
			makeSlice({ sliceIndex: 2 }),
		];
		const failedWithMeasures = resolveBackgroundSlicerOutcome({
			ok: false,
			rawJson: null,
			toothFdi: 46,
			sliceCount: 9,
			stepMm: 1.5,
			slices: slicesMeasured,
		});
		assert.equal(failedWithMeasures.kind, "local_only");
		assert.deepEqual(failedWithMeasures.localMeasurement, {
			toothFdi: 46,
			sliceCount: 9,
			stepMm: 1.5,
			ridgeWidthW4Mm: 6.4,
			availableHeightMm: 10.8,
		});

		const measuredHtml = renderToStaticMarkup(
			React.createElement(CbctSlicerOutcomeCard, {
				proposal: null,
				localMeasurement: failedWithMeasures.localMeasurement,
			}),
		);
		assert.ok(measuredHtml.includes('data-testid="cbct-bg-slicer-local-measurement"'));
		assert.ok(measuredHtml.includes("Ширина 6.4 мм"));
		assert.ok(measuredHtml.includes("Высота 10.8 мм"));
		assert.ok(measuredHtml.includes("Плотность кости уточните по срезу."));
		for (const forbidden of ["D2", "5.5", "12.0", "Ø", "cbct-bg-slicer-proposal"]) {
			assert.equal(measuredHtml.includes(forbidden), false, `Must not fabricate "${forbidden}"`);
		}

		// Validated partial slice (only width, height null) omits height instead of inventing 12.0
		const widthOnlyOutcome = resolveBackgroundSlicerOutcome({
			ok: true,
			rawJson: { proposal: "invalid" },
			toothFdi: 26,
			sliceCount: 4,
			stepMm: 1,
			slices: [makeSlice({ ridgeWidthW4Mm: 7.2, availableHeightMm: null })],
		});
		assert.equal(widthOnlyOutcome.kind, "local_only");
		const widthOnlyHtml = renderToStaticMarkup(
			React.createElement(CbctSlicerOutcomeCard, {
				proposal: null,
				localMeasurement: widthOnlyOutcome.kind === "local_only" ? widthOnlyOutcome.localMeasurement : null,
			}),
		);
		assert.ok(widthOnlyHtml.includes("Ширина 7.2 мм"));
		assert.equal(widthOnlyHtml.includes("Высота"), false);
		assert.equal(widthOnlyHtml.includes("D2"), false);

		// Valid server response (including wrapped Fastify envelope) passes through cleanly
		const serverOutcome = resolveBackgroundSlicerOutcome({
			ok: true,
			rawJson: {
				success: true,
				data: {
					degradedFallback: true,
					degradedReasonRu: "Использован расчёт по морфометрии срезов.",
					proposal: {
						toothFdi: 36,
						recommendedDiameterMm: 4.0,
						recommendedLengthMm: 10.0,
						buccoLingualOffsetMm: 0,
						buccoLingualTiltDeg: 0,
						estimatedBoneClass: "D3",
						requiresAugmentation: false,
						clinicalRationaleRu: "Поперечные срезы показывают достаточную ширину.",
						confidence: 0.74,
						isAdvisoryOnly: true,
					},
				},
			},
			toothFdi: 36,
			sliceCount: 9,
			stepMm: 1.5,
			slices: slicesMeasured,
		});
		assert.equal(serverOutcome.kind, "server_proposal");
		if (serverOutcome.kind === "server_proposal") {
			assert.equal(serverOutcome.proposal.estimatedBoneClass, "D3");
			const serverHtml = renderToStaticMarkup(
				React.createElement(CbctSlicerOutcomeCard, {
					proposal: serverOutcome.proposal,
					localMeasurement: null,
				}),
			);
			assert.ok(serverHtml.includes('data-testid="cbct-bg-slicer-proposal"'));
			assert.ok(serverHtml.includes("Ø4.0 × 10.0 мм (D3)"));
		}

		// Server 200 with proposal: null (missing morphometry) preserves real local measurements & server reasonRu
		const nullProposalOutcome = resolveBackgroundSlicerOutcome({
			ok: true,
			rawJson: {
				success: true,
				data: {
					findingId: null,
					studyId: null,
					privacyMode: "disabled",
					degradedFallback: true,
					degradedReasonRu:
						"Внешний анализ отключён политикой приватности, а в срезах недостаточно замеров (нет: плотность кости) — уточните размеры и плотность кости вручную по 3D-срезам.",
					proposal: null,
				},
			},
			toothFdi: 46,
			sliceCount: 9,
			stepMm: 1.5,
			slices: slicesMeasured,
		});
		assert.equal(nullProposalOutcome.kind, "local_only");
		assert.deepEqual(nullProposalOutcome.localMeasurement, {
			toothFdi: 46,
			sliceCount: 9,
			stepMm: 1.5,
			ridgeWidthW4Mm: 6.4,
			availableHeightMm: 10.8,
		});
		assert.ok(nullProposalOutcome.errorNoticeRu.includes("плотность кости"));
		assert.equal(nullProposalOutcome.errorNoticeRu.includes("Не удалось прочитать ответ сервиса"), false);
	});

	it("renders clean panel markup with zero ellipses, zero raw HTTP status text, proper Russian plurals, and >=44px mobile classes", () => {
		assert.equal(formatSliceCountRu(1), "1 срез");
		assert.equal(formatSliceCountRu(4), "4 среза");
		assert.equal(formatSliceCountRu(9), "9 срезов");
		assert.equal(formatSliceCountRu(12), "12 срезов");
		assert.equal(formatSliceCountRu(16), "16 срезов");

		const html = renderToStaticMarkup(
			React.createElement(CbctInitialScoutPanel, {
				volume: null,
				jawType: "mandible",
				activeToothFdi: 36,
			}),
		);
		assert.equal(html.includes("..."), false);
		assert.equal(html.includes("res.status"), false);
		assert.equal(html.includes("Сервер вернул статус"), false);
		assert.equal(html.includes("D2"), false);
		assert.ok(html.includes("max-md:h-11"));
		assert.ok(html.includes("9 срезов · 1.5 мм"));
		assert.ok(html.includes("text-[var(--primary-text)]"));
	});
});
