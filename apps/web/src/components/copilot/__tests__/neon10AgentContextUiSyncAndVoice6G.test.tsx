import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import { denteQueryClient } from "../../../lib/queryClient";
import { useAppStore } from "../../../store/appStore";
import { useCopilotStore } from "../../../store/copilotStore";
import { usePatientStore } from "../../../store/patientStore";
import { useVisitStore } from "../../../store/visitStore";
import { UnifiedAudioClient } from "../../../services/voice/audioClient/unifiedAudioClientCore";
import { getCurrentCopilotUiContext } from "../contextSync/contextStoreReader";
import { createStreamEventHandler } from "../useCopilotModules/copilotStreamEventHandler";
import type { CopilotUiMessage } from "../useCopilotModules/types";

describe("Neon-10 Web: Full Context, SSE tool_end Sync, Live UI Navigation & Voice Mic Cleanup (6G)", () => {
	const originalInvalidate = denteQueryClient.invalidateQueries.bind(denteQueryClient);
	const invalidatedKeys: string[] = [];

	beforeEach(() => {
		invalidatedKeys.length = 0;
		denteQueryClient.invalidateQueries = (async (filters?: { queryKey?: readonly unknown[] }) => {
			if (filters?.queryKey) {
				invalidatedKeys.push(filters.queryKey.map(String).join(":"));
			}
		}) as typeof denteQueryClient.invalidateQueries;
		useAppStore.getState().setCurrentView("shift");
		useAppStore.getState().setActivePatientId(null);
		usePatientStore.getState().setSelectedPatientId(null);
		useVisitStore.getState().resetPatientVisitSession();
	});

	afterEach(() => {
		denteQueryClient.invalidateQueries = originalInvalidate;
	});

	it("1. reads full live screen, patient, role, clinicMode, clinicTimezone and schedule summary into CopilotUiContext", () => {
		const patientId = "01945000-0000-7000-8000-000000000055";
		const visitId = "01945000-0000-7000-8000-000000000066";
		const nowIso = new Date().toISOString();

		useAppStore.setState({
			currentView: "visit",
			selectedWorkspaceRole: "doctor",
			activePatientId: patientId,
			activeTooth: 36,
			activeDoctorName: "Д-р Тестов",
			dashboard: {
				activeVisit: { id: visitId, patientId },
				patients: [
					{
						id: patientId,
						fullName: "Иванова Мария",
						birthDate: "1991-03-10",
						allergies: ["Лидокаин"],
					},
				],
				appointments: [
					{
						id: "appt-1",
						patientId,
						patientName: "Иванова Мария",
						startAt: nowIso,
						status: "confirmed",
					},
				],
				clinicSettings: {
					clinicMode: "solo_doctor",
					timezone: "Europe/Samara",
					staff: [],
				},
			} as NonNullable<ReturnType<typeof useAppStore.getState>["dashboard"]>,
		});
		usePatientStore.getState().setSelectedPatientId(patientId);
		useVisitStore.getState().setVisitNoteForm({
			complaint: "Ноющая боль",
			anamnesis: "2 дня",
			objectiveStatus: "Кариозная полость",
			diagnosis: "K02.1",
			treatmentPlan: "Пломба",
		});

		const ctx = getCurrentCopilotUiContext();
		assert.equal(ctx.view, "Odontogram");
		assert.equal(ctx.patientId, patientId);
		assert.equal(ctx.activeVisitId, visitId);
		assert.equal(ctx.patientBirthDate, "1991-03-10");
		assert.equal(ctx.userRole, "doctor");
		assert.equal(ctx.clinicMode, "solo_doctor");
		assert.equal(ctx.isSoloDoctor, true);
		assert.equal(ctx.clinicTimezone, "Europe/Samara");
		assert.ok(typeof ctx.todayDateKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(ctx.todayDateKey));
		assert.ok(ctx.todayScheduleSummary?.includes("Иванова Мария"));
		assert.equal(ctx.clinicalEmkContext?.complaints, "Ноющая боль");
		assert.deepEqual(ctx.allergies, ["Лидокаин"]);
	});

	it("2. finalizes server tool_call_finished/tool_end pairs, deduplicates logs, executes navigate_crm_ui and invalidates queries", () => {
		const patientId = "01945000-0000-7000-8000-000000000077";
		let messages: CopilotUiMessage[] = [];
		const setMessages: React.Dispatch<React.SetStateAction<CopilotUiMessage[]>> = (updater) => {
			messages = typeof updater === "function" ? updater(messages) : updater;
		};
		const logsBefore = useCopilotStore.getState().toolExecutionLogs.length;

		const busEvents: string[] = [];
		const offNav = onClinicEvent("workspace:navigate", () => busEvents.push("workspace:navigate"));
		const offPat = onClinicEvent("patient:select", () => busEvents.push("patient:select"));
		const offCash = onClinicEvent("studio:open", (payload) => {
			if (payload?.studio?.kind === "cashbox") busEvents.push("studio:open:cashbox");
		});
		const offOdo = onClinicEvent("odontogram:update", () => busEvents.push("odontogram:update"));

		try {
			const handleEvent = createStreamEventHandler({
				apiBaseUrl: "",
				setPhase: () => {},
				setMessages,
				setPending: () => {},
				setProactiveAlerts: () => {},
				setWhatsappHitLCards: () => {},
				cacheNames: () => {},
			});

			handleEvent("tool_call_started", {
				name: "navigate_crm_ui",
				arguments: { targetView: "finance", patientId },
			});
			handleEvent("tool_start", {
				callId: "call-nav-1",
				tool: "navigate_crm_ui",
				args: { targetView: "finance", patientId },
			});
			const navResult = {
				success: true,
				uiAction: "navigate_crm_ui",
				targetView: "finance",
				patientId,
				patientName: "Тестовый Пациент",
				toothNumber: 36,
				openSurface: "cashbox",
				refreshQueries: ["invoices"],
			};
			handleEvent("tool_call_finished", { name: "navigate_crm_ui", result: navResult });
			handleEvent("tool_end", { callId: "call-nav-1", tool: "navigate_crm_ui", result: navResult });

			const toolMsgs = messages.filter((m) => m.kind === "tool");
			assert.equal(toolMsgs.length, 1);
			assert.equal(toolMsgs[0]?.status, "done");
			assert.equal(useAppStore.getState().currentView, "finance");
			assert.equal(usePatientStore.getState().selectedPatientId, patientId);
			assert.equal(useAppStore.getState().activeTooth, 36);
			assert.ok(busEvents.includes("workspace:navigate"));
			assert.ok(busEvents.includes("patient:select"));
			assert.ok(busEvents.includes("studio:open:cashbox"));
			assert.ok(invalidatedKeys.includes("invoices"));

			const logsAfterNav = useCopilotStore.getState().toolExecutionLogs.length;
			assert.equal(logsAfterNav - logsBefore, 2, "must log 1 running + 1 success (deduped pair)");

			handleEvent("tool_end", {
				callId: "call-tooth-2",
				tool: "update_tooth_status",
				args: { patientId, toothNumber: 16, newState: "caries" },
				result: { success: true, patientId, toothNumber: 16, newState: "caries" },
			});
			assert.ok(busEvents.includes("odontogram:update"));
			assert.ok(invalidatedKeys.includes(`odontogram:${patientId}`));
		} finally {
			offNav();
			offPat();
			offCash();
			offOdo();
		}
	});

	it("3. always returns UnifiedAudioClient from processing to idle even when stop() transcription throws", async () => {
		const client = new UnifiedAudioClient({ mode: "server_whisper", autoFallback: false });
		const seenStates: string[] = [];
		const seenErrors: string[] = [];
		client.subscribe({
			onStateChange: (next) => {
				seenStates.push(next);
			},
			onError: (err) => {
				seenErrors.push(err instanceof Error ? err.message : String(err));
			},
		});

		let disposedCalled = false;
		let cleanupCalled = false;
		Reflect.set(client, "currentMode", "server_whisper");
		Reflect.set(client, "state", "listening");
		Reflect.set(client, "streamManager", {
			stop: () => new Int16Array([10, 20, 30]),
			dispose: () => {
				disposedCalled = true;
			},
		});
		Reflect.set(client, "transport", {
			transcribePcmViaServerWhisper: async () => {
				throw new Error("Whisper 503");
			},
			cleanupBackend: () => {
				cleanupCalled = true;
			},
			clearBufferedPcmChunks: () => {},
		});

		await client.stop();
		assert.equal(client.getState(), "idle");
		assert.equal(cleanupCalled, true);
		assert.equal(disposedCalled, false);
		assert.ok(seenStates.includes("processing"));
		assert.equal(seenStates[seenStates.length - 1], "idle");
		assert.ok(seenErrors.some((e) => e.includes("Whisper 503")));
		client.dispose();
	});
});
