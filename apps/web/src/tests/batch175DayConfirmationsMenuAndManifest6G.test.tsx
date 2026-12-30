import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { computeWcagContrastRatio } from "@dental/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import postcss from "postcss";
import React, { useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestDashboard } from "../components/schedule/__tests__/scheduleTestFixtures";
import { DayConfirmationsPanel } from "../components/schedule/DayConfirmationsPanel";
import { ScheduleUnifiedToolbar } from "../components/schedule/ScheduleUnifiedToolbar";
import { ScheduleOptionsMenu } from "../components/schedule/toolbarModules/ScheduleOptionsMenu";
import { ScheduleViewToolbar } from "../components/schedule/view/ScheduleViewToolbar";
import { useScheduleShortcuts } from "../components/schedule/view/useScheduleShortcuts";
import { AppLogicProvider, type AppLogicContextType } from "../contexts/AppLogicContext";
import { hasDisabledButtonAttr } from "./helpers/htmlButtonAssertions";
import { createComponentRunner } from "./helpers/reactHookTestRunner";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

function isRecordObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJsonRecord(absPath: string): Record<string, unknown> {
	const parsed: unknown = JSON.parse(readFileSync(absPath, "utf8"));
	assert.equal(isRecordObject(parsed), true, `Expected JSON object in ${absPath}`);
	return isRecordObject(parsed) ? parsed : {};
}

function readNodeText(node: unknown): string {
	if (node === null || node === undefined || typeof node === "boolean") return "";
	if (typeof node === "string" || typeof node === "number") return String(node);
	if (Array.isArray(node)) return node.map(readNodeText).join("");
	if (React.isValidElement(node)) {
		const props: unknown = node.props;
		if (isRecordObject(props)) {
			return readNodeText(props.children);
		}
	}
	return "";
}

