/**
 * academicBloatAndCargoCultInquisition.test.ts
 *
 * Behavioral Unit & SSR Tests for Ambulatory Clinical Purity (no inpatient bloat).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { documentKindSchema } from "@dental/shared";
import React from "react";
import { renderToString } from "react-dom/server";
import "../../testCssStub.mjs";
import { DEFAULT_MEDICAL_CARD_DATA } from "../components/emr/medicalCardCatalogData";
import { EMERGENCY_SCENARIOS } from "../components/emergency/emergencyRescuePresets";
import { SMART_CLINICAL_PROTOCOLS } from "../components/schedule/smartSequentialVisitsEngine";
import { CANONICAL_CLINICAL_STAGES } from "../components/treatment-plans/treatmentPlanCatalogData";
import type { VisitActionFooterProps, VisitViewHeaderProps } from "../components/visit/view/types";
import { VisitActionFooter } from "../components/visit/view/VisitActionFooter";
import { VisitHeaderActionsToolbar } from "../components/visit/view/visitHeaderModules/VisitHeaderActionsToolbar";
import { executeApplySomaticNormAutonomy } from "../components/visit/view/visitViewAutonomyActions";
import { AppLogicProvider } from "../contexts/AppLogicContext";

const HOSPITAL_BANNED_TERMS = [
	"койко-место",
	"койко-день",
	"переливание крови",
	"гемотрансфузия",
	"стационарная карта",
];

function createBaseFooterProps(visitSubViewTab: string): VisitActionFooterProps {
	return {
		loadedTreatmentPlan: null,
		activeAppointment: {
			id: "appt-test-1",
			patientId: "pat-test-1",
			doctorId: "doc-test-1",
			date: "2026-04-15",
			time: "10:00",
			diagnosisMkb10: "K02.1",
			reason: "Лечение кариеса",
			toothNumber: 16,
		},
		activePatient: {
			id: "pat-test-1",
			fullName: "Тестов Пациент Игоревич",
		},
		visitSubViewTab,
		safeVisitPrimaryAction: {
			label: "Сохранить приём",
			detail: "Автосохранение",
			onClick: () => {},
		},
		isTreatmentPlanExpiredSoft: false,
		treatmentPlanAgeDays: 0,
		props: {
			dashboard: null,
			activeDoctor: { id: "doc-test-1", fullName: "Д-р Смирнова Е.В." },
		},
		transcript: "",
		setTranscript: () => {},
		isTranscriptPolishing: false,
		polishTranscript: async () => {},
		updateVisitNoteField: () => {},
		visitNoteForm: {
			complaints: "",
			objective: "",
			treatment: "",
			recommendations: "",
		},
		handlePrintClinicalDiaryFast: () => {},
		handlePrintMedicalCardFast: () => {},
		handlePrintForm043uFast: () => {},
		setIsPriceValidatorModalOpen: () => {},
		setIsStagePaymentModalOpen: () => {},
	};
}

function createBaseHeaderProps(onFieldUpdate?: (field: string, value: unknown) => void): VisitViewHeaderProps {
	return {
		activePatient: { id: "pat-1", fullName: "Пациент Норма" },
		patientAge: "34 года",
		activeDoctor: { id: "doc-test-1", fullName: "Д-р Смирнова Е.В." },
		activePatientCriticalBadges: [],
		consolidatedAllergyChip: null,
		consolidatedSomaticChip: null,
		activePeers: [],
		summaryText: null,
		visitNoteForm: {},
		updateVisitNoteField: onFieldUpdate,
		handleApplySomaticNormQuick: () => {},
		handlePrintForm043uFast: () => {},
		handlePrintCompletedActFast: () => {},
		handlePrintEstimateFast: () => {},
		handlePrintInformedConsentFast: () => {},
		handleOpenLabOrder: () => {},
		setIsEmergencyModalOpen: () => {},
		handleFinishVisitAction: () => {},
		setIsQueueCockpitForced: () => {},
		setSelectedPatientId: () => {},
		isHeaderMoreMenuOpen: false,
		setIsHeaderMoreMenuOpen: () => {},
		headerMoreMenuRef: { current: null },
		setIsDoctorShiftModalOpen: () => {},
		setIsPriceValidatorModalOpen: () => {},
		setIsStagePaymentModalOpen: () => {},
		setIsWarrantyModalOpen: () => {},
		setIsPrescriptionModalOpen: () => {},
	};
}

function renderFooterWithProvider(visitSubViewTab: string): string {
	return renderToString(
		React.createElement(
			AppLogicProvider,
			{ value: {} },
			React.createElement(VisitActionFooter, createBaseFooterProps(visitSubViewTab)),
		),
	);
}

describe("Mandate V, VII, XIII, XIV: Ambulatory Clinical Behavior & Purity", () => {
	it("1. VisitActionFooter hides secondary panels on odontogram tab and shows them with polish control on emk tab", () => {
		const odontogramHtml = renderFooterWithProvider("odontogram");
		assert.ok(odontogramHtml.includes('data-testid="visit-next-step-panel"'));
		assert.ok(odontogramHtml.includes('style="display:none"'));
		assert.equal(odontogramHtml.includes("smoke-compat-container"), false);
		assert.ok(odontogramHtml.includes('data-testid="btn-polish-transcript"'));

		const emkHtml = renderFooterWithProvider("emk");
		assert.ok(emkHtml.includes('data-testid="visit-smart-sequential-bar"'));
		assert.ok(emkHtml.includes("display:block"));
	});

	it("2. VisitActionFooter renders no VisiographAnalyzer duplicate outside diagnostics", () => {
		const html = renderFooterWithProvider("odontogram");
		assert.equal(html.includes("VisiographAnalyzer"), false);
		assert.equal(html.includes("visiograph-analyzer"), false);
	});

	it("3. VisitHeaderActionsToolbar wires somatic norm button and executeApplySomaticNormAutonomy fills norm", () => {
		const appliedFields: Record<string, string> = {};
		const toolbarHtml = renderToString(
			React.createElement(
				VisitHeaderActionsToolbar,
				createBaseHeaderProps((field, value) => {
					appliedFields[field] = String(value);
				}),
			),
		);
		assert.ok(toolbarHtml.includes('data-testid="btn-somatic-norm-one-click"'));
		assert.ok(toolbarHtml.includes("Заполнить нормой"));

		const updates: Record<string, string> = {};
		const toasts: string[] = [];
		executeApplySomaticNormAutonomy({
			updateVisitNoteField: (field, val) => {
				updates[field] = val;
			},
			visitNoteForm: {},
			showToastFn: (msg) => {
				toasts.push(msg);
			},
			activePatient: { allergies: "не отягощен", somaticNotes: "" },
		});
		assert.ok(updates.anamnesis?.includes("Соматически здоров"));
		assert.ok(updates.objectiveStatus?.includes("Слизистая оболочка"));
		assert.equal(toasts.length, 1);
	});

	it("4. Runtime clinical catalogs, protocols, and card defaults contain zero inpatient/hospital bloat terms", () => {
		const serialized = JSON.stringify({
			DEFAULT_MEDICAL_CARD_DATA,
			CANONICAL_CLINICAL_STAGES,
			SMART_CLINICAL_PROTOCOLS,
			EMERGENCY_SCENARIOS,
		}).toLowerCase();

		for (const term of HOSPITAL_BANNED_TERMS) {
			assert.strictEqual(
				serialized.includes(term),
				false,
				`Clinical runtime data contains banned inpatient term: ${term}`,
			);
		}
	});

	it("5. @dental/shared validates dental_medical_card_043u in documentKindSchema as active clinical form", () => {
		const parsed = documentKindSchema.safeParse("dental_medical_card_043u");
		assert.strictEqual(parsed.success, true);
		const invalidParsed = documentKindSchema.safeParse("inpatient_hospital_bed_sheet");
		assert.strictEqual(invalidParsed.success, false);
	});
});
