/**
 * ТРИ РАЗРЕЗА ОТЧЁТОВ ДОХОДЯТ ДО ВЛАДЕЛЬЦА КЛИНИКИ, А НЕ ТОЛЬКО СЧИТАЮТСЯ.
 * SSOT: ExecutiveDashboard и канонические разрезы аналитики.
 *
 * Запуск (из apps/web):
 *   node --import tsx --import ./testCssStub.mjs --test \
 *     src/tests/managerReportSlicesReachTheOwner.test.ts
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { operatorReadableErrorDetail } from "../AppHelpers.js";
import {
	ExecutiveDashboard,
	resolveExecutiveDashboardVisibility,
} from "../components/analytics/ExecutiveDashboard.js";
import { requestDoctorPayouts } from "../components/analytics/DoctorPayrollReport.js";
import { denteClinicalReadHeaders } from "../lib/denteRequestHeaders.js";
import { fetchManagerialPnl } from "../lib/managerialPnlApi.js";
import { AnalyticsSubDashboards } from "../pages/analyticsDashboard/AnalyticsSubDashboards.js";

const CLINIC_TOKEN = "clinic-token-reports-0001";
const STAFF_TOKEN = "staff-token-reports-0001";

before(() => {
	const store = new Map<string, string>([
		["dente_clinic_token", CLINIC_TOKEN],
		["dente_staff_token", STAFF_TOKEN],
	]);
	const storage = {
		getItem: (key: string) => store.get(key) ?? null,
		setItem: (key: string, value: string) => void store.set(key, value),
		removeItem: (key: string) => void store.delete(key),
		clear: () => void store.clear(),
	};
	Reflect.set(globalThis, "localStorage", storage);
	Reflect.set(globalThis, "sessionStorage", storage);
	if (typeof Reflect.get(globalThis, "window") === "undefined") {
		Reflect.set(globalThis, "window", {
			location: { origin: "https://crm.example.ru", search: "", hash: "" },
			localStorage: storage,
			sessionStorage: storage,
		});
	}
});

function sliceRefusalText(subject: string, detail: string | null): string {
	const readable = operatorReadableErrorDetail(detail);
	const cause = readable ? readable.replace(/\s*[.;]\s*$/, "") : "сервер отказал без объяснения";
	return `${subject} не построен: ${cause}. Нажмите «Обновить». Если отказ повторяется — войдите в рабочий кабинет клиники заново, этот раздел закрыт входом.`;
}

const PERIOD = { from: "2026-07-01", to: "2026-07-31" } as const;
const LOOKS_LIKE_AN_INSTANT = /T\d{2}(:|%3A)\d{2}|\dZ|%2B\d{2}(:|%3A)\d{2}/;

type CapturedRequest = { url: string; headers: Record<string, string> };

async function captureRequests(
	browserZone: string,
	body: unknown,
	run: () => Promise<unknown>,
): Promise<CapturedRequest[]> {
	const realFetch = globalThis.fetch;
	const zoneWasSet = Object.hasOwn(process.env, "TZ");
	const previousZone = process.env.TZ;
	const captured: CapturedRequest[] = [];

	process.env.TZ = browserZone;
	const mockFetch: typeof globalThis.fetch = async (input, init) => {
		const normalized: Record<string, string> = {};
		new Headers(init?.headers ?? {}).forEach((value, key) => {
			normalized[key.toLowerCase()] = value;
		});
		captured.push({
			url: typeof input === "string" ? input : String(input),
			headers: normalized,
		});
		return new Response(JSON.stringify(body), {
			status: 200,
			headers: { "content-type": "application/json" },
		});
	};
	globalThis.fetch = mockFetch;

	try {
		await run();
	} finally {
		globalThis.fetch = realFetch;
		if (zoneWasSet && previousZone !== undefined) process.env.TZ = previousZone;
		else delete process.env.TZ;
	}
	return captured;
}

const emptyPnlResponse = {
	data: {
		period: PERIOD,
		grossRevenueKopecks: 0,
		collectedRevenueKopecks: 0,
		refundsKopecks: 0,
		materialsCostKopecks: 0,
		labCostKopecks: 0,
		payrollCostKopecks: 0,
		operatingExpensesKopecks: 0,
		netProfitKopecks: 0,
		marginPct: 0,
	},
};

describe("разрезы отчётов управляющего доходят до владельца", () => {
	test("каждый разрез уходит на свой адрес, календарной датой и без пояса браузера", async () => {
		const headers = denteClinicalReadHeaders();
		const asked = async (zone: string) => {
			const requests: CapturedRequest[] = [];
			requests.push(
				...(await captureRequests(zone, emptyPnlResponse, () =>
					fetchManagerialPnl(headers, PERIOD),
				)),
			);
			requests.push(
				...(await captureRequests(zone, { doctors: [], totals: null }, () =>
					requestDoctorPayouts(PERIOD, {}),
				)),
			);
			return requests.map((request) => request.url);
		};

		const fromMoscow = await asked("Europe/Moscow");
		assert.deepEqual(
			fromMoscow,
			[
				"/api/reports/pnl?from=2026-07-01&to=2026-07-31",
				"/api/v1/payroll/calculations?from=2026-07-01&to=2026-07-31",
			],
			"адрес разреза изменился или запрос перестал уходить: владелец снова не увидит этот разрез",
		);

		for (const zone of ["Asia/Kamchatka", "America/New_York"]) {
			assert.deepEqual(
				await asked(zone),
				fromMoscow,
				`запрос зависит от пояса браузера (${zone}): границы периода снова считает браузер`,
			);
		}
		for (const url of fromMoscow) {
			assert.equal(
				LOOKS_LIKE_AN_INSTANT.test(url),
				false,
				`в адрес вернулось мгновение вместо календарной даты: ${url}`,
			);
		}
	});

	test("каждый запрос несёт заголовки охраны (Authorization, clinicToken, staffToken) — без них клиника получает 403", async () => {
		const headers = denteClinicalReadHeaders();
		const requests: CapturedRequest[] = [
			...(await captureRequests("Europe/Moscow", emptyPnlResponse, () =>
				fetchManagerialPnl(headers, PERIOD),
			)),
			...(await captureRequests("Europe/Moscow", { doctors: [], totals: null }, () =>
				requestDoctorPayouts(PERIOD, {}),
			)),
		];

		assert.equal(requests.length, 2);
		for (const request of requests) {
			assert.equal(request.headers["x-dente-clinic-token"], CLINIC_TOKEN);
			assert.equal(request.headers["x-dente-staff-token"], STAFF_TOKEN);
			assert.equal(request.headers.authorization, `Bearer ${STAFF_TOKEN}`);
		}
	});

	test("канонический пульт ExecutiveDashboard рендерит вкладки отчётов и скрывает лишнее в solo_doctor / для ресепшена", () => {
		const ownerVisibility = resolveExecutiveDashboardVisibility({
			clinicMode: "multi_chair",
			selectedWorkspaceRole: "owner",
			hasPayrollModule: true,
			hasMultipleChairs: true,
		});
		assert.equal(ownerVisibility.showPayrollTab, true);
		assert.equal(ownerVisibility.showChairsTab, true);
		assert.equal(ownerVisibility.showPnlButton, true);

		const soloVisibility = resolveExecutiveDashboardVisibility({
			clinicMode: "solo_doctor",
			selectedWorkspaceRole: "doctor",
			hasPayrollModule: true,
			hasMultipleChairs: false,
		});
		assert.equal(soloVisibility.showPayrollTab, false);
		assert.equal(soloVisibility.showChairsTab, false);
		assert.equal(soloVisibility.showPnlButton, true);

		const registrarVisibility = resolveExecutiveDashboardVisibility({
			clinicMode: "multi_chair",
			selectedWorkspaceRole: "registrar",
			hasPayrollModule: true,
			hasMultipleChairs: true,
		});
		assert.equal(registrarVisibility.showPayrollTab, false);
		assert.equal(registrarVisibility.showPnlButton, false);

		const html = renderToStaticMarkup(
			React.createElement(ExecutiveDashboard, {
				period: "month",
				onPeriodChange: () => {},
			}),
		);
		assert.equal(html.includes('data-testid="executive-export-csv-btn"'), true);
		assert.equal(html.includes('data-testid="executive-tab-rebooking"'), true);
		assert.equal(html.includes('data-testid="executive-tab-receivables"'), true);
	});

	test("отказ сервера показан по-русски, с причиной и следующим шагом", () => {
		const readable = sliceRefusalText(
			"Список должников",
			"Даты периода не разобраны.",
		);
		assert.match(readable, /Список должников не построен/);
		assert.match(readable, /Даты периода не разобраны/);
		assert.match(
			readable,
			/Обновить/,
			"в отказе нет следующего шага — это код ответа русскими словами",
		);

		const technical = sliceRefusalText(
			"Разрез по услугам",
			"TypeError: Failed to fetch",
		);
		assert.ok(
			!technical.includes("Failed to fetch"),
			"техническая строка ушла на экран владельцу",
		);
		assert.match(technical, /сервер отказал без объяснения/);
		assert.match(technical, /Обновить/);

		assert.match(
			sliceRefusalText("Разрез загрузки", null),
			/сервер отказал без объяснения/,
		);
	});

	test("точка входа владельца на месте: раздел reports рендерит канонический ExecutiveDashboard", () => {
		const reportsHtml = renderToStaticMarkup(
			React.createElement(AnalyticsSubDashboards, {
				analyticsSection: "reports",
				setAnalyticsSection: () => {},
				dateRange: "month",
				setDateRange: () => {},
				isMarketingRoiOpen: false,
				setIsMarketingRoiOpen: () => {},
				isFinancialAnalyticsOpen: false,
				setIsFinancialAnalyticsOpen: () => {},
			}),
		);
		assert.equal(
			reportsHtml.includes('data-testid="executive-export-csv-btn"'),
			true,
			"раздел reports обязан отрисовывать канонический ExecutiveDashboard",
		);

		const operationalHtml = renderToStaticMarkup(
			React.createElement(AnalyticsSubDashboards, {
				analyticsSection: "operational",
				setAnalyticsSection: () => {},
				dateRange: "month",
				setDateRange: () => {},
				isMarketingRoiOpen: false,
				setIsMarketingRoiOpen: () => {},
				isFinancialAnalyticsOpen: false,
				setIsFinancialAnalyticsOpen: () => {},
			}),
		);
		assert.equal(
			operationalHtml.includes('data-testid="executive-tab-chairs"'),
			true,
		);
	});
});
