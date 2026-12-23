/**
 * redteamR2Agent13Fixes.test.tsx — Mutation-killing tests for Web Red-Team Round 2 fixes:
 * RT-AG2-08 (runtimeMode cross-device isolation),
 * RT-AG2-09 (invalidateClinicDomainQueries hits ["clinic", orgId, domain, ...]),
 * RT-AG2-12 (no false pulpitis/articaine nudge on healthy tooth + selectedTeeth[] in context).
 */

import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildRemoteSettingsPayload } from "../../../store/copilotStoreDefaults";
import { invalidateClinicDomainQueries } from "../../../lib/query/clinicQueryKeys";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { useVisitStore } from "../../../store/visitStore";
import { useActivePatientWorkspaceStore } from "../../../store/useActivePatientWorkspaceStore";
import { getCurrentCopilotUiContext } from "../contextSync/contextStoreReader";
import { useCopilotContextBuilder } from "../useCopilotModules/useCopilotContextBuilder";
import type { CopilotNudge } from "../useCopilotModules/types";

describe("Red-Team Round 2 Web Fixes (RT-AG2-08, RT-AG2-09, RT-AG2-12)", () => {
	beforeEach(() => {
		useVisitStore.setState({
			visitToothStateByCode: {},
			visitAiDiagnosesByCode: {},
		});
		useActivePatientWorkspaceStore.setState({
			selectedTeethFdi: [],
		});
		useAppStore.setState({
			activeTooth: null,
			activePatientId: null,
		});
		usePatientStore.setState({
			selectedPatientId: null,
		});
	});

	it("RT-AG2-08: buildRemoteSettingsPayload never includes runtimeMode", () => {
		const payload = buildRemoteSettingsPayload({
			runtimeMode: "desktop_native",
			interactionMode: "agent",
			trustLevel: "balanced",
			showThinkingProcess: true,
			temperature: 0.2,
			contextLimitTokens: 32000,
			maskPhiData: false,
			speechEngine: "gemini_live",
			autoSaveDrafts: true,
			webSpeechSensitivity: 0.5,
			globalDictationHotkey: "Alt+D",
			autoMicOnAppointmentOpen: false,
			localDropzonePath: "",
			gloveModeTouchTarget: false,
			screenWakeLock: false,
			hapticFeedbackEnabled: false,
			speedMode: "balanced",
			showTypingAnimation: true,
			byokProvider: "gemini",
			byokApiKey: "secret",
			provider: "gemini",
			model: "gemini-2.5-flash",
			modelRoutingMode: "auto",
			byokModel: "",
			byokBaseUrl: "",
			diaryTemplate: "",
			clinicalSpecialization: "",
			customDoctorInstructions: "",
		} as Parameters<typeof buildRemoteSettingsPayload>[0]);
		assert.equal("runtimeMode" in payload, false);
		assert.equal("byokApiKey" in payload, false);
	});

	it("RT-AG2-09: invalidateClinicDomainQueries invalidates hierarchical ['clinic', orgId, domain, ...] AND legacy keys", () => {
		const calls: Array<{
			queryKey?: readonly unknown[];
			predicate?: (query: { queryKey: readonly unknown[] }) => boolean;
		}> = [];
		const mockClient = {
			invalidateQueries: (filters: {
				queryKey?: readonly unknown[];
				predicate?: (query: { queryKey: readonly unknown[] }) => boolean;
			}) => {
				calls.push(filters);
			},
		};

		invalidateClinicDomainQueries(
			mockClient,
			["appointments", "treatment-plans", "billing", "documents"],
			"pat-123",
		);

		const predicateCall = calls.find((c) => typeof c.predicate === "function");
		assert.ok(predicateCall?.predicate, "Expected hierarchical predicate invalidation");
		const pred = predicateCall.predicate;

		assert.equal(pred({ queryKey: ["clinic", "org-1", "schedule", "range"] }), true);
		assert.equal(pred({ queryKey: ["clinic", "org-1", "treatmentPlans", "pipeline"] }), true);
		assert.equal(pred({ queryKey: ["clinic", "org-1", "billing", "patientLedger", "pat-123"] }), true);
		assert.equal(pred({ queryKey: ["clinic", "org-1", "invoices", "pending"] }), true);
		assert.equal(pred({ queryKey: ["clinic", "org-1", "documents", "list"] }), true);
		assert.equal(pred({ queryKey: ["clinic", "org-1", "inventory", "items"] }), false);

		const flatKeys = calls
			.filter((c) => Array.isArray(c.queryKey))
			.map((c) => JSON.stringify(c.queryKey));
		assert.ok(flatKeys.includes(JSON.stringify(["documents-studio-patient", "pat-123"])));
		assert.ok(flatKeys.includes(JSON.stringify(["treatment-plans", "pat-123"])));
	});

	it("RT-AG2-12: selectedTeeth[] propagates to UI context and context builder runs cleanly without defaulting healthy teeth to treatment", () => {
		usePatientStore.setState({ selectedPatientId: "01945000-0000-7000-8000-000000000123" });
		useAppStore.setState({ activeTooth: 16 });
		useActivePatientWorkspaceStore.setState({ selectedTeethFdi: ["36", "37", "invalid"] });

		const uiCtx = getCurrentCopilotUiContext();
		assert.deepEqual(uiCtx.selectedTeeth, [36, 37]);

		const capturedNudges: CopilotNudge[] = [];
		const Harness: React.FC = () => {
			useCopilotContextBuilder({
				setNudges: (updater) => {
					const next = typeof updater === "function" ? updater(capturedNudges) : updater;
					capturedNudges.splice(0, capturedNudges.length, ...next);
				},
			});
			return React.createElement("div", null, "ok");
		};
		const html = renderToStaticMarkup(React.createElement(Harness));
		assert.equal(html, "<div>ok</div>");
		assert.equal(capturedNudges.length, 0);
	});
});
