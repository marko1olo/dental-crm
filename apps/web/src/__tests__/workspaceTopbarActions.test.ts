import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import postcss from "postcss";
import { formatKopecksToRub } from "@dental/shared";
import { WorkspaceTopbar } from "../workspaceShellModules/WorkspaceTopBar";
import {
	WorkspaceTopBarActions,
	WorkspaceTopBarProfileMenu,
	resolveDoctorTodayEarningsBadge,
} from "../workspaceShellModules/topBarModules/WorkspaceTopBarActions";
import { fetchDoctorTodayEarnings } from "../hooks/useDoctorTodayEarnings";
import { useIsMobile } from "../hooks/useIsMobile";
import { WorkspaceTopBarStatusAndSearch } from "../workspaceShellModules/topBarModules/WorkspaceTopBarStatusAndSearch";
import { formatDisplayClinicName } from "../workspaceShellModules/topBarModules/workspaceTopBarTypes";
import { workspaceTopbarLabels } from "../workspaceUiLabels";

const headerCssPath = fileURLToPath(
	new URL("../styles/modules/header.css", import.meta.url),
);
const redesignCssPath = fileURLToPath(
	new URL("../styles/dente-redesign.css", import.meta.url),
);
const mobileTabBarCssPath = fileURLToPath(
	new URL("../components/layout/MobileTabBar.css", import.meta.url),
);
const tabletChairsideCssPath = fileURLToPath(
	new URL("../styles/layers/07-tablet-chairside.css", import.meta.url),
);
const responsiveNavCssPath = fileURLToPath(
	new URL("../styles/modules/dente/responsive-nav.css", import.meta.url),
);
const layoutShellCssPath = fileURLToPath(
	new URL("../styles/modules/dente/layout-shell.css", import.meta.url),
);
const topbarCssPath = fileURLToPath(
	new URL("../styles/modules/dente/topbar.css", import.meta.url),
);
const overflowGridShieldsCssPath = fileURLToPath(
	new URL("../styles/overflowStyles/overflowMobileGridShields.css", import.meta.url),
);

function renderTopActions(
	overrides: Partial<React.ComponentProps<typeof WorkspaceTopBarActions>> = {},
): string {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
	});
	return renderToStaticMarkup(
		React.createElement(
			QueryClientProvider,
			{ client },
			React.createElement(WorkspaceTopBarActions, {
				effectiveView: "shift",
				onGoToSchedule: () => {},
				onGoToDictation: () => {},
				showDoctorVisitShortcut: true,
				selectedWorkspaceRole: "doctor",
				onOpenDoctorShiftCockpit: () => {},
				showAdministrationTopActions: true,
				onReopenOnboarding: () => {},
				onOpenLanQr: () => {},
				onLockSession: () => {},
				...overrides,
			}),
		),
	);
}

function readCompactTopButtonMediaRule(): {
	maxWidthPx: number;
	displayValue: string;
	important: boolean;
} | null {
	const css = readFileSync(redesignCssPath, "utf8");
	const root = postcss.parse(css);
	let found: { maxWidthPx: number; displayValue: string; important: boolean } | null = null;
	root.walkAtRules("media", (atRule) => {
		const widthMatch = /\(max-width:\s*(\d+)px\)/.exec(atRule.params);
		if (!widthMatch) return;
		const maxWidthPx = Number(widthMatch[1]);
		if (maxWidthPx > 1140) return;
		atRule.walkRules((rule) => {
			if (!rule.selector.includes(".compact-top-button")) return;
			rule.walkDecls("display", (decl) => {
				found = {
					maxWidthPx,
					displayValue: decl.value,
					important: decl.important,
				};
			});
		});
	});
	return found;
}

