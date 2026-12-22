import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	buildCbctReportData,
	FALLBACK_DICOM_BASE64_PNG,
	renderCbctReportHtml,
} from "../../../cbctExportEngine";
import { createExportEngineFixtures } from "../../../__tests__/exportEngine/exportFixtures";
import {
	addReportSnapshot,
	formatSnapshotTimestampInClinicTz,
	MAX_REPORT_SNAPSHOTS,
	MAX_SNAPSHOT_DATA_URL_BYTES,
	moveReportSnapshot,
	removeReportSnapshot,
	renameReportSnapshot,
	resolveShotsForReport,
	toggleReportSnapshotIncluded,
	toSidecarSnapshots,
} from "../cbctReportSnapshots";
import { CbctSnapshotGalleryBar } from "../CbctSnapshotGalleryBar";
import {
	GraphicsDiagnosticsBanner,
	resolveGraphicsWarningMessageRu,
} from "../../../../diagnostics/GraphicsDiagnosticsBanner";
import {
	canShowDesktopRollbackControl,
	DesktopResilienceSection,
} from "../../../../../features/settings-onboarding/sections/system/DesktopResilienceSection";
import type {
	DesktopGraphicsDiagnostics,
	DesktopNativeApi,
	DesktopRollbackStatus,
} from "../../../../../native/desktop/types";

const SAMPLE_PNG = FALLBACK_DICOM_BASE64_PNG;

function makeDesktopApiStub(): DesktopNativeApi {
	return {
		isDesktop: true,
		platform: "win32",
		version: "0.1.0",
		listSerialPorts: async () => [],
		listTwainDevices: async () => [],
		acquireTwainImage: async () => ({ success: false }),
		printFiscalReceiptTcp: async () => ({ success: false }),
		watchLocalDicomFolder: async () => ({ success: false }),
		unwatchLocalDicomFolder: async () => ({ success: false }),
		getDiagnosticJournal: async () => ({
			ok: true,
			fileName: "journal-last.jsonl",
			entryCount: 1,
			entries: [],
			jsonlText: "",
		}),
		getRollbackStatus: async () => ({
			available: false,
			code: "NO_SLOT_STATE",
			reasonRu: null,
			currentVersion: null,
			previousVersion: null,
			activeSlot: null,
			previousSlot: null,
			pendingVerification: false,
			lastRollbackReason: null,
		}),
		rollbackToPreviousVersion: async () => ({ ok: false }),
	};
}

