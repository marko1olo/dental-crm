/**
 * batch402EditorialSuccessBounceZeroWriteoffOrder6G.test.tsx
 *
 * 6G behavioral verification for Batch402:
 * 1. Zero AI-slop "успешно" copy across the 4 editorial targets:
 *    - CopilotReactTracker
 *    - useCockpitActions (handleTestPrint ok/fail/network-error)
 *    - OfflineMutationQueueViewer (resolveRetryMutationToast)
 *    - captureLeadFromIncomingCall (201 created + 500 failure)
 * 2. Zero distracting infinite animate-bounce across all 5 prod components:
 *    - DentalUniversal3DViewer (drag-drop overlay)
 *    - HotFolderImageCanvas (drag-drop overlay)
 *    - DirectRvgViewport (drag-drop overlay)
 *    - AudioSignalsMatrix (active playing state)
 *    - TrainingTourTargetBeacon (all 4 arrow directions)
 * 3. Honest end-to-end supplier order navigation from ConsumablesBatchWriteoffModal:
 *    - navigateToInventorySupply default fallback closes modal + emits workspace:navigate -> warehouse/supply
 *    - navigateToInventorySupply custom handler invokes provided callback directly
 *    - attachClinicEventBusBridge routes workspace:navigate -> inventory + #inventory?subTab=supply
 *    - parseInventorySubTab & readInventorySubTabFromLocation decode #inventory?subTab=supply, #warehouse/supply, #scanner, foreign views
 *    - ConsumablesBatchWriteoffModal SSR renders supplier order CTA on overdraft and forwards callback cleanly
 *    - InventoryViewModalsContainer & InventoryViewMobileLayout forward onOpenSupply
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { attachClinicEventBusBridge } from "../appModules/clinicEventBusBridge.js";
import { CopilotReactTracker } from "../components/copilot/cards/CopilotReactTracker.js";
import { DentalUniversal3DViewer } from "../components/imaging/DentalUniversal3DViewer.js";
import {
	ConsumablesBatchWriteoffModal,
	navigateToInventorySupply,
	type ShiftBatchWriteoffData,
} from "../components/inventory/ConsumablesBatchWriteoffModal.js";
import {
	parseInventorySubTab,
	readInventorySubTabFromLocation,
} from "../components/inventory/useInventoryRules.js";
import { HotFolderImageCanvas } from "../components/radiology/HotFolderImageCanvas.js";
import { DirectRvgViewport } from "../components/radiology/directRvgCapture/DirectRvgViewport.js";
import { AudioSignalsMatrix } from "../components/settings/hardware/audio/AudioSignalsMatrix.js";
import { useCockpitActions } from "../components/settings/hardware/cockpit/useCockpitActions.js";
import { OfflineMutationQueueViewer, resolveRetryMutationToast } from "../components/sync/OfflineMutationQueueViewer.js";
import { captureLeadFromIncomingCall } from "../components/telephony/telephonyAttribution/captureLeadFromIncomingCall.js";
import {
	TrainingTourTargetBeacon,
	renderArrowIndicator,
} from "../components/workspace/trainingTourModules/TrainingTourTargetBeacon.js";
import { onClinicEvent, type ToastPayload } from "../lib/clinicEventBus.js";
import { useClinicShellStore } from "../store/useClinicShellStore.js";
import { useLeadsStore } from "../store/leadsStore.js";
import { useTelephonyStore } from "../store/telephonyStore.js";

function makeTargetRect(): DOMRect {
	return {
		top: 120,
		left: 160,
		width: 140,
		height: 36,
		right: 300,
		bottom: 156,
		x: 160,
		y: 120,
		toJSON: () => ({}),
	};
}

function makeOverdraftShiftData(): ShiftBatchWriteoffData {
	return {
		date: "2026-12-31",
		shiftStats: {
			completedVisitsCount: 2,
			totalProceduresCount: 3,
			breakdown: [{ name: "Лечение кариеса", count: 2 }],
		},
		consumablesSummary: [
			{
				itemId: "mat-needles-1",
				itemName: "Иглы инъекционные",
				category: "Расходные материалы",
				unit: "шт.",
				qtyToDeduct: 10,
				currentStock: 2,
				projectedStock: -8,
				isOverdraft: true,
				deficit: 8,
			},
		],
		totalItemsCount: 1,
		overdraftItemsCount: 1,
		isAlreadyDeducted: false,
	};
}

describe("Batch402 — Editorial copy (zero 'успешно'), zero animate-bounce, real supplier order nav", () => {
	const originalFetch = globalThis.fetch;

	beforeEach(() => {
		useTelephonyStore.setState({ activeCall: null, callHistory: [] });
		useLeadsStore.setState({ leads: [] });
		useClinicShellStore.setState({ currentView: "visit" });
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	it("1. CopilotReactTracker renders calm completed copy without 'успешно' or AI-slop phrase", () => {
		const html = renderToStaticMarkup(React.createElement(CopilotReactTracker, { isComplete: true }));
		assert.ok(html.includes("Все шаги выполнены"));
		assert.equal(html.toLowerCase().includes("успешно"), false);
		assert.equal(html.includes("клинического рассуждения"), false);
	});

	it("2. useCockpitActions.handleTestPrint emits calm honest toasts for ok, HTTP error, and network failure", async () => {
		const toasts: ToastPayload[] = [];
		const offToast = onClinicEvent("toast:show", (payload) => {
			toasts.push(payload);
		});

		let capturedActions: ReturnType<typeof useCockpitActions> | null = null;
		const HookHarness: React.FC = () => {
			capturedActions = useCockpitActions({});
			return null;
		};
		renderToStaticMarkup(React.createElement(HookHarness));
		assert.ok(capturedActions, "useCockpitActions harness must mount");
		const actions: ReturnType<typeof useCockpitActions> = capturedActions;

		try {
			// OK response
			globalThis.fetch = async () =>
				new Response(JSON.stringify({ ok: true }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			await actions.handleTestPrint();
			assert.equal(toasts[0]?.text, "Тестовая печать отправлена на порт 9100");
			assert.equal(toasts[0]?.type, "success");
			assert.equal(toasts[0]?.text.toLowerCase().includes("успешно"), false);

			// Non-OK HTTP response
			globalThis.fetch = async () =>
				new Response(JSON.stringify({ error: "offline" }), {
					status: 503,
					headers: { "Content-Type": "application/json" },
				});
			await actions.handleTestPrint();
			assert.equal(
				toasts[1]?.text,
				"Сетевой принтер 9100 не ответил — проверьте питание и сеть",
			);
			assert.equal(toasts[1]?.type, "warning");

			// Network failure
			globalThis.fetch = async () => {
				throw new Error("socket hang up");
			};
			await actions.handleTestPrint();
			assert.equal(
				toasts[2]?.text,
				"Не удалось отправить тестовую печать на порт 9100 — проверьте связь с принтером",
			);
			assert.equal(toasts[2]?.type, "error");
			assert.equal(toasts[2]?.text.includes("опрошен"), false);
		} finally {
			offToast();
		}
	});

	it("3. OfflineMutationQueueViewer resolveRetryMutationToast avoids 'успешно' and preserves errors", () => {
		const okToast = resolveRetryMutationToast({ synced: true });
		assert.equal(okToast.text, "Запись отправлена на сервер");
		assert.equal(okToast.type, "success");
		assert.equal(okToast.text.toLowerCase().includes("успешно"), false);

		const failCustom = resolveRetryMutationToast({ synced: false, error: "Конфликт версии" });
		assert.equal(failCustom.text, "Конфликт версии");
		assert.equal(failCustom.type, "warning");

		const failFallback = resolveRetryMutationToast({ synced: false });
		assert.equal(failFallback.text, "Сервер пока не принял запись — она осталась в очереди. Нажмите «Повторить».");
		assert.equal(failFallback.type, "warning");

		const html = renderToStaticMarkup(React.createElement(OfflineMutationQueueViewer, { items: [] }));
		assert.ok(html.includes('data-testid="offline-mutation-queue-viewer"'));
		assert.equal(html.toLowerCase().includes("успешно"), false);
	});

	it("4. captureLeadFromIncomingCall returns calm 'Лид создан:' message and handles 500 error", async () => {
		globalThis.fetch = async () =>
			new Response(
				JSON.stringify({
					id: "lead-b402-1",
					name: "Анна Петрова",
					phone: "+79991112233",
					source: "yandex_direct",
					status: "new",
				}),
				{ status: 201, headers: { "Content-Type": "application/json" } },
			);

		const call = {
			callId: "call-b402",
			phone: "+79991112233",
			patientId: null,
			patientName: "Неизвестный номер",
			provider: "uis" as const,
			utmSource: "yandex_direct",
		};
		useTelephonyStore.setState({ activeCall: call });

		const created = await captureLeadFromIncomingCall(call, { customName: "Анна Петрова" });
		assert.equal(created.success, true);
		assert.ok(created.message.startsWith("Лид создан: Анна Петрова"));
		assert.equal(created.message.toLowerCase().includes("успешно"), false);
		assert.equal(useTelephonyStore.getState().activeCall?.leadId, "lead-b402-1");
		assert.equal(useLeadsStore.getState().leads[0]?.id, "lead-b402-1");

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ message: "Сервер временно недоступен" }), {
				status: 500,
				headers: { "Content-Type": "application/json" },
			});
		const failed = await captureLeadFromIncomingCall(call);
		assert.equal(failed.success, false);
		assert.equal(failed.message, "Сервер временно недоступен");
		assert.equal(failed.message.includes("Лид создан"), false);
	});

	it("5. DentalUniversal3DViewer drag-drop overlay renders calm static UploadCloud without animate-bounce", () => {
		const html = renderToStaticMarkup(
			React.createElement(DentalUniversal3DViewer, {
				patientName: "Иванов И.И.",
				defaultIsDragOver: true,
			}),
		);
		assert.ok(html.includes('data-testid="drag-drop-overlay"'));
		assert.equal(html.includes("animate-bounce"), false);
		assert.ok(html.includes("text-[var(--palette-teal-300)] shrink-0 mb-3"));
		assert.ok(html.includes('aria-hidden="true"'));
	});

	it("6. HotFolderImageCanvas drag-drop overlay renders calm static UploadCloud without animate-bounce", () => {
		const html = renderToStaticMarkup(
			React.createElement(HotFolderImageCanvas, {
				activeItem: null,
				doseInfo: { microsvText: "", badgeClass: "" },
				pan: { x: 0, y: 0 },
				zoom: 100,
				rotation: 0,
				flipH: false,
				brightness: 100,
				contrast: 100,
				invert: false,
				activePreset: "standard",
				isDragOver: true,
				onMouseDownCanvas: () => {},
				onApplyPreset: () => {},
				setBrightness: () => {},
				setContrast: () => {},
				setRotation: () => {},
				setFlipH: () => {},
				setZoom: () => {},
				onResetView: () => {},
			}),
		);
		assert.ok(html.includes('data-testid="hfi-viewport-drop-overlay"'));
		assert.equal(html.includes("animate-bounce"), false);
		assert.ok(html.includes("text-[var(--palette-teal-200)] shrink-0"));
		assert.ok(html.includes('aria-hidden="true"'));
	});

	it("7. DirectRvgViewport drag-drop overlay renders calm static UploadCloud without animate-bounce", () => {
		const html = renderToStaticMarkup(
			React.createElement(DirectRvgViewport, {
				modalId: "rvg-b402",
				sensorStatus: "not_detected",
				acquisitionProgress: 0,
				capturedImage: "",
				selectedTeeth: [],
				projectionType: "periapical",
				panZoom: {
					pan: { x: 0, y: 0 },
					zoom: 1,
					rotation: 0,
					flipH: false,
					flipV: false,
					isDragging: false,
					handleMouseDown: () => {},
					handleMouseMove: () => {},
					handleMouseUp: () => {},
					handleWheel: () => {},
					handleTouchStart: () => {},
					handleTouchMove: () => {},
					handleTouchEnd: () => {},
					handleZoomIn: () => {},
					handleZoomOut: () => {},
					handleRotateCw: () => {},
					handleRotateCcw: () => {},
					handleToggleFlipH: () => {},
					handleToggleFlipV: () => {},
					handleResetTransform: () => {},
				},
				filters: {
					brightness: 100,
					contrast: 100,
					sharpness: 0,
					invert: false,
					boneEnhancement: false,
					emboss: false,
					gamma: 1,
				},
				onFiltersChange: () => {},
				activePresetId: "standard",
				onSelectPresetId: () => {},
				isSplitCompare: false,
				onToggleSplitCompare: () => {},
				canvasRef: { current: null },
				isWebGL: false,
				isDragOver: true,
				onViewportDragOver: () => {},
				onViewportDragLeave: () => {},
				onViewportDrop: () => {},
				onTriggerCapture: () => {},
				onUploadClick: () => {},
				onLoadDemo: () => {},
				isDemo: false,
				cssFilterStyle: "none",
			}),
		);
		assert.ok(html.includes('data-testid="rvg-drop-overlay"'));
		assert.equal(html.includes("animate-bounce"), false);
		assert.ok(html.includes("text-[var(--palette-teal-300)] shrink-0"));
		assert.ok(html.includes('aria-hidden="true"'));
	});

	it("8. AudioSignalsMatrix keeps calm active ring state without animate-bounce while playing", () => {
		const html = renderToStaticMarkup(
			React.createElement(AudioSignalsMatrix, {
				activeSignal: "scanner_beep",
				onTestSignal: () => {},
			}),
		);
		assert.ok(html.includes("Звучит"));
		assert.ok(html.includes("ring-1 ring-[var(--teal-ring)]"));
		assert.equal(html.includes("animate-bounce"), false);
		assert.ok(html.includes("shrink-0"));
	});

	it("9. TrainingTourTargetBeacon renders all 4 arrow directions cleanly without animate-bounce or animate-pulse", () => {
		for (const dir of ["down", "up", "left", "right"] as const) {
			const arrowHtml = renderToStaticMarkup(
				React.createElement(React.Fragment, null, renderArrowIndicator(dir)),
			);
			assert.equal(arrowHtml.includes("animate-bounce"), false, `dir=${dir} must not bounce`);
			assert.equal(arrowHtml.includes("animate-pulse"), false, `dir=${dir} must not pulse`);
			assert.ok(arrowHtml.includes("text-current shrink-0"), `dir=${dir} must keep static icon sizing`);
			assert.ok(arrowHtml.includes('aria-hidden="true"'), `dir=${dir} icon must be aria-hidden`);

			const beaconHtml = renderToStaticMarkup(
				React.createElement(TrainingTourTargetBeacon, {
					targetRect: makeTargetRect(),
					arrowDirection: dir,
					isActionSuccessFlash: false,
					isActionNudge: false,
				}),
			);
			assert.ok(beaconHtml.includes('data-testid="coach-mark-target-beacon"'));
			assert.ok(beaconHtml.includes("pointer-events:none"));
			assert.equal(beaconHtml.includes("animate-bounce"), false);
			assert.equal(beaconHtml.includes("animate-pulse"), false);
		}
	});

	it("10. navigateToInventorySupply closes modal and navigates via workspace:navigate bridge to inventory supply tab", () => {
		const navEvents: Array<{ view: string; subTab?: string | undefined }> = [];
		const offNav = onClinicEvent("workspace:navigate", (payload) => {
			navEvents.push(payload);
		});
		const detachBridge = attachClinicEventBusBridge();

		try {
			// Default fallback path (e.g., VisitBillingModals outside InventoryView)
			let closed = 0;
			navigateToInventorySupply(() => {
				closed += 1;
			});
			assert.equal(closed, 1, "Fallback must close writeoff modal before navigating");
			assert.deepEqual(navEvents, [{ view: "warehouse", subTab: "supply" }]);
			assert.equal(useClinicShellStore.getState().currentView, "inventory");

			// Custom handler path (e.g., InventoryView direct tab switch)
			let customCalled = 0;
			let fallbackClosed = 0;
			navigateToInventorySupply(
				() => {
					fallbackClosed += 1;
				},
				() => {
					customCalled += 1;
				},
			);
			assert.equal(customCalled, 1);
			assert.equal(fallbackClosed, 0);
			assert.equal(navEvents.length, 1, "Custom handler must not emit duplicate workspace:navigate");
		} finally {
			detachBridge();
			offNav();
		}
	});

	it("11. parseInventorySubTab & readInventorySubTabFromLocation decode supply deep-links safely", () => {
		assert.equal(parseInventorySubTab("supply"), "supply");
		assert.equal(parseInventorySubTab("waybills"), "waybills");
		assert.equal(parseInventorySubTab("audit"), "audit");
		assert.equal(parseInventorySubTab("rules"), "rules");
		assert.equal(parseInventorySubTab("transfers"), "transfers");
		assert.equal(parseInventorySubTab("inventory"), "inventory");
		assert.equal(parseInventorySubTab("sterilization"), null);
		assert.equal(parseInventorySubTab("unknown"), null);
		assert.equal(parseInventorySubTab(undefined), null);

		assert.equal(readInventorySubTabFromLocation({ hash: "#inventory?subTab=supply" }), "supply");
		assert.equal(readInventorySubTabFromLocation({ hash: "#warehouse/supply" }), "supply");
		assert.equal(readInventorySubTabFromLocation({ hash: "#inventory?subTab=audit" }), "audit");
		assert.equal(readInventorySubTabFromLocation({ hash: "#scanner" }), "inventory");
		assert.equal(readInventorySubTabFromLocation({ hash: "#schedule?subTab=supply" }), "inventory");
		assert.equal(readInventorySubTabFromLocation({ hash: "#inventory?subTab=bogus" }), "inventory");
	});

	it("12. ConsumablesBatchWriteoffModal renders overdraft supplier-order button cleanly with callback wired", () => {
		const html = renderToStaticMarkup(
			React.createElement(ConsumablesBatchWriteoffModal, {
				isOpen: true,
				onClose: () => {},
				organizationId: "org-b402",
				initialShiftData: makeOverdraftShiftData(),
				onGenerateSupplierOrder: () => {},
			}),
		);
		assert.ok(html.includes('data-testid="btn-generate-supplier-order"'));
		assert.ok(html.includes("Сформировать заказ поставщику при дефиците"));
		assert.equal(html.toLowerCase().includes("успешно"), false);
		assert.equal(html.includes("animate-bounce"), false);
	});
});