test("в строке действий шапки все кнопки используют канонические DenteButton с подписями и без icon-button", () => {
	const html = renderTopActions();
	assert.equal(html.includes('class="top-actions'), true);
	assert.equal(html.includes("topbar-booking-action-btn"), true);
	assert.equal(html.includes("topbar-ai-agent-btn"), true);
	assert.equal(html.includes("topbar-emergency-rescue-btn"), true);
	assert.equal(html.includes("topbar-profile-btn"), true);
	assert.equal(html.includes(workspaceTopbarLabels.book.label), true);
	assert.equal(html.includes(workspaceTopbarLabels.copilot.label), true);
	assert.equal(html.includes(workspaceTopbarLabels.emergency.label), true);
	assert.equal(html.includes(workspaceTopbarLabels.profile.label), true);
	assert.equal(html.includes("topbar-doctor-today-earnings-btn"), false, "Earnings pill must stay hidden when summary is null (demo/loading/403/error)");
	assert.equal(html.includes("0,00"), false, "Must never mask null summary as fake 0,00 ₽");
	assert.equal(html.includes("icon-button"), false, "legacy icon-button must not appear in topbar");
	assert.equal(html.includes("top-dictation-button"), false);
	assert.equal(html.includes("top-lock-button"), false);
});

test("«Запись» стоит раньше второстепенных кнопок (.compact-top-button), а на 1024px Ассистент/SOS/Профиль остаются доступными", () => {
	const html = renderTopActions();
	const bookingIdx = html.indexOf('id="topbar-booking-action-btn"');
	const doctorVisitIdx = html.indexOf('id="topbar-doctor-visit-btn"');
	assert.equal(bookingIdx >= 0, true);
	assert.equal(doctorVisitIdx > bookingIdx, true, "booking action must precede compact-top-button shortcuts");
	assert.equal(html.includes('id="topbar-doctor-today-earnings-btn"'), false, "earnings pill must not render when summary is null");

	const aiBtnChunk = html.slice(html.indexOf('id="topbar-ai-agent-btn"') - 220, html.indexOf('id="topbar-ai-agent-btn"') + 80);
	const sosBtnChunk = html.slice(html.indexOf('id="topbar-emergency-rescue-btn"') - 220, html.indexOf('id="topbar-emergency-rescue-btn"') + 80);
	const profileBtnChunk = html.slice(html.indexOf('id="topbar-profile-btn"') - 220, html.indexOf('id="topbar-profile-btn"') + 80);
	assert.equal(aiBtnChunk.includes("compact-top-button"), false, "Ассистент must stay visible at 1024px");
	assert.equal(sosBtnChunk.includes("compact-top-button"), false, "SOS must stay visible at 1024px");
	assert.equal(profileBtnChunk.includes("compact-top-button"), false, "Профиль must stay visible at 1024px");
});

test("кнопка «Запись» в топбаре всегда Secondary/Soft-Accent (h-9 / 36px, 0 Primary CTA в шапке) и скрыта на schedule", () => {
	const shiftHtml = renderTopActions({ effectiveView: "shift" });
	assert.equal(
		(shiftHtml.match(/bg-\[var\(--primary\)\]/g) ?? []).length,
		0,
		"TopBar must never emit a competing Primary CTA on shift",
	);
	const bookingMatch = shiftHtml.match(/<button\b[^>]*id="topbar-booking-action-btn"[^>]*>/);
	assert.notEqual(bookingMatch, null, "Booking button tag must exist");
	const bookingTag = bookingMatch?.[0] ?? "";
	assert.equal(bookingTag.includes("h-9"), true, "Booking button must be 36px (h-9) on desktop");
	assert.equal(bookingTag.includes("max-md:min-h-[44px]"), true, "Booking button must be >=44px on mobile");
	assert.equal(bookingTag.includes("bg-[var(--teal-surface)]"), true, "Booking button uses calm Soft-Accent surface");
	assert.equal(bookingTag.includes("text-[var(--accent-text)]"), true, "Booking button uses high-contrast accent text");

	const patientsHtml = renderTopActions({ effectiveView: "patients" });
	assert.equal((patientsHtml.match(/bg-\[var\(--primary\)\]/g) ?? []).length, 0);

	const scheduleHtml = renderTopActions({ effectiveView: "schedule" });
	assert.equal(scheduleHtml.includes('data-hidden="true"'), true);
});