describe("Helium-220: CBCT shots gallery, A4 PDF rendering & Electron resilient UX", () => {
	const { mockPose, mockHuSampling, mockMischResult } = createExportEngineFixtures();

	it("manages add, rename, toggle, reorder, remove, metadata-only sidecar projection, and enforces caps", () => {
		const res1 = addReportSnapshot([], {
			viewport: "axial",
			dataUrl: SAMPLE_PNG,
			toothFdi: "46",
			capturedAtIso: "2026-12-21T19:30:00.000Z",
			clinicTimezone: "Europe/Moscow",
		});
		assert.equal(res1.ok, true);
		assert.equal(res1.shots.length, 1);
		assert.equal(res1.shots[0]?.labelRu, "Аксиальный срез · зуб #46");

		const res2 = addReportSnapshot(res1.shots, {
			viewport: "panoramic",
			dataUrl: SAMPLE_PNG,
			labelRu: "Панорама контроль",
			capturedAtIso: "2026-12-21T19:30:00.000Z",
			clinicTimezone: "Asia/Yekaterinburg",
		});
		assert.equal(res2.ok, true);
		assert.equal(res2.shots.length, 2);

		const firstId = res2.shots[0]?.id ?? "";
		const secondId = res2.shots[1]?.id ?? "";

		const renamed = renameReportSnapshot(res2.shots, firstId, "  Аксиальный   срез 46  ");
		assert.equal(renamed[0]?.labelRu, "Аксиальный срез 46");

		const moved = moveReportSnapshot(renamed, secondId, "up");
		assert.equal(moved[0]?.id, secondId);
		assert.equal(moved[1]?.id, firstId);

		const toggled = toggleReportSnapshotIncluded(moved, firstId);
		assert.equal(toggled[1]?.included, false);
		assert.equal(resolveShotsForReport(toggled).length, 1);

		const sidecar = toSidecarSnapshots(toggled);
		assert.equal(sidecar.length, 2);
		assert.equal("dataUrl" in (sidecar[0] ?? {}), false, "sidecar metadata must never inline base64 dataUrl");
		assert.ok(sidecar[0]?.assetRef.startsWith("cbct-shot:"));

		const removed = removeReportSnapshot(toggled, secondId);
		assert.equal(removed.length, 1);

		// Rejects unsafe URLs and oversized single frame
		const badUrl = addReportSnapshot([], { viewport: "axial", dataUrl: "javascript:alert(1)" });
		assert.equal(badUrl.ok, false);
		assert.equal(badUrl.code, "INVALID_IMAGE");

		const svgUrl = addReportSnapshot([], { viewport: "axial", dataUrl: "data:image/svg+xml;base64,PHN2Zz4=" });
		assert.equal(svgUrl.ok, false);

		const oversized = addReportSnapshot([], {
			viewport: "axial",
			dataUrl: `data:image/png;base64,${"A".repeat(MAX_SNAPSHOT_DATA_URL_BYTES + 16)}`,
		});
		assert.equal(oversized.ok, false);
		assert.equal(oversized.code, "SHOT_TOO_LARGE");

		// Enforces MAX_REPORT_SNAPSHOTS cap
		let list = res1.shots;
		for (let i = 1; i < MAX_REPORT_SNAPSHOTS; i += 1) {
			const next = addReportSnapshot(list, { viewport: "coronal", dataUrl: SAMPLE_PNG });
			assert.equal(next.ok, true);
			list = next.shots;
		}
		assert.equal(list.length, MAX_REPORT_SNAPSHOTS);
		const overflow = addReportSnapshot(list, { viewport: "sagittal", dataUrl: SAMPLE_PNG });
		assert.equal(overflow.ok, false);
		assert.equal(overflow.code, "LIMIT_REACHED");
	});

	it("formats shot timestamps in clinicTimezone across UTC midnight", () => {
		assert.equal(
			formatSnapshotTimestampInClinicTz("2026-12-21T19:30:00.000Z", "Europe/Moscow"),
			"21.12.2026 22:30",
		);
		assert.equal(
			formatSnapshotTimestampInClinicTz("2026-12-21T19:30:00.000Z", "Asia/Yekaterinburg"),
			"22.12.2026 00:30",
		);
	});

	it("escapes XSS payloads in shot captions, respects isAnonymized (152-FZ), and omits gallery when empty", () => {
		// 1. Empty shots -> zero gallery section / no blank page
		const emptyReport = buildCbctReportData({
			patientName: "Тестовый Пациент",
			targetToothFdi: 46,
			implantPose: mockPose,
			mischResult: mockMischResult,
			huSampling: mockHuSampling,
			galleryShots: [],
		});
		const emptyHtml = renderCbctReportHtml(emptyReport);
		assert.equal(emptyHtml.includes('data-testid="cbct-report-shots-gallery"'), false);
		assert.equal(emptyHtml.includes("Приложенные кадры исследования"), false);

		// 2. Populated shots with XSS payload + patient PII + anonymization
		const rawShot = addReportSnapshot([], {
			viewport: "cross_section",
			dataUrl: SAMPLE_PNG,
			labelRu: `Иванов Иван +7 999 111-22-33 <script>alert(1)</script>`,
			capturedAtIso: "2026-12-21T19:30:00.000Z",
			clinicTimezone: "Europe/Moscow",
		});
		assert.equal(rawShot.ok, true);

		const anonShots = resolveShotsForReport(rawShot.shots, {
			isAnonymized: true,
			patientDisplayName: "Иванов Иван",
			clinicTimezone: "Europe/Moscow",
		});
		assert.equal(anonShots[0]?.labelRu.includes("Иванов"), false);
		assert.equal(anonShots[0]?.labelRu.includes("111-22-33"), false);
		assert.equal(anonShots[0]?.capturedAtLabel, "[СКРЫТО]");

		const anonReport = buildCbctReportData({
			patientName: "Иванов Иван",
			isAnonymized: true,
			targetToothFdi: 46,
			implantPose: mockPose,
			mischResult: mockMischResult,
			huSampling: mockHuSampling,
			galleryShots: anonShots,
		});
		const anonHtml = renderCbctReportHtml(anonReport, { isAnonymized: true });
		assert.equal(anonHtml.includes('data-testid="cbct-report-shots-gallery"'), true);
		assert.equal(anonHtml.includes("shots-gallery-grid"), true);
		assert.equal(anonHtml.includes("<script>alert(1)</script>"), false);
		assert.equal(anonHtml.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), true);
		assert.equal(anonHtml.includes("Иванов"), false);
		assert.equal(anonHtml.includes("152-ФЗ: обезличено"), true);
		assert.equal(anonHtml.includes("21.12.2026 22:30"), false);

		// 3. SSR test of CbctSnapshotGalleryBar popover
		const barHtml = renderToStaticMarkup(
			React.createElement(CbctSnapshotGalleryBar, {
				shots: rawShot.shots,
				isAnonymized: false,
				clinicTimezone: "Europe/Moscow",
				initialOpen: true,
				onCaptureShot: () => {},
				onRenameShot: () => {},
				onRemoveShot: () => {},
				onToggleShotIncluded: () => {},
				onMoveShot: () => {},
				onExportPdfReport: () => {},
			}),
		);
		assert.ok(barHtml.includes("Кадры для отчёта"));
		assert.ok(barHtml.includes("Сохранить кадр"));
		assert.equal(barHtml.includes("bg-white"), false);
	});

	it("renders 0px desktop controls in web mode and shows non-blocking graphics banner / rollback only when warranted", () => {
		// Web browser mode -> 0px
		const webHtml = renderToStaticMarkup(
			React.createElement(DesktopResilienceSection, { desktopApiOverride: null }),
		);
		assert.equal(webHtml, "");
		assert.equal(canShowDesktopRollbackControl(null, null), false);

		// Normal hardware GPU -> 0px banner
		const normalDiag: DesktopGraphicsDiagnostics = {
			isSoftwareFallback: false,
			isRemoteSession: false,
			isVirtualGpu: false,
			webglStatus: "enabled",
			webgl2Status: "enabled",
			compositingStatus: "enabled",
			gpuRenderer: "NVIDIA RTX 3060",
			gpuVendor: "NVIDIA",
			gpuDisabledByGuard: false,
			reasons: [],
			warningMessageRu: null,
			checkedAtIso: "2026-12-22T10:00:00.000Z",
		};
		assert.equal(resolveGraphicsWarningMessageRu(normalDiag), null);
		assert.equal(
			renderToStaticMarkup(
				React.createElement(GraphicsDiagnosticsBanner, { initialDiagnostics: normalDiag }),
			),
			"",
		);

		// Software fallback -> calm non-blocking Russian banner with zero dev jargon
		const softDiag: DesktopGraphicsDiagnostics = {
			...normalDiag,
			isSoftwareFallback: true,
			reasons: ["software_renderer"],
			warningMessageRu: null,
		};
		const softBannerHtml = renderToStaticMarkup(
			React.createElement(GraphicsDiagnosticsBanner, { initialDiagnostics: softDiag }),
		);
		assert.ok(softBannerHtml.includes('data-testid="desktop-graphics-diagnostics-banner"'));
		assert.ok(softBannerHtml.includes("программный режим графики"));
		for (const jargon of ["WebGL", "SwiftShader", "RDP", "UUID", "API"]) {
			assert.equal(softBannerHtml.includes(jargon), false);
		}

		// Desktop with unavailable rollback -> journal card present, rollback card 0px
		const api = makeDesktopApiStub();
		const noRollbackStatus: DesktopRollbackStatus = {
			available: false,
			code: "NO_SLOT_STATE",
			reasonRu: "Резервная копия ещё не создана",
			currentVersion: "2.1.0",
			previousVersion: null,
			activeSlot: "a",
			previousSlot: null,
			pendingVerification: false,
			lastRollbackReason: null,
		};
		assert.equal(canShowDesktopRollbackControl(api, noRollbackStatus), false);
		const noRollbackHtml = renderToStaticMarkup(
			React.createElement(DesktopResilienceSection, {
				desktopApiOverride: api,
				initialGraphicsDiagnostics: softDiag,
				initialRollbackStatus: noRollbackStatus,
			}),
		);
		assert.ok(noRollbackHtml.includes('data-testid="desktop-journal-export-card"'));
		assert.equal(noRollbackHtml.includes('data-testid="desktop-rollback-card"'), false);

		// Desktop with populated previous slot -> rollback control visible, NO primary button, NO banned 8zg words
		const readyRollbackStatus: DesktopRollbackStatus = {
			available: true,
			code: "READY",
			reasonRu: null,
			currentVersion: "2.1.0",
			previousVersion: "2.0.0",
			activeSlot: "b",
			previousSlot: "a",
			pendingVerification: false,
			lastRollbackReason: null,
		};
		assert.equal(canShowDesktopRollbackControl(api, readyRollbackStatus), true);
		const readyHtml = renderToStaticMarkup(
			React.createElement(DesktopResilienceSection, {
				desktopApiOverride: api,
				initialGraphicsDiagnostics: softDiag,
				initialRollbackStatus: readyRollbackStatus,
			}),
		);
		assert.ok(readyHtml.includes('data-testid="desktop-rollback-card"'));
		assert.ok(readyHtml.includes("Вернуться к предыдущей версии"));
		assert.ok(readyHtml.includes("2.0.0"));
		assert.equal(readyHtml.match(/<button[^>]*bg-\[var\(--primary\)\]/g)?.length ?? 0, 0);
		assert.equal(readyHtml.includes("bg-white"), false);
		const visible = readyHtml.replace(/<[^>]+>/g, " ");
		for (const banned of ["JSON", "IPC", "UUID", "WebGL", "SwiftShader", "RDP", "Outbox"]) {
			assert.equal(visible.toLowerCase().includes(banned.toLowerCase()), false, `leaked banned term: ${banned}`);
		}
	});
});
