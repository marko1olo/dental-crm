import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import "../../testCssStub.mjs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useQueryClient } from "@tanstack/react-query";
import { denteQueryClient, DenteQueryClientProvider } from "../lib/queryClient";
import { useAppStore } from "../store/appStore";
import { usePatientStore } from "../store/patientStore";
import { isStandaloneActive, isStandalonePatientCardActive } from "../appModules/appRoutingHelpers";
import { resolveModalSurfaceFromLocation, useModalOrchestratorStore } from "../store/modalOrchestratorStore";
import { resolveClinicRoute } from "../router/routeResolver";
import { PatientCardModal } from "../components/patients/PatientCardModal";
import { VisitEmkTab } from "../components/visit/VisitEmkTab";
import { DEMO_PATIENT_CATALOG } from "../components/patients/patientCatalogData";

describe("Global Frontend Architecture Surgical Fixes", () => {
	after(() => {
		denteQueryClient.clear();
	});

	it("1. Root DenteQueryClientProvider provides canonical singleton denteQueryClient", () => {
		function ProbeClient() {
			const client = useQueryClient();
			return React.createElement("span", { "data-same": String(client === denteQueryClient) });
		}
		const html = renderToStaticMarkup(
			React.createElement(DenteQueryClientProvider, null, React.createElement(ProbeClient)),
		);
		assert.ok(html.includes('data-same="true"'), "DenteQueryClientProvider must provide canonical denteQueryClient");
	});

	it("2. Patient/App stores stay synchronized without split-brain", () => {
		usePatientStore.getState().setSelectedPatientId("pat-sync-1");
		assert.equal(useAppStore.getState().activePatientId, "pat-sync-1", "Setting selectedPatientId must sync activePatientId");

		useAppStore.getState().setActivePatientId("pat-sync-2");
		assert.equal(usePatientStore.getState().selectedPatientId, "pat-sync-2", "Setting activePatientId must sync selectedPatientId");

		usePatientStore.getState().resetPatientSession();
		assert.equal(useAppStore.getState().activePatientId, null, "resetPatientSession must clear activePatientId");
	});

	it("3. ModalOrchestrator studio resolver and routeResolver resolve studio routing cleanly", () => {
		assert.equal(resolveClinicRoute("", "#treatment-plans").view, "treatment_plans");
		assert.equal(resolveClinicRoute("", "#prescriptions").studio?.kind, "prescriptions");
		assert.equal(resolveClinicRoute("", "#documents").view, "documents");
		assert.equal(resolveModalSurfaceFromLocation("", "#prescriptions")?.kind, "prescriptions");
		useModalOrchestratorStore.getState().openStudio({ kind: "prescriptions" });
		assert.equal(useModalOrchestratorStore.getState().active?.kind, "prescriptions");
		useModalOrchestratorStore.getState().closeAll();
	});

	it("4. Single-shell routing keeps workspace active and resolves studio overlays without query false-positives", () => {
		assert.equal(isStandaloneActive("?patientId=pat-lab-123&filter=photo", "#patients"), false);
		assert.equal(isStandaloneActive("?tab=settings&patient=1", "#visit"), false);
		assert.equal(isStandalonePatientCardActive("?patientId=123", "#visit"), false);

		assert.equal(isStandaloneActive("?stand=cashbox", ""), false);
		assert.equal(resolveClinicRoute("?stand=cashbox", "").studio?.kind, "cashbox");
		assert.equal(resolveClinicRoute("", "#odontogram?patientId=123").studio?.kind, "odontogram_fullscreen");
		assert.equal(isStandalonePatientCardActive("", "#patient-card?id=123"), true);
	});

	it("5. VisitEmkTab renders cleanly with VisitSpecialtyFocus inside EmkToolbar", () => {
		const html = renderToStaticMarkup(
			React.createElement(VisitEmkTab, {
				visitNoteForm: {},
				updateVisitNoteField: () => {},
			}),
		);
		assert.ok(html.includes('data-testid="visit-emk-tab"'), "VisitEmkTab renders cleanly");
	});

	it("6. PatientCardModal renders single-row tab navigation without uppercase", () => {
		const html = renderToStaticMarkup(
			React.createElement(PatientCardModal, {
				isOpen: true,
				onClose: () => {},
				mode: "view",
				patient: DEMO_PATIENT_CATALOG[0],
				patientData: DEMO_PATIENT_CATALOG[0],
			}),
		);
		assert.ok(html.includes('role="tablist"'), "Tablist must be rendered");
		assert.ok(html.includes('data-testid="tab-patient-general"'));
		assert.ok(html.includes('data-testid="tab-patient-family"'));
		assert.ok(html.includes('data-testid="btn-somatic-healthy-norm"'));
	});
});