test("ролевая чистота: докторские кнопки не утекают не-врачу", () => {
	const registrarHtml = renderTopActions({
		selectedWorkspaceRole: "registrar",
		showDoctorVisitShortcut: false,
	});
	assert.equal(registrarHtml.includes("topbar-doctor-today-earnings-btn"), false);
	assert.equal(registrarHtml.includes("topbar-doctor-visit-btn"), false);
});

test("необязательные кнопки (.compact-top-button) скрыты до 1140px и не возвращается плавающая фурнитура", () => {
	const mediaRule = readCompactTopButtonMediaRule();
	assert.notEqual(mediaRule, null);
	assert.equal(mediaRule?.maxWidthPx, 1140);
	assert.equal(mediaRule?.displayValue, "none");
	assert.equal(mediaRule?.important, true);
	assert.equal(formatDisplayClinicName(null), "Стоматология");
	assert.equal(formatDisplayClinicName("Стоматология Smile 7701234567"), "Smile");
});

test("WorkspaceTopbar скрывает глобальную шапку на мобильном в полноэкранном режиме visit (004 Chairside), но сохраняет на остальных экранах", () => {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
	});
	const baseProps = {
		clinicName: "Стоматология Денте",
		todayIso: "2026-12-21",
		selectedWorkspaceRole: "doctor" as const,
		roleFocusOrder: ["doctor" as const],
		staffRoleLabels: {
			owner: "Владелец",
			admin: "Администратор",
			head_doctor: "Главный врач",
			manager: "Управляющий",
			accountant: "Бухгалтер",
			senior_admin: "Старший администратор",
			administrator: "Администратор",
			registrar: "Регистратор",
			doctor: "Врач",
			senior_nurse: "Старшая медсестра",
			assistant: "Ассистент",
			curator: "Куратор",
			call_center_operator: "Оператор",
			marketer: "Маркетолог",
			dental_technician: "Зубной техник",
		},
		showAdministrationTopActions: false,
		showDoctorVisitShortcut: true,
		onGoToDictation: () => {},
		onGoToSchedule: () => {},
		onGoToVisit: () => {},
		onReopenOnboarding: () => {},
		onRoleChange: () => {},
	};

	const visitHtml = renderToStaticMarkup(
		React.createElement(
			QueryClientProvider,
			{ client },
			React.createElement(WorkspaceTopbar, { ...baseProps, currentView: "visit" }),
		),
	);
	assert.equal(visitHtml.includes('data-mobile-hidden="true"'), true, "Visit Chairside must hide global topbar on mobile");
	assert.equal(visitHtml.includes("hidden md:flex"), true, "Visit Chairside topbar must use hidden md:flex");

	const shiftHtml = renderToStaticMarkup(
		React.createElement(
			QueryClientProvider,
			{ client },
			React.createElement(WorkspaceTopbar, { ...baseProps, currentView: "shift" }),
		),
	);
	assert.equal(shiftHtml.includes('data-mobile-hidden="true"'), false, "Shift view must keep mobile topbar visible");
	assert.equal(shiftHtml.includes("hidden md:flex"), false, "Shift view must not hide mobile topbar");
});

