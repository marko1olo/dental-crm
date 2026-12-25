/**
 * ═══════════════════════════════════════════════════════════════════════════
 * milestone3DataPurityInquisition.test.ts
 *
 * Inquisitor Verification Suite for Milestone 3 (Data Purity & Zero Mocks):
 * - Mandate 8f & 8am: 100% Honesty, Zero Hardcoded Fallbacks & Silent Dummy Data.
 * - Mandate 8wy: Strict Isolation of Production from Demo Showcase Data.
 * - Mandate 8e: Clinician & Solo Doctor Autonomy (Honest Empty States).
 * ═══════════════════════════════════════════════════════════════════════════
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TreatmentPipeline } from "../pages/coordinator/TreatmentPipeline";
import { DoctorPayrollStudioModal } from "../components/payroll/DoctorPayrollStudioModal";
import { setRuntimeDemoMode } from "../lib/demoMode";
import {
	executeFastPrintCompletedAct,
	executeFastPrintTreatmentPlanEstimate,
} from "../components/visit/view/fastPrintModules/fastPrintConsentAndMemoBuilder";
import { extractClinicRequisites } from "../components/visit/view/fastPrintModules/fastPrintDiaryBuilder";

function captureIframeWrite(run: () => void): string {
	let captured = "";
	const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, "document");
	const fakeIframe = {
		style: { position: "", right: "", bottom: "", width: "", height: "", border: "" },
		title: "",
		onload: null as null | (() => void),
		contentWindow: {
			document: {
				open() {},
				write(html: string) {
					captured = html;
				},
				close() {},
			},
			focus() {},
			print() {},
		},
	};
	Object.defineProperty(globalThis, "document", {
		configurable: true,
		writable: true,
		value: {
			createElement: () => fakeIframe,
			body: {
				appendChild() {},
				contains: () => false,
				removeChild() {},
			},
		},
	});
	try {
		run();
	} finally {
		if (prevDescriptor) {
			Object.defineProperty(globalThis, "document", prevDescriptor);
		} else {
			Reflect.deleteProperty(globalThis, "document");
		}
	}
	return captured;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webSrcDir = path.resolve(__dirname, "..");

describe("Milestone 3: Data Purity & Zero Hardcoded Fallbacks Inquisition", () => {
	it("1. TreatmentPipeline renders requisites warning cleanly when clinic profile is missing", () => {
		const html = renderToStaticMarkup(React.createElement(TreatmentPipeline));
		assert.ok(
			html.includes('data-testid="pipeline-requisites-inline-notice"'),
			"Must render requisites notice when clinicInn/ogrn/address are empty",
		);
		assert.ok(
			html.includes("Реквизиты клиники не заполнены в профиле организации"),
			"Must warn when requisites are missing",
		);
	});

	it("2. DoctorPayrollStudioModal eradicates hardcoded 'ООО «Денте Стоматология»' and renders honest empty state in prod mode", () => {
		setRuntimeDemoMode(false);
		try {
			const html = renderToStaticMarkup(
				React.createElement(DoctorPayrollStudioModal, {
					isOpen: true,
					onClose: () => {},
					orders: [],
					closedPeriods: [],
				}),
			);
			assert.equal(html.includes("ООО «Денте Стоматология»"), false, "Must eradicate default ООО «Денте Стоматология»");
			assert.ok(html.includes("Нет закрытых нарядов за выбранный период"), "Must render honest EmptyState when no orders exist");
		} finally {
			setRuntimeDemoMode(null);
		}
	});

	it("3. Omnibar.tsx & WorkspaceTopBarCommandHub.tsx replace legacy HeaderGlobalSearch without dummy patients", async () => {
		const { searchPatientsQuick } = await import("../components/patients/patientSearchFuzzy");
		const matches = searchPatientsQuick([], "Иван");
		assert.deepEqual(matches, [], "Empty patient dataset must return empty search results without hardcoded samples");
		const headerIndex = await import("../components/headerModules/index");
		assert.equal("HeaderGlobalSearch" in headerIndex, false, "2FP orphan HeaderGlobalSearch must stay removed from headerModules");
	});

	it("4. Legacy TreatmentPlanPriceValidatorModal remains eradicated on disk", () => {
		const filePath = path.resolve(webSrcDir, "components/treatment-plans/validation/TreatmentPlanPriceValidatorModal.tsx");
		assert.equal(fs.existsSync(filePath), false, "Obsolete TreatmentPlanPriceValidatorModal must remain eradicated");
	});

	it("5. fastPrintConsentAndMemoBuilder eliminates synthetic prices and extracts clinicSettings cleanly", () => {
		const actHtml = captureIframeWrite(() => {
			executeFastPrintCompletedAct({
				activePatient: { id: "pat-1", fullName: "Тест Пациент" },
				activePlan: { id: "plan-1", items: [] },
				dashboard: {
					clinicSettings: {
						profile: { clinicName: "Клиника Тест", legalName: "ООО Клиника Тест", inn: "7701234567" },
					},
				},
			});
		});
		assert.ok(actHtml.includes("Услуги не выбраны"), "Must render clean empty state in completed act");
		assert.equal(actHtml.includes("1 500"), false);
		assert.equal(actHtml.includes("4 500"), false);
		assert.equal(actHtml.includes("4 800"), false);
		assert.equal(actHtml.includes("5 500"), false);
		assert.equal(actHtml.includes("12 500"), false);

		const estimateHtml = captureIframeWrite(() => {
			executeFastPrintTreatmentPlanEstimate({
				activePatient: { id: "pat-1", fullName: "Тест Пациент" },
				activePlan: { id: "plan-1", items: [] },
				dashboard: {
					clinicSettings: {
						profile: { clinicName: "Клиника Тест", legalName: "ООО Клиника Тест", inn: "7701234567" },
					},
				},
			});
		});
		assert.ok(
			estimateHtml.includes("Позиции плана лечения не указаны"),
			"Must render clean empty state in treatment plan estimate",
		);
		assert.equal(estimateHtml.includes("1 500"), false);
		assert.equal(estimateHtml.includes("12 500"), false);

		const req = extractClinicRequisites({
			clinicSettings: {
				profile: { clinicName: "Мед Дент", legalName: "ООО Мед Дент", inn: "7701234567" },
			},
		});
		assert.equal(req.clinicInn, "7701234567");
	});
});
