import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppLogicProvider, type AppLogicContextType } from "../../../contexts/AppLogicContext";
import { AdministrativeViewRouter } from "../../appLayout/viewRouterModules/AdministrativeViewRouter";
import { ClinicalViewRouter } from "../../appLayout/viewRouterModules/ClinicalViewRouter";
import {
	PatientNoShowRiskStats,
	createNewPatientFallbackRisk,
	getRiskLabel,
} from "../PatientNoShowRisk";
import { FamilyWalletSection } from "../familyWidget/FamilyWalletSection";
import { PatientTopHeader } from "../header/PatientTopHeader";

const noop = () => {};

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

describe("Clinical Workspace Fixer A — Regressions Verification (VAP-R1-*)", () => {
	it("VAP-R1-0044: PatientNoShowRiskStats shows 'Нет истории' and neutral label instead of '100%' for new patients", () => {
		const fallback = createNewPatientFallbackRisk(0);
		assert.equal(getRiskLabel("new", 0, 0), "Новый пациент: нет истории визитов");

		const html = renderToStaticMarkup(<PatientNoShowRiskStats riskData={fallback} />);
		assert.ok(html.includes("Нет истории"), "Zero-history patient must display 'Нет истории'");
		assert.equal(html.includes("100%"), false, "Zero-history patient must never show fake '100%' discipline");
		assert.ok(html.includes("Новый пациент: нет истории визитов"));
	});

	it("VAP-R1-0036: FamilyWalletSection renders 'Открыть семейный счёт' without horizontal whitespace-nowrap overflow", () => {
		const html = renderToStaticMarkup(
			<FamilyWalletSection familyData={null} isLoadingFamily={false} onOpenModal={noop} />,
		);
		const btnMatch = html.match(/<button[^>]*data-testid="widget-open-family-wallet-btn"[^>]*>[\s\S]*?<\/button>/);
		assert.ok(btnMatch, "Must render widget-open-family-wallet-btn");
		assert.ok(btnMatch[0].includes("Открыть семейный счёт"));
		assert.ok(html.includes("Сейчас открыт личный счёт."));
		assert.ok(btnMatch[0].includes("whitespace-normal"), "Button must pass whitespace-normal to wrap cleanly without clipping at 101px");
	});

	it("VAP-R1-0042 & VAP-R1-0049: PatientTopHeader omits fake UUID card number and formats Russian phone", () => {
		const html = renderToStaticMarkup(
			<PatientTopHeader
				selectedPatient={{
					id: "33e7166a-1111-4000-8000-000000000001",
					fullName: "Иванова Мария Петровна",
					phone: "+79161234567",
					birthDate: "1992-03-10",
					allergies: "",
				}}
				patientBalance={0}
				patientCoreSaveState="idle"
				patientCoreDirty={false}
				onSavePatientCore={noop}
				onOpenVisit={noop}
				onBookAppointment={noop}
				onOpenPatientCardModal={noop}
				onOpenLoyaltyModal={noop}
				onExecuteSomaticNorm={noop}
			/>,
		);
		assert.equal(html.includes("33E7166A"), false, "Must never expose raw UUID slice as card number");
		assert.ok(html.includes("+7 (916) 123-45-67"), "Must format phone consistently");
	});

	it("VAP-R1-0023 & VAP-R1-0055: AdministrativeViewRouter and ClinicalViewRouter render #schedule/#visit without splash hangs", () => {
		const scheduleHtml = renderToStaticMarkup(
			<AppLogicProvider value={mockAppLogic}>
				<AdministrativeViewRouter
					currentView="schedule"
					dashboard={null}
					patientId={null}
					activeStaffUser={null}
					activePatient={null}
					activePatientInsight={null}
					activeCommunicationTasks={null}
					activeImagingStudies={null}
					activeUsableDocuments={null}
					clinicProfileDraft={null}
					appLogicValue={null}
				/>
			</AppLogicProvider>,
		);
		assert.equal(scheduleHtml.includes("Подготовка модулей расписания"), false);
		assert.ok(scheduleHtml.includes('id="schedule"'));

		const visitHtml = renderToStaticMarkup(
			<AppLogicProvider value={mockAppLogic}>
				<ClinicalViewRouter
					currentView="visit"
					dashboard={null}
					activeStaffUser={null}
					activeVisitPatient={null}
					activePatient={null}
					activePatientInsight={null}
					activeCommunicationTasks={null}
					activeImagingStudies={null}
					activeUsableDocuments={null}
					clinicProfileDraft={null}
					appLogicValue={null}
				/>
			</AppLogicProvider>,
		);
		assert.equal(visitHtml.includes("Загрузка клинического приёма"), false);
		assert.ok(visitHtml.includes('data-testid="clinical-view-skeleton"'), "Lazy VisitView must render compact ClinicalViewSkeleton");
		assert.ok(visitHtml.includes('aria-busy="true"'), "Compact skeleton must expose aria-busy");
		assert.ok(visitHtml.includes('aria-label="Приём пациента"'), "Compact skeleton must expose localized visit workspace label");
		assert.ok(visitHtml.includes("Загружаем раздел"), "Compact skeleton must render localized loading text");
	});
});