test("resolveDoctorTodayEarningsBadge различает 3 состояния: null/403 (0px), ошибка API (прочерк+повтор) и реальный ответ сервера (включая 0 ₽ с заданной ставкой)", () => {
	const fmt = (kopecks: number) => formatKopecksToRub(kopecks);
	assert.equal(
		resolveDoctorTodayEarningsBadge({ role: "doctor", summary: null, commissionRateConfigured: null, formatMoney: fmt }),
		null,
	);
	assert.deepEqual(
		resolveDoctorTodayEarningsBadge({ role: "doctor", summary: null, commissionRateConfigured: null, error: "http_500", formatMoney: fmt }),
		{ kind: "error", label: "—" },
	);
	assert.deepEqual(
		resolveDoctorTodayEarningsBadge({
			role: "doctor",
			summary: { earnedTodayKopecks: 150000, grossTodayKopecks: 500000, commissionPercent: 30, completedVisitsCount: 2, plannedEarningsKopecks: 0 },
			commissionRateConfigured: true,
			formatMoney: fmt,
		}),
		{ kind: "amount", label: `+${fmt(150000)}` },
	);
	assert.equal(
		resolveDoctorTodayEarningsBadge({
			role: "doctor",
			summary: { earnedTodayKopecks: 0, grossTodayKopecks: 0, commissionPercent: 0, completedVisitsCount: 0, plannedEarningsKopecks: 0 },
			commissionRateConfigured: false,
			formatMoney: fmt,
		}),
		null,
	);
	assert.equal(
		resolveDoctorTodayEarningsBadge({
			role: "doctor",
			summary: { earnedTodayKopecks: 0, grossTodayKopecks: 500000, commissionPercent: 0, completedVisitsCount: 2, plannedEarningsKopecks: 0 },
			commissionRateConfigured: false,
			formatMoney: fmt,
		}),
		null,
	);
	assert.deepEqual(
		resolveDoctorTodayEarningsBadge({
			role: "doctor",
			summary: { earnedTodayKopecks: 0, grossTodayKopecks: 0, commissionPercent: 30, completedVisitsCount: 0, plannedEarningsKopecks: 0 },
			commissionRateConfigured: true,
			formatMoney: fmt,
		}),
		{ kind: "amount", label: fmt(0) },
	);
	assert.equal(
		resolveDoctorTodayEarningsBadge({
			role: "doctor",
			summary: { earnedTodayKopecks: 0, grossTodayKopecks: 0, commissionPercent: 0, completedVisitsCount: 0, plannedEarningsKopecks: 0 },
			commissionRateConfigured: null,
			formatMoney: fmt,
		}),
		null,
	);
	assert.equal(
		resolveDoctorTodayEarningsBadge({
			role: "registrar",
			summary: { earnedTodayKopecks: 150000, grossTodayKopecks: 500000, commissionPercent: 30, completedVisitsCount: 2, plannedEarningsKopecks: 0 },
			commissionRateConfigured: true,
			error: "http_500",
			formatMoney: fmt,
		}),
		null,
	);
});

