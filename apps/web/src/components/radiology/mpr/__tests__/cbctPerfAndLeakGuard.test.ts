/**
 * cbctPerfAndLeakGuard.test.ts — Регресс-тесты W6/W7 (08AA):
 * - Лимит кольца диагностики (200) и жёсткая вырезка ПДн из комментария, стектрейса и журнала.
 * - Снимок таймингов скорости с защитой от сна ПК (Δmonotonic > 5 с).
 * - Освобождение скратч-буферов/ObjectURL/AbortController при 100 циклах открытия/закрытия.
 * - Гарантия выхода из coarsePreview / bilinear при остановке прокрутки (без залипания).
 * - SSR-проверка `CbctProblemReportModal` (1 Primary CTA, 0 дев-жаргона).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	CbctAdaptiveInteractionController,
	resolveAdaptiveInterpolationMethod,
} from "../cbctAdaptiveSlicePipeline";
import {
	buildAnonymizedCbctProblemReport,
	clearCbct3DDiagnosticJournal,
	getCbct3DDiagnosticJournalSnapshot,
	getCbctPerformanceSnapshot,
	recordCbct3DDiagnosticEntry,
	recordCbctPerfTiming,
	resetCbctPerformanceMetrics,
	scrubCbctProblemReportText,
	serializeCbctProblemReportJsonl,
} from "../cbctTools3DActions";
import {
	disposeCbctViewportSession,
	getTrackedCbctResourceCounts,
	purgeDicomImageLoader,
	registerCbctAbortController,
	trackCbctObjectUrl,
} from "../../cbctMemoryPurge";
import { createEmptyCbctVolume } from "../../cbctMprMath";
import { CbctProblemReportModal } from "../../../diagnostics/CbctProblemReportModal";

describe("08AA W6/W7 — CBCT Problem Report Scrubbing, Perf Timings, Leak & Sharpness Guards", () => {
	it("1. Diagnostic journal ring enforces 200-entry FIFO limit and strips PII from doctor comments, stack traces, and journal lines", () => {
		clearCbct3DDiagnosticJournal();
		for (let i = 0; i < 235; i += 1) {
			recordCbct3DDiagnosticEntry("action", `evt_${i}`);
		}
		const snap = getCbct3DDiagnosticJournalSnapshot();
		assert.equal(snap.length, 200);
		assert.equal(snap[0]?.message, "evt_35");
		assert.equal(snap[199]?.message, "evt_234");

		const dirtyComment =
			"Пациент Иванов Иван Иванович, др 14.05.1985, patientId=9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d, тел +7 916 555-44-33, doctor@clinic.ru, путь C:\\Users\\DrPetrov\\Desktop\\ct.dcm";
		const dirtyStack =
			"Error: read fail at /home/adminuser/scans/1990-02-28_study.dcm Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig99999 Смирнова Анна Сергеевна";

		const scrubbedComment = scrubCbctProblemReportText(dirtyComment);
		const scrubbedStack = scrubCbctProblemReportText(dirtyStack);
		const report = buildAnonymizedCbctProblemReport({
			comment: dirtyComment,
			stackTrace: dirtyStack,
			includeCaptureFrame: true,
			extraJournalEntries: [
				{
					timestampIso: "2026-12-29T17:00:00.000Z",
					kind: "error",
					message: "Ошибка загрузки C:\\Users\\Olga\\Downloads\\scan.dcm 1988-11-03",
				},
			],
		});
		const serializedJsonl = serializeCbctProblemReportJsonl(report);

		for (const forbidden of [
			"Иванов Иван Иванович",
			"Смирнова Анна Сергеевна",
			"14.05.1985",
			"1990-02-28",
			"1988-11-03",
			"9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
			"555-44-33",
			"doctor@clinic.ru",
			"DrPetrov",
			"adminuser",
			"Olga",
			"eyJhbGciOiJIUzI1NiJ9",
		]) {
			assert.equal(scrubbedComment.includes(forbidden), false, `Comment leaked PII: ${forbidden}`);
			assert.equal(scrubbedStack.includes(forbidden), false, `Stack leaked PII: ${forbidden}`);
			assert.equal(serializedJsonl.includes(forbidden), false, `JSONL report leaked PII: ${forbidden}`);
		}
		assert.equal(report.piiScrubbed, true);
		assert.equal(report.includeCaptureFrame, true);
	});

	it("2. Performance snapshot records all timings and skips sleep spikes > 5s", () => {
		resetCbctPerformanceMetrics();
		assert.equal(recordCbctPerfTiming("dicomLoadMs", 420, { heapUsedMb: 210, activeSeriesCount: 2 }), true);
		assert.equal(recordCbctPerfTiming("archDetectMs", 135), true);
		assert.equal(recordCbctPerfTiming("panoRenderMs", 48), true);
		assert.equal(recordCbctPerfTiming("sliceScrollFrameMs", 12), true);
		assert.equal(recordCbctPerfTiming("sliceScrollFrameMs", 16), true);
		assert.equal(recordCbctPerfTiming("volume3dOrbitFrameMs", 20, { heapUsedMb: 245 }), true);
		assert.equal(recordCbctPerfTiming("volume3dOrbitFrameMs", 30), true);
		// Simulated PC sleep jump (> 5000 ms) must be rejected and counted
		assert.equal(recordCbctPerfTiming("sliceScrollFrameMs", 18_500), false);
		assert.equal(recordCbctPerfTiming("volume3dOrbitFrameMs", 9_200), false);

		const snap = getCbctPerformanceSnapshot();
		assert.equal(snap.dicomLoadMs, 420);
		assert.equal(snap.archDetectMs, 135);
		assert.equal(snap.panoRenderMs, 48);
		assert.equal(snap.sliceScrollFrameMs, 14);
		assert.equal(snap.volume3dOrbitFps, 40);
		assert.equal(snap.peakHeapMb, 245);
		assert.equal(snap.activeSeriesCount, 2);
		assert.equal(snap.skippedSleepIntervals, 2);
	});

	it("3. 100 consecutive open/close volume sessions release all ObjectURLs, AbortControllers, and typed arrays", () => {
		for (let i = 0; i < 100; i += 1) {
			const vol = createEmptyCbctVolume(8, 8, 4, 0.5, -1000);
			const ctrl = new AbortController();
			registerCbctAbortController(ctrl);
			trackCbctObjectUrl(`blob:http://127.0.0.1:5173/session-${i}`);
			const report = disposeCbctViewportSession({ volume: vol });
			assert.equal(report.volumeDisposed, true);
			assert.equal(report.abortedRequests, 1);
			assert.equal(report.revokedObjectUrls, 1);
			assert.equal(ctrl.signal.aborted, true);
			assert.equal(vol.data, null);
			assert.equal(vol.isDisposed, true);
		}
		assert.deepEqual(getTrackedCbctResourceCounts(), { objectUrls: 0, abortControllers: 0 });
		const purge = purgeDicomImageLoader();
		assert.ok(purge.purgeSequence >= 1);
	});

	it("4. Adaptive slice scrolling never stays stuck in coarsePreview/bilinear after scroll stops", async () => {
		assert.equal(resolveAdaptiveInterpolationMethod("lanczos3", true), "bilinear");
		assert.equal(resolveAdaptiveInterpolationMethod("lanczos3", false), "lanczos3");
		assert.equal(resolveAdaptiveInterpolationMethod("catmull_rom", false), "catmull_rom");

		const transitions: boolean[] = [];
		const ctrl = new CbctAdaptiveInteractionController({
			debounceMs: 25,
			onStateChange: (interacting) => transitions.push(interacting),
		});

		// Simulate rapid scrolling burst
		ctrl.notifyInteraction();
		assert.equal(ctrl.getIsInteracting(), true);
		await new Promise((resolve) => setTimeout(resolve, 10));
		ctrl.notifyInteraction();
		assert.equal(ctrl.getIsInteracting(), true);

		// After debounce settles, viewport must leave bilinear/coarse state and refine to sharp frame
		await new Promise((resolve) => setTimeout(resolve, 55));
		assert.equal(ctrl.getIsInteracting(), false);
		assert.deepEqual(transitions, [true, false]);
		ctrl.dispose();
	});

	it("5. CbctProblemReportModal renders required copy and single Primary CTA", () => {
		const html = renderToStaticMarkup(
			React.createElement(CbctProblemReportModal, {
				open: true,
				onClose: () => {},
				initialComment: "Иванов Иван C:\\Users\\TestUser\\scan.dcm",
				timingsOverride: {
					dicomLoadMs: 310,
					archDetectMs: 95,
					panoRenderMs: 44,
					sliceScrollFrameMs: 11.2,
					volume3dOrbitFps: 52.5,
					peakHeapMb: 198,
					activeSeriesCount: 1,
				},
			}),
		);
		assert.ok(html.includes("Нашли ошибку? Сообщите нам"));
		assert.ok(html.includes("Снимок окна без имён пациентов, технические тайминги и ваш комментарий"));
		assert.ok(html.includes('data-testid="cbct-problem-report-timings"'));
		assert.ok(html.includes("310,0 мс"));
		assert.ok(html.includes("52,5 кадр/с"));
		assert.ok(html.includes("198,0 МБ"));
		const primaryMatches = html.match(/<button[^>]*bg-\[var\(--primary\)\]/g) ?? [];
		assert.equal(primaryMatches.length, 1);
	});
});
