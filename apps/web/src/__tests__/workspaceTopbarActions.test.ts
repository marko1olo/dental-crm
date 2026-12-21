import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import postcss from "postcss";
import { WorkspaceTopbar } from "../workspaceShellModules/WorkspaceTopBar";
import { WorkspaceTopBarActions } from "../workspaceShellModules/topBarModules/WorkspaceTopBarActions";
import { formatDisplayClinicName } from "../workspaceShellModules/topBarModules/workspaceTopBarTypes";
import { workspaceTopbarLabels } from "../workspaceUiLabels";

const redesignCssPath = fileURLToPath(
	new URL("../styles/dente-redesign.css", import.meta.url),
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
	assert.equal(html.includes('class="top-actions"'), true);
	assert.equal(html.includes("topbar-booking-action-btn"), true);
	assert.equal(html.includes("topbar-ai-agent-btn"), true);
	assert.equal(html.includes("topbar-emergency-rescue-btn"), true);
	assert.equal(html.includes("topbar-profile-btn"), true);
	assert.equal(html.includes(workspaceTopbarLabels.book.label), true);
	assert.equal(html.includes(workspaceTopbarLabels.copilot.label), true);
	assert.equal(html.includes(workspaceTopbarLabels.emergency.label), true);
	assert.equal(html.includes(workspaceTopbarLabels.profile.label), true);
	assert.equal(html.includes("icon-button"), false, "legacy icon-button must not appear in topbar");
	assert.equal(html.includes("top-dictation-button"), false);
	assert.equal(html.includes("top-lock-button"), false);
});

test("«Запись» стоит раньше второстепенных кнопок (.compact-top-button), а на 1024px Дента/SOS/Профиль остаются доступными", () => {
	const html = renderTopActions();
	const bookingIdx = html.indexOf('id="topbar-booking-action-btn"');
	const doctorVisitIdx = html.indexOf('id="topbar-doctor-visit-btn"');
	const earningsIdx = html.indexOf('id="topbar-doctor-today-earnings-btn"');
	assert.equal(bookingIdx >= 0, true);
	assert.equal(doctorVisitIdx > bookingIdx, true, "booking action must precede compact-top-button shortcuts");
	assert.equal(earningsIdx > bookingIdx, true, "booking action must precede doctor earnings pill");

	const aiBtnChunk = html.slice(html.indexOf('id="topbar-ai-agent-btn"') - 220, html.indexOf('id="topbar-ai-agent-btn"') + 80);
	const sosBtnChunk = html.slice(html.indexOf('id="topbar-emergency-rescue-btn"') - 220, html.indexOf('id="topbar-emergency-rescue-btn"') + 80);
	const profileBtnChunk = html.slice(html.indexOf('id="topbar-profile-btn"') - 220, html.indexOf('id="topbar-profile-btn"') + 80);
	assert.equal(aiBtnChunk.includes("compact-top-button"), false, "Дента must stay visible at 1024px");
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
