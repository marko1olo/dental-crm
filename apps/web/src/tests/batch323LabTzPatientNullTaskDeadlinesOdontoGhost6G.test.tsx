/**
 * batch323LabTzPatientNullTaskDeadlinesOdontoGhost6G.test.tsx
 *
 * Comprehensive 6G verification for Batch 323:
 * 1. `useDentalLabStudioState`: overdue filter and `calculatedDueDate` propagate `clinicTimezone`
 *    across midnight rollover (`Asia/Vladivostok` vs `Europe/Moscow`).
 * 2. `patientReliability.ts`: `rawBalance` = `null` / `undefined` / `""` / `"   "` / `"bad"` / `NaN`
 *    returns honest `status: "unknown"`, `balanceRub: null`, `isDebt: false`, `isDeposit: false`
 *    (never `"0 ₽"`), and `SelectedPatientCard` / `PatientSearchResultsDropdown` render zero deposit
 *    and zero `"0 ₽"` badges for unknown balances.
 * 3. `clinicalTaskDeadlines.ts` + task UI tree (`ClinicalTasksTable`, `ClinicalTasksDesktopTable`,
 *    `ClinicalTasksDesktopTableRow`, `ClinicalTasksMobileCards`, `ClinicalTasksMobileCardItem`):
 *    propagate `clinicTimezone` (explicit prop + `useAppStore` fallback) across 3 RF timezones
 *    (`Europe/Moscow`, `Europe/Samara`, `Asia/Vladivostok`) at midnight rollover.
 * 4. `odontogramCatalogData.ts`: removes all ghost tokens (`--emerald-surface`, `--emerald-ink`,
 *    `--amber-surface`, `--sky-surface`, `--sky`, `--sky-ink`, `--purple-ink`) and dead fallbacks;
 *    every token resolves across `:root` and all 11 live themes with fg/bg >= 4.5:1 and border/bg >= 1.3:1
 *    while preserving visual differentiation across all 10 statuses.
 * 5. `ChairsideHUDProposals.tsx` and `DentalLabOrdersKanbanBoard.tsx`: emit bare `var(--info-fg)`
 *    with zero `var(--info, ...)` ghost fallbacks.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Patient } from "@dental/shared";
import type { ThemeMode } from "../lib/themeClasses.js";
import { useAppStore } from "../store/appStore.js";
import { AppLogicProvider } from "../contexts/AppLogicContext.js";
import {
	useDentalLabStudioState,
	type UseDentalLabStudioParams,
} from "../components/lab/studio/useDentalLabStudioState.js";
import type { DentalLabOrderEntry } from "../components/lab/dentalLabCatalogData.js";
import {
	calculatePatientReliability,
	formatPatientBalanceBadge,
} from "../components/schedule/waitlist/patientReliability.js";
import { SelectedPatientCard } from "../components/schedule/quickBookingPatient/SelectedPatientCard.js";
import { PatientSearchResultsDropdown } from "../components/schedule/quickBookingPatient/PatientSearchResultsDropdown.js";
import {
	countTasksByDeadline,
	filterTasksByDeadline,
	formatMoment,
	getDeadlineBadge,
	getTaskDeadlineCategory,
} from "../components/tasks/presets/clinicalTaskDeadlines.js";
import { ClinicalTasksTable } from "../components/tasks/ClinicalTasksTable.js";
import { ClinicalTasksDesktopTable } from "../components/tasks/ClinicalTasksDesktopTable.js";
import { ClinicalTasksDesktopTableRow } from "../components/tasks/table/ClinicalTasksDesktopTableRow.js";
import { ClinicalTasksMobileCards } from "../components/tasks/ClinicalTasksMobileCards.js";
import { ClinicalTasksMobileCardItem } from "../components/tasks/cards/ClinicalTasksMobileCardItem.js";
import type { ClinicalTask } from "../components/tasks/clinicalTasksTypes.js";
import { CLINICAL_STATUSES_SSOT } from "../components/odontogram/odontogramCatalogData.js";
import { ChairsideHUDProposals } from "../components/copilot/chairside/ChairsideHUDProposals.js";
import { CANONICAL_5_KANBAN_COLUMNS } from "../components/lab/DentalLabOrdersKanbanBoard.js";
import {
	createTestAppContext,
	createTestDashboard,
	createTestPatient,
} from "../components/schedule/__tests__/scheduleTestFixtures.js";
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

const ALL_11_THEMES: readonly Exclude<ThemeMode, "auto">[] = [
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
];

const VAR_TOKEN_NAME_RE = /var\(\s*(--[\w-]+)/g;
const GHOST_ODONTO_TOKENS = [
	"--emerald-surface",
	"--emerald-ink",
	"--amber-surface",
	"--sky-surface",
	"--sky-ink",
	"--purple-ink",
] as const;

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function invokeLabHookWithMockState(
	clinicTimezone: string,
	orders: readonly DentalLabOrderEntry[],
	activeFilter: "all" | "in_work" | "in_clinic" | "overdue",
	params: Partial<UseDentalLabStudioParams> = {},
): ReturnType<typeof useDentalLabStudioState> {
	const prevDashboard = useAppStore.getState().dashboard;
	const dashboard = createTestDashboard({
		clinicSettings: {
			profile: {
				organizationId: "org-b323",
				name: "Тестовая клиника",
				timezone: clinicTimezone,
			},
		},
	});
	useAppStore.setState({ dashboard });

	const rawInternals: unknown = Reflect.get(
		React,
		"__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE",
	);
	const internals =
		rawInternals !== null && typeof rawInternals === "object"
			? (rawInternals as { H?: Record<string, unknown> | null })
			: undefined;
	const savedH = internals?.H;
	let stateCallIdx = 0;

	const mockDispatcher: Record<string, unknown> = {
		useRef: (init: unknown) => ({ current: init }),
		useState: (init: unknown) => {
			stateCallIdx += 1;
			// #1 patientInput, #2 customLabs, #3 orders, #4 activeMainTab, #5 activeFilter
			if (stateCallIdx === 3) return [[...orders], () => {}];
			if (stateCallIdx === 5) return [activeFilter, () => {}];
			return [typeof init === "function" ? (init as () => unknown)() : init, () => {}];
		},
		useCallback: <T,>(fn: T) => fn,
		useEffect: () => {},
		useMemo: <T,>(fn: () => T) => fn(),
		useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
		useSyncExternalStore: <T,>(_sub: unknown, getSnapshot: () => T) => getSnapshot(),
		useDebugValue: () => {},
		useId: () => "b323-lab-id",
	};

	if (internals) {
		internals.H = mockDispatcher;
	}
	try {
		return useDentalLabStudioState({
			isOpen: true,
			onClose: () => {},
			...params,
		});
	} finally {
		if (internals) {
			internals.H = savedH ?? null;
		}
		useAppStore.setState({ dashboard: prevDashboard });
	}
}

describe("Batch 323: Lab TZ filter, honest null patient balance, Task TZ propagation & Odontogram/Info tokens (6G)", () => {
	it("1. useDentalLabStudioState filters overdue orders using clinicTimezone across midnight rollover", (t) => {
		t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-31T14:00:00.000Z") });
		const orderDueDec31: DentalLabOrderEntry = {
			id: "lab-b323-tz",
			orderNumber: "ЗТЛ-323",
			patientName: "Тестов Пациент",
			doctorName: "Врач Ортопед",
			teeth: [16],
			materialId: "zirconia_multilayer",
			shadeCode: "A2",
			stage: "in_production",
			labCostKopecks: 500000,
			patientPriceKopecks: 1500000,
			laboratoryName: "Лаборатория",
			createdAt: "2026-12-25",
			dueDate: "2026-12-31",
		};

		const vladState = invokeLabHookWithMockState("Asia/Vladivostok", [orderDueDec31], "overdue");
		assert.equal(vladState.clinicTimezone, "Asia/Vladivostok");
		assert.equal(
			vladState.filteredOrders.length,
			1,
			"At 2026-12-31T14:00Z it is already 2027-01-01 in Vladivostok (+10), so dueDate 2026-12-31 MUST be overdue",
		);
		assert.equal(vladState.filteredOrders[0]?.id, "lab-b323-tz");

		const mskState = invokeLabHookWithMockState("Europe/Moscow", [orderDueDec31], "overdue");
		assert.equal(mskState.clinicTimezone, "Europe/Moscow");
		assert.equal(
			mskState.filteredOrders.length,
			0,
			"At 2026-12-31T14:00Z it is still 2026-12-31 17:00 in Moscow (+3), so dueDate 2026-12-31 MUST NOT be overdue",
		);

		// Also verify calculatedDueDate respects clinicTimezone on Friday->Saturday rollover (2026-12-25T15:00Z):
		// In Moscow it is Friday 2026-12-25 18:00 (+5 workdays -> 2027-01-01), in Vladivostok it is Saturday 2026-12-26 01:00 (+5 workdays -> 2027-01-01).
		// Check 2026-12-24T15:00Z: Moscow Thursday 2026-12-24 (+5 workdays -> 2026-12-31), Vladivostok Friday 2026-12-25 (+5 workdays -> 2027-01-01)!
		t.mock.timers.setTime(new Date("2026-12-24T15:00:00.000Z").getTime());
		const mskDue = invokeLabHookWithMockState("Europe/Moscow", [], "all").effectiveDueDate;
		const vladDue = invokeLabHookWithMockState("Asia/Vladivostok", [], "all").effectiveDueDate;
		assert.equal(mskDue, "2026-12-31");
		assert.equal(vladDue, "2027-01-01");
	});

	it("2. patientReliability returns honest unknown status (null balance) and UI renders zero 0 ₽ / deposit badges", () => {
		for (const raw of [null, undefined, "", "   "] as const) {
			const badge = formatPatientBalanceBadge(raw);
			assert.equal(badge.status, "unknown", `Expected unknown status for ${JSON.stringify(raw)}`);
			assert.equal(badge.balanceRub, null);
			assert.equal(badge.label, "Баланс: не рассчитан");
			assert.equal(badge.shortLabel, "—");
			assert.equal(badge.formattedAmount, "—");
			assert.equal(badge.isDebt, false);
			assert.equal(badge.isDeposit, false);
			assert.equal(badge.label.includes("0 ₽"), false);
		}

		for (const malformed of ["bad", "abc123", Number.NaN, Number.POSITIVE_INFINITY] as const) {
			const badge = formatPatientBalanceBadge(malformed);
			assert.equal(badge.status, "unknown");
			assert.equal(badge.balanceRub, null);
			assert.equal(badge.label, "Баланс: не распознан");
			assert.equal(badge.isDebt, false);
			assert.equal(badge.isDeposit, false);
		}

		const zero = formatPatientBalanceBadge(0);
		assert.equal(zero.status, "settled");
		assert.equal(zero.balanceRub, 0);
		assert.equal(zero.label, "Баланс: 0 ₽");

		const negZero = formatPatientBalanceBadge(-0);
		assert.equal(negZero.status, "settled");
		assert.equal(negZero.balanceRub, 0);

		const deposit = formatPatientBalanceBadge(1500);
		assert.equal(deposit.status, "deposit");
		assert.equal(deposit.isDeposit, true);

		const debt = formatPatientBalanceBadge(-2500);
		assert.equal(debt.status, "debt");
		assert.equal(debt.isDebt, true);

		const unknownPatient: Patient = createTestPatient({
			id: "pat-null-323",
			fullName: "Неизвестнов Баланс Тестович",
			balanceRub: null,
		});
		const reliability = calculatePatientReliability(unknownPatient, []);
		assert.equal(reliability.financialBadge.status, "unknown");
		assert.equal(reliability.financialBadge.balanceRub, null);
		assert.equal(reliability.flags.some((f) => f.includes("Депозит") || f.includes("Задолженность")), false);

		const noop = () => {};
		const cardHtml = renderToStaticMarkup(
			React.createElement(SelectedPatientCard, {
				selectedPatient: unknownPatient,
				onClearPatient: noop,
				patientReliability: reliability,
				hasActivePatientVisit: false,
			}),
		);
		assert.equal(cardHtml.includes('data-testid="patient-financial-badge"'), false);
		assert.equal(cardHtml.includes("0 ₽"), false);
		assert.equal(cardHtml.includes("Депозит"), false);

		const dropdownHtml = renderToStaticMarkup(
			React.createElement(PatientSearchResultsDropdown, {
				searchResults: [{ patient: unknownPatient }],
				highlightedIndex: -1,
				selectPatient: noop,
				searchQuery: "Неизвестнов",
				setShowInlineNewPatient: noop,
				setIsTypeaheadOpen: noop,
				setNewPatientFullName: noop,
				setNewPatientPhone: noop,
			}),
		);
		assert.equal(dropdownHtml.includes("0 ₽"), false);
		assert.equal(dropdownHtml.includes("Депозит"), false);
		assert.equal(dropdownHtml.includes("emerald-500/15"), false);
	});

	it("3. clinicalTaskDeadlines & task UI components propagate clinicTimezone across MSK, Samara & Vladivostok at midnight", (t) => {
		// 2026-12-30T20:30:00Z -> Moscow Dec 30 23:30, Samara Dec 31 00:30, Vladivostok Dec 31 06:30
		const splitNow = new Date("2026-12-30T20:30:00.000Z");
		t.mock.timers.enable({ apis: ["Date"], now: splitNow });

		// 2026-12-30T19:45:00Z -> Moscow Dec 30 22:45 (today), Samara Dec 30 23:45 (overdue!), Vladivostok Dec 31 05:45 (today!)
		const dueIso = "2026-12-30T19:45:00.000Z";
		const task: ClinicalTask = {
			id: "task-tz-323",
			organizationId: "org-b323",
			patientId: "pat-tz-323",
			treatmentPlanId: null,
			assignedDoctorId: "doc-1",
			taskType: "postop_call",
			status: "pending",
			title: "Контрольный звонок по таймзоне",
			description: "Проверка полуночной границы",
			dueAt: dueIso,
			createdAt: "2026-12-30T10:00:00.000Z",
		};

		assert.equal(getTaskDeadlineCategory(dueIso, "Europe/Moscow", splitNow), "today");
		assert.equal(getTaskDeadlineCategory(dueIso, "Europe/Samara", splitNow), "overdue");
		assert.equal(getTaskDeadlineCategory(dueIso, "Asia/Vladivostok", splitNow), "today");

		assert.equal(getDeadlineBadge(dueIso, "Europe/Moscow", splitNow).isOverdue, false);
		assert.equal(getDeadlineBadge(dueIso, "Europe/Samara", splitNow).isOverdue, true);
		assert.equal(getDeadlineBadge(dueIso, "Asia/Vladivostok", splitNow).isOverdue, false);

		assert.ok(formatMoment(dueIso, "Europe/Moscow").includes("22:45"));
		assert.ok(formatMoment(dueIso, "Europe/Samara").includes("23:45"));
		assert.ok(formatMoment(dueIso, "Asia/Vladivostok").includes("05:45"));

		assert.equal(countTasksByDeadline([task], "Europe/Moscow", splitNow).today, 1);
		assert.equal(countTasksByDeadline([task], "Europe/Moscow", splitNow).overdue, 0);
		assert.equal(countTasksByDeadline([task], "Europe/Samara", splitNow).overdue, 1);
		assert.equal(countTasksByDeadline([task], "Asia/Vladivostok", splitNow).today, 1);

		assert.equal(filterTasksByDeadline([task], "overdue", "Europe/Moscow", splitNow).length, 0);
		assert.equal(filterTasksByDeadline([task], "overdue", "Europe/Samara", splitNow).length, 1);
		assert.equal(filterTasksByDeadline([task], "today", "Asia/Vladivostok", splitNow).length, 1);

		// Also verify late-night 2026-12-30T23:30:00Z across all 3 timezones
		const lateUtc = new Date("2026-12-30T23:30:00.000Z"); // MSK Dec 31 02:30, Samara Dec 31 03:30, Vlad Dec 31 09:30
		const mskYesterdayEnd = "2026-12-30T20:45:00.000Z"; // MSK Dec 30 23:45 (overdue!), Samara Dec 31 00:45 (today!), Vlad Dec 31 06:45 (today!)
		assert.equal(getTaskDeadlineCategory(mskYesterdayEnd, "Europe/Moscow", lateUtc), "overdue");
		assert.equal(getTaskDeadlineCategory(mskYesterdayEnd, "Europe/Samara", lateUtc), "today");
		assert.equal(getTaskDeadlineCategory(mskYesterdayEnd, "Asia/Vladivostok", lateUtc), "today");

		const noop = () => {};
		const samaraTableHtml = renderToStaticMarkup(
			React.createElement(ClinicalTasksTable, {
				visibleTasks: [task],
				completingTaskId: null,
				onCompleteTask: noop,
				clinicTimezone: "Europe/Samara",
			}),
		);
		assert.ok(samaraTableHtml.includes("Просрочено ("));
		assert.ok(samaraTableHtml.includes("23:45"));

		const mskTableHtml = renderToStaticMarkup(
			React.createElement(ClinicalTasksTable, {
				visibleTasks: [task],
				completingTaskId: null,
				onCompleteTask: noop,
				clinicTimezone: "Europe/Moscow",
			}),
		);
		assert.equal(mskTableHtml.includes("Просрочено ("), false);
		assert.ok(mskTableHtml.includes("Сегодня ("));
		assert.ok(mskTableHtml.includes("22:45"));

		// Verify AppLogicContext fallback when clinicTimezone prop is omitted (SSR-safe)
		const samaraDashboard = createTestDashboard({
			clinicSettings: {
				profile: {
					organizationId: "org-b323",
					name: "Самара тест",
					timezone: "Europe/Samara",
				},
			},
		});
		const samaraCtx = createTestAppContext({ dashboard: samaraDashboard });
		const fallbackHtml = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: samaraCtx },
				React.createElement(ClinicalTasksTable, {
					visibleTasks: [task],
					completingTaskId: null,
					onCompleteTask: noop,
				}),
			),
		);
		assert.ok(fallbackHtml.includes("Просрочено ("));
		assert.ok(fallbackHtml.includes("23:45"));

		const desktopHtml = renderToStaticMarkup(
			React.createElement(ClinicalTasksDesktopTable, {
				tasks: [task],
				completingTaskId: null,
				onCompleteTask: noop,
				clinicTimezone: "Europe/Samara",
			}),
		);
		assert.ok(desktopHtml.includes("Просрочено ("));

		const rowHtml = renderToStaticMarkup(
			React.createElement(ClinicalTasksDesktopTableRow, {
				task,
				completingTaskId: null,
				onCompleteTask: noop,
				clinicTimezone: "Europe/Samara",
			}),
		);
		assert.ok(rowHtml.includes("tasks-overdue-row"));

		const mobileHtml = renderToStaticMarkup(
			React.createElement(ClinicalTasksMobileCards, {
				tasks: [task],
				completingTaskId: null,
				onCompleteTask: noop,
				clinicTimezone: "Europe/Samara",
			}),
		);
		assert.ok(mobileHtml.includes("mobile-task-card--overdue"));

		const mobileCardMsk = renderToStaticMarkup(
			React.createElement(ClinicalTasksMobileCardItem, {
				task,
				completingTaskId: null,
				onCompleteTask: noop,
				clinicTimezone: "Europe/Moscow",
			}),
		);
		assert.equal(mobileCardMsk.includes("mobile-task-card--overdue"), false);
	});

	it("4. odontogramCatalogData has zero ghost tokens/fallbacks, passes 11-theme WCAG & preserves status differentiation", () => {
		const colorHexSet = new Set<string>();
		const codeRuSet = new Set<string>();
		const scopes: readonly (Exclude<ThemeMode, "auto"> | null)[] = [null, ...ALL_11_THEMES];

		const validateStatusEntry = (label: string, bg: string, border: string, text: string) => {
			for (const expr of [bg, border, text]) {
				for (const ghost of GHOST_ODONTO_TOKENS) {
					assert.equal(expr.includes(ghost), false, `${label} leaked ghost token ${ghost}`);
				}
				assert.equal(expr.includes(","), false, `${label} leaked fallback comma in ${expr}`);
				for (const m of expr.matchAll(VAR_TOKEN_NAME_RE)) {
					const tok = m[1];
					assert.ok(tok, `${label} invalid var()`);
					for (const scope of scopes) {
						assert.ok(resolveToken(PARSED_TOKENS, tok, scope), `${label}: missing ${tok} in ${scope ?? ":root"}`);
					}
				}
			}
			for (const scope of scopes) {
				const paper = parseColor(resolveToken(PARSED_TOKENS, "--paper", scope)!.value);
				const bgName = [...bg.matchAll(VAR_TOKEN_NAME_RE)][0]?.[1];
				const fgName = [...text.matchAll(VAR_TOKEN_NAME_RE)][0]?.[1];
				const bdName = [...border.matchAll(VAR_TOKEN_NAME_RE)][0]?.[1];
				assert.ok(bgName && fgName && bdName);
				const rawBg = parseColor(resolveToken(PARSED_TOKENS, bgName, scope)!.value);
				const effBg = rawBg[3] < 1 ? alphaOver(rawBg, paper) : rawBg;
				const rawFg = parseColor(resolveToken(PARSED_TOKENS, fgName, scope)!.value);
				const effFg = rawFg[3] < 1 ? alphaOver(rawFg, effBg) : rawFg;
				const rawBd = parseColor(resolveToken(PARSED_TOKENS, bdName, scope)!.value);
				const effBd = rawBd[3] < 1 ? alphaOver(rawBd, effBg) : rawBd;
				const fgRatio = contrastRatio(effFg, effBg);
				const bdRatio = contrastRatio(effBd, effBg);
				assert.ok(fgRatio >= 4.5, `${scope ?? ":root"} ${label} fg/bg ${fgName}/${bgName} = ${fgRatio.toFixed(2)}`);
				assert.ok(bdRatio >= 1.3, `${scope ?? ":root"} ${label} bd/bg ${bdName}/${bgName} = ${bdRatio.toFixed(2)}`);
			}
		};

		for (const st of CLINICAL_STATUSES_SSOT) {
			validateStatusEntry(st.key, st.bgToken, st.borderToken, st.textToken);
			colorHexSet.add(st.colorHex.toLowerCase());
			codeRuSet.add(st.codeRu);
		}
		assert.equal(colorHexSet.size, CLINICAL_STATUSES_SSOT.length, "All 10 statuses must keep unique colorHex");
		assert.equal(codeRuSet.size, CLINICAL_STATUSES_SSOT.length, "All 10 statuses must keep unique codeRu");

		const byKey = new Map(CLINICAL_STATUSES_SSOT.map((s) => [s.key, s]));
		assert.equal(byKey.get("Healthy")?.bgToken, "var(--ok-bg)");
		assert.equal(byKey.get("Healthy")?.textToken, "var(--ok-fg)");
		assert.equal(byKey.get("Filled")?.bgToken, "var(--info-bg)");
		assert.equal(byKey.get("Filled")?.textToken, "var(--info-fg)");
		assert.equal(byKey.get("Crown")?.textToken, "var(--violet-700)");
		assert.equal(byKey.get("Crown")?.bgToken, "var(--purple-surface)");
		assert.equal(byKey.get("Missing")?.borderToken, "var(--line-strong)");
		assert.notEqual(byKey.get("Caries")?.borderToken, byKey.get("Retained")?.borderToken);
		assert.equal(byKey.get("Pulpitis")?.bgToken, "var(--bad-bg)");
		assert.equal(byKey.get("Periodontitis")?.bgToken, "var(--danger-soft)");
		assert.equal(byKey.get("Root")?.bgToken, "var(--danger-soft)");
		assert.equal(byKey.get("Implant")?.borderToken, "var(--primary)");

		// Negative guard: ghost token or fallback comma MUST throw
		assert.throws(() =>
			validateStatusEntry("Ghost", "var(--emerald-surface, rgba(0,0,0,0.1))", "var(--ok-border)", "var(--ok-fg)"),
		);
	});

	it("5. ChairsideHUDProposals and DentalLabOrdersKanbanBoard emit bare var(--info-fg) without var(--info,)", () => {
		const sentCol = CANONICAL_5_KANBAN_COLUMNS.find((c) => c.id === "sent_to_lab");
		assert.ok(sentCol);
		assert.equal(sentCol.colorHex, "var(--info-fg)");
		assert.equal(sentCol.colorHex.includes("var(--info,"), false);

		const noop = () => {};
		const hudHtml = renderToStaticMarkup(
			React.createElement(ChairsideHUDProposals, {
				toothProposal: { toothNumber: 16, state: "Caries", stateLabel: "Кариес", surfaces: ["Occ"] },
				servicesProposal: [],
				servicesTotalPrice: 0,
				soapProposal: {
					complaint: "Боль от сладкого",
					anamnesis: "",
					objectiveStatus: "",
					diagnosis: "K02.1 Кариес дентина",
					treatmentPlan: "Пломбирование",
					recommendations: "",
				},
				anestheticProposal: null,
				safetyAlert: null,
				onApplyTooth: noop,
				onApplyServices: noop,
				onApplySoap: noop,
				onDismissSafetyAlert: noop,
			}),
		);
		assert.ok(hudHtml.includes("text-[var(--info-fg)]"));
		assert.equal(hudHtml.includes("var(--info,"), false);
	});
});
