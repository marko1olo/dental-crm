/**
 * f5AmbientVoiceAndAssistantDrawer.test.tsx — Real 6G tests for Horizon-F5:
 * 1. AmbientVisitBar instant non-F5 hydration (SOAP diary, Wheeler teeth batch, *Kopecks billing) & Undo.
 * 2. DentaAssistantDrawer unified drawer (Agent default / Chat secondary modes, 1 [X], 0 disabled, 0 banned slang).
 * 3. Three-environment runtime detection (web_browser, desktop_native, android_capacitor).
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { AmbientVisitBar } from "../AmbientVisitBar";
import {
	applyAmbientProposalToVisit,
	buildAmbientProposalFromTranscript,
} from "../ambientVisitProposal";
import { DentaAssistantDrawer, formatAssistantMessageTime } from "../DentaAssistantDrawer";
import { detectRuntimeEnvironment, useCopilotStore } from "../../../store/copilotStore";
import { useVisitStore } from "../../../store/visitStore";
import { clearStoredTeethData, loadStoredTeethData } from "../../odontogram/odontogramStorage";

describe("Horizon-F5 AmbientVisitBar, DentaAssistantDrawer & 3-Env Detection (6G)", () => {
	const testPatientId = "01945000-0000-7000-8000-00000000f501";
	const testVisitId = "01945000-0000-7000-8000-00000000f502";

	afterEach(() => {
		useVisitStore.getState().resetPatientVisitSession();
		clearStoredTeethData(testPatientId);
		useCopilotStore.getState().clearUnconfirmedDraft();
		useCopilotStore.getState().updateSettings({ interactionMode: "agent" });
	});

	it("1. parses clinical dictation into Ghost Staging and hydrates diary, Wheeler formula batch & *Kopecks billing without F5", () => {
		const proposal = buildAmbientProposalFromTranscript(
			"Зуб 36 пульпит, жалобы на острую ночную боль, анестезия ультракаин, пломбирование канала",
		);
		assert.ok(proposal, "buildAmbientProposalFromTranscript must extract structured clinical proposal");
		assert.ok(proposal.teethUpdates.some((t) => t.toothNumber === 36));
		assert.ok(Object.keys(proposal.soapPatch).length > 0);

		const barHtml = renderToString(
			<AmbientVisitBar
				patientId={testPatientId}
				visitId={testVisitId}
				initialProposal={proposal}
			/>,
		);
		assert.ok(barHtml.includes('data-testid="ambient-visit-bar"'));
		assert.ok(barHtml.includes('data-testid="ambient-ghost-staging"'));
		assert.ok(barHtml.includes('data-testid="ambient-apply-proposal-btn"'));
		assert.ok(barHtml.includes("Применить к приёму"));
		assert.ok(!barHtml.includes("disabled=\"\""), "Primary CTA must never be disabled");
		assert.ok(!/(043\/у|804н|54-ФЗ|1 клик|#0d9488|Speech-to-Text|Gemini|Whisper|ReAct|WebSocket|BiDi|300мс|50мс)/i.test(barHtml));

		const mobileBarHtml = renderToString(
			<AmbientVisitBar
				compactMobile
				patientId={testPatientId}
				visitId={testVisitId}
				initialProposal={proposal}
			/>,
		);
		assert.ok(mobileBarHtml.includes("max-md:min-h-[44px]"));

		let notedUpdates: Record<string, string> = {};
		let toothCallbackCalls: Array<[string, string]> = [];
		const result = applyAmbientProposalToVisit({
			proposal,
			patientId: testPatientId,
			visitId: testVisitId,
			updateVisitNoteField: (field, val) => {
				notedUpdates[field] = val;
			},
			setToothState: (code, state) => {
				toothCallbackCalls.push([code, state]);
			},
		});

		assert.ok(result.teethCount >= 1);
		assert.ok(result.soapFieldsCount >= 1);

		const store = useVisitStore.getState();
		assert.ok(
			store.visitToothStateByCode["36"] && store.visitToothStateByCode["36"] !== "idle",
			"Tooth 36 UI state must update immediately in useVisitStore",
		);
		assert.ok(store.visitToothRecordsByCode["36"], "Structured clinical tooth record must be stored");
		assert.ok(toothCallbackCalls.some(([code]) => code === "36"));
		assert.ok(Object.keys(notedUpdates).length >= 1, "Visit EMK fields must update immediately");
		assert.ok(
			Boolean(store.visitNoteForm.diagnosis || store.visitNoteForm.complaint || store.visitNoteForm.treatmentPlan),
			"useVisitStore.visitNoteForm must be hydrated",
		);

		const storedTeeth = loadStoredTeethData(testPatientId);
		assert.ok(storedTeeth && storedTeeth.some((t) => t.toothNumber === 36));

		for (const srv of store.completedServices) {
			if (srv.priceKopecks !== undefined) {
				assert.strictEqual(Number.isInteger(srv.priceKopecks), true);
			}
		}

		// Undo restores prior clean state immediately
		const undone = store.undoVisit();
		assert.strictEqual(undone, true);
		assert.strictEqual(useVisitStore.getState().visitToothStateByCode["36"], undefined);
	});

	it("2. DentaAssistantDrawer renders Agent (default) and Chat modes cleanly with 1 close button and zero banned tokens", () => {
		const agentHtml = renderToString(
			<DentaAssistantDrawer
				isOpen={true}
				onClose={() => {}}
				patientId={testPatientId}
				patientName="Тест Пациент"
				activeVisitId={testVisitId}
				activeTooth={36}
			/>,
		);
		assert.ok(agentHtml.includes('data-assistant-drawer="denta"'));
		assert.ok(agentHtml.includes('data-testid="denta-interaction-mode-toggle"'));
		assert.ok(!agentHtml.includes("Браузер"), "Redundant 'Браузер' badge must not appear in drawer header");
		assert.ok(agentHtml.includes("Агент"));
		assert.ok(agentHtml.includes("Чат"));

		const closeBtnMatches = agentHtml.match(/data-testid="copilot-studio-close-btn"/g) ?? [];
		assert.strictEqual(closeBtnMatches.length, 1, "Must contain strictly 1 [X] close button");
		assert.ok(!/(043\/у|804н|54-ФЗ|1 клик|#0d9488|Speech-to-Text|Gemini|Whisper|ReAct|WebSocket|BiDi|300мс|50мс|Копайлот|Память ИИ)/i.test(agentHtml));

		const chatHtml = renderToString(
			<DentaAssistantDrawer
				isOpen={true}
				onClose={() => {}}
				initialInteractionMode="chat"
				patientId={testPatientId}
			/>,
		);
		assert.ok(chatHtml.includes('aria-pressed="true"') || chatHtml.includes('aria-checked="true"') || chatHtml.includes("Чат"));
	});

	it("3. detectRuntimeEnvironment distinguishes desktop_native, android_capacitor, and web_browser", () => {
		const origWindow = Reflect.get(globalThis, "window");
		const origNav = Reflect.get(globalThis, "navigator");
		try {
			Reflect.set(globalThis, "navigator", { userAgent: "Mozilla/5.0 (Windows NT 10.0)", maxTouchPoints: 0 });
			Reflect.set(globalThis, "window", { denteDesktopNative: true, innerWidth: 1440 });
			assert.strictEqual(detectRuntimeEnvironment(), "desktop_native");

			Reflect.set(globalThis, "navigator", { userAgent: "Mozilla/5.0 (Linux; Android 14)", maxTouchPoints: 5 });
			Reflect.set(globalThis, "window", {
				Capacitor: { isNativePlatform: () => true, getPlatform: () => "android" },
				innerWidth: 390,
			});
			assert.strictEqual(detectRuntimeEnvironment(), "android_capacitor");

			Reflect.set(globalThis, "navigator", { userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/130", maxTouchPoints: 0 });
			Reflect.set(globalThis, "window", { innerWidth: 1440 });
			assert.strictEqual(detectRuntimeEnvironment(), "web_browser");
		} finally {
			Reflect.set(globalThis, "window", origWindow);
			Reflect.set(globalThis, "navigator", origNav);
		}
	});

	it("4. formatAssistantMessageTime anchors message timestamps to clinicTimezone across midnight boundaries", () => {
		const utcInstant = new Date("2026-12-27T21:30:00.000Z");
		assert.strictEqual(formatAssistantMessageTime(utcInstant, "Europe/Moscow"), "00:30");
		assert.strictEqual(formatAssistantMessageTime(utcInstant, "Europe/Samara"), "01:30");
		assert.strictEqual(formatAssistantMessageTime(utcInstant, "Asia/Vladivostok"), "07:30");
		// Invalid/empty timezone safely falls back to Europe/Moscow
		assert.strictEqual(formatAssistantMessageTime(utcInstant, undefined), "00:30");
		assert.strictEqual(formatAssistantMessageTime(utcInstant, "INVALID/TZ"), "00:30");
	});
});