function createAbortRejectingResponse(signal: AbortSignal | null | undefined): Promise<Response> {
	return new Promise<Response>((resolve) => {
		if (signal?.aborted) {
			resolve(
				new Response(
					JSON.stringify({
						date: "2026-12-30",
						timeZone: "Europe/Moscow",
						summary: {
							total: 0,
							confirmed: 0,
							awaiting: 0,
							cancelled: 0,
							noShow: 0,
							needsCall: 0,
							withoutPhone: 0,
						},
						rows: [],
						isEmpty: true,
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				),
			);
			return;
		}
		resolve(
			new Response(
				JSON.stringify({
					date: "2026-12-30",
					timeZone: "Europe/Moscow",
					summary: {
						total: 0,
						confirmed: 0,
						awaiting: 0,
						cancelled: 0,
						noShow: 0,
						needsCall: 0,
						withoutPhone: 0,
					},
					rows: [],
					isEmpty: true,
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			),
		);
	});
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

function extractHtmlStyleDecls(html: string, selector: string): Map<string, string> {
	const styleMatch = /<style[^>]*>([\s\S]*?)<\/style>/i.exec(html);
	assert.ok(styleMatch?.[1], "Expected inline <style> block in HTML");
	const root = postcss.parse(styleMatch[1], { from: "inline.html" });
	const target = selector.replace(/\s+/g, " ").trim();
	const decls = new Map<string, string>();
	root.walkRules((rule) => {
		const members = rule.selector
			.replace(/\s+/g, " ")
			.split(",")
			.map((s) => s.trim());
		if (!members.includes(target)) return;
		rule.walkDecls((decl) => {
			decls.set(decl.prop.trim().toLowerCase(), decl.value.trim());
		});
	});
	assert.ok(decls.size > 0, `Expected CSS declarations for selector "${selector}"`);
	return decls;
}

describe("Batch175 — DayConfirmationsMenu wiring, PWA/Android #0f766e, and hygiene baseline (6G)", () => {
	it("1. ScheduleOptionsMenu renders quiet Обзвон и подтверждения item with >=44px mobile target and fires onClose + onToggleConfirmations", async () => {
		const callOrder: string[] = [];
		const html = renderToStaticMarkup(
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
				onToggleConfirmations: () => {},
				showConfirmationsPanel: false,
			}),
		);
		assert.equal(html.includes('data-testid="schedule-options-confirmations-btn"'), true);
		assert.equal(html.includes("Обзвон и подтверждения"), true);
		assert.equal(html.includes("Обзвон и подтверждения..."), false);
		assert.equal(html.includes("Обзвон и подтверждения…"), false);
		assert.equal(html.includes('role="menuitem"'), true);
		assert.equal(html.includes("max-md:min-h-[44px]"), true);
		assert.equal(hasDisabledButtonAttr(html), false);

		const htmlActive = renderToStaticMarkup(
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
				onToggleConfirmations: () => {},
				showConfirmationsPanel: true,
			}),
		);
		assert.equal(htmlActive.includes("bg-[var(--paper-soft)] font-semibold"), true);

		const htmlWithoutHandler = renderToStaticMarkup(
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
		assert.equal(htmlWithoutHandler.includes('data-testid="schedule-options-confirmations-btn"'), false);

		const runner = createComponentRunner(() =>
			React.createElement(ScheduleOptionsMenu, {
				isOpen: true,
				onToggle: () => {},
				onClose: () => {
					callOrder.push("close");
				},
				menuRef: { current: null },
				onSetDate: () => {},
				localNow: new Date("2026-12-30T10:00:00.000Z"),
				timezone: "Europe/Moscow",
				onSetStatusFilter: () => {},
				onOpenAddChair: () => {},
				onToggleConfirmations: () => {
					callOrder.push("toggle");
				},
			}),
		);
		try {
			runner.render(undefined);
			const btn = runner.findByTestId("schedule-options-confirmations-btn");
			assert.ok(btn, "schedule-options-confirmations-btn must be rendered");
			assert.equal(btn.props.role, "menuitem");
			assert.equal(readNodeText(btn.props.children), "Обзвон и подтверждения");
			await runner.click(btn);
			assert.deepEqual(callOrder, ["close", "toggle"]);
		} finally {
			runner.unmount();
		}
	});

	it("2. ScheduleUnifiedToolbar keeps 0px toolbar noise and forwards onToggleConfirmations into ScheduleOptionsMenu", async () => {
		await withMockDocument(async () => {
			let toggles = 0;
			const toolbarHtml = renderToStaticMarkup(
				React.createElement(ScheduleUnifiedToolbar, {
					scheduleDateFilter: "2026-12-30",
					todayIso: "2026-12-30",
					setScheduleDateFilter: () => {},
					stepScheduleDay: () => {},
					onQuickBooking: () => {},
					onToggleConfirmations: () => {
						toggles += 1;
					},
				}),
			);
			const menuStart = toolbarHtml.indexOf("schedule-options-dropdown");
			assert.ok(menuStart > 0, "Options dropdown container must render");
			const beforeMenu = toolbarHtml.slice(0, menuStart);
			assert.equal(beforeMenu.includes("Обзвон и подтверждения"), false, "Main toolbar must keep 0px noise");
			assert.equal(toolbarHtml.slice(menuStart).includes('data-testid="schedule-options-confirmations-btn"'), true);

			const runner = createComponentRunner(() =>
				React.createElement(ScheduleUnifiedToolbar, {
					scheduleDateFilter: "2026-12-30",
					todayIso: "2026-12-30",
					setScheduleDateFilter: () => {},
					stepScheduleDay: () => {},
					onQuickBooking: () => {},
					onToggleConfirmations: () => {
						toggles += 1;
					},
				}),
			);
			try {
				runner.render(undefined);
				const btn = runner.findByTestId("schedule-options-confirmations-btn");
				assert.ok(btn, "ScheduleUnifiedToolbar must forward onToggleConfirmations to ScheduleOptionsMenu");
				await runner.click(btn);
				assert.equal(toggles, 1);
			} finally {
				runner.unmount();
			}
		});
	});

	it("3. ScheduleViewToolbar toggles DayConfirmationsPanel open/close and DayConfirmationsPanel exposes 1 icon-only close button", async () => {
		await withMockDocument(async () => {
			const prevFetch = globalThis.fetch;
			globalThis.fetch = (_input, init) => createAbortRejectingResponse(init?.signal);
			const queryClient = new QueryClient({
				defaultOptions: { queries: { retry: false } },
			});
			const dashboard = createTestDashboard({
				clinicSettings: {
					profile: { mode: "small_clinic", timezone: "Europe/Moscow" },
					chairs: [{ id: "c1", name: "Кресло 1", active: true }],
					staff: [{ id: "d1", fullName: "Тестовый Врач", role: "doctor", active: true }],
				},
			});

			const appLogicStub: Partial<AppLogicContextType> = {};

			function ToolbarHarness({ initialOpen }: { initialOpen: boolean }) {
				const [showConfirmationsPanel, setShowConfirmationsPanel] = useState(initialOpen);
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
						showFreedSlotsPanel: false,
						setShowFreedSlotsPanel: () => {},
						showClipboardPanel: false,
						setShowClipboardPanel: () => {},
						setIsCalendarSyncModalOpen: () => {},
						setIsTomorrowRemindersOpen: () => {},
						setIsQuickAddChairOpen: () => {},
						handleAddChairFromSchedule: async () => {},
						setQuickBookingSlot: () => {},
						setQuickBookingOpen: () => {},
						todayScheduleDate: () => "2026-12-30",
						clipboardReloadToken: 0,
					}),
					),
				);
			}

			const runner = createComponentRunner(({ initialOpen }: { initialOpen: boolean }) =>
				React.createElement(ToolbarHarness, { initialOpen }),
			);
			try {
				runner.render({ initialOpen: false });
				assert.equal(runner.findByTestId("day-confirmations-panel"), null);

				const menuBtn = runner.findByTestId("schedule-options-confirmations-btn");
				assert.ok(menuBtn, "Menu item must exist inside ScheduleViewToolbar");
				await runner.click(menuBtn);
				assert.ok(runner.findByTestId("day-confirmations-panel"), "DayConfirmationsPanel must open on menu click");

				const closeBtn = runner.findByTestId("day-confirmations-close-btn");
				assert.ok(closeBtn, "DayConfirmationsPanel must render close button when onClose is wired");
				assert.equal(readNodeText(closeBtn.props.children), "", "Close button must stay icon-only");
				await runner.click(closeBtn);
				assert.equal(runner.findByTestId("day-confirmations-panel"), null, "Close button must close panel");

				// Toggle open and toggle closed via menu item
				const menuBtnReopen = runner.findByTestId("schedule-options-confirmations-btn");
				assert.ok(menuBtnReopen);
				await runner.click(menuBtnReopen);
				assert.ok(runner.findByTestId("day-confirmations-panel"), "Menu item must reopen panel");
				const menuBtnClose = runner.findByTestId("schedule-options-confirmations-btn");
				assert.ok(menuBtnClose);
				await runner.click(menuBtnClose);
				assert.equal(runner.findByTestId("day-confirmations-panel"), null, "Menu item must toggle panel closed");

				// Standalone DayConfirmationsPanel without onClose omits close button
				const standaloneHtml = renderToStaticMarkup(
					React.createElement(
						AppLogicProvider,
						{ value: appLogicStub },
						React.createElement(DayConfirmationsPanel),
					),
				);
				assert.equal(standaloneHtml.includes('data-testid="day-confirmations-close-btn"'), false);
				const withCloseHtml = renderToStaticMarkup(
					React.createElement(
						AppLogicProvider,
						{ value: appLogicStub },
						React.createElement(DayConfirmationsPanel, { onClose: () => {} }),
					),
				);
				assert.equal(withCloseHtml.includes('data-testid="day-confirmations-close-btn"'), true);
				assert.equal(withCloseHtml.includes(">Закрыть<"), false);
				assert.equal(hasDisabledButtonAttr(withCloseHtml), false);
			} finally {
				runner.unmount();
				globalThis.fetch = prevFetch;
			}
		});
	});

	it("4. useScheduleShortcuts Escape closes DayConfirmationsPanel only when open", async () => {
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

		const calls: boolean[] = [];
		function ShortcutProbe({ open }: { open: boolean }) {
			useScheduleShortcuts({
				dashboard: createTestDashboard({
					clinicSettings: { profile: { organizationId: "org-b175" }, staff: [], chairs: [] },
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
				setShowClipboardPanel: () => {},
				setShowFreedSlotsPanel: () => {},
				showConfirmationsPanel: open,
				setShowConfirmationsPanel: (val) => {
					calls.push(val);
				},
				setClipboardReloadToken: () => {},
			});
			return null;
		}

		const runner = createComponentRunner(({ open }: { open: boolean }) =>
			React.createElement(ShortcutProbe, { open }),
		);
		const dispatchEscape = () => {
			const ev = new Event("keydown", { cancelable: true });
			Object.assign(ev, { key: "Escape", code: "Escape", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, isComposing: false });
			target.dispatchEvent(ev);
			return ev.defaultPrevented;
		};

		try {
			runner.render({ open: false });
			const handledClosed = dispatchEscape();
			assert.equal(handledClosed, false);
			assert.deepEqual(calls, []);

			runner.rerender({ open: true });
			const handledOpen = dispatchEscape();
			assert.equal(handledOpen, true);
			assert.deepEqual(calls, [false]);
		} finally {
			runner.unmount();
			globalThis.fetch = prevFetch;
			if (prevWinDesc) Object.defineProperty(globalThis, "window", prevWinDesc);
			else Reflect.deleteProperty(globalThis, "window");
		}
	});

	it("5. PWA manifests, index.html, offline.html, and Android styles use WCAG AA #0f766e and hygiene baseline drops deleted classBWasteIdentifiers.ts", () => {
		const manifestJson = readJsonRecord(path.join(REPO_ROOT, "apps/web/public/manifest.json"));
		const manifestWeb = readJsonRecord(path.join(REPO_ROOT, "apps/web/public/manifest.webmanifest"));
		assert.equal(manifestJson.theme_color, "#0f766e");
		assert.equal(manifestWeb.theme_color, "#0f766e");
		assert.ok(computeWcagContrastRatio("#ffffff", "#0f766e") >= 4.5);
		assert.ok(computeWcagContrastRatio("#ffffff", "#0d9488") < 4.5);

		const indexHtml = readFileSync(path.join(REPO_ROOT, "apps/web/index.html"), "utf8");
		assert.equal(indexHtml.includes('<meta name="theme-color" content="#0f766e" />'), true);

		const offlineHtml = readFileSync(path.join(REPO_ROOT, "apps/web/public/offline.html"), "utf8");
		const btnDecls = extractHtmlStyleDecls(offlineHtml, ".btn");
		const btnHoverDecls = extractHtmlStyleDecls(offlineHtml, ".btn:hover");
		assert.equal(btnDecls.get("background"), "#0f766e");
		assert.equal(btnDecls.get("color"), "#ffffff");
		assert.equal(btnHoverDecls.get("background"), "#115e59");
		assert.ok(computeWcagContrastRatio(btnDecls.get("color") ?? "", btnDecls.get("background") ?? "") >= 4.5);
		assert.ok(computeWcagContrastRatio(btnDecls.get("color") ?? "", btnHoverDecls.get("background") ?? "") >= 7);

		const stylesXml = readFileSync(path.join(REPO_ROOT, "android/app/src/main/res/values/styles.xml"), "utf8");
		assert.equal(stylesXml.includes('<item name="colorPrimary">#0f766e</item>'), true);
		assert.equal(stylesXml.includes('<item name="colorAccent">#0f766e</item>'), true);
		assert.equal(/#0d9488/i.test(stylesXml), false);

		const hygiene = readJsonRecord(path.join(REPO_ROOT, "scripts/config/systemic-hygiene-baseline.json"));
		const clinicTime = isRecordObject(hygiene.clinicTime) ? hygiene.clinicTime : {};
		const files = isRecordObject(clinicTime.files) ? clinicTime.files : {};
		const totals = isRecordObject(clinicTime.totals) ? clinicTime.totals : {};
		assert.equal(
			Object.keys(files).some((k) => k.includes("classBWasteIdentifiers")),
			false,
		);
		assert.equal(totals.local_date_year_or_parts, 221);
	});
});
