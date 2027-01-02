import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import postcss, { type Root, type Rule } from "postcss";
import React, { useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChairsideThoughtStream } from "../components/copilot/chairside/ChairsideThoughtStream";
import { EgiszXmlPreviewTab } from "../components/egisz/tabs/EgiszXmlPreviewTab";
import { FinanceToolbarLeft } from "../components/finance/toolbar/FinanceToolbarLeft";
import { MdlpScanningModal } from "../components/mdlp/MdlpScanningModal";
import { createTestDashboard } from "../components/schedule/__tests__/scheduleTestFixtures";
import { FreedSlotsPanel } from "../components/schedule/FreedSlotsPanel";
import { FreedSlotsEmptyState } from "../components/schedule/freedSlots/FreedSlotsEmptyOrError";
import { ScheduleClipboardHeading } from "../components/schedule/clipboard/ScheduleClipboardHeading";
import { ScheduleClipboardPanel } from "../components/schedule/ScheduleClipboardPanel";
import { ScheduleUnifiedToolbar } from "../components/schedule/ScheduleUnifiedToolbar";
import { ScheduleOptionsMenu } from "../components/schedule/toolbarModules/ScheduleOptionsMenu";
import { useDayConfirmationsState } from "../components/schedule/useDayConfirmationsState";
import { ScheduleViewToolbar } from "../components/schedule/view/ScheduleViewToolbar";
import { useScheduleShortcuts } from "../components/schedule/view/useScheduleShortcuts";
import { useWarrantyCertificateBuild } from "../components/warranty/warrantyPassport/hooks/useWarrantyCertificateBuild";
import { useWarrantyRemediationState } from "../components/warranty/warrantyPassport/hooks/useWarrantyRemediationState";
import { useWarrantyPassportState } from "../components/warranty/warrantyPassport/useWarrantyPassportState";
import { AppLogicProvider, type AppLogicContextType } from "../contexts/AppLogicContext";
import { MessengerBridgesSettingsCard } from "../features/settings-onboarding/sections/integrations/MessengerBridgesSettingsCard";
import { TelegramChannelPanel } from "../features/settings-onboarding/sections/integrations/TelegramChannelPanel";
import { contrastRatio, parseColor, parseTokensCss, resolveToken } from "./helpers/cssTokenContrast";
import { hasDisabledButtonAttr } from "./helpers/htmlButtonAssertions";
import { createComponentRunner, createHookRunner } from "./helpers/reactHookTestRunner";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PRINT_CSS_PATH = path.join(WEB_SRC, "styles/layers/06-print-a4.css");
const TOKENS_CSS_PATH = path.join(WEB_SRC, "styles/layers/01-tokens.css");
const PRINT_A4_AST = postcss.parse(readFileSync(PRINT_CSS_PATH, "utf8"), { from: PRINT_CSS_PATH });
const PARSED_TOKENS = parseTokensCss(readFileSync(TOKENS_CSS_PATH, "utf8"));

