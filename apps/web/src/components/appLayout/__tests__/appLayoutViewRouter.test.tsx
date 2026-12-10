import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppLogicProvider, type AppLogicContextType } from "../../../contexts/AppLogicContext";
import { ViewRouterContainer } from "../viewRouterModules/ViewRouterContainer";
import type { AppViewRouterProps } from "../types";

/**
 * ViewRouterContainer — раскладка рабочей области. Данные приходят через
 * полный набор пропсов контейнера и AppLogicProvider (null dashboard для ssr-теста),
 * без выдуманных модальных флагов старой версии.
 */
const mockAppLogic: Partial<AppLogicContextType> = {
	dashboard: null,
	sortedAppointments: [],
	filteredPatients: [],
	patientInsightById: new Map(),
	patientInsightRiskLabels: new Map(),
	query: "",
	selectedPatient: null,
	money: (amount: number) => `${amount} ₽`,
	patientName: () => "Пациент",
	appointmentLabels: () => "Приём",
	shiftWarnings: new Map(),
	toDateTimeLocalValue: () => "2026-12-01T09:00",
};

const baseProps: AppViewRouterProps = {
	currentView: "schedule",
	dashboard: null,
	activeStaffUser: null,
	activeVisitPatient: null,
	activePatient: null,
	activePatientInsight: null,
	activeCommunicationTasks: null,
	activeImagingStudies: null,
	activeUsableDocuments: null,
	patientId: null,
	clinicProfileDraft: null,
	appLogicValue: null,
};

describe("ViewRouterContainer Unit Tests", () => {
	it("renders workspace container with correct view class and aria label", () => {
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
		const html = renderToString(
			<QueryClientProvider client={queryClient}>
				<AppLogicProvider value={mockAppLogic}>
					<ViewRouterContainer
						{...baseProps}
						topBar={<header id="mock-topbar">TopBar</header>}
						toastPortal={<div id="mock-toast">Toast</div>}
					/>
				</AppLogicProvider>
			</QueryClientProvider>,
		);
		queryClient.clear();

		assert.ok(html.includes('class="workspace view-schedule"'));
		assert.ok(html.includes('aria-label="Рабочая область"'));
		assert.ok(html.includes('id="mock-topbar"'));
		assert.ok(html.includes('id="mock-toast"'));
	});

	it("renders work-grid page-grid for grid-based views like patients", () => {
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
		const html = renderToString(
			<QueryClientProvider client={queryClient}>
				<AppLogicProvider value={mockAppLogic}>
					<ViewRouterContainer
						{...baseProps}
						currentView="patients"
						topBar={<header>TopBar</header>}
						toastPortal={null}
					/>
				</AppLogicProvider>
			</QueryClientProvider>,
		);
		queryClient.clear();

		assert.ok(html.includes("work-grid page-grid"));
	});
});
