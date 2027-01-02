/**
 * batch585ShiftSummaryAndMobileCloseTargets6G.test.tsx
 *
 * 6G behavioral & PostCSS AST verification for Batch585:
 * 1. dispatchDoctorShiftSummary (useDoctorShiftCloseModalLogic):
 *    - Never fakes success unless res.ok && delivered === true.
 *    - Handles 200 delivered:false (configured:false warning vs configured:true error),
 *      200 envelope-wrapped { data: { delivered: true } }, 200 malformed/empty body,
 *      501 ChannelNotImplemented (journal/email), 500 error, and network throw.
 *    - Strips spoofable/unused revenue/payout/completedCount fields and empty doctorFullName.
 * 2. shiftCashTransactions.css & inventoryDrawerModal.css:
 *    - Mobile close buttons & chips >= 44px touch targets.
 *    - Scoped keyframes (mobileShiftFadeIn/mobileShiftSlideUp; zero global fadeIn/slideUp).
 *    - Local .low-spec-mode / html.low-spec-mode / html[data-perf="low"] & prefers-reduced-motion overrides.
 * 3. PatientSentimentBadge & FamilyMemberAddSection:
 *    - Compact 28px on desktop (md:) and 44x44px on mobile (max-md:) close buttons.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { dispatchDoctorShiftSummary } from "../components/shift/doctorShiftClose/useDoctorShiftCloseModalLogic";
import { DentePopover } from "../components/ui";
import { PatientSentimentBadge } from "../components/patients/PatientSentimentBadge";
import { FamilyMemberAddSection } from "../components/patients/family/familyWalletModal/FamilyMemberAddSection";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHIFT_CSS = readFileSync(path.join(WEB_SRC, "styles/shiftStyles/shiftCashTransactions.css"), "utf8");
const INVENTORY_CSS = readFileSync(path.join(WEB_SRC, "styles/inventoryStyles/inventoryDrawerModal.css"), "utf8");

function getDeclMap(ast: postcss.Root, selectorSubstring: string): Map<string, string> {
	const map = new Map<string, string>();
	ast.walkRules((rule) => {
		if (rule.selector.includes(selectorSubstring)) {
			rule.walkDecls((decl) => {
				map.set(decl.prop, decl.value.trim());
			});
		}
	});
	return map;
}

function getKeyframeNames(ast: postcss.Root): string[] {
	const names: string[] = [];
	ast.walkAtRules("keyframes", (atRule) => {
		names.push(atRule.params.trim());
	});
	return names;
}

function renderWithInitialHookState(element: React.ReactElement, targetType: unknown, firstBoolState: boolean): string {
	const key = "__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE";
	const internals = Reflect.get(React, key) as { H: Record<string, unknown> | null };
	const prevH = internals.H;
	const noop = () => undefined;

	const expand = (node: unknown): unknown => {
		if (Array.isArray(node)) return node.map((child) => expand(child));
		if (!React.isValidElement(node)) return node;
		const el = node as React.ReactElement<Record<string, unknown>>;
		const rawType = el.type as { $$typeof?: symbol; type?: unknown } | ((p: Record<string, unknown>) => unknown);
		const unwrapped =
			typeof rawType === "object" && rawType !== null && "type" in rawType && typeof rawType.type === "function"
				? (rawType.type as (p: Record<string, unknown>) => unknown)
				: typeof rawType === "function"
					? rawType
					: null;
		if (unwrapped !== null) {
			let stateIdx = 0;
			internals.H = {
				useState: <T,>(init: T | (() => T)) => {
					const isTargetFirstState = stateIdx === 0 && (el.type === targetType || unwrapped === targetType);
					stateIdx += 1;
					const resolved = typeof init === "function" ? (init as () => T)() : init;
					const val = isTargetFirstState && typeof resolved === "boolean" ? firstBoolState : resolved;
					return [val, noop];
				},
				useRef: <T,>(init: T) => ({ current: init }),
				useMemo: <T,>(fn: () => T) => fn(),
				useCallback: <T,>(fn: T) => fn,
				useEffect: noop,
				useLayoutEffect: noop,
				useDebugValue: noop,
				useId: () => "b585-id",
				useContext: <T,>(ctx: React.Context<T>) => Reflect.get(ctx, "_currentValue") as T,
				useSyncExternalStore: <T,>(_sub: () => () => void, getSnap: () => T) => getSnap(),
			};
			const rendered = unwrapped(el.props);
			return expand(rendered);
		}
		if (el.props.children === undefined) return el;
		const resolvedChildren =
			typeof el.props.children === "function"
				? (el.props.children as (close: () => void) => unknown)(noop)
				: el.props.children;
		return { ...el, props: { ...el.props, children: expand(resolvedChildren) } };
	};

	try {
		return renderToStaticMarkup(expand(element) as React.ReactElement);
	} finally {
		internals.H = prevH;
	}
}

describe("Batch585 — Shift summary honesty, Apple HIG 44px & low-spec CSS (6G)", () => {
	it("1. dispatchDoctorShiftSummary verifies res.ok && delivered===true and strips spoofable fields", async () => {
		let capturedBody: Record<string, unknown> | null = null;
		const captureFetch = (status: number, body: unknown): typeof fetch =>
			async (_input, init) => {
				capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
				return new Response(JSON.stringify(body), {
					status,
					headers: { "Content-Type": "application/json" },
				});
			};

		const okRes = await dispatchDoctorShiftSummary({
			doctorFullName: "",
			doctorSpecialtyRu: "  ",
			shiftDateLabel: "02 января 2027",
			channel: "telegram",
			fetchImpl: captureFetch(200, {
				success: true,
				delivered: true,
				configured: true,
				message: "Сводка смены передана руководству в Telegram-канал клиники.",
			}),
		});
		assert.equal(okRes.ok, true);
		assert.equal(okRes.delivered, true);
		assert.equal(okRes.configured, true);
		assert.equal(okRes.toastLevel, "success");
		assert.ok(okRes.message.includes("Telegram-канал"));
		assert.ok(capturedBody !== null);
		assert.equal("totalRevenueRub" in capturedBody, false, "Must not send spoofable totalRevenueRub");
		assert.equal("calculatedPayoutRub" in capturedBody, false, "Must not send spoofable calculatedPayoutRub");
		assert.equal("completedCount" in capturedBody, false, "Must not send spoofable completedCount");
		assert.equal("doctorFullName" in capturedBody, false, "Must omit empty doctorFullName so Zod min(1) passes");
		assert.equal("doctorSpecialtyRu" in capturedBody, false, "Must omit whitespace-only doctorSpecialtyRu");

		const envelopedOk = await dispatchDoctorShiftSummary({
			doctorFullName: "Орлов А.В.",
			channel: "telegram",
			fetchImpl: captureFetch(200, {
				success: true,
				data: { delivered: true, configured: true, message: "Отправлено" },
			}),
		});
		assert.equal(envelopedOk.ok, true);
		assert.equal(envelopedOk.toastLevel, "success");
		assert.equal((capturedBody as Record<string, unknown> | null)?.doctorFullName, "Орлов А.В.");

		const unconfiguredRes = await dispatchDoctorShiftSummary({
			channel: "telegram",
			fetchImpl: captureFetch(200, {
				success: false,
				delivered: false,
				configured: false,
				message: "Telegram-канал клиники не настроен: подключите бота и укажите чат руководства в настройках.",
			}),
		});
		assert.equal(unconfiguredRes.ok, false);
		assert.equal(unconfiguredRes.delivered, false);
		assert.equal(unconfiguredRes.configured, false);
		assert.equal(unconfiguredRes.toastLevel, "warning");
		assert.ok(unconfiguredRes.message.includes("не настроен"));

		const gatewayFailRes = await dispatchDoctorShiftSummary({
			channel: "telegram",
			fetchImpl: captureFetch(200, {
				success: false,
				delivered: false,
				configured: true,
				message: "Не удалось доставить сводку в Telegram: таймаут.",
			}),
		});
		assert.equal(gatewayFailRes.ok, false);
		assert.equal(gatewayFailRes.delivered, false);
		assert.equal(gatewayFailRes.configured, true);
		assert.equal(gatewayFailRes.toastLevel, "error");
		assert.ok(gatewayFailRes.message.includes("Не удалось доставить"));

		const malformed200Res = await dispatchDoctorShiftSummary({
			channel: "telegram",
			fetchImpl: captureFetch(200, { success: true }),
		});
		assert.equal(malformed200Res.ok, false);
		assert.equal(malformed200Res.delivered, false);
		assert.equal(malformed200Res.toastLevel, "error");

		const journal501Res = await dispatchDoctorShiftSummary({
			channel: "journal",
			fetchImpl: captureFetch(501, {
				success: false,
				delivered: false,
				configured: false,
				error: "ChannelNotImplemented",
				message: "Сохранение текстовой сводки смены в серверный журнал пока не подключено.",
			}),
		});
		assert.equal(journal501Res.ok, false);
		assert.equal(journal501Res.delivered, false);
		assert.equal(journal501Res.toastLevel, "warning");
		assert.ok(journal501Res.message.includes("серверный журнал"));

		const email501Res = await dispatchDoctorShiftSummary({
			channel: "email",
			fetchImpl: captureFetch(501, {
				success: false,
				delivered: false,
				configured: false,
				error: "ChannelNotImplemented",
			}),
		});
		assert.equal(email501Res.ok, false);
		assert.equal(email501Res.toastLevel, "warning");
		assert.ok(email501Res.message.includes("электронной почте"));

		const err500Res = await dispatchDoctorShiftSummary({
			channel: "telegram",
			fetchImpl: captureFetch(500, { message: "SQLSTATE 22007 ECONNREFUSED" }),
		});
		assert.equal(err500Res.ok, false);
		assert.equal(err500Res.toastLevel, "error");
		assert.equal(err500Res.message.includes("SQLSTATE"), false, "Raw tech leaks must be sanitized");

		const throwRes = await dispatchDoctorShiftSummary({
			channel: "telegram",
			fetchImpl: async () => {
				throw new Error("Network unreachable");
			},
		});
		assert.equal(throwRes.ok, false);
		assert.equal(throwRes.delivered, false);
		assert.equal(throwRes.toastLevel, "error");
		assert.ok(throwRes.message.includes("нет связи с сервером"));
	});

	it("2. shiftCashTransactions.css and inventoryDrawerModal.css enforce 44px targets, scoped keyframes, low-spec & reduced-motion", () => {
		const shiftAst = postcss.parse(SHIFT_CSS);
		const shiftClose = getDeclMap(shiftAst, ".mobile-shift-sheet-close-btn");
		assert.equal(shiftClose.get("width"), "44px");
		assert.equal(shiftClose.get("height"), "44px");
		assert.equal(shiftClose.get("min-width"), "44px");
		assert.equal(shiftClose.get("min-height"), "44px");
		assert.equal(shiftClose.get("padding"), "0");

		const shiftChip = getDeclMap(shiftAst, ".mobile-shift-chip");
		assert.equal(shiftChip.get("min-height"), "44px");

		const shiftKeyframes = getKeyframeNames(shiftAst);
		assert.deepEqual(shiftKeyframes.sort(), ["mobileShiftFadeIn", "mobileShiftSlideUp"]);

		const shiftLowSpecBackdrop = getDeclMap(shiftAst, ".low-spec-mode .mobile-shift-sheet-backdrop");
		assert.equal(shiftLowSpecBackdrop.get("backdrop-filter"), "none");
		assert.equal(shiftLowSpecBackdrop.get("animation"), "none");
		assert.equal(shiftLowSpecBackdrop.get("opacity"), "1");

		let shiftHasReducedMotion = false;
		shiftAst.walkAtRules("media", (rule) => {
			if (rule.params.includes("prefers-reduced-motion: reduce")) shiftHasReducedMotion = true;
		});
		assert.equal(shiftHasReducedMotion, true);

		const invAst = postcss.parse(INVENTORY_CSS);
		const invClose = getDeclMap(invAst, ".mobile-inventory-drawer-close");
		assert.equal(invClose.get("width"), "44px");
		assert.equal(invClose.get("height"), "44px");
		assert.equal(invClose.get("min-width"), "44px");
		assert.equal(invClose.get("min-height"), "44px");
		assert.equal(invClose.get("padding"), "0");

		const invLowSpecBackdrop = getDeclMap(invAst, ".low-spec-mode .mobile-inventory-drawer-backdrop");
		assert.equal(invLowSpecBackdrop.get("backdrop-filter"), "none");
		assert.equal(invLowSpecBackdrop.get("animation"), "none");
		assert.equal(invLowSpecBackdrop.get("opacity"), "1");

		let invHasReducedMotion = false;
		invAst.walkAtRules("media", (rule) => {
			if (rule.params.includes("prefers-reduced-motion: reduce")) invHasReducedMotion = true;
		});
		assert.equal(invHasReducedMotion, true);
	});

	it("3. PatientSentimentBadge and FamilyMemberAddSection close buttons stay 28px on desktop and >=44px on mobile", () => {
		const sentimentHtml = renderWithInitialHookState(
			React.createElement(PatientSentimentBadge, { patientId: "pat-585" }),
			PatientSentimentBadge,
			true,
		);
		assert.equal(sentimentHtml.includes("data-testid=\"patient-sentiment-popover\""), false, "SSR without layout position keeps portal closed");
		const sentimentPopoverHtml = renderWithInitialHookState(
			React.createElement(PatientSentimentBadge, { patientId: "pat-585" }),
			PatientSentimentBadge,
			true,
		);
		assert.ok(sentimentPopoverHtml.includes("patient-sentiment-badge-root"));
		let capturedPopoverContent: React.ReactNode = null;
		const extractPopover = (node: unknown): void => {
			if (Array.isArray(node)) { node.forEach(extractPopover); return; }
			if (!React.isValidElement(node)) return;
			const el = node as React.ReactElement<Record<string, unknown>>;
			if (el.type === DentePopover && typeof el.props.children === "function") {
				capturedPopoverContent = (el.props.children as (close: () => void) => React.ReactNode)(() => undefined);
				return;
			}
			const rawType = el.type as { type?: unknown } | ((p: Record<string, unknown>) => unknown);
			const fn = typeof rawType === "function" ? rawType : null;
			if (fn === PatientSentimentBadge) {
				const key = "__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE";
				const internals = Reflect.get(React, key) as { H: Record<string, unknown> | null };
				const prevH = internals.H;
				try {
					internals.H = {
						useState: () => [true, () => undefined],
						useMemo: <T,>(f: () => T) => f(),
						useRef: <T,>(i: T) => ({ current: i }),
						useCallback: <T,>(f: T) => f,
						useEffect: () => undefined,
						useLayoutEffect: () => undefined,
						useDebugValue: () => undefined,
						useId: () => "b585-p",
						useContext: <T,>(c: React.Context<T>) => Reflect.get(c, "_currentValue") as T,
						useSyncExternalStore: <T,>(_s: () => () => void, g: () => T) => g(),
					};
					extractPopover(fn(el.props));
				} finally {
					internals.H = prevH;
				}
				return;
			}
			extractPopover(el.props.children);
		};
		extractPopover(React.createElement(PatientSentimentBadge, { patientId: "pat-585" }));
		assert.ok(capturedPopoverContent !== null, "DentePopover render-prop must be invoked");
		const sentimentPanelHtml = renderToStaticMarkup(capturedPopoverContent as React.ReactElement);
		assert.ok(sentimentPanelHtml.includes('aria-label="Закрыть"'));
		assert.ok(sentimentPanelHtml.includes("gap-2"));
		assert.ok(sentimentPanelHtml.includes("min-w-0"));
		assert.ok(sentimentPanelHtml.includes("w-7 h-7"));
		assert.ok(sentimentPanelHtml.includes("max-md:min-h-[44px]"));
		assert.ok(sentimentPanelHtml.includes("max-md:min-w-[44px]"));
		assert.ok(sentimentPanelHtml.includes("max-md:h-11"));
		assert.ok(sentimentPanelHtml.includes("max-md:w-11"));
		assert.equal(sentimentPanelHtml.includes("min-h-0"), false);

		const familyHtml = renderWithInitialHookState(
			React.createElement(FamilyMemberAddSection, {
				familyGroupId: "fam-585",
				currentPatientId: "pat-585",
				existingMemberIds: [],
			}),
			FamilyMemberAddSection,
			true,
		);
		assert.ok(familyHtml.includes('aria-label="Отменить добавление родственника"'));
		assert.ok(familyHtml.includes("gap-2"));
		assert.ok(familyHtml.includes("min-w-0"));
		assert.ok(familyHtml.includes("w-7 h-7"));
		assert.ok(familyHtml.includes("max-md:min-h-[44px]"));
		assert.ok(familyHtml.includes("max-md:min-w-[44px]"));
		assert.ok(familyHtml.includes("max-md:h-11"));
		assert.ok(familyHtml.includes("max-md:w-11"));
		assert.equal(familyHtml.includes("min-h-0"), false);
	});
});