test("fetchDoctorTodayEarnings различает 403/401 (тихое скрытие), 500/битый JSON (ошибка для повтора) и валидный ответ", async () => {
	const okRes = await fetchDoctorTodayEarnings({
		fetchImpl: async () =>
			new Response(
				JSON.stringify({
					success: true,
					data: { earnedTodayKopecks: 150000, grossTodayKopecks: 500000, commissionPercent: 30, completedVisitsCount: 2, plannedEarningsKopecks: 50000 },
					commissionRateConfigured: true,
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			),
	});
	assert.equal(okRes.summary?.earnedTodayKopecks, 150000);
	assert.equal(okRes.commissionRateConfigured, true);
	assert.equal(okRes.error, null);

	for (const status of [401, 403]) {
		const deniedRes = await fetchDoctorTodayEarnings({
			fetchImpl: async () => new Response(JSON.stringify({ error: "Denied" }), { status }),
		});
		assert.equal(deniedRes.summary, null);
		assert.equal(deniedRes.commissionRateConfigured, null);
		assert.equal(deniedRes.error, null);
	}

	const serverErrRes = await fetchDoctorTodayEarnings({
		fetchImpl: async () => new Response(JSON.stringify({ error: "Boom" }), { status: 500 }),
	});
	assert.equal(serverErrRes.summary, null);
	assert.equal(serverErrRes.commissionRateConfigured, null);
	assert.equal(serverErrRes.error, "http_500");

	const malformedRes = await fetchDoctorTodayEarnings({
		fetchImpl: async () => new Response(JSON.stringify({ data: { bad: true } }), { status: 200 }),
	});
	assert.equal(malformedRes.summary, null);
	assert.equal(malformedRes.commissionRateConfigured, null);
	assert.equal(malformedRes.error, "invalid_payload");
});

test("WorkspaceTopBarStatusAndSearch рендерит один текстовый узел в h1 (без склейки мобильного и десктопного span)", () => {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
	});
	const html = renderToStaticMarkup(
		React.createElement(
			QueryClientProvider,
			{ client },
			React.createElement(WorkspaceTopBarStatusAndSearch, {
				clinicName: "Автономный кабинет врача DENTE",
				formattedDate: "воскресенье, 27 декабря 2026 г.",
				selectedWorkspaceRole: "owner",
				staffRoleLabels: {
					owner: "Владелец",
					admin: "Администратор",
					head_doctor: "Главный врач",
					manager: "Управляющий",
					accountant: "Бухгалтер",
					senior_admin: "Старший администратор",
					administrator: "Администратор",
					registrar: "Регистратор",
					doctor: "Врач",
					senior_nurse: "Старшая медсестра",
					assistant: "Ассистент",
					curator: "Куратор",
					call_center_operator: "Оператор",
					marketer: "Маркетолог",
					dental_technician: "Зубной техник",
				},
				availableRoles: ["owner"],
				onRoleChange: () => {},
			}),
		),
	);
	const h1Match = /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html);
	assert.notEqual(h1Match, null, "TopBar clinic h1 must exist");
	const h1Text = (h1Match?.[1] ?? "").replace(/<[^>]+>/g, "");
	assert.equal(h1Text, "Автономный кабинет врача DENTE", "h1 must contain a single non-concatenated clinic name");
	assert.equal(h1Text.includes("Кабинет DENTE"), false, "mobile short label must not be concatenated inside desktop h1");

	const bareCabinetHtml = renderToStaticMarkup(
		React.createElement(
			QueryClientProvider,
			{ client },
			React.createElement(WorkspaceTopBarStatusAndSearch, {
				clinicName: "Автономный кабинет врача",
				formattedDate: "воскресенье, 27 декабря 2026 г.",
				selectedWorkspaceRole: "owner",
				staffRoleLabels: {
					owner: "Владелец",
					admin: "Администратор",
					head_doctor: "Главный врач",
					manager: "Управляющий",
					accountant: "Бухгалтер",
					senior_admin: "Старший администратор",
					administrator: "Администратор",
					registrar: "Регистратор",
					doctor: "Врач",
					senior_nurse: "Старшая медсестра",
					assistant: "Ассистент",
					curator: "Куратор",
					call_center_operator: "Оператор",
					marketer: "Маркетолог",
					dental_technician: "Зубной техник",
				},
				availableRoles: ["owner"],
				onRoleChange: () => {},
			}),
		),
	);
	const bareH1Text = (/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(bareCabinetHtml)?.[1] ?? "").replace(/<[^>]+>/g, "");
	assert.equal(bareH1Text, "Автономный кабинет врача", "Desktop bare cabinet name must not inject DENTE brand");
	const compactBareHtml = withMockWindowWidth(768, () =>
		renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client },
				React.createElement(WorkspaceTopBarStatusAndSearch, {
					clinicName: "Автономный кабинет врача",
					formattedDate: "воскресенье, 27 декабря 2026 г.",
					selectedWorkspaceRole: "owner",
					staffRoleLabels: {
						owner: "Владелец",
						admin: "Администратор",
						head_doctor: "Главный врач",
						manager: "Управляющий",
						accountant: "Бухгалтер",
						senior_admin: "Старший администратор",
						administrator: "Администратор",
						registrar: "Регистратор",
						doctor: "Врач",
						senior_nurse: "Старшая медсестра",
						assistant: "Ассистент",
						curator: "Куратор",
						call_center_operator: "Оператор",
						marketer: "Маркетолог",
						dental_technician: "Зубной техник",
					},
					availableRoles: ["owner"],
					onRoleChange: () => {},
				}),
			),
		),
	);
	const compactBareH1Text = (/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(compactBareHtml)?.[1] ?? "").replace(/<[^>]+>/g, "");
	assert.equal(compactBareH1Text, "Автономный кабинет врача", "Compact fallback must stay brand-neutral and never fall back to DENTE");
});

function withMockWindowWidth<T>(width: number, fn: () => T): T {
	const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
	Object.defineProperty(globalThis, "window", {
		value: { innerWidth: width },
		configurable: true,
		writable: true,
	});
	try {
		return fn();
	} finally {
		if (prevDescriptor) {
			Object.defineProperty(globalThis, "window", prevDescriptor);
		} else {
			Reflect.deleteProperty(globalThis, "window");
		}
	}
}