const ALL_11_THEMES = [
	"light",
	"dark",
	"night",
	"oled",
	"calm_teal",
	"contrast",
	"sakura",
	"ocean",
	"emerald",
	"cyber_xray",
	"warm_sand",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readNodeText(node: unknown): string {
	if (node === null || node === undefined || typeof node === "boolean") return "";
	if (typeof node === "string" || typeof node === "number") return String(node);
	if (Array.isArray(node)) return node.map(readNodeText).join("");
	if (React.isValidElement(node)) {
		const props: unknown = node.props;
		if (isRecord(props)) return readNodeText(props.children);
	}
	return "";
}

function isInsideMediaPrint(rule: Rule): boolean {
	let cur = rule.parent;
	while (cur) {
		if (cur.type === "atrule" && cur.name.toLowerCase() === "media" && /\bprint\b/i.test(cur.params)) {
			return true;
		}
		cur = cur.parent;
	}
	return false;
}

function findPrintRuleColor(root: Root, selector: string): { value: string; important: boolean } | null {
	let found: { value: string; important: boolean } | null = null;
	root.walkRules((rule) => {
		if (found || !isInsideMediaPrint(rule)) return;
		if (rule.selector.trim() === selector) {
			rule.walkDecls("color", (decl) => {
				found = { value: decl.value.trim(), important: Boolean(decl.important) };
			});
		}
	});
	return found;
}

function withMockDocument<T>(fn: () => Promise<T>): Promise<T> {
	const prevDocDesc = Object.getOwnPropertyDescriptor(globalThis, "document");
	const docTarget = new EventTarget();
	Object.defineProperty(globalThis, "document", {
		configurable: true,
		value: {
			addEventListener: docTarget.addEventListener.bind(docTarget),
			removeEventListener: docTarget.removeEventListener.bind(docTarget),
			dispatchEvent: docTarget.dispatchEvent.bind(docTarget),
		},
	});
	return fn().finally(() => {
		if (prevDocDesc) Object.defineProperty(globalThis, "document", prevDocDesc);
		else Reflect.deleteProperty(globalThis, "document");
	});
}

function makeConfirmationsPayload(date: string) {
	return {
		date,
		timeZone: "Europe/Moscow",
		summary: { total: 1, confirmed: 0, awaiting: 1, cancelled: 0, noShow: 0, needsCall: 1, withoutPhone: 0 },
		rows: [],
		isEmpty: false,
	};
}

function flushMicrotasks(ticks = 5): Promise<void> {
	return new Promise((resolve) => {
		let count = 0;
		const step = () => {
			count += 1;
			if (count >= ticks) resolve();
			else queueMicrotask(step);
		};
		queueMicrotask(step);
	});
}

describe("Batch189 — A4 print contrast, schedule panels, AbortSignal, ok-fg=0, warranty cleanup (6G)", () => {
	it("1. 06-print-a4.css .patient-finance-card-value uses AA-compliant #0f766e without !important in @media print (dark reset #111827 AAA)", () => {
		const decl = findPrintRuleColor(PRINT_A4_AST, ".patient-finance-card-value");
		assert.ok(decl, ".patient-finance-card-value color rule must exist inside @media print");
		assert.equal(decl.value.toLowerCase(), "#0f766e");
		assert.equal(decl.important, false, "Must avoid !important to satisfy 6-layer CSS DAG / ANTI_BLIND_IMPORTANT_CSS");

		const whiteRatio = contrastRatio(parseColor(decl.value), parseColor("#ffffff"));
		const tintRatio = contrastRatio(parseColor(decl.value), parseColor("#f0fdfa"));
		assert.ok(whiteRatio >= 4.5, `Expected >=4.5:1 on #ffffff, got ${whiteRatio.toFixed(2)}:1`);
		assert.ok(tintRatio >= 4.5, `Expected >=4.5:1 on #f0fdfa, got ${tintRatio.toFixed(2)}:1`);

		// Verify dark-theme @media print reset color stays AAA on white & highlight tint
		const darkResetColor = contrastRatio(parseColor("#111827"), parseColor("#f0fdfa"));
		assert.ok(darkResetColor >= 7.0, `Expected AAA dark-print reset on #f0fdfa, got ${darkResetColor.toFixed(2)}:1`);

		// Regression proof: legacy #0d9488 fails WCAG AA on white & highlight tint
		assert.ok(contrastRatio(parseColor("#0d9488"), parseColor("#ffffff")) < 4.5);
		assert.ok(contrastRatio(parseColor("#0d9488"), parseColor("#f0fdfa")) < 4.5);
	});

	it("2. ScheduleOptionsMenu & ScheduleUnifiedToolbar wire FreedSlotsPanel and ScheduleClipboardPanel quietly with >=44px mobile target", async () => {
		await withMockDocument(async () => {
			const order: string[] = [];
			const menuHtml = renderToStaticMarkup(
				React.createElement(ScheduleOptionsMenu, {
					isOpen: true,
					onToggle: () => {},
					onClose: () => {},
					menuRef: { current: null },
					onSetDate: () => {},
					localNow: new Date("2026-12-30T10:00:00.000Z"),
					timezone: "Europe/Moscow",
					onSetStatusFilter: () => {},
					onOpenAddChair: () => {},
					onToggleFreedSlots: () => {},
					showFreedSlotsPanel: true,
					onToggleClipboard: () => {},
					showClipboardPanel: false,
				}),
			);
			assert.equal(menuHtml.includes('data-testid="schedule-options-freed-slots-btn"'), true);
			assert.equal(menuHtml.includes('data-testid="schedule-options-clipboard-btn"'), true);
			assert.equal(menuHtml.includes("Освободившиеся окна"), true);
			assert.equal(menuHtml.includes("Буфер расписания"), true);
			assert.equal(menuHtml.includes("Освободившиеся окна…"), false);
			assert.equal(menuHtml.includes("Буфер расписания…"), false);
			assert.equal(menuHtml.includes("max-md:min-h-[44px]"), true);
			assert.equal(menuHtml.includes("bg-[var(--paper-soft)] font-semibold"), true);
			assert.equal(hasDisabledButtonAttr(menuHtml), false);

			const omittedHtml = renderToStaticMarkup(
				React.createElement(ScheduleOptionsMenu, {
					isOpen: true,
					onToggle: () => {},
					onClose: () => {},
					menuRef: { current: null },
					onSetDate: () => {},
					localNow: new Date("2026-12-30T10:00:00.000Z"),
					timezone: "Europe/Moscow",
					onSetStatusFilter: () => {},
					onOpenAddChair: () => {},
				}),
			);
			assert.equal(omittedHtml.includes("schedule-options-freed-slots-btn"), false);
			assert.equal(omittedHtml.includes("schedule-options-clipboard-btn"), false);

			const toolbarHtml = renderToStaticMarkup(
				React.createElement(ScheduleUnifiedToolbar, {
					scheduleDateFilter: "2026-12-30",
					todayIso: "2026-12-30",
					setScheduleDateFilter: () => {},
					stepScheduleDay: () => {},
					onQuickBooking: () => {},
					onToggleFreedSlots: () => {},
					onToggleClipboard: () => {},
				}),
			);
			const dropdownIdx = toolbarHtml.indexOf("schedule-options-dropdown");
			assert.ok(dropdownIdx > 0);
			const beforeMenu = toolbarHtml.slice(0, dropdownIdx);
			assert.equal(beforeMenu.includes("Освободившиеся окна"), false, "0px noise on main toolbar");
			assert.equal(beforeMenu.includes("Буфер расписания"), false, "0px noise on main toolbar");

			const runner = createComponentRunner(() =>
				React.createElement(ScheduleUnifiedToolbar, {
					scheduleDateFilter: "2026-12-30",
					todayIso: "2026-12-30",
					setScheduleDateFilter: () => {},
					stepScheduleDay: () => {},
					onQuickBooking: () => {},
					onToggleFreedSlots: () => order.push("freed"),
					onToggleClipboard: () => order.push("clipboard"),
				}),
			);
			try {
				runner.render(undefined);
				const freedBtn = runner.findByTestId("schedule-options-freed-slots-btn");
				const clipBtn = runner.findByTestId("schedule-options-clipboard-btn");
				assert.ok(freedBtn);
				assert.ok(clipBtn);
				await runner.click(freedBtn);
				await runner.click(clipBtn);
				assert.deepEqual(order, ["freed", "clipboard"]);
			} finally {
				runner.unmount();
			}
		});
	});

	it("3. ScheduleViewToolbar toggles FreedSlotsPanel & ScheduleClipboardPanel, icon-only [X] works (including empty state), heading has no nested button, reloadToken refetches", async () => {
		await withMockDocument(async () => {
			let clipboardFetches = 0;
			const prevFetch = globalThis.fetch;
			globalThis.fetch = async (input) => {
				const url = String(input);
				if (url.includes("/api/schedule/freed-slots")) {
					return new Response(
						JSON.stringify({ slots: [], horizonDays: 7, note: "Окна проверены." }),
						{ status: 200, headers: { "Content-Type": "application/json" } },
					);
				}
				if (url.includes("/api/schedule/clipboard-items")) {
					clipboardFetches += 1;
					return new Response(JSON.stringify([]), {
						status: 200,
						headers: { "Content-Type": "application/json" },
					});
				}
				return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
			};

			const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
			const dashboard = createTestDashboard({
				clinicSettings: {
					profile: { mode: "small_clinic", timezone: "Europe/Moscow" },
					chairs: [{ id: "c1", name: "Кресло 1", active: true }],
					staff: [{ id: "d1", fullName: "Тестовый Врач", role: "doctor", active: true }],
				},
			});
			const appLogicStub: Partial<AppLogicContextType> = {};

			function Harness({ reloadToken }: { readonly reloadToken: number }) {
				const [showConfirmationsPanel, setShowConfirmationsPanel] = useState(false);
				const [showFreedSlotsPanel, setShowFreedSlotsPanel] = useState(false);
				const [showClipboardPanel, setShowClipboardPanel] = useState(false);
				return React.createElement(
					AppLogicProvider,
					{ value: appLogicStub },
					React.createElement(
						QueryClientProvider,
						{ client: queryClient },
						React.createElement(ScheduleViewToolbar, {
							clinicToday: "2026-12-30",
							scheduleDateFilter: "2026-12-30",
							setScheduleDateFilter: () => {},
							stepScheduleDay: () => {},
							activeScheduleFilterCount: 0,
							resetScheduleFilters: () => {},
							dashboard,
							scheduleDoctorFilterId: null,
							setScheduleDoctorFilterId: () => {},
							scheduleChairFilterId: null,
							setScheduleChairFilterId: () => {},
							scheduleStatusFilter: "all",
							shiftQueueCounts: {},
							setScheduleStatusFilter: () => {},
							computedChairDoctorAssignments: {},
							scheduleViewMode: "grid",
							setScheduleViewMode: () => {},
							scheduleGridStep: 30,
							setScheduleGridStep: () => {},
							scheduleFilterSummaryNode: null,
							isSmartAiOpen: false,
							setIsSmartAiOpen: () => {},
							setDoctorFreeSlotsOpen: () => {},
							setIsPatientSearchOpen: () => {},
							handleEmergencyCitoBooking: () => {},
							showShiftAnalytics: false,
							setShowShiftAnalytics: () => {},
							setIsRosterModalOpen: () => {},
							setWaitlistOpen: () => {},
							waitlistCount: 0,
							showConfirmationsPanel,
							setShowConfirmationsPanel,
							showFreedSlotsPanel,
							setShowFreedSlotsPanel,
							showClipboardPanel,
							setShowClipboardPanel,
							setIsCalendarSyncModalOpen: () => {},
							setIsTomorrowRemindersOpen: () => {},
							setIsQuickAddChairOpen: () => {},
							handleAddChairFromSchedule: async () => {},
							setQuickBookingSlot: () => {},
							setQuickBookingOpen: () => {},
							todayScheduleDate: () => "2026-12-30",
							clipboardReloadToken: reloadToken,
						}),
					),
				);
			}

			const runner = createComponentRunner(({ reloadToken }: { readonly reloadToken: number }) =>
				React.createElement(Harness, { reloadToken }),
			);
			try {
				runner.render({ reloadToken: 0 });
				assert.equal(runner.findByTestId("freed-slots-panel"), null);
				assert.equal(runner.findByTestId("schedule-clipboard-panel"), null);

				const freedMenuBtn = runner.findByTestId("schedule-options-freed-slots-btn");
				assert.ok(freedMenuBtn);
				await runner.click(freedMenuBtn);
				assert.ok(runner.findByTestId("freed-slots-panel"));
				const freedClose = runner.findByTestId("freed-slots-close-btn");
				assert.ok(freedClose);
				assert.equal(readNodeText(freedClose.props.children), "");
				await runner.click(freedClose);
				assert.equal(runner.findByTestId("freed-slots-panel"), null);

				const clipMenuBtn = runner.findByTestId("schedule-options-clipboard-btn");
				assert.ok(clipMenuBtn);
				await runner.click(clipMenuBtn);
				await flushMicrotasks();
				assert.ok(runner.findByTestId("schedule-clipboard-panel"));
				const fetchesAfterOpen = clipboardFetches;
				assert.ok(fetchesAfterOpen >= 1, "Opening clipboard panel must fetch items");

				// reloadToken bump triggers refetch
				runner.rerender({ reloadToken: 1 });
				await flushMicrotasks();
				assert.equal(clipboardFetches, fetchesAfterOpen + 1, "reloadToken increment must refetch clipboard");

				const clipClose = runner.findByTestId("schedule-clipboard-close-btn");
				assert.ok(clipClose);
				assert.equal(readNodeText(clipClose.props.children), "");
				await runner.click(clipClose);
				assert.equal(runner.findByTestId("schedule-clipboard-panel"), null);

				// Empty-state FreedSlotsEmptyState also honors onClose
				const emptyWithClose = renderToStaticMarkup(
					React.createElement(FreedSlotsEmptyState, { onClose: () => {} }),
				);
				assert.equal(emptyWithClose.includes('data-testid="freed-slots-close-btn"'), true);
				assert.equal(emptyWithClose.includes(">Закрыть<"), false);
				const emptyStandalone = renderToStaticMarkup(React.createElement(FreedSlotsEmptyState));
				assert.equal(emptyStandalone.includes("freed-slots-close-btn"), false);

				// ScheduleClipboardHeading never nests <button> inside <button> and ScheduleClipboardPanel lifts above MobileTabBar
				const headingHtml = renderToStaticMarkup(
					React.createElement(ScheduleClipboardHeading, {
						isCollapsed: false,
						onToggleCollapse: () => {},
						itemCount: 2,
						onClose: () => {},
					}),
				);
				const buttonOpenCount = (headingHtml.match(/<button\b/g) ?? []).length;
				const buttonCloseCount = (headingHtml.match(/<\/button>/g) ?? []).length;
				assert.equal(buttonOpenCount, 2);
				assert.equal(buttonCloseCount, 2);
				assert.equal(/<button\b[^>]*>(?:(?!<\/button>).)*<button\b/.test(headingHtml), false);

				const clipHtml = renderToStaticMarkup(
					React.createElement(ScheduleClipboardPanel, { onClose: () => {} }),
				);
				assert.equal(clipHtml.includes("max-md:bottom-[calc(76px+env(safe-area-inset-bottom))]"), true);
				assert.equal(clipHtml.includes("z-50"), true);

				// Standalone FreedSlotsPanel omits close button
				const freedStandalone = renderToStaticMarkup(
					React.createElement(AppLogicProvider, { value: appLogicStub }, React.createElement(FreedSlotsPanel)),
				);
				assert.equal(freedStandalone.includes("freed-slots-close-btn"), false);
			} finally {
				runner.unmount();
				queryClient.clear();
				globalThis.fetch = prevFetch;
			}
		});
	});

	it("4. useScheduleShortcuts Escape closes clipboard -> freedSlots -> confirmations one step at a time", () => {
		const prevFetch = globalThis.fetch;
		globalThis.fetch = () => Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
		const target = new EventTarget();
		const prevWinDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: {
				addEventListener: target.addEventListener.bind(target),
				removeEventListener: target.removeEventListener.bind(target),
				dispatchEvent: target.dispatchEvent.bind(target),
				location: { href: "http://127.0.0.1:5173", search: "", hash: "" },
			},
		});
		const closed: string[] = [];
		function Probe({ clip, freed, conf }: { clip: boolean; freed: boolean; conf: boolean }) {
			useScheduleShortcuts({
				dashboard: createTestDashboard({
					clinicSettings: { profile: { organizationId: "org-b189" }, staff: [], chairs: [] },
				}),
				scheduleDoctorFilterId: null,
				scheduleChairFilterId: null,
				scheduleDateFilter: "2026-12-30",
				clinicToday: "2026-12-30",
				todayScheduleDate: () => "2026-12-30",
				auth: null,
				setQuickBookingSlot: () => {},
				setQuickBookingOpen: () => {},
				showToast: () => {},
				isPatientSearchOpen: false,
				setIsPatientSearchOpen: () => {},
				quickBookingOpen: false,
				modalAppointment: null,
				setModalAppointment: () => {},
				waitlistOpen: false,
				setWaitlistOpen: () => {},
				showCreateForm: false,
				setShowCreateForm: () => {},
				updateNewAppointmentDraft: () => {},
				focusNewAppointmentEditor: () => {},
				setUseManualSelects: () => {},
				showClipboardPanel: clip,
				setShowClipboardPanel: (v) => {
					if (!v) closed.push("clipboard");
				},
				showFreedSlotsPanel: freed,
				setShowFreedSlotsPanel: (v) => {
					if (!v) closed.push("freed");
				},
				showConfirmationsPanel: conf,
				setShowConfirmationsPanel: (v) => {
					if (!v) closed.push("confirmations");
				},
				setClipboardReloadToken: () => {},
			});
			return null;
		}
		const runner = createComponentRunner((props: { clip: boolean; freed: boolean; conf: boolean }) =>
			React.createElement(Probe, props),
		);
		const sendEsc = () => {
			const ev = new Event("keydown", { cancelable: true });
			Object.assign(ev, { key: "Escape", code: "Escape", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, isComposing: false });
			target.dispatchEvent(ev);
			return ev.defaultPrevented;
		};
		try {
			runner.render({ clip: true, freed: true, conf: true });
			assert.equal(sendEsc(), true);
			assert.deepEqual(closed, ["clipboard"]);

			runner.rerender({ clip: false, freed: true, conf: true });
			assert.equal(sendEsc(), true);
			assert.deepEqual(closed, ["clipboard", "freed"]);

			runner.rerender({ clip: false, freed: false, conf: true });
			assert.equal(sendEsc(), true);
			assert.deepEqual(closed, ["clipboard", "freed", "confirmations"]);

			runner.rerender({ clip: false, freed: false, conf: false });
			assert.equal(sendEsc(), false);
		} finally {
			runner.unmount();
			globalThis.fetch = prevFetch;
			if (prevWinDesc) Object.defineProperty(globalThis, "window", prevWinDesc);
			else Reflect.deleteProperty(globalThis, "window");
		}
	});

	it("5. ScheduleUnifiedToolbar mounts and unmounts safely when document is undefined", () => {
		const prevDocDesc = Object.getOwnPropertyDescriptor(globalThis, "document");
		Reflect.deleteProperty(globalThis, "document");
		const runner = createComponentRunner(() =>
			React.createElement(ScheduleUnifiedToolbar, {
				scheduleDateFilter: "2026-12-30",
				todayIso: "2026-12-30",
				setScheduleDateFilter: () => {},
				stepScheduleDay: () => {},
				onQuickBooking: () => {},
			}),
		);
		try {
			runner.render(undefined);
			const toolbar = runner.findByTestId("schedule-toolbar");
			const optionsBtn = runner.findByTestId("schedule-toolbar-options-btn");
			const primaryBtn = runner.findByTestId("schedule-toolbar-primary-quick-booking-btn");
			assert.equal(toolbar?.props["aria-label"], "Панель инструментов расписания");
			assert.equal(optionsBtn?.props["aria-label"], "Вид и фильтры расписания");
			assert.equal(primaryBtn?.props["aria-label"], "Новая запись (N)");
			let unmountError: unknown = null;
			try {
				runner.unmount();
			} catch (err) {
				unmountError = err;
			}
			assert.equal(unmountError, null);
		} finally {
			if (prevDocDesc) Object.defineProperty(globalThis, "document", prevDocDesc);
		}
	});

	it("6. useDayConfirmationsState aborts stale requests on date change and unmount without toast/state race", async () => {
		interface DeferredRequest {
			readonly url: string;
			readonly signal: AbortSignal | null | undefined;
			resolve: (res: Response) => void;
			reject: (err: unknown) => void;
		}
		const requests: DeferredRequest[] = [];
		const prevFetch = globalThis.fetch;
		globalThis.fetch = (input, init) =>
			new Promise<Response>((resolve, reject) => {
				requests.push({
					url: String(input),
					signal: init?.signal,
					resolve,
					reject,
				});
			});

		const appLogicStub: Partial<AppLogicContextType> = {};
		let latestState: ReturnType<typeof useDayConfirmationsState> | null = null;
		function ConfirmationsProbe() {
			latestState = useDayConfirmationsState();
			return null;
		}
		const runner = createComponentRunner(() =>
			React.createElement(AppLogicProvider, { value: appLogicStub }, React.createElement(ConfirmationsProbe)),
		);
		try {
			runner.render(undefined);
			assert.equal(requests.length, 1);
			const req1 = requests[0];
			assert.ok(req1);
			assert.ok(req1.signal instanceof AbortSignal, "fetchDayConfirmationsRaw must receive AbortSignal");
			assert.equal(req1.signal.aborted, false);

			// Change requested date while req1 is still pending
			assert.ok(latestState);
			latestState.setRequestedDate("2026-12-31");
			runner.rerender(undefined);
			await flushMicrotasks();

			assert.equal(req1.signal.aborted, true, "Previous request must abort on date change");
			assert.equal(requests.length, 2);
			const req2 = requests[1];
			assert.ok(req2);
			assert.ok(req2.url.includes("date=2026-12-31"));
			assert.ok(req2.signal instanceof AbortSignal);

			// Resolve req2 first
			req2.resolve(
				new Response(JSON.stringify(makeConfirmationsPayload("2026-12-31")), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
			);
			await flushMicrotasks(8);
			runner.rerender(undefined);
			assert.equal(latestState.data?.date, "2026-12-31");

			// Late stale resolution / abort rejection from req1 must NOT clobber req2 data or set error
			req1.reject(new DOMException("Aborted", "AbortError"));
			await flushMicrotasks(8);
			runner.rerender(undefined);
			assert.equal(latestState.data?.date, "2026-12-31");
			assert.equal(latestState.error, null);

			// Trigger a third request and unmount while in flight
			latestState.setRequestedDate("2027-01-02");
			runner.rerender(undefined);
			await flushMicrotasks();
			const req3 = requests[2];
			assert.ok(req3);
			assert.equal(req3.signal?.aborted, false);
			runner.unmount();
			assert.equal(req3.signal?.aborted, true, "In-flight request must abort on unmount");
		} finally {
			globalThis.fetch = prevFetch;
		}
	});

	it("7. All 6 migrated ok-fg/ok-bg TSX components emit bare semantic tokens in active states and all 11 themes define --ok-bg/--ok-fg", async () => {
		for (const theme of ALL_11_THEMES) {
			const okBg = resolveToken(PARSED_TOKENS, "--ok-bg", theme);
			const okFg = resolveToken(PARSED_TOKENS, "--ok-fg", theme);
			assert.equal(Boolean(okBg && okBg.value.trim().length > 0), true, `Missing --ok-bg in ${theme}`);
			assert.equal(Boolean(okFg && okFg.value.trim().length > 0), true, `Missing --ok-fg in ${theme}`);
		}

		const thoughtExecuting = renderToStaticMarkup(
			React.createElement(ChairsideThoughtStream, { thoughts: [], isExecutingAgent: true }),
		);
		assert.equal(thoughtExecuting.includes("text-[var(--ok-fg)]"), true);
		assert.equal(thoughtExecuting.includes("var(--ok-fg,"), false);

		const thoughtIdle = renderToStaticMarkup(
			React.createElement(ChairsideThoughtStream, {
				thoughts: [{ id: "t1", title: "Анализ", detail: "Ок" }],
				isExecutingAgent: false,
			}),
		);
		assert.equal(thoughtIdle.includes("text-[var(--ok-fg)]"), true);
		assert.equal(thoughtIdle.includes("var(--ok-fg,"), false);

		const egiszHtml = renderToStaticMarkup(
			React.createElement(EgiszXmlPreviewTab, {
				generatedXml: "<ClinicalDocument/>",
				xmlValidation: { tagCount: 1 },
				onValidateCdaXml: () => {},
				onDownloadXml: () => {},
				onExportCurrentPackageZip: () => {},
				onSendToRegistry: () => {},
				onCopyXml: () => {},
				isSending: false,
				semdDocCode: "302",
				clinic: { clinicName: "Тест Клиника", clinicOgrn: "1027700000000" },
				doctor: { doctorFullName: "Орлова М.С.", doctorPosition: "Врач" },
				patient: { patientFullName: "Соколов Д.", patientSnils: "" },
				semdPayload: null,
				diagnoses: [],
				procedures: [],
			}),
		);
		assert.equal(egiszHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)]"), true);
		assert.equal(egiszHtml.includes("var(--ok-bg,"), false);
		assert.equal(egiszHtml.includes("var(--ok-fg,"), false);

		const financeHtml = renderToStaticMarkup(
			React.createElement(FinanceToolbarLeft, {
				documentPatient: null,
				isCashShiftOpen: false,
				onToggleCashShift: () => {},
				isShiftOpen: true,
			}),
		);
		assert.equal(financeHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)]"), true);
		assert.equal(financeHtml.includes("var(--ok-bg,"), false);
		assert.equal(financeHtml.includes("var(--ok-fg,"), false);

		const prevFetch = globalThis.fetch;
		const prevDocDesc = Object.getOwnPropertyDescriptor(globalThis, "document");
		const prevWinDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
		const prevHtmlElDesc = Object.getOwnPropertyDescriptor(globalThis, "HTMLElement");
		const docTarget = new EventTarget();
		const winTarget = new EventTarget();
		class StubHtmlElement {}
		Object.defineProperty(globalThis, "HTMLElement", {
			configurable: true,
			value: StubHtmlElement,
		});
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			value: {
				activeElement: null,
				body: { nodeType: 1, tagName: "BODY", style: { overflow: "" } },
				getElementById: () => null,
				querySelector: () => null,
				querySelectorAll: () => [],
				addEventListener: docTarget.addEventListener.bind(docTarget),
				removeEventListener: docTarget.removeEventListener.bind(docTarget),
				dispatchEvent: docTarget.dispatchEvent.bind(docTarget),
			},
		});
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: {
				innerWidth: 1440,
				innerHeight: 900,
				setTimeout: () => 0,
				clearTimeout: () => {},
				addEventListener: winTarget.addEventListener.bind(winTarget),
				removeEventListener: winTarget.removeEventListener.bind(winTarget),
				dispatchEvent: winTarget.dispatchEvent.bind(winTarget),
				location: { href: "http://127.0.0.1:5173", origin: "http://127.0.0.1:5173", search: "", hash: "" },
			},
		});
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const mdlpRunner = createComponentRunner(() =>
			React.createElement(MdlpScanningModal, { isOpen: true, onClose: () => {} }),
		);
		const bridgesRunner = createComponentRunner(() =>
			React.createElement(MessengerBridgesSettingsCard),
		);
		const tgRunner = createComponentRunner(() =>
			React.createElement(QueryClientProvider, { client: qc }, React.createElement(TelegramChannelPanel)),
		);
		globalThis.fetch = async (input) => {
			const url = String(input);
			if (url.includes("/api/mdlp/status")) {
				return new Response(
					JSON.stringify({ ok: true, status: "online", isConnected: true, message: "Шлюз доступен" }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/api/bots/configs")) {
				return new Response(
					JSON.stringify({ ok: true, botId: "bot-1", channel: "whatsapp", isActive: true, tokenMasked: "****1234", channels: {} }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/api/telegram/bot/verify")) {
				return new Response(
					JSON.stringify({ ok: true, username: "test_clinic_bot", firstName: "Клиника Тест" }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ ok: true, data: [] }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};
		try {
			// MdlpScanningModal online dot branch -> bg-[var(--ok-fg)]
			mdlpRunner.render(undefined);
			await mdlpRunner.flushAll();
			await flushMicrotasks(8);
			mdlpRunner.rerender(undefined);
			const mdlpStatusStrip = mdlpRunner.findByTestId("mdlp-crpt-status-strip");
			assert.ok(mdlpStatusStrip);
			const mdlpDot = mdlpRunner.findAll(
				(el) => el.type === "span" && typeof el.props.className === "string" && el.props.className.includes("rounded-full"),
			)[0];
			assert.equal(typeof mdlpDot?.props.className === "string" && mdlpDot.props.className.includes("bg-[var(--ok-fg)]"), true);
			assert.equal(typeof mdlpDot?.props.className === "string" && mdlpDot.props.className.includes("var(--ok-fg,"), false);

			// MessengerBridgesSettingsCard green_api saved notice branch -> text-[var(--ok-fg)]
			bridgesRunner.render(undefined);
			await bridgesRunner.flushAll();
			const providerTrigger = bridgesRunner.findAll(
				(el) =>
					el.type === "button" &&
					el.props["aria-haspopup"] === "listbox" &&
					readNodeText(el.props.children).includes("Wazzup24"),
			)[0];
			assert.ok(providerTrigger, "DenteSelect trigger button for bridge provider must render");
			const triggerRefObj = providerTrigger.props.ref;
			if (triggerRefObj && typeof triggerRefObj === "object" && "current" in triggerRefObj) {
				Object.assign(triggerRefObj, {
					current: {
						getBoundingClientRect: () => ({ left: 20, top: 20, right: 260, bottom: 56, width: 240, height: 36 }),
						closest: () => null,
						contains: () => false,
						focus: () => {},
					},
				});
			}
			await bridgesRunner.click(providerTrigger);
			bridgesRunner.rerender(undefined);
			const greenApiOption = bridgesRunner.findAll(
				(el) => el.type === "button" && el.props.role === "option" && readNodeText(el.props.children).includes("Green-API"),
			)[0];
			assert.ok(greenApiOption, "Green-API option must appear in DenteSelect portal");
			await bridgesRunner.click(greenApiOption);
			bridgesRunner.rerender(undefined);
			const instInput = bridgesRunner.findByTestId("green-api-instance-id-input");
			const tokInput = bridgesRunner.findByTestId("green-api-token-input");
			assert.ok(instInput && tokInput);
			await bridgesRunner.change(instInput, "1101234567");
			bridgesRunner.rerender(undefined);
			const freshTokInput = bridgesRunner.findByTestId("green-api-token-input");
			assert.ok(freshTokInput);
			await bridgesRunner.change(freshTokInput, "synthetic-green-api-token");
			bridgesRunner.rerender(undefined);
			const freshSaveBtn = bridgesRunner.findByTestId("green-api-save-btn");
			assert.ok(freshSaveBtn);
			await bridgesRunner.click(freshSaveBtn);
			await bridgesRunner.flushAll();
			await flushMicrotasks(8);
			bridgesRunner.rerender(undefined);
			const saveErr = bridgesRunner.findByTestId("green-api-save-error");
			assert.equal(saveErr, null, `Unexpected save error: ${saveErr ? readNodeText(saveErr.props.children) : ""}`);
			const saveNotice = bridgesRunner.findByTestId("green-api-save-notice");
			assert.ok(saveNotice, `Green-API save notice must render after save; tree=${bridgesRunner.getText().slice(0, 300)}`);
			const noticeIcon = bridgesRunner.findAll(
				(el) => typeof el.props.className === "string" && el.props.className.includes("text-[var(--ok-fg)]"),
			)[0];
			assert.equal(typeof noticeIcon?.props.className === "string" && noticeIcon.props.className.includes("text-[var(--ok-fg)]"), true);
			assert.equal(typeof noticeIcon?.props.className === "string" && noticeIcon.props.className.includes("var(--ok-fg,"), false);

			// TelegramChannelPanel verify success branch -> text-[var(--ok-fg)]
			tgRunner.render(undefined);
			await tgRunner.flushAll();
			const tgInput = tgRunner.findByTestId("telegram-verify-token-input");
			assert.ok(tgInput);
			await tgRunner.change(tgInput, "123456789:SYNTHETIC_TOKEN");
			tgRunner.rerender(undefined);
			const tgVerifyBtn = tgRunner.findByTestId("telegram-verify-token-btn");
			assert.ok(tgVerifyBtn);
			await tgRunner.click(tgVerifyBtn);
			await tgRunner.flushAll();
			await flushMicrotasks(8);
			tgRunner.rerender(undefined);
			const tgResult = tgRunner.findByTestId("telegram-verify-token-result");
			assert.ok(tgResult, "Telegram verify success result must render");
			assert.equal(typeof tgResult.props.className === "string" && tgResult.props.className.includes("text-[var(--ok-fg)]"), true);
			assert.equal(typeof tgResult.props.className === "string" && tgResult.props.className.includes("var(--ok-fg,"), false);
		} finally {
			mdlpRunner.unmount();
			bridgesRunner.unmount();
			tgRunner.unmount();
			qc.clear();
			globalThis.fetch = prevFetch;
			if (prevDocDesc) Object.defineProperty(globalThis, "document", prevDocDesc);
			else Reflect.deleteProperty(globalThis, "document");
			if (prevWinDesc) Object.defineProperty(globalThis, "window", prevWinDesc);
			else Reflect.deleteProperty(globalThis, "window");
			if (prevHtmlElDesc) Object.defineProperty(globalThis, "HTMLElement", prevHtmlElDesc);
			else Reflect.deleteProperty(globalThis, "HTMLElement");
		}
	});

	it("8. Warranty hooks emit zero AI slop ('успешно сформирован!') and zero phantom material/manufacturer/specialty defaults", async () => {
		const prevFetch = globalThis.fetch;
		globalThis.fetch = async (input) => {
			const url = String(input);
			if (url.includes("/api/warranty/certificates/")) {
				return new Response(
					JSON.stringify({
						data: {
							certificates: [
								{
									id: "cert-1",
									certificateNumber: "WAR-189",
									itemsJson: [
										{ id: "it-1", toothNumber: "16", clinicalWorkTitle: "Коронка" },
										{
											id: "it-2",
											toothNumber: "26",
											clinicalWorkTitle: "Реставрация",
											materialName: "Композит А",
											manufacturer: "Завод Б",
										},
									],
								},
							],
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ data: [] }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		const remRunner = createHookRunner(() =>
			useWarrantyRemediationState({
				certificateId: "WAR-2026-189",
				patient: null,
				items: [],
			}),
		);
		try {
			await remRunner.render({}).handleCreateRemediation();
			await flushMicrotasks();
			const notice = remRunner.render({}).remediationSuccessNotice ?? "";
			assert.ok(notice.includes("(0 ₽) сформирован."), `Expected neutral copy, got: ${notice}`);
			assert.equal(notice.includes("успешно"), false);
			assert.equal(notice.includes("!"), false);
		} finally {
			remRunner.unmount();
		}

		const certBlankRunner = createHookRunner(() =>
			useWarrantyCertificateBuild({
				patient: { id: "", fullName: "Тест" },
				doctorSpecialty: "   ",
				items: [],
				attachedStatus: false,
				remediations: [],
			}),
		);
		const certPopRunner = createHookRunner(() =>
			useWarrantyCertificateBuild({
				patient: { id: "", fullName: "Тест" },
				doctorSpecialty: "Ортопед",
				items: [],
				attachedStatus: false,
				remediations: [],
			}),
		);
		try {
			assert.equal(certBlankRunner.render({}).certificateData.doctor.specialty, "");
			assert.equal(certPopRunner.render({}).certificateData.doctor.specialty, "Ортопед");
		} finally {
			certBlankRunner.unmount();
			certPopRunner.unmount();
		}

		const passportRunner = createHookRunner(() =>
			useWarrantyPassportState({
				isOpen: true,
				onClose: () => {},
				patient: { id: "01950000-0000-7000-8000-000000001890", fullName: "Тест" },
			}),
		);
		try {
			passportRunner.render({});
			await flushMicrotasks(10);
			const st = passportRunner.render({});
			st.handleSelectHistoricalCertificate({
				id: "cert-1",
				certificateNumber: "WAR-189",
				issuedAt: "2026-12-30",
				itemsJson: [
					{ id: "it-1", toothNumber: "16", clinicalWorkTitle: "Коронка" },
					{
						id: "it-2",
						toothNumber: "26",
						clinicalWorkTitle: "Реставрация",
						materialName: "Композит А",
						manufacturer: "Завод Б",
					},
				],
			});
			const nextItems = passportRunner.render({}).items;
			assert.equal(nextItems[0]?.materialName, "");
			assert.equal(nextItems[0]?.manufacturer, "");
			assert.equal(nextItems[1]?.materialName, "Композит А");
			assert.equal(nextItems[1]?.manufacturer, "Завод Б");
		} finally {
			passportRunner.unmount();
			globalThis.fetch = prevFetch;
		}
	});
});
