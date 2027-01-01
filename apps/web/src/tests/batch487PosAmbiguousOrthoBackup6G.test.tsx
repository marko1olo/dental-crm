/**
 * Batch487 — Audit30/31 & B472/B473 Web/Desktop 6G Regression Suite.
 *
 * Covers:
 * 1. sberbankTerminal propagates ambiguous & requiresReconciliation flags, avoids card_declined,
 *    fails closed even if approved=true accompanies ambiguous=true, and replays status meta to late subscribers.
 * 2. openCbctPopoutWindow forwards organizationId from active session/param to native IPC & scopes web popup name,
 *    without leaking unscoped placeholder when no org is set.
 * 3. OfflineBackupExportSection formats payloadSha256 via middle-truncation (abcd1234…wxyz5678, no "...").
 * 4. OrthodonticsTabsContent shows calibration warning when scaleMmPerPixel is missing/invalid,
 *    hides it when valid, and removes Tailwind !important utility overrides.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OrthodonticsTabsContent } from "../components/orthodontics/OrthodonticsTabsContent";
import { createDefaultOrthoProtocolState } from "../components/orthodontics/orthodonticsCatalogData";
import { OfflineBackupExportSection } from "../components/settings/backup/OfflineBackupExportSection";
import { openCbctPopoutWindow } from "../native/desktop/ctPopoutWindow";
import { clearInMemoryStorageCache } from "../lib/safeLocalStorage";
import { SberbankTerminalService } from "../services/hardware/sberbankTerminal";

const NOOP = () => {};

describe("Batch487 — POS ambiguous guard, CT popout orgId, backup SHA middle-truncate & ortho calibration", () => {
	const origWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
	const origFetchDesc = Object.getOwnPropertyDescriptor(globalThis, "fetch");

	afterEach(() => {
		clearInMemoryStorageCache();
		if (origWindowDesc) {
			Object.defineProperty(globalThis, "window", origWindowDesc);
		} else {
			Reflect.deleteProperty(globalThis, "window");
		}
		if (origFetchDesc) {
			Object.defineProperty(globalThis, "fetch", origFetchDesc);
		} else {
			Reflect.deleteProperty(globalThis, "fetch");
		}
	});

	it("1. SberbankTerminalService propagates ambiguous/requiresReconciliation, never labels card_declined, and replays meta", async () => {
		let capturedMeta: Record<string, unknown> | undefined;
		let capturedStatus = "";
		let capturedMsg = "";
		let settleCalled = false;

		Object.defineProperty(globalThis, "fetch", {
			configurable: true,
			writable: true,
			value: async (input: RequestInfo | URL) => {
				const url = String(input);
				if (url.includes("/api/payments/sberbank/pos/initiate")) {
					return new Response(
						JSON.stringify({ success: true, orderId: "ORD-AMB-1" }),
						{ status: 200, headers: { "content-type": "application/json" } },
					);
				}
				if (url.includes("/api/payments/sberbank/pos/transaction")) {
					settleCalled = true;
					return new Response(JSON.stringify({ success: true }), { status: 200 });
				}
				if (url.includes("/api/hw/pos")) {
					return new Response(
						JSON.stringify({
							approved: false,
							hostCode: "POS_TIMEOUT",
							ambiguous: true,
							requiresReconciliation: true,
							humanMessage: "Таймаут ожидания ответа банка.",
						}),
						{ status: 200, headers: { "content-type": "application/json" } },
					);
				}
				throw new Error(`Unexpected fetch: ${url}`);
			},
		});

		const service = new SberbankTerminalService({
			hostIp: "127.0.0.1",
			hostPort: 4190,
			protocol: "pilot_nt",
			terminalId: "TID-487",
		});
		service.setAgentToken("tok-487");

		const res = await service.executeSale({
			amountKopecks: 150_000,
			patientId: "pat-487",
			autoPrintSlip: false,
		});

		assert.equal(res.success, false);
		assert.equal(res.ambiguous, true);
		assert.equal(res.requiresReconciliation, true);
		assert.ok(res.responseMessageRu.includes("Ответ терминала не получен — проверьте чек перед повтором"));
		assert.equal(service.getStatus(), "communication_error");
		assert.equal(settleCalled, false);

		// Late subscriber must immediately receive status + meta
		const unsub = service.subscribeStatus((status, msg, meta) => {
			capturedStatus = status;
			capturedMsg = msg;
			capturedMeta = meta;
		});
		unsub();
		assert.equal(capturedStatus, "communication_error");
		assert.ok(capturedMsg.includes("Ответ терминала не получен — проверьте чек перед повтором"));
		assert.equal(capturedMeta?.ambiguous, true);
		assert.equal(capturedMeta?.requiresReconciliation, true);

		// Contradictory approved:true + ambiguous:true on native IPC must fail closed
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: {
				denteDesktopNative: {
					isDesktop: true,
					platform: "win32",
					version: "0.1.0",
					executePosTerminal: async () => ({
						approved: true,
						hostCode: "00",
						ambiguous: true,
						requiresReconciliation: true,
						rrn: "123456789012",
						authCode: "123456",
					}),
				},
			},
		});
		const nativeService = new SberbankTerminalService({ protocol: "pilot_nt" });
		const nativeRes = await nativeService.executeSale({
			amountKopecks: 50_000,
			patientId: "pat-487-ipc",
			autoPrintSlip: false,
		});
		assert.equal(nativeRes.success, false);
		assert.equal(nativeRes.ambiguous, true);
		assert.equal(nativeService.getStatus(), "communication_error");
		assert.equal(settleCalled, false);

		// Settlement with ambiguous:true must NOT set card_declined
		const settleRes = await nativeService.executeSettlement();
		assert.equal(settleRes.success, false);
		assert.equal(nativeService.getStatus(), "communication_error");
	});

	it("2. openCbctPopoutWindow forwards organizationId from session/arg without leaking unscoped placeholder", async () => {
		const storage = new Map<string, string>();
		let nativeCalledWith: Record<string, unknown> | null = null;
		let webWinName = "";

		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: {
				localStorage: {
					getItem: (k: string) => storage.get(k) ?? null,
					setItem: (k: string, v: string) => storage.set(k, v),
					removeItem: (k: string) => storage.delete(k),
				},
				open: (_url: string, name: string) => {
					webWinName = name;
					return { focus: NOOP };
				},
				denteDesktopNative: {
					isDesktop: true,
					platform: "win32",
					version: "0.1.0",
					openCbctPopoutWindow: async (params: Record<string, unknown>) => {
						nativeCalledWith = params;
						return { success: true, windowId: 77, isNewWindow: true };
					},
				},
			},
		});

		// Without org in storage -> organizationId omitted
		await openCbctPopoutWindow({ studyId: "st-1" });
		assert.equal(nativeCalledWith !== null && "organizationId" in nativeCalledWith, false);

		// With org in localStorage -> forwarded automatically
		storage.set("dente_organization_id", "org-session-487");
		await openCbctPopoutWindow({ studyId: "st-2" });
		assert.equal(nativeCalledWith?.organizationId, "org-session-487");

		// Explicit organizationId overrides storage
		await openCbctPopoutWindow({ studyId: "st-3", organizationId: "org-explicit-487" });
		assert.equal(nativeCalledWith?.organizationId, "org-explicit-487");

		// Web fallback window.open scopes name by organizationId
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: {
				localStorage: {
					getItem: (k: string) => storage.get(k) ?? null,
					setItem: (k: string, v: string) => storage.set(k, v),
					removeItem: (k: string) => storage.delete(k),
				},
				open: (_url: string, name: string) => {
					webWinName = name;
					return { focus: NOOP };
				},
			},
		});
		await openCbctPopoutWindow({ studyId: "st-web", title: "КТ" });
		assert.ok(webWinName.includes("org-session-487"));
	});

	it("3. OfflineBackupExportSection renders middle-truncated SHA-256 with Unicode ellipsis and full title", () => {
		const fullHash = "abcd12340000111122223333444455556666777788889999aaaabbbbwxyz5678";
		const html = renderToStaticMarkup(
			React.createElement(OfflineBackupExportSection, {
				exportPassphrase: "",
				setExportPassphrase: NOOP,
				showExportPassphrase: false,
				setShowExportPassphrase: NOOP,
				exportNotes: "",
				setExportNotes: NOOP,
				isExporting: false,
				handleExport: NOOP,
				exportError: null,
				lastExportResult: {
					filename: "clinic_backup.dentalbackup",
					blob: new Blob(["ok"]),
					rawJson: "{}",
					header: {
						format: "DENTE_OFFLINE_BACKUP",
						version: 2,
						createdAt: "2026-10-10T10:00:00.000Z",
						appVersion: "1.0.0",
						payloadSha256: fullHash,
						encrypted: false,
						notes: "",
					},
					stats: {
						mutations: 1,
						drafts: 0,
						clinicalCache: 2,
						schedules: 3,
						patients: 4,
					},
				},
			}),
		);
		assert.ok(html.includes("abcd1234…wxyz5678"));
		assert.ok(html.includes(`title="${fullHash}"`));
		assert.equal(html.includes("..."), false);

		const shortHashHtml = renderToStaticMarkup(
			React.createElement(OfflineBackupExportSection, {
				exportPassphrase: "",
				setExportPassphrase: NOOP,
				showExportPassphrase: false,
				setShowExportPassphrase: NOOP,
				exportNotes: "",
				setExportNotes: NOOP,
				isExporting: false,
				handleExport: NOOP,
				exportError: null,
				lastExportResult: {
					filename: "clinic_short.dentalbackup",
					blob: new Blob(["ok"]),
					rawJson: "{}",
					header: {
						format: "DENTE_OFFLINE_BACKUP",
						version: 2,
						createdAt: "2026-10-10T10:00:00.000Z",
						appVersion: "1.0.0",
						payloadSha256: "0123456789abcdef",
						encrypted: false,
						notes: "",
					},
					stats: {
						mutations: 0,
						drafts: 0,
						clinicalCache: 0,
					},
				},
			}),
		);
		assert.ok(shortHashHtml.includes("0123456789abcdef"));
		assert.equal(shortHashHtml.includes("…"), false);
	});

	it("4. OrthodonticsTabsContent warns on missing/invalid calibration scale and avoids Tailwind !important hacks", () => {
		const baseProps = {
			protocol: createDefaultOrthoProtocolState(),
			setProtocol: NOOP,
			selectedElasticSize: "3/16 Medium",
			setSelectedElasticSize: NOOP,
			handleToggleAction: NOOP,
			handleSyncUpperToLower: NOOP,
			handleAdvanceAlignerStep: NOOP,
			handleTogglePhotoSlot: NOOP,
			handleCopyText: NOOP,
			soapSummary: "",
			memoText: "",
			onOpenPhotoModal: NOOP,
			onOpenCephModal: NOOP,
		};

		const uncalibratedHtml = renderToStaticMarkup(
			React.createElement(OrthodonticsTabsContent, {
				...baseProps,
				activeTab: "photo_trg",
				cephStudy: null,
			}),
		);
		assert.ok(uncalibratedHtml.includes('data-testid="ceph-uncalibrated-warning"'));
		assert.ok(uncalibratedHtml.includes("Без калибровки — точны только угловые измерения"));
		assert.ok(uncalibratedHtml.includes("ortho-card--compact"));
		assert.ok(uncalibratedHtml.includes("ortho-darkroom-btn"));
		// Verify OrthodonticsTabsContent's own compact card and darkroom button avoid !important hacks
		const ownDarkroomBtnMatch = /<button[^>]*class="([^"]*ortho-darkroom-btn[^"]*)"/.exec(uncalibratedHtml);
		assert.ok(ownDarkroomBtnMatch?.[1], "ortho-darkroom-btn button must be rendered");
		assert.equal(/!(?:bg|text|border|p|h|justify)-/.test(ownDarkroomBtnMatch[1]), false);
		const ownCompactCardMatch = /class="([^"]*ortho-card--compact[^"]*)"/.exec(uncalibratedHtml);
		assert.ok(ownCompactCardMatch?.[1], "ortho-card--compact wrapper must be rendered");
		assert.equal(/!(?:bg|text|border|p|h|justify)-/.test(ownCompactCardMatch[1]), false);

		const zeroScaleHtml = renderToStaticMarkup(
			React.createElement(OrthodonticsTabsContent, {
				...baseProps,
				activeTab: "photo_trg",
				cephStudy: {
					id: "ceph-zero",
					patientId: "pat-1",
					title: "ТРГ",
					capturedAt: "2026-10-10T10:00:00.000Z",
					scaleMmPerPixel: 0,
					landmarks: {},
				},
			}),
		);
		assert.ok(zeroScaleHtml.includes('data-testid="ceph-uncalibrated-warning"'));

		const calibratedHtml = renderToStaticMarkup(
			React.createElement(OrthodonticsTabsContent, {
				...baseProps,
				activeTab: "photo_trg",
				cephStudy: {
					id: "ceph-cal",
					patientId: "pat-1",
					title: "ТРГ",
					capturedAt: "2026-10-10T10:00:00.000Z",
					scaleMmPerPixel: 0.125,
					landmarks: {},
				},
			}),
		);
		assert.equal(calibratedHtml.includes('data-testid="ceph-uncalibrated-warning"'), false);

		const bracketsHtml = renderToStaticMarkup(
			React.createElement(OrthodonticsTabsContent, {
				...baseProps,
				activeTab: "brackets",
			}),
		);
		assert.ok(bracketsHtml.includes("ortho-jaw-tab-active"));
		assert.equal(/!(?:bg|text|border|p|h|justify)-/.test(bracketsHtml), false);
	});
});
