import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ModalOrchestrator } from "../app/ModalOrchestrator";
import { WorkspaceStudioOverlayHost } from "../components/appLayout/WorkspaceStudioOverlayHost";
import { useModalOrchestratorStore } from "../store/modalOrchestratorStore";
import {
	PatientCardModal,
	resolvePatientCardVisibleTabs,
	toCanonicalPatient,
} from "../components/patients/PatientCardModal";
import { PatientCardSomaticAlert } from "../components/patients/patientCardModalModules/PatientCardSomaticAlert";
import { PatientCardModalHeader } from "../components/patients/patientCardModalModules/PatientCardModalHeader";
import { usePatientCardModalState, resolveMatchingPatientBalanceKopecks } from "../components/patients/patientCardModalModules/usePatientCardModalState";
import { createHealthySomaticNormProfile, evaluatePatientSafetyFlags } from "../components/patients/safetyMath";
import { useUiSurfaceStore } from "../store/uiSurfaceStore";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webSrc = path.resolve(__dirname, "..");

describe("ModalOrchestrator and PatientCard Decomposition Suite", () => {
	afterEach(() => {
		useUiSurfaceStore.getState().closeAllSurfaces();
		useModalOrchestratorStore.getState().closeAll();
	});

	it("1. ModalOrchestrator unifies legacy modal containers and renders closed cleanly", () => {
		const html = renderToStaticMarkup(React.createElement(ModalOrchestrator));
		assert.equal(html, "");
		const facadeHtml = renderToStaticMarkup(React.createElement(WorkspaceStudioOverlayHost));
		assert.equal(facadeHtml, "");
		assert.equal(html.includes("PatientCardModalSubModals"), false);
	});

	it("2. PatientCardModal is canonical SSOT without nested matryoshka submodals", () => {
		const subModalsPath = path.join(webSrc, "components/patients/patientCardModalModules/PatientCardModalSubModals.tsx");
		assert.strictEqual(fs.existsSync(subModalsPath), false, "Nested PatientCardModalSubModals matryoshka must remain removed");
		assert.ok(usePatientCardModalState);
		assert.ok(PatientCardModalHeader);

		const closedHtml = renderToStaticMarkup(
			React.createElement(PatientCardModal, {
				isOpen: false,
				onClose: () => {},
			}),
		);
		assert.equal(closedHtml, "");

		const soloTabs = resolvePatientCardVisibleTabs({ hasDentalLab: false, hasReclamations: false, isDemo: false });
		assert.equal(soloTabs.some((t) => t.id === "labOrders"), false);
		assert.equal(soloTabs.some((t) => t.id === "reclamations"), false);

		const fullTabs = resolvePatientCardVisibleTabs({ hasDentalLab: true, hasReclamations: true, isDemo: false });
		assert.equal(fullTabs.some((t) => t.id === "labOrders"), true);
		assert.equal(fullTabs.some((t) => t.id === "reclamations"), true);

		const canonical = toCanonicalPatient({ fullName: "Тестов Иван", phone: "+79991112233" });
		assert.equal(canonical.fullName, "Тестов Иван");
	});

	it("3. PatientCardSomaticAlert and flat studio overlay store preserve non-blocking depth=1 flow", () => {
		const healthyEval = evaluatePatientSafetyFlags(createHealthySomaticNormProfile());
		assert.equal(renderToStaticMarkup(React.createElement(PatientCardSomaticAlert, { safetyEvaluation: healthyEval, onOpenAnamnesis: () => {} })), "");

		const riskEval = evaluatePatientSafetyFlags({ ...createHealthySomaticNormProfile(), hasArticaineAllergy: true });
		const alertHtml = renderToStaticMarkup(
			React.createElement(PatientCardSomaticAlert, {
				safetyEvaluation: riskEval,
				onOpenAnamnesis: () => {},
			}),
		);
		assert.equal(alertHtml.includes('data-testid="patient-card-modal-somatic-banner"'), true);

		useUiSurfaceStore.getState().openPrimaryModal("loyalty", { patientId: "pat-1" });
		assert.equal(useUiSurfaceStore.getState().primaryModal?.id, "loyalty");
	});

	it("4. resolveMatchingPatientBalanceKopecks enforces fail-closed patientId matching and supports cross-tab balance payloads", () => {
		// Fail-closed negatives: missing/empty/foreign patientId or unset currentPatientId must never mutate card balance
		assert.equal(resolveMatchingPatientBalanceKopecks("pat-1", { newBalanceKopecks: 50_000 }), null);
		assert.equal(resolveMatchingPatientBalanceKopecks("pat-1", { patientId: "", newBalanceKopecks: 50_000 }), null);
		assert.equal(resolveMatchingPatientBalanceKopecks("pat-1", { patientId: "   ", newBalanceKopecks: 50_000 }), null);
		assert.equal(resolveMatchingPatientBalanceKopecks("pat-1", { patientId: "pat-2", newBalanceKopecks: 50_000 }), null);
		assert.equal(resolveMatchingPatientBalanceKopecks(undefined, { newBalanceKopecks: 50_000 }), null);
		assert.equal(resolveMatchingPatientBalanceKopecks("", { patientId: "", newBalanceKopecks: 50_000 }), null);
		assert.equal(resolveMatchingPatientBalanceKopecks("pat-1", null), null);
		assert.equal(resolveMatchingPatientBalanceKopecks("pat-1", { patientId: "pat-1", newBalanceKopecks: Number.NaN }), null);
		assert.equal(resolveMatchingPatientBalanceKopecks("pat-1", { patientId: "pat-1", newBalanceRub: Number.POSITIVE_INFINITY }), null);
		assert.equal(resolveMatchingPatientBalanceKopecks("pat-1", { patientId: "pat-1" }), null);

		// Matching positives: zero balance, family wallet newBalanceRub, cross-tab balanceKopecks/balanceRub
		assert.deepEqual(resolveMatchingPatientBalanceKopecks("pat-1", { patientId: "pat-1", newBalanceKopecks: 0 }), {
			patientId: "pat-1",
			balanceKopecks: 0,
		});
		assert.deepEqual(resolveMatchingPatientBalanceKopecks("pat-1", { patientId: " pat-1 ", newBalanceRub: 1234.56 }), {
			patientId: "pat-1",
			balanceKopecks: 123456,
		});
		assert.deepEqual(resolveMatchingPatientBalanceKopecks("pat-1", { patientId: "pat-1", balanceKopecks: -50_000 }), {
			patientId: "pat-1",
			balanceKopecks: -50_000,
		});
		assert.deepEqual(resolveMatchingPatientBalanceKopecks("pat-1", { patientId: "pat-1", balanceRub: -500 }), {
			patientId: "pat-1",
			balanceKopecks: -50_000,
		});
	});
});
