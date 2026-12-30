/**
 * Batch135 (Part 1) — Honest 6G Regression Suite for `effectiveClinicTimezone` SSOT.
 *
 * Covers:
 * - Strict priority order: explicit -> activeBranch -> dashboard.clinicSettings.profile -> clinicProfileDraft (Day 1 only) -> DEFAULT_CLINIC_TIMEZONE
 * - Unsaved draft MUST NOT shadow live organization or active branch timezone
 * - Midnight boundary formatting across Europe/Moscow, Europe/Samara, Asia/Vladivostok
 * - Invalid / whitespace / raw-offset IANA timezone guarding with clientLogger warning (never throws)
 * - End-to-end consumers in Part 1: analytics (`todayIso`, `resolveClinicTodayDateKey`), inventory (`resolveInventoryClinicTimeZone`, `getInventoryClinicTodayYmd`),
 *   billing (`InstallmentsScheduleTable`), chat (`WhatsAppMessageBubble`)
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatDateKeyInTimeZone,
} from "@dental/shared";
import {
	getEffectiveClinicTimezoneFromStore,
	readActiveBranchTimezoneFromQueryClient,
	resolveEffectiveClinicTimezone,
	useEffectiveClinicTimezone,
} from "../effectiveClinicTimezone.js";
import { clinicQueryKeys } from "../query/clinicQueryKeys.js";
import { denteQueryClient } from "../queryClient.js";
import { clientLogger } from "../../services/logging/clientLogger.js";
import { useAppStore } from "../../store/appStore.js";
import { todayIso } from "../../components/analytics/periodMapping.js";
import { resolveClinicTodayDateKey } from "../../components/analytics/chairScheduleDrilldown.js";
import {
	getInventoryClinicTodayYmd,
	resolveInventoryClinicTimeZone,
} from "../../components/inventory/clinicDateHelpers.js";
import { WhatsAppMessageBubble } from "../../components/chat/WhatsAppMessageBubble.js";
import { InstallmentsScheduleTable } from "../../components/billing/installments/InstallmentsScheduleTable.js";
import type { InstallmentPlan } from "../../components/billing/installmentsEngine.js";
import type { ChatMessage } from "../../components/chat/WhatsAppChatPanel.js";

const ORG_ID = "org-b135-tz";
const BRANCH_VLAD_ID = "branch-b135-vlad";
const BRANCH_SAMARA_ID = "branch-b135-samara";

const initialStoreState = useAppStore.getState();

function buildDashboardWithProfileTimezone(
	timezone: string | undefined,
	organizationId = ORG_ID,
) {
	const base = initialStoreState.dashboard;
	return {
		...(base ?? {
			patients: [],
			appointments: [],
			visits: [],
			chairs: [],
			staff: [],
			services: [],
			clinicSettings: { profile: { organizationId, clinicName: "Тест" } },
		}),
		clinicSettings: {
			...(base?.clinicSettings ?? {}),
			profile: {
				...(base?.clinicSettings?.profile ?? {}),
				organizationId,
				clinicName: "Тест",
				...(timezone !== undefined ? { timezone } : { timezone: "" }),
			},
		},
	} as typeof initialStoreState.dashboard;
}

describe("Batch135 Part 1: effectiveClinicTimezone SSOT", () => {
	beforeEach(() => {
		denteQueryClient.removeQueries({ queryKey: clinicQueryKeys.network.branches(ORG_ID) });
		useAppStore.setState({
			activeClinicId: null,
			dashboard: null,
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: DEFAULT_CLINIC_TIMEZONE,
			},
		});
	});

	afterEach(() => {
		denteQueryClient.removeQueries({ queryKey: clinicQueryKeys.network.branches(ORG_ID) });
		useAppStore.setState(initialStoreState, true);
	});

	it("1. Приоритет: explicit -> activeBranch -> dashboardProfile -> draft (День 1) -> Europe/Moscow", () => {
		assert.equal(
			resolveEffectiveClinicTimezone({
				explicitTimezone: "Asia/Vladivostok",
				activeBranchTimezone: "Europe/Samara",
				dashboardProfileTimezone: "Europe/Moscow",
				draftProfileTimezone: "UTC",
			}),
			"Asia/Vladivostok",
		);
		assert.equal(
			resolveEffectiveClinicTimezone({
				explicitTimezone: "   ",
				activeBranchTimezone: "Europe/Samara",
				dashboardProfileTimezone: "Europe/Moscow",
				draftProfileTimezone: "UTC",
			}),
			"Europe/Samara",
		);
		assert.equal(
			resolveEffectiveClinicTimezone({
				activeBranchTimezone: null,
				dashboardProfileTimezone: "Europe/Samara",
				draftProfileTimezone: "Asia/Vladivostok",
			}),
			"Europe/Samara",
		);
		// День 1: live profile пуст -> fallback на draft
		assert.equal(
			resolveEffectiveClinicTimezone({
				activeBranchTimezone: null,
				dashboardProfileTimezone: null,
				draftProfileTimezone: "Asia/Vladivostok",
			}),
			"Asia/Vladivostok",
		);
		// Всё пусто -> системный DEFAULT_CLINIC_TIMEZONE
		assert.equal(
			resolveEffectiveClinicTimezone({
				explicitTimezone: undefined,
				activeBranchTimezone: "",
				dashboardProfileTimezone: "  ",
				draftProfileTimezone: null,
			}),
			DEFAULT_CLINIC_TIMEZONE,
		);
	});

	it("2. Несохранённый черновик clinicProfileDraft.timezone НЕ затеняет live и филиал", () => {
		denteQueryClient.setQueryData(clinicQueryKeys.network.branches(ORG_ID), [
			{ id: BRANCH_VLAD_ID, name: "Владивосток", timezone: "Asia/Vladivostok" },
			{ id: BRANCH_SAMARA_ID, name: "Самара", timezone: "Europe/Samara" },
		]);

		// Организация в Europe/Samara, черновик несохранённо сменили на Asia/Vladivostok
		useAppStore.setState({
			activeClinicId: null,
			dashboard: buildDashboardWithProfileTimezone("Europe/Samara"),
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: "Asia/Vladivostok",
			},
		});
		assert.equal(getEffectiveClinicTimezoneFromStore(), "Europe/Samara");
		assert.equal(resolveInventoryClinicTimeZone(), "Europe/Samara");

		// Выбран конкретный филиал Владивосток — он перекрывает live-организацию и черновик
		useAppStore.setState({ activeClinicId: BRANCH_VLAD_ID });
		assert.equal(getEffectiveClinicTimezoneFromStore(), "Asia/Vladivostok");

		// Режим HQ "all" игнорирует ветки филиалов и берёт live-организацию, а не черновик
		useAppStore.setState({ activeClinicId: "all" });
		assert.equal(getEffectiveClinicTimezoneFromStore(), "Europe/Samara");
	});

	it("3. День 1: при отсутствии live profile работает fallback на clinicProfileDraft.timezone", () => {
		useAppStore.setState({
			activeClinicId: null,
			dashboard: null,
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: "Europe/Samara",
			},
		});
		assert.equal(getEffectiveClinicTimezoneFromStore(), "Europe/Samara");

		const day1Instant = new Date("2026-12-31T20:30:00.000Z"); // MSK 23:30 (31 дек), SAMT 00:30 (1 янв)
		assert.equal(todayIso(undefined, day1Instant), "2027-01-01");
		assert.equal(resolveClinicTodayDateKey(undefined, day1Instant), "2027-01-01");
		assert.equal(getInventoryClinicTodayYmd(undefined, day1Instant), "2027-01-01");
	});

	it("4. Полночь в 3 таймзонах (Europe/Moscow, Europe/Samara, Asia/Vladivostok) при конфликте черновика", () => {
		// 2026-12-31T20:30:00Z:
		//   Europe/Moscow (+3) = 2026-12-31 23:30
		//   Europe/Samara (+4) = 2027-01-01 00:30
		//   Asia/Vladivostok (+10) = 2027-01-01 06:30
		const instantSamaraMidnight = new Date("2026-12-31T20:30:00.000Z");
		// 2026-12-31T14:30:00Z:
		//   Europe/Moscow (+3) = 2026-12-31 17:30
		//   Europe/Samara (+4) = 2026-12-31 18:30
		//   Asia/Vladivostok (+10) = 2027-01-01 00:30
		const instantVladMidnight = new Date("2026-12-31T14:30:00.000Z");

		const cases = [
			{
				liveTz: "Europe/Moscow",
				draftTz: "Asia/Vladivostok",
				instant: instantSamaraMidnight,
				expectedYmd: "2026-12-31",
			},
			{
				liveTz: "Europe/Samara",
				draftTz: "Europe/Moscow",
				instant: instantSamaraMidnight,
				expectedYmd: "2027-01-01",
			},
			{
				liveTz: "Asia/Vladivostok",
				draftTz: "Europe/Moscow",
				instant: instantVladMidnight,
				expectedYmd: "2027-01-01",
			},
		] as const;

		for (const c of cases) {
			useAppStore.setState({
				activeClinicId: null,
				dashboard: buildDashboardWithProfileTimezone(c.liveTz),
				clinicProfileDraft: {
					...initialStoreState.clinicProfileDraft,
					timezone: c.draftTz,
				},
			});
			assert.equal(formatDateKeyInTimeZone(c.instant, getEffectiveClinicTimezoneFromStore()), c.expectedYmd);
			assert.equal(todayIso(undefined, c.instant), c.expectedYmd, `todayIso for ${c.liveTz}`);
			assert.equal(
				resolveClinicTodayDateKey(undefined, c.instant),
				c.expectedYmd,
				`resolveClinicTodayDateKey for ${c.liveTz}`,
			);
			assert.equal(
				getInventoryClinicTodayYmd(undefined, c.instant),
				c.expectedYmd,
				`getInventoryClinicTodayYmd for ${c.liveTz}`,
			);
		}
	});

	it("5. Мусорный IANA string / пробелы / числовой сдвиг не роняют Intl и пишут clientLogger.warn", () => {
		const warnings: string[] = [];
		const unsubscribe = clientLogger.subscribeLogs((entry) => {
			if (entry.level === "WARN" && entry.message.includes("Invalid IANA timezone")) {
				warnings.push(String(entry.message));
			}
		});
		try {
			const resolved = resolveEffectiveClinicTimezone({
				explicitTimezone: "Mars/Phobos-b135",
				activeBranchTimezone: "+05:00",
				dashboardProfileTimezone: "   ",
				draftProfileTimezone: "Europe/Samara",
			});
			assert.equal(resolved, "Europe/Samara");
			assert.equal(warnings.length, 2, "Should warn for Mars/Phobos-b135 and +05:00");

			const allInvalid = resolveEffectiveClinicTimezone({
				explicitTimezone: "Invalid/Zone-b135",
				activeBranchTimezone: "MSK+7",
				dashboardProfileTimezone: "Bad/Tz-b135",
				draftProfileTimezone: "Also/Bad-b135",
			});
			assert.equal(allInvalid, DEFAULT_CLINIC_TIMEZONE);
			assert.equal(warnings.length, 6);
		} finally {
			unsubscribe();
		}
	});

	it("6. readActiveBranchTimezoneFromQueryClient изолирует ветки по orgId и игнорирует 'all'", () => {
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
		qc.setQueryData(clinicQueryKeys.network.branches(ORG_ID), [
			{ id: BRANCH_VLAD_ID, timezone: "Asia/Vladivostok" },
			{ id: "all", timezone: "UTC" },
		]);
		qc.setQueryData(clinicQueryKeys.network.branches("other-org"), [
			{ id: BRANCH_VLAD_ID, timezone: "Europe/Samara" },
		]);

		assert.equal(readActiveBranchTimezoneFromQueryClient(qc, BRANCH_VLAD_ID, ORG_ID), "Asia/Vladivostok");
		assert.equal(readActiveBranchTimezoneFromQueryClient(qc, BRANCH_VLAD_ID, "other-org"), "Europe/Samara");
		assert.equal(readActiveBranchTimezoneFromQueryClient(qc, "all", ORG_ID), null);
		assert.equal(readActiveBranchTimezoneFromQueryClient(qc, null, ORG_ID), null);
		assert.equal(readActiveBranchTimezoneFromQueryClient(qc, "unknown-branch", ORG_ID), null);
		qc.clear();
	});

	it("7. Реактивный хук и живые компоненты (WhatsAppMessageBubble, InstallmentsScheduleTable) игнорируют грязный черновик", () => {
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
		qc.setQueryData(clinicQueryKeys.network.branches(ORG_ID), [
			{ id: BRANCH_VLAD_ID, timezone: "Asia/Vladivostok" },
			{ id: BRANCH_SAMARA_ID, timezone: "Europe/Samara" },
		]);

		useAppStore.setState({
			activeClinicId: BRANCH_VLAD_ID,
			dashboard: buildDashboardWithProfileTimezone("Europe/Moscow"),
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: "Europe/Moscow",
			},
		});

		const Probe: React.FC<{ readonly explicit?: string | undefined }> = ({ explicit }) =>
			React.createElement("span", { "data-tz": useEffectiveClinicTimezone(explicit) }, useEffectiveClinicTimezone(explicit));

		const probeBranchHtml = renderToStaticMarkup(
			React.createElement(QueryClientProvider, { client: qc }, React.createElement(Probe)),
		);
		assert.ok(probeBranchHtml.includes('data-tz="Asia/Vladivostok"'));

		const probeExplicitHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(Probe, { explicit: "Europe/Samara" }),
			),
		);
		assert.ok(probeExplicitHtml.includes('data-tz="Europe/Samara"'));

		// 2026-12-31T20:30:00Z -> Vladivostok: 06:30 (01.01.2027), Moscow: 23:30 (31.12.2026)
		const msg: ChatMessage = {
			id: "msg-b135",
			sender: "patient",
			text: "Тестовое сообщение",
			timestamp: "2026-12-31T20:30:00.000Z",
		};
		const bubbleHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(WhatsAppMessageBubble, { msg }),
			),
		);
		assert.ok(bubbleHtml.includes("06:30"), `Expected 06:30 in Vladivostok branch, got: ${bubbleHtml}`);
		assert.equal(bubbleHtml.includes("23:30"), false);

		const plan: InstallmentPlan = {
			id: "plan-b135",
			contractNumber: "РАС-2026/135",
			patientId: "pat-b135",
			patientName: "Тест Пациент",
			treatmentTitle: "Тестовый план лечения",
			totalAmountKopecks: 1_000_000,
			downPaymentKopecks: 500_000,
			monthsCount: 2,
			monthlyPaymentKopecks: 250_000,
			startDateIso: "2026-12-31T20:30:00.000Z",
			paidAmountKopecks: 500_000,
			remainingDebtKopecks: 500_000,
			overdueDebtKopecks: 0,
			createdAtIso: "2026-12-31T20:30:00.000Z",
			status: "due",
			schedule: [
				{
					id: "tr-1",
					paymentNumber: 1,
					title: "Транш 1",
					dueDateIso: "2026-12-31T20:30:00.000Z",
					amountKopecks: 500_000,
					paidKopecks: 0,
					status: "due",
				},
			],
		};
		const tableHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(InstallmentsScheduleTable, {
					plan,
					onInitiateQuickPay: () => {},
				}),
			),
		);
		assert.ok(tableHtml.includes("01.01.2027"), `Expected 01.01.2027 in Vladivostok branch, got: ${tableHtml}`);
		assert.equal(tableHtml.includes("31.12.2026"), false);

		qc.clear();
	});
});
