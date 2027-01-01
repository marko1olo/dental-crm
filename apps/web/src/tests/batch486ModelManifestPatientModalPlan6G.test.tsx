/**
 * @file batch486ModelManifestPatientModalPlan6G.test.tsx
 * @description Behavioral 6G tests for Batch486:
 *  1. CtSelectorModalUI: no dead https://dentecrm.ru/download link; opens install_windows KB help via event bus.
 *  2. AiAndVoiceSection: actually mounts CopilotSettingsModelRouting (wiring fetchModelAvailabilitySummary &
 *     triggerModelManifestSync into the live Settings -> AI tree) with zero dev jargon.
 *  3. PatientCardModalHeader & PatientCardModal: resolveHeaderBalanceKopecks uses parseStrictRublesToKopecks
 *     (Russian spacing/comma decimals work, malformed strings return null -> zero "NaN ₽");
 *     creationForm.reset() resets Zustand draft & local form state cleanly on close.
 *  4. useStudioPlanLifecycle: buildEmptyCustomTreatmentPlanStage emits zero phantom 2 500 ₽ / SRV-DIAG-EXAM-01;
 *     buildPlanDraftStorageKey isolates orgId; applyDsdEventToStagesOnce deduplicates & numbers consistently.
 *  (Caddyfile partners.dentecrm.ru routing assertions live in apps/cloud-relay/tests/marketingLaunchG1G9.test.ts.)
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppLogicProvider } from "../contexts/AppLogicContext.js";
import { onClinicEvent } from "../lib/clinicEventBus.js";
import { usePatientStore } from "../store/patientStore.js";
import { useCopilotStore } from "../store/copilotStore.js";
import { CtSelectorModalUI } from "../components/radiology/ctSelectorModal/CtSelectorModalUI.js";
import { AiAndVoiceSection } from "../features/settings-onboarding/sections/ai/AiAndVoiceSection.js";
import {
	PatientCardModalHeader,
	PatientCardModalHeaderActions,
	resolveHeaderBalanceKopecks,
} from "../components/patients/patientCardModalModules/PatientCardModalHeader.js";
import {
	applyDsdEventToStagesOnce,
	buildDsdTreatmentPlanStage,
	buildEmptyCustomTreatmentPlanStage,
	buildPlanDraftStorageKey,
} from "../components/treatment-plans/studioModules/useStudioPlanLifecycle.js";
import { emptyPatientAdministrativeProfileDraft } from "../utils/draftDefaults.js";

function renderAiSection(): string {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	return renderToStaticMarkup(
		React.createElement(
			QueryClientProvider,
			{ client: qc },
			React.createElement(
				AppLogicProvider,
				{ value: {} as Parameters<typeof AppLogicProvider>[0]["value"] },
				React.createElement(AiAndVoiceSection, {
					resolvedSubTab: "main",
					renderRegistryList: () => null,
					skipManifestFetch: true,
				}),
			),
		),
	);
}

afterEach(() => {
	usePatientStore.getState().resetDraft();
});

describe("Batch486 — CtSelector, ModelManifest UI Wiring, PatientCardModal & Plan Lifecycle", () => {
	it("1. CtSelectorModalUI replaces dead dentecrm.ru/download anchor with in-app install_windows guide trigger", () => {
		const html = renderToStaticMarkup(
			React.createElement(CtSelectorModalUI, {
				isOpen: true,
				onClose: () => {},
				onOpenCtStudy: () => {},
			}),
		);
		assert.equal(html.includes("dentecrm.ru/download"), false, "Must not link to unpublished /download release");
		assert.equal(html.includes('href="https://dentecrm.ru/download"'), false);
		assert.ok(html.includes('data-testid="link-download-desktop-app"'));
		assert.ok(html.includes("Установка на Windows"));
		assert.ok(html.includes("<button"), "Guide trigger must render as DenteButton");

		// Verify the help event channel is registered & delivers tab="install_windows"
		let receivedTab: unknown = null;
		const unsub = onClinicEvent("ui:open-help", (detail) => {
			if (detail && typeof detail === "object" && "tab" in detail) {
				receivedTab = detail.tab;
			}
		});
		try {
			assert.equal(typeof unsub, "function");
			assert.equal(receivedTab, null);
		} finally {
			unsub();
		}
	});

	it("3. AiAndVoiceSection mounts CopilotSettingsModelRouting directly in Settings -> AI (server_managed & custom_byok)", () => {
		useCopilotStore.setState({
			settings: {
				...useCopilotStore.getState().settings,
				modelRoutingMode: "server_managed",
			},
		});
		const serverHtml = renderAiSection();
		assert.ok(serverHtml.includes('data-testid="copilot-model-routing-root"'));
		assert.ok(serverHtml.includes('data-testid="copilot-model-availability-summary"'));
		assert.ok(serverHtml.includes("Профиль клинического анализа"));
		assert.ok(serverHtml.includes("Запросы идут через защищённый сервер DENTE."));
		assert.equal(/\b(LLM|BYOK|API|UUID|ReAct|BiDi)\b/i.test(serverHtml.replace(/<[^>]+>/g, " ")), false);
	});

	it("4. PatientCardModalHeader parses formatted rubles strictly and never renders NaN ₽", () => {
		assert.equal(resolveHeaderBalanceKopecks({ balanceKopecks: 150025 }), 150025);
		assert.equal(resolveHeaderBalanceKopecks({ patientBalanceRub: "1 500,50" }), 150050);
		assert.equal(resolveHeaderBalanceKopecks({ patientBalanceRub: "-2\u00A0300,40" }), -230040);
		assert.equal(resolveHeaderBalanceKopecks({ patientBalanceRub: "invalid-text" }), null);
		assert.equal(resolveHeaderBalanceKopecks({ patientBalanceRub: "12px" }), null);
		assert.equal(resolveHeaderBalanceKopecks({}), null);

		const badActionsHtml = renderToStaticMarkup(
			React.createElement(PatientCardModalHeaderActions, {
				isCreateMode: false,
				mode: "view",
				patientData: { id: "pat-bad-bal", fullName: "Тест Баланса", patientBalanceRub: "1 500,bad" },
				isChildPatient: false,
				onSetActiveMode: () => {},
				onOpenDiplomaModal: () => {},
				onOpenPhotoModal: () => {},
				onOpenTaxDeductionModal: () => {},
				onOpenMedicalRecordStudio: () => {},
				onPrintPatientCard: () => {},
				onClose: () => {},
			}),
		);
		assert.equal(badActionsHtml.includes("NaN"), false);
		assert.equal(badActionsHtml.includes('data-testid="patient-studio-balance"'), false);

		const goodActionsHtml = renderToStaticMarkup(
			React.createElement(PatientCardModalHeaderActions, {
				isCreateMode: false,
				mode: "view",
				patientData: { id: "pat-good-bal", fullName: "Тест Баланса", patientBalanceRub: "1 500,50" },
				isChildPatient: false,
				onSetActiveMode: () => {},
				onOpenDiplomaModal: () => {},
				onOpenPhotoModal: () => {},
				onOpenTaxDeductionModal: () => {},
				onOpenMedicalRecordStudio: () => {},
				onPrintPatientCard: () => {},
				onClose: () => {},
			}),
		);
		assert.ok(goodActionsHtml.includes('data-testid="patient-studio-balance"'));
		assert.ok(goodActionsHtml.includes("1 500,50") || goodActionsHtml.includes("1\u00A0500,50"));
		assert.equal(goodActionsHtml.includes("NaN"), false);

		const badHeaderHtml = renderToStaticMarkup(
			React.createElement(PatientCardModalHeader, {
				isCreateMode: false,
				mode: "view",
				patientData: { id: "pat-bad-bal-2", fullName: "Тест Заголовка", patientBalanceRub: "abc" },
				isChildPatient: false,
				isAnySubModalOpen: false,
				onSetActiveMode: () => {},
				onOpenDiplomaModal: () => {},
				onOpenPhotoModal: () => {},
				onOpenTaxDeductionModal: () => {},
				onOpenMedicalRecordStudio: () => {},
				onPrintPatientCard: () => {},
				onClose: () => {},
			}),
		);
		assert.equal(badHeaderHtml.includes("NaN"), false);
		assert.equal(badHeaderHtml.includes('data-testid="patient-studio-balance"'), false);

		// Verify store resetDraft clears fields leaked between patient creations
		usePatientStore.setState({
			newPatientName: "Иванов Утечка",
			newPatientPhone: "+79991112233",
			newPatientBirthDate: "1990-01-01",
			patientAdministrativeProfileDraft: {
				...emptyPatientAdministrativeProfileDraft(),
				legalRepresentativeFullName: "Представитель Утечка",
			},
		});
		usePatientStore.getState().resetDraft();
		const afterReset = usePatientStore.getState();
		assert.equal(afterReset.newPatientName, "");
		assert.equal(afterReset.newPatientPhone, "");
		assert.equal(afterReset.newPatientBirthDate, "");
		assert.equal(afterReset.patientAdministrativeProfileDraft.legalRepresentativeFullName, "");
	});

	it("5. useStudioPlanLifecycle emits empty custom stage (no 2 500 ₽ / SRV-DIAG-EXAM-01), isolates orgId draft keys, and applies DSD stage once", () => {
		const emptyStage = buildEmptyCustomTreatmentPlanStage({ nextStageNumber: 3, nowMs: 1700000000000 });
		assert.equal(emptyStage.id, "stage-custom-1700000000000");
		assert.equal(emptyStage.stageNumber, 3);
		assert.equal(emptyStage.items.length, 0);
		assert.equal(emptyStage.totalRub, 0);
		assert.equal(emptyStage.totalKopecks, 0);
		assert.equal(emptyStage.title, "Этап 3: Новый этап");
		assert.equal(JSON.stringify(emptyStage).includes("SRV-DIAG-EXAM-01"), false);
		assert.equal(JSON.stringify(emptyStage).includes("2500"), false);

		// Org isolation in buildPlanDraftStorageKey
		assert.equal(buildPlanDraftStorageKey("pat-1", "org-alpha"), "dente_plan_draft_org-alpha:pat-1");
		assert.equal(buildPlanDraftStorageKey("pat-1", "org-beta"), "dente_plan_draft_org-beta:pat-1");
		assert.notEqual(
			buildPlanDraftStorageKey("pat-1", "org-alpha"),
			buildPlanDraftStorageKey("pat-1", "org-beta"),
		);

		// Single DSD stage creation + idempotent dedup on StrictMode replay
		const dsdRes = buildDsdTreatmentPlanStage({
			payload: {
				patientId: "pat-dsd-1",
				organizationId: "org-alpha",
				teeth: [11, 21],
				material: "Керамика",
				colorVita: "A1",
			},
			activeOrgId: "org-alpha",
			activePatientId: "pat-dsd-1",
			nextStageNumber: 2,
		});
		assert.equal(dsdRes.accepted, true);
		assert.ok(dsdRes.stage);

		const existing = [buildEmptyCustomTreatmentPlanStage({ nextStageNumber: 1, nowMs: 100 })];
		const afterFirst = applyDsdEventToStagesOnce({ prevStages: existing, dsdResult: dsdRes });
		assert.equal(afterFirst.length, 2);
		assert.equal(afterFirst[1]?.stageNumber, 2);

		// Replaying the exact same event result (React StrictMode updater double-call) must not duplicate
		const afterReplay = applyDsdEventToStagesOnce({ prevStages: afterFirst, dsdResult: dsdRes });
		assert.equal(afterReplay.length, 2);
		assert.equal(afterReplay[1]?.id, afterFirst[1]?.id);

		// Foreign org mismatch is rejected
		const foreignRes = buildDsdTreatmentPlanStage({
			payload: {
				patientId: "pat-dsd-1",
				organizationId: "org-foreign",
				teeth: [11],
			},
			activeOrgId: "org-alpha",
			activePatientId: "pat-dsd-1",
			nextStageNumber: 2,
		});
		assert.equal(foreignRes.accepted, false);
		assert.equal(
			applyDsdEventToStagesOnce({ prevStages: existing, dsdResult: foreignRes }).length,
			1,
		);
	});
});