function renderIsMobileProbe(breakpoint: number, width: number): string {
	function Probe() {
		return React.createElement("span", null, String(useIsMobile(breakpoint)));
	}
	return withMockWindowWidth(width, () =>
		renderToStaticMarkup(React.createElement(Probe)),
	);
}

function inspectShellBreakpointCss(): {
	legacy840Violations: string[];
	legacy768Violations: string[];
	hasSpanFlexReset: boolean;
	hasNavItemRowReset: boolean;
	hasShellHeightReset: boolean;
	hasCompactCommandHub: boolean;
	hidesVoiceOnPortraitTablet: boolean;
	hidesCmdLabelNotIcon: boolean;
} {
	const legacy840Violations: string[] = [];
	const legacy768Violations: string[] = [];
	for (const filePath of [
		mobileTabBarCssPath,
		responsiveNavCssPath,
		layoutShellCssPath,
		topbarCssPath,
		overflowGridShieldsCssPath,
		headerCssPath,
	]) {
		const root = postcss.parse(readFileSync(filePath, "utf8"));
		root.walkAtRules("media", (atRule) => {
			if (/\(max-width:\s*840px\)/.test(atRule.params)) {
				legacy840Violations.push(`${filePath}: ${atRule.params}`);
			}
			if (/\(max-width:\s*768px\)/.test(atRule.params)) {
				legacy768Violations.push(`${filePath}: ${atRule.params}`);
			}
		});
	}

	const tabletRoot = postcss.parse(readFileSync(tabletChairsideCssPath, "utf8"));
	let hasSpanFlexReset = false;
	let hasNavItemRowReset = false;
	let hasShellHeightReset = false;
	let hasCompactCommandHub = false;
	let hidesVoiceOnPortraitTablet = false;
	let hidesCmdLabelNotIcon = false;
	tabletRoot.walkRules((rule) => {
		if (rule.selector.includes(".sidebar .nav-item > span")) {
			rule.walkDecls("flex", (decl) => {
				if (decl.value.trim() === "0 0 auto") hasSpanFlexReset = true;
			});
		}
		if (rule.selector.trim() === ".sidebar .nav-item") {
			rule.walkDecls("flex-direction", (decl) => {
				if (decl.value.trim() === "row") hasNavItemRowReset = true;
			});
		}
		if (rule.selector.trim() === ".app-shell") {
			rule.walkDecls("padding-bottom", (decl) => {
				if (decl.value.trim() === "0") hasShellHeightReset = true;
			});
		}
		if (rule.selector.includes(".topbar #topbar-command-hud-btn") && !rule.selector.includes(".topbar-cmd-label")) {
			rule.walkDecls("width", (decl) => {
				if (decl.value.trim() === "44px") hasCompactCommandHub = true;
			});
		}
		if (rule.selector.includes(".topbar .btn-header-voice-search")) {
			rule.walkDecls("display", (decl) => {
				if (decl.value.trim() === "none") hidesVoiceOnPortraitTablet = true;
			});
		}
		if (rule.selector.includes(".topbar-cmd-label")) {
			rule.walkDecls("display", (decl) => {
				if (decl.value.trim() === "none") hidesCmdLabelNotIcon = true;
			});
		}
	});
	return {
		legacy840Violations,
		legacy768Violations,
		hasSpanFlexReset,
		hasNavItemRowReset,
		hasShellHeightReset,
		hasCompactCommandHub,
		hidesVoiceOnPortraitTablet,
		hidesCmdLabelNotIcon,
	};
}

