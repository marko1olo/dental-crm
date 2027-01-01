/**
 * batch393TelephonyCrashPortalTimerRosterB2b6G.test.tsx
 *
 * Behavioral + SSR + AST + 12-theme WCAG 2.1 AA verification for Batch 393:
 * 1. IncomingCallerFinancialStatus null-safety (`null` / `undefined` / `NaN` / `Infinity`
 *    never crash and never render `"0 ₽"`), negative debt, zero calm, positive advance,
 *    and 12-theme `--info-*` / `--paper-soft` / `--paper-strong` / `--line` tokens.
 * 2. Telephony portal menus (`IncomingCallBadgeMoreMenu`, `TelephonyDrawerMoreMenu`) +
 *    shared `useTelephonyPortalMenu` helper delegating to SSOT `computePopoverPosition`:
 *    viewport clamping on 390x844, Escape handling, outside-click detection, z-index 20..200,
 *    `max-md:min-h-[44px]` touch targets, and `0` `as unknown as`.
 * 3. `ChairsideBillingItemRow` `createDelayedRemoveScheduler` cancels pending 180ms remove
 *    timer on unmount/cancel so `onRemoveService` is never invoked after unmount.
 * 4. `useRosterBulkOperations` emits `"Применён шаблон смен"`.
 * 5. `MobileInventoryItemCard` uses `break-words` (zero `break-all`) on lot numbers too.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import type { PatientFinancialSummary } from "@dental/shared";
import { IncomingCallerFinancialStatus } from "../components/telephony/incomingCallerCard/IncomingCallerFinancialStatus.js";
import { IncomingCallBadgeMoreMenu } from "../components/telephony/IncomingCallBadgeMoreMenu.js";
import { TelephonyDrawerMoreMenu } from "../components/telephony/drawerModules/TelephonyDrawerMoreMenu.js";
import {
	handleTelephonyPortalKeyDown,
	isOutsidePointerTarget,
	resolveTelephonyMenuPosition,
} from "../components/telephony/useTelephonyPortalMenu.js";
import {
	ChairsideBillingItemRow,
	createDelayedRemoveScheduler,
} from "../components/visit/ChairsideBillingItemRow.js";
import { useRosterBulkOperations } from "../components/schedule/roster/rosterOperations/useRosterBulkOperations.js";
import { MobileInventoryItemCard } from "../components/inventory/mobileGroupedListModules/MobileInventoryItemCard.js";
import type { InventoryItem } from "../components/inventory/inventoryDataMappers.js";
import { onClinicEvent, type ToastPayload } from "../lib/clinicEventBus.js";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);

const B393_FILES = [
	"components/telephony/incomingCallerCard/IncomingCallerFinancialStatus.tsx",
	"components/telephony/useTelephonyPortalMenu.ts",
	"components/telephony/IncomingCallBadgeMoreMenu.tsx",
	"components/telephony/incomingCallPopupModules/IncomingCallActionFooter.tsx",
	"components/telephony/drawerModules/TelephonyDrawerMoreMenu.tsx",
	"components/telephony/TelephonyDrawerHeader.tsx",
	"components/visit/ChairsideBillingItemRow.tsx",
	"components/schedule/roster/rosterOperations/useRosterBulkOperations.ts",
	"components/inventory/mobileGroupedListModules/MobileInventoryItemCard.tsx",
] as const;

const SOURCE_RECORDS = B393_FILES.map((relPath) => ({
	relPath,
	source: readFileSync(path.join(WEB_SRC, relPath), "utf8"),
}));

const ALL_12_THEME_SCOPES = [
	null,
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

const NOOP = () => undefined;

const SAMPLE_CALL = {
	callId: "call-393",
	direction: "inbound" as const,
	phone: "+79001112233",
	patientName: "Тестов А.",
	status: "ringing" as const,
	callStartedAt: 1_700_000_000_000,
};

const SAMPLE_ATTR = {
	channelKey: "yandex_direct" as const,
	channelLabel: "Яндекс.Директ",
	virtualNumberDisplay: "+7 495 100-00-01",
	providerLabel: "Mango",
	utmSummary: "yandex / cpc",
	notesPayload: "",
};

const SAMPLE_UPCOMING = {
	appointmentId: "appt-393",
	startsAt: "2026-12-31T10:00:00.000Z",
	formattedDate: "31 дек",
	formattedTime: "10:00",
	doctorName: "Соколов А. В.",
	chairName: "Кабинет 1",
	isToday: true,
	isTomorrow: false,
};

function makeSummary(overrides: Partial<PatientFinancialSummary>): PatientFinancialSummary {
	return {
		balanceRub: 0,
		formattedBalance: "0 ₽",
		hasDebt: false,
		debtRub: 0,
		formattedDebt: "0 ₽",
		hasInsurance: false,
		insuranceName: null,
		policyNumber: null,
		...overrides,
	};
}

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function captureHook<T>(hookFn: () => T): T {
	let captured: T | undefined;
	const Harness: React.FC = () => {
		captured = hookFn();
		return null;
	};
	renderToStaticMarkup(React.createElement(Harness));
	if (captured === undefined) {
		throw new Error("Hook did not execute during SSR render");
	}
	return captured;
}

function scanStringLiterals(relPath: string, source: string, pattern: RegExp): string[] {
	const hits: string[] = [];
	const sf = ts.createSourceFile(relPath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
	const visit = (node: ts.Node): void => {
		if (
			ts.isStringLiteral(node) ||
			ts.isNoSubstitutionTemplateLiteral(node) ||
			ts.isTemplateHead(node) ||
			ts.isTemplateMiddle(node) ||
			ts.isTemplateTail(node)
		) {
			if (pattern.test(node.text)) {
				const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
				hits.push(`${relPath}:${line + 1} ${node.text.trim()}`);
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return hits;
}

describe("Batch 393 — Telephony null crash, portal menus, unmount timer, roster yo & B2B polish (6G)", () => {
	it("1. IncomingCallerFinancialStatus survives null/undefined/NaN/Infinity without '0 ₽' or crash and renders -5000 / 0 / 12000 accurately", () => {
		for (const badInput of [
			null,
			undefined,
			makeSummary({ balanceRub: Number.NaN, hasDebt: true, debtRub: null, formattedDebt: "" }),
			makeSummary({ balanceRub: Number.POSITIVE_INFINITY, hasDebt: true, debtRub: null, formattedDebt: "" }),
		] as const) {
			const html = renderToStaticMarkup(
				React.createElement(IncomingCallerFinancialStatus, {
					financialSummary: badInput,
					isKnownPatient: true,
					hasDebt: true,
					hasDms: true,
				}),
			);
			assert.ok(html.includes('data-testid="incoming-caller-financial-balance-unverified"'));
			assert.ok(html.includes("Не рассчитан"));
			assert.equal(html.includes("0 ₽"), false, "Unverified financial summary must never render '0 ₽'");
			assert.equal(html.includes("NaN"), false);
			assert.equal(html.includes("Infinity"), false);
			assert.equal(html.includes("text-[var(--bad-fg)]"), false);
			assert.equal(html.includes("Есть задолженность"), false);
			if (badInput == null) {
				assert.equal(html.includes("ДМС активен"), false, "Null summary must not falsely claim active DMS");
			} else {
				assert.ok(html.includes("bg-[var(--info-bg)] text-[var(--info-fg)] border border-[var(--info-border)]"));
			}
		}

		// Negative balance with hasDebt: true
		const debtHtml = renderToStaticMarkup(
			React.createElement(IncomingCallerFinancialStatus, {
				financialSummary: makeSummary({
					balanceRub: -5000,
					formattedBalance: "-5 000 ₽",
					hasDebt: true,
					debtRub: 5000,
					formattedDebt: "5 000 ₽",
					hasInsurance: true,
				}),
				isKnownPatient: true,
				hasDebt: true,
				hasDms: true,
			}),
		);
		assert.ok(debtHtml.includes("-5 000 ₽"));
		assert.ok(debtHtml.includes("text-[var(--bad-fg)]"));
		assert.ok(debtHtml.includes("ДМС активен"));
		assert.ok(debtHtml.includes("bg-[var(--info-bg)] text-[var(--info-fg)] border border-[var(--info-border)]"));

		// Negative balance even if caller forgot hasDebt: true
		const negOnlyHtml = renderToStaticMarkup(
			React.createElement(IncomingCallerFinancialStatus, {
				financialSummary: makeSummary({
					balanceRub: -5000,
					formattedBalance: "-5 000 ₽",
					hasDebt: false,
					debtRub: 0,
					formattedDebt: "",
				}),
				isKnownPatient: true,
				hasDebt: false,
				hasDms: false,
			}),
		);
		assert.ok(negOnlyHtml.includes("-5000 ₽"));
		assert.ok(negOnlyHtml.includes("text-[var(--bad-fg)]"));

		// Zero balance
		const zeroHtml = renderToStaticMarkup(
			React.createElement(IncomingCallerFinancialStatus, {
				financialSummary: makeSummary({ balanceRub: 0, formattedBalance: "0 ₽" }),
				isKnownPatient: true,
				hasDebt: false,
				hasDms: false,
			}),
		);
		assert.ok(zeroHtml.includes("0 ₽"));
		assert.ok(zeroHtml.includes("text-[var(--ink)]"));
		assert.equal(zeroHtml.includes("text-[var(--bad-fg)]"), false);
		assert.equal(zeroHtml.includes("text-[var(--ok-fg)]"), false);

		// Positive advance
		const advanceHtml = renderToStaticMarkup(
			React.createElement(IncomingCallerFinancialStatus, {
				financialSummary: makeSummary({ balanceRub: 12000, formattedBalance: "+12 000 ₽" }),
				isKnownPatient: false,
				hasDebt: false,
				hasDms: false,
			}),
		);
		assert.ok(advanceHtml.includes("+12 000 ₽"));
		assert.ok(advanceHtml.includes("text-[var(--ok-fg)]"));
		assert.ok(advanceHtml.includes("Не оформлен"));
		assert.equal(advanceHtml.includes("bg-sky-50"), false);
		assert.equal(advanceHtml.includes("var(--paper-subtle,"), false);
		assert.equal(advanceHtml.includes("#e2e8f0"), false);
	});

	it("2. Telephony portal menus enforce viewport clamping (390x844), Escape close, outside-click check, z-index 20..200 & >=44px mobile controls", () => {
		// Positioning on 390x844 when anchor sits near bottom-right corner
		const clampedBottom = resolveTelephonyMenuPosition({
			anchorRect: { top: 760, bottom: 804, left: 330, right: 374, width: 44 },
			panelWidthPx: 256,
			panelHeightPx: 360,
			viewportWidth: 390,
			viewportHeight: 844,
			preferredSide: "bottom",
		});
		assert.equal(clampedBottom.openUpward, true, "Menu near bottom must flip upward");
		assert.ok(clampedBottom.left >= 8 && clampedBottom.left + clampedBottom.width <= 382, "Menu must stay inside horizontal viewport");
		assert.ok(clampedBottom.top >= 8 && clampedBottom.top + 360 <= 836, "Menu must stay inside vertical viewport");

		// Positioning on narrow viewport with missing anchor falls back cleanly
		const fallbackPos = resolveTelephonyMenuPosition({
			anchorRect: null,
			panelWidthPx: 240,
			panelHeightPx: 260,
			viewportWidth: 220,
			viewportHeight: 500,
			preferredSide: "bottom",
		});
		assert.equal(fallbackPos.width, 204, "Menu width must shrink to viewport - 2*margin");
		assert.equal(fallbackPos.left, 8);
		assert.ok(fallbackPos.top >= 8);

		// Escape key handling vs unrelated key
		let closedCount = 0;
		let prevented = false;
		let stopped = false;
		const escHandled = handleTelephonyPortalKeyDown(
			{ key: "Escape", preventDefault: () => { prevented = true; }, stopPropagation: () => { stopped = true; } },
			() => { closedCount += 1; },
		);
		assert.equal(escHandled, true);
		assert.equal(closedCount, 1);
		assert.equal(prevented, true);
		assert.equal(stopped, true);

		const enterHandled = handleTelephonyPortalKeyDown(
			{ key: "Enter", preventDefault: NOOP, stopPropagation: NOOP },
			() => { closedCount += 1; },
		);
		assert.equal(enterHandled, false);
		assert.equal(closedCount, 1, "Non-Escape keys must not close menu");

		// Outside click detection
		const fakeTarget = {} as EventTarget;
		assert.equal(isOutsidePointerTarget(fakeTarget, () => true, () => false), false);
		assert.equal(isOutsidePointerTarget(fakeTarget, () => false, () => true), false);
		assert.equal(isOutsidePointerTarget(fakeTarget, () => false, () => false), true);
		assert.equal(isOutsidePointerTarget(null, () => false, () => false), false);

		// SSR markup of both portal menus verifies role="menu", z-index 20..200, 44px mobile touch targets
		const badgeHtml = renderToStaticMarkup(
			React.createElement(IncomingCallBadgeMoreMenu, {
				isKnownPatient: false,
				callAttribution: SAMPLE_ATTR,
				currentCall: SAMPLE_CALL,
				isCapturingLead: false,
				onCaptureLead: NOOP,
				onQuickBook: NOOP,
				upcomingAppointment: SAMPLE_UPCOMING,
				onSendWhatsApp: NOOP,
				onCopySms: NOOP,
				smsCopied: false,
				onCopyPhone: NOOP,
				isCallAnswered: true,
				onToggleTransferPanel: NOOP,
				onQuickCreatePatient: NOOP,
				isMuted: false,
				onToggleMute: NOOP,
				isDndActive: false,
				onToggleDnd: NOOP,
				onToggleOutcomePanel: NOOP,
				onOpenFullPatientView: NOOP,
				onClose: NOOP,
				onRecordOutcome: NOOP,
			}),
		);
		assert.ok(badgeHtml.includes('role="menu"'));
		assert.ok(badgeHtml.includes('data-testid="incoming-call-badge-more-menu"'));
		assert.ok(badgeHtml.includes("z-index:200"));
		const badgeButtons = badgeHtml.match(/<button\b[^>]*>/g) ?? [];
		assert.ok(badgeButtons.length >= 10, `Expected >=10 menu buttons in IncomingCallBadgeMoreMenu, got ${badgeButtons.length}`);
		for (const btnTag of badgeButtons) {
			assert.ok(
				btnTag.includes("max-md:h-11") && btnTag.includes("max-md:min-h-[44px]"),
				`IncomingCallBadgeMoreMenu button missing 44px mobile touch target: ${btnTag}`,
			);
		}
		assert.equal(badgeHtml.includes("bottom-full"), false, "Portal menu must not rely on brittle relative bottom-full positioning");

		const drawerHtml = renderToStaticMarkup(
			React.createElement(TelephonyDrawerMoreMenu, {
				isKnownPatient: false,
				callAttribution: SAMPLE_ATTR,
				currentCall: SAMPLE_CALL,
				isCapturingLead: false,
				onCaptureLead: NOOP,
				upcomingAppointment: SAMPLE_UPCOMING,
				onSendWhatsApp: NOOP,
				onCopySms: NOOP,
				smsCopied: false,
				isCallAnswered: true,
				onToggleTransferPanel: NOOP,
				onToggleOutcomePanel: NOOP,
				onOpenFullPatientView: NOOP,
				onClose: NOOP,
			}),
		);
		assert.ok(drawerHtml.includes('role="menu"'));
		assert.ok(drawerHtml.includes('data-testid="telephony-drawer-more-menu"'));
		assert.ok(drawerHtml.includes("z-index:150"));
		const drawerButtons = drawerHtml.match(/<button\b[^>]*>/g) ?? [];
		assert.ok(drawerButtons.length >= 7, `Expected >=7 menu buttons in TelephonyDrawerMoreMenu, got ${drawerButtons.length}`);
		for (const btnTag of drawerButtons) {
			assert.ok(
				btnTag.includes("max-md:h-11") && btnTag.includes("max-md:min-h-[44px]"),
				`TelephonyDrawerMoreMenu button missing 44px mobile touch target: ${btnTag}`,
			);
		}
		assert.equal(drawerHtml.includes("top-full"), false, "Portal menu must not rely on overflow-clipped relative top-full positioning");
	});

	it("3. ChairsideBillingItemRow delayed remove scheduler cancels before 180ms on unmount and invokes normally when kept alive", async () => {
		const removedIds: string[] = [];
		const scheduler = createDelayedRemoveScheduler((id) => removedIds.push(id), 40);
		scheduler.schedule("svc-cancel");
		assert.equal(scheduler.hasPending(), true);
		scheduler.cancel();
		assert.equal(scheduler.hasPending(), false);
		await new Promise((resolve) => setTimeout(resolve, 65));
		assert.deepEqual(removedIds, [], "Cancelled scheduler (unmount) must NEVER invoke onRemoveService");

		scheduler.schedule("svc-ok");
		assert.equal(scheduler.hasPending(), true);
		await new Promise((resolve) => setTimeout(resolve, 65));
		assert.equal(scheduler.hasPending(), false);
		assert.deepEqual(removedIds, ["svc-ok"], "Active scheduler must invoke onRemoveService once after delay");

		// Confirm row renders cleanly with remove button
		const rowHtml = renderToStaticMarkup(
			React.createElement(ChairsideBillingItemRow, {
				item: { id: "svc-393", title: "Консультация", quantity: 1, unitPriceRub: 1500 },
				index: 0,
				isWarranty100: false,
				onToggleWarranty: NOOP,
				onQuantityChange: NOOP,
				onStepPrice: NOOP,
				onPriceChange: NOOP,
				onRemoveService: NOOP,
			}),
		);
		assert.ok(rowHtml.includes('data-testid="btn-remove-service-svc-393"'));
	});

	it("4. useRosterBulkOperations uses 'Применён шаблон смен' (yo) via showToast and MobileInventoryItemCard avoids break-all", () => {
		const notifications: Array<{ type: string; message: string } | null> = [];
		const toasts: ToastPayload[] = [];
		const unsub = onClinicEvent("toast:show", (payload) => {
			toasts.push(payload);
		});
		const ops = captureHook(() =>
			useRosterBulkOperations({
				weekStartDateIso: "2026-12-28",
				setWeekStartDateIso: NOOP,
				weekEndDateIso: "2027-01-03",
				staffList: [],
				cabinets: [],
				shifts: [],
				setShifts: NOOP,
				clinicName: "Клиника",
				onClose: NOOP,
				setNotification: (n) => { notifications.push(n); },
			}),
		);
		try {
			ops.handleApplyPreset("five_day", "Пятидневка");
			assert.equal(toasts.length, 1);
			assert.ok(toasts[0]?.text.includes("Применён шаблон смен: Пятидневка"));
			assert.equal(toasts[0]?.text.includes("Применен шаблон смен"), false);
			assert.deepEqual(notifications, [null]);
		} finally {
			unsub();
		}

		const item: InventoryItem = {
			id: "inv-393",
			name: "Материал для пломбы универсальный",
			category: "filling",
			stockQuantity: 10,
			criticalThreshold: 2,
			unit: "шпр.",
			lotNumber: "LOT-2026-LONG-393",
			expirationDate: "2027-06-01",
		};
		const invHtml = renderToStaticMarkup(
			React.createElement(MobileInventoryItemCard, {
				item,
				isDeducting: false,
				onClick: NOOP,
				onQuickDeduct: NOOP,
			}),
		);
		assert.ok(invHtml.includes("break-words"));
		assert.equal(invHtml.includes("break-all"), false);
	});

	it("5. AST hygiene: 0 'as unknown as', 0 raw sky-*/fallback var(), and 12-theme WCAG AA >= 4.5:1", () => {
		const violations: string[] = [];
		for (const { relPath, source } of SOURCE_RECORDS) {
			if (/\bas\s+unknown\s+as\b/.test(source)) {
				violations.push(`${relPath}: forbidden 'as unknown as'`);
			}
			violations.push(...scanStringLiterals(relPath, source, /\b(?:dark:)?(?:bg|text|border)-sky-\d+/));
			violations.push(...scanStringLiterals(relPath, source, /var\(\s*--[\w-]+\s*,/));
		}
		assert.deepEqual(violations, [], `AST violations:\n${violations.join("\n")}`);

		// Verify 12-theme contrast on all tokens used by IncomingCallerFinancialStatus
		const pairs: ReadonlyArray<readonly [string, string, string]> = [
			["--info-fg", "--info-bg", "--paper-soft"],
			["--info-fg", "--info-bg", "--paper-strong"],
			["--muted", "--paper-soft", "--bg"],
			["--muted", "--paper-strong", "--bg"],
			["--ink", "--paper-strong", "--bg"],
			["--bad-fg", "--paper-strong", "--bg"],
			["--ok-fg", "--paper-strong", "--bg"],
			["--ok-fg", "--ok-bg", "--paper-strong"],
			["--warn-fg", "--warn-bg", "--paper-strong"],
			["--primary-text", "--paper-soft", "--bg"],
			["--primary-text", "--teal-soft", "--paper-strong"],
		];
		const failures: string[] = [];
		for (const theme of ALL_12_THEME_SCOPES) {
			for (const [fgTok, bgTok, backTok] of pairs) {
				const backEntry = resolveToken(PARSED_TOKENS, backTok, theme);
				const bgEntry = resolveToken(PARSED_TOKENS, bgTok, theme);
				const fgEntry = resolveToken(PARSED_TOKENS, fgTok, theme);
				assert.ok(backEntry && bgEntry && fgEntry, `Missing token in ${theme ?? ":root"}`);
				const back = parseColor(backEntry.value);
				const rawBg = parseColor(bgEntry.value);
				const bg = rawBg[3] < 1 ? alphaOver(rawBg, back) : rawBg;
				const rawFg = parseColor(fgEntry.value);
				const fg = rawFg[3] < 1 ? alphaOver(rawFg, bg) : rawFg;
				const ratio = contrastRatio(fg, bg);
				if (ratio < 4.5) {
					failures.push(`${theme ?? ":root"} ${fgTok} on ${bgTok}: ${ratio.toFixed(2)}:1`);
				}
			}
		}
		assert.deepEqual(failures, [], `WCAG AA failures:\n${failures.join("\n")}`);
	});
});