test("единый брейкпоинт оболочки: useIsMobile и CSS-правила выровнены по 767px/768px (планшетный Icon Rail 768..1180px)", () => {
	assert.equal(renderIsMobileProbe(768, 767), "<span>true</span>", "767px must be mobile");
	assert.equal(renderIsMobileProbe(768, 768), "<span>false</span>", "768px must match Tailwind md: desktop/tablet rail");
	assert.equal(renderIsMobileProbe(768, 769), "<span>false</span>", "769px must be desktop/tablet rail");
	assert.equal(renderIsMobileProbe(1024, 768), "<span>true</span>", "768px must use compact topbar title");
	assert.equal(renderIsMobileProbe(1024, 1024), "<span>false</span>", "1024px must use full topbar title");

	const tabletClinicHtml = withMockWindowWidth(768, () => {
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
		});
		return renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client },
				React.createElement(WorkspaceTopBarStatusAndSearch, {
					clinicName: "Автономный кабинет врача DENTE",
					formattedDate: "воскресенье, 27 декабря 2026 г.",
					selectedWorkspaceRole: "owner",
					staffRoleLabels: {
						owner: "Владелец",
						admin: "Администратор",
						head_doctor: "Главный врач",
						manager: "Управляющий",
						accountant: "Бухгалтер",
						senior_admin: "Старший администратор",
						administrator: "Администратор",
						registrar: "Регистратор",
						doctor: "Врач",
						senior_nurse: "Старшая медсестра",
						assistant: "Ассистент",
						curator: "Куратор",
						call_center_operator: "Оператор",
						marketer: "Маркетолог",
						dental_technician: "Зубной техник",
					},
					availableRoles: ["owner"],
					onRoleChange: () => {},
				}),
			),
		);
	});
	const tabletH1Match = /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(tabletClinicHtml);
	assert.equal(
		(tabletH1Match?.[1] ?? "").replace(/<[^>]+>/g, ""),
		"Кабинет DENTE",
		"At 768px h1 must show only short clinic name without concatenation",
	);

	const cssContract = inspectShellBreakpointCss();
	assert.deepEqual(
		cssContract.legacy840Violations,
		[],
		"Shell stylesheets must not contain legacy max-width: 840px colliding with 768px tablet icon rail",
	);
	assert.deepEqual(
		cssContract.legacy768Violations,
		[],
		"Shell stylesheets must use max-width: 767px instead of 768px to align with Tailwind md: (>=768px)",
	);
	assert.equal(cssContract.hasSpanFlexReset, true, "07-tablet-chairside.css must reset .sidebar .nav-item > span flex to 0 0 auto to prevent vertical icon-wrapper crush");
	assert.equal(cssContract.hasNavItemRowReset, true, "07-tablet-chairside.css must reset .sidebar .nav-item flex-direction to row against legacy responsive-860.css");
	assert.equal(cssContract.hasShellHeightReset, true, "07-tablet-chairside.css must reset .app-shell padding-bottom to 0 against legacy responsive-860.css");
	assert.equal(cssContract.hasCompactCommandHub, true, "07-tablet-chairside.css must compact #topbar-command-hud-btn to 44px on <=900px portrait tablets so clinic title never clips");
	assert.equal(cssContract.hidesVoiceOnPortraitTablet, true, "07-tablet-chairside.css must hide voice button on <=900px portrait tablets to keep full clinic title unclipped");
	assert.equal(cssContract.hidesCmdLabelNotIcon, true, "07-tablet-chairside.css must hide only .topbar-cmd-label so the Search icon stays visible");
});

import type { I18nKey } from "../i18n/types";

test("мобильное меню профиля сохраняет доступ к Ассистенту и SOS на <640px", () => {
	const tStub: React.ComponentProps<typeof WorkspaceTopBarProfileMenu>["t"] = (key: I18nKey) => key;
	const html = renderToStaticMarkup(
		React.createElement(WorkspaceTopBarProfileMenu, {
			effectiveView: "patients",
			selectedWorkspaceRole: "doctor",
			showAdministrationTopActions: false,
			onOpenDoctorShiftCockpit: () => {},
			onOpenMobileControl: () => {},
			onOpenLanQr: () => {},
			onOpenQuickSwitch: () => {},
			onClose: () => {},
			t: tStub,
		}),
	);
	assert.equal(html.includes('data-testid="topbar-mobile-ai-agent-btn"'), true);
	assert.equal(html.includes('data-testid="topbar-mobile-emergency-btn"'), true);
	assert.equal(html.includes("max-md:min-h-[44px]"), true);
	assert.equal(html.includes("sm:hidden"), true);
});
