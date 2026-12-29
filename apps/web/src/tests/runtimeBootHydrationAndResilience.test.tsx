/**
 * runtimeBootHydrationAndResilience.test.tsx
 *
 * Real behavioral & SSR/DOM tests for Neon-3 fixes:
 * 1. Optional subsystem 503 isolation (/api/speech/*, /api/agent/*) from global offline CircuitBreaker & toast wording.
 * 2. Unified AppBootState (no broken Flexbox order splitting stethoscope & DENTE, no "кэшированные", no truncate ellipsis).
 * 3. Deterministic URL patientId extraction & ModalOrchestrator store hydration (#copilot?patientId=..., #rvg-capture?patientId=...).
 * 4. Visit draft autosave ID guards (NIL_UUID, "no-active-visit", non-UUID) & sanitizeDashboardActiveVisit.
 * 5. Sidebar single-active-item invariant on #visit / #marketing / #documents, no 🚀 emoji, Sentence case TopBar date, non-blocking OverlayLoadingFallback & GlobalToast modal placement.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Dashboard } from "@dental/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppLoadingState } from "../AppBootState";
import { createOfflineFallbackDashboard } from "../services/offline/offlineStorage";
import { GlobalToastView } from "../components/GlobalToast";
import { onClinicEvent } from "../lib/clinicEventBus";
import {
	CIRCUIT_BREAKER_FAILURE_THRESHOLD,
	CircuitBreaker,
	globalCircuitBreaker,
	isOptionalSubsystemUrl,
	resilientFetch,
} from "../lib/resilience/apiClientResilience";
import {
	extractPatientIdFromLocation,
	resolveClinicRoute,
	resolvedClinicRouteToAppView,
} from "../router/routeResolver";
import {
	resolveModalSurfaceFromLocation,
	useModalOrchestratorStore,
} from "../store/modalOrchestratorStore";
import { usePatientStore } from "../store/patientStore";
import { useAppStore } from "../store/appStore";
import { useActivePatientWorkspaceStore } from "../store/useActivePatientWorkspaceStore";
import {
	OverlayLoadingFallback,
	resolveOrchestratorMetadata,
} from "../app/orchestratorModules/orchestratorShared";
import {
	isPersistableVisitId,
	NIL_VISIT_UUID,
	useVisitAutosave,
} from "../hooks/domains/visit/useVisitAutosave";
import { emptyVisitNoteForm } from "../AppHelpers";
import { sanitizeDashboardActiveVisit } from "../hooks/domains/useDashboardLoaderLogic";
import { SidebarNavList } from "../workspaceShellModules/SidebarNavList";
import { appViews } from "../utils/routeUtils";
import { formatTopBarDateSentenceCase } from "../workspaceShellModules/topBarModules/workspaceTopBarTypes";
import { WorkspaceTopBarStatusAndSearch } from "../workspaceShellModules/topBarModules/WorkspaceTopBarStatusAndSearch";
import { TopBarClinicSelector } from "../components/appLayout/topBarModules/TopBarClinicSelector";
import { ProgressiveSetupChecklistWidget } from "../features/settings-onboarding/onboarding/ProgressiveSetupChecklistWidget";

afterEach(() => {
	globalCircuitBreaker.reset();
	useModalOrchestratorStore.setState({
		active: null,
		backStack: [],
		boundPatientId: null,
		openedFromLocation: false,
		openedAtLocation: null,
	});
	usePatientStore.getState().setSelectedPatientId(null);
	useAppStore.getState().setActivePatientId(null);
	useActivePatientWorkspaceStore.getState().setActivePatientId(null);
});

describe("Neon-3 Runtime Boot, 503 Isolation, Autosave 404 Guard & URL Hydration", () => {
	it("1. 503 on optional subsystems (/api/speech/*, /api/agent/memory) does NOT retry-storm or trip global offline mode", async () => {
		assert.equal(isOptionalSubsystemUrl("/api/speech/gateway-health"), true);
		assert.equal(isOptionalSubsystemUrl("http://127.0.0.1:5173/api/speech/on-device/status"), true);
		assert.equal(isOptionalSubsystemUrl("/api/agent/memory"), true);
		assert.equal(isOptionalSubsystemUrl("/api/settings/doctor-preferences"), true);
		assert.equal(isOptionalSubsystemUrl("/api/dashboard"), false);
		assert.equal(isOptionalSubsystemUrl("/api/visits/123/draft/autosave"), false);

		globalCircuitBreaker.reset();
		const capturedToasts: string[] = [];
		const unsubToast = onClinicEvent("toast:show", (detail) => {
			if (detail && typeof detail === "object" && "text" in detail && typeof detail.text === "string") {
				capturedToasts.push(detail.text);
			}
		});

		try {
			let fetchCalls = 0;
			const stub503: typeof fetch = async () => {
				fetchCalls += 1;
				return new Response(JSON.stringify({ error: "ServiceUnavailable" }), {
					status: 503,
					headers: { "Content-Type": "application/json" },
				});
			};

			const optionalUrls = [
				"/api/speech/gateway-health",
				"/api/speech/on-device/status",
				"/api/agent/memory",
				"/api/settings/doctor-preferences",
			];
			for (let round = 0; round < 4; round += 1) {
				for (const url of optionalUrls) {
					const res = await resilientFetch(url, undefined, {
						fetchFn: stub503,
						maxRetries: 3,
						retryDelays: [1, 1, 1],
						applyJitter: false,
					});
					assert.equal(res.status, 503);
				}
			}

			// 4 rounds * 4 endpoints = exactly 16 calls (0 retries on optional subsystems!)
			assert.equal(fetchCalls, 16, "Optional subsystem 503 must NOT retry 3x");
			assert.equal(globalCircuitBreaker.getState(), "closed", "Global CRM must stay online");
			assert.equal(globalCircuitBreaker.getStatus().consecutiveFailures, 0);
			assert.equal(capturedToasts.length, 0, "Must NOT emit offline toast on optional 503");

			// Role 403 on settings/analytics also never trips global offline breaker
			const stub403: typeof fetch = async () => new Response("{}", { status: 403 });
			const res403 = await resilientFetch("/api/analytics/pnl", undefined, {
				fetchFn: stub403,
				maxRetries: 1,
				retryDelays: [1],
				applyJitter: false,
			});
			assert.equal(res403.status, 403);
			assert.equal(globalCircuitBreaker.getState(), "closed");
		} finally {
			unsubToast();
		}
	});

	it("2. Real core outage trips CircuitBreaker with clinical Russian copy (no 'кэша') and a 'Повторить' action", () => {
		const cb = new CircuitBreaker();
		const captured: Array<{ text: string; actionLabel?: string }> = [];
		const unsub = onClinicEvent("toast:show", (detail) => {
			if (detail && typeof detail === "object" && "text" in detail && typeof detail.text === "string") {
				const action = "action" in detail && detail.action && typeof detail.action === "object"
					? detail.action
					: null;
				const label =
					action && "label" in action && typeof action.label === "string"
						? action.label
						: undefined;
				captured.push({ text: detail.text, ...(label ? { actionLabel: label } : {}) });
			}
		});

		try {
			for (let i = 0; i < CIRCUIT_BREAKER_FAILURE_THRESHOLD; i += 1) {
				cb.recordFailure("HTTP 503");
			}
			assert.equal(cb.getState(), "offline-cache");
			assert.equal(captured.length, 1);
			const toast = captured[0];
			assert.ok(toast);
			assert.equal(toast.text.toLowerCase().includes("кэш"), false, "Must NOT use dev jargon 'кэш'");
			assert.equal(toast.text.includes("503"), false, "Must NOT leak HTTP 503 code to doctor");
			assert.ok(toast.text.includes("Нет связи с сервером"), "Must state what happened calmly");
			assert.ok(toast.text.includes("Черновик сохранён"), "Must reassure doctor that draft is safe");
			assert.equal(toast.actionLabel, "Повторить", "Must offer explicit Retry action");
		} finally {
			unsub();
		}
	});

	it("3. AppLoadingState renders unified DENTE splash in semantic order (logo -> DENTE -> subtitle) without 'кэшированные'", () => {
		const html = renderToStaticMarkup(
			<AppLoadingState
				message="Подготовка рабочего места"
				actionLabel="Повторить загрузку"
				onAction={() => {}}
			/>,
		);
		const logoIdx = html.indexOf('class="boot-logo-box"');
		const titleIdx = html.indexOf('class="boot-title"');
		const subtitleIdx = html.indexOf('class="boot-subtitle"');
		assert.ok(logoIdx > 0 && titleIdx > logoIdx && subtitleIdx > titleIdx, "Logo -> DENTE -> subtitle must stay unbroken");
		assert.ok(html.includes('data-testid="app-boot-splash"'));
		assert.equal(html.includes("order:1"), false, "Must NOT use broken CSS order overrides");
		assert.equal(html.includes("кэшированные"), false, "Must NOT contain dev jargon 'кэшированные'");
		assert.equal(html.includes("boot_splash"), false, "Must NOT render AuthArtBackground desert photo");
	});

	it("4. URL patientId extraction and modalOrchestratorStore hydration are deterministic for #copilot and #rvg-capture", () => {
		const realUuid = "01a297f8-ac17-7826-96dc-71b431305028";
		assert.equal(
			extractPatientIdFromLocation("", `#copilot?patientId=${realUuid}`),
			realUuid,
		);
		assert.equal(
			extractPatientIdFromLocation("", `#rvg-capture?patientId=${realUuid}`),
			realUuid,
		);
		assert.equal(
			extractPatientIdFromLocation("", `#visit?patientId=${realUuid}&subTab=emk`),
			realUuid,
		);
		assert.equal(extractPatientIdFromLocation("", `#visit?patientId=${NIL_VISIT_UUID}`), null);
		assert.equal(extractPatientIdFromLocation("", "#visit?patientId=undefined"), null);

		// #marketing must resolve to marketing AppView, never analytics
		const marketingRoute = resolveClinicRoute("", "#marketing");
		assert.equal(resolvedClinicRouteToAppView(marketingRoute), "marketing");

		// Fallback modal surface preserves URL patientId
		const rvgSurface = resolveModalSurfaceFromLocation("", `#rvg-capture?patientId=${realUuid}`);
		assert.ok(rvgSurface && rvgSurface.kind === "rvg_capture");
		assert.equal("patientId" in rvgSurface ? rvgSurface.patientId : undefined, realUuid);

		// Metadata resolves patientName from hydrated remotePatient even when dashboard is still null
		const meta = resolveOrchestratorMetadata({
			effectiveSurface: { kind: "copilot", patientId: realUuid },
			selectedPatientId: realUuid,
			appActivePatientId: realUuid,
			dashboard: null,
			patientCoreFullName: "",
			remotePatient: { id: realUuid, fullName: "Смирнова Екатерина Васильевна" },
			bridgedDoctorFullName: undefined,
			activeDoctorName: null,
			brandingClinicName: undefined,
			selectedImagingStudyId: null,
			activeToothNumber: null,
		});
		assert.equal(meta.resolvedPatientId, realUuid);
		assert.equal(meta.resolvedPatientName, "Смирнова Екатерина Васильевна");
		assert.equal(meta.doctorName, "", "Must not fabricate placeholder 'Лечащий врач' when doctor is absent");
	});

	it("5. Visit autosave ID guard rejects NIL_UUID / synthetic IDs and sanitizeDashboardActiveVisit strips invalid activeVisit", () => {
		assert.equal(isPersistableVisitId(null), false);
		assert.equal(isPersistableVisitId(undefined), false);
		assert.equal(isPersistableVisitId(""), false);
		assert.equal(isPersistableVisitId("no-active-visit"), false);
		assert.equal(isPersistableVisitId(NIL_VISIT_UUID), false);
		assert.equal(isPersistableVisitId("local-visit-1"), false);
		assert.equal(isPersistableVisitId("draft-123"), false);
		assert.equal(isPersistableVisitId("01a297f2-5c28-7641-a320-2932cc509c30"), true);

		const baseDashboard = createOfflineFallbackDashboard();
		const sampleVisit: NonNullable<Dashboard["activeVisit"]> = {
			id: NIL_VISIT_UUID,
			organizationId: "01a297f8-0000-7000-8000-000000000001",
			patientId: "01a297f8-ac17-7826-96dc-71b431305028",
			doctorId: "01a297f8-0000-7000-8000-000000000002",
			appointmentId: null,
			status: "draft",
			complaint: "",
			anamnesis: "",
			objectiveStatus: "",
			diagnosis: "",
			treatmentPlan: "",
			transcript: "",
			revision: 1,
			createdAt: "2026-12-21T09:00:00.000Z",
			updatedAt: "2026-12-21T09:00:00.000Z",
		};
		const dashboardWithNilVisit: Dashboard = {
			...baseDashboard,
			activeVisit: sampleVisit,
		};
		const sanitized = sanitizeDashboardActiveVisit(dashboardWithNilVisit);
		assert.equal(sanitized.activeVisit, null, "NIL_UUID activeVisit must be sanitized to null");

		const validId = "01a297f2-5c28-7641-a320-2932cc509c30";
		const dashboardWithValidVisit: Dashboard = {
			...baseDashboard,
			activeVisit: { ...sampleVisit, id: validId },
		};
		assert.equal(sanitizeDashboardActiveVisit(dashboardWithValidVisit).activeVisit?.id, validId);
	});

	it("5b. loadServerVisitDraft(NIL_VISIT_UUID) makes ZERO network fetch calls and returns null draft", async () => {
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		let capturedLoad: ((visitId: string | null | undefined) => Promise<{ serverDraft: unknown }>) | null = null;
		const lastSigRef = { current: null as string | null };

		function AutosaveHarness(): React.ReactElement | null {
			const api = useVisitAutosave({
				auth: {
					denteClinicalReadHeaders: () => ({}),
					denteClinicalMutationHeaders: () => ({}),
				},
				setError: () => {},
				dashboard: null,
				isOnline: true,
				transcript: "",
				selectedSpecialty: "therapist",
				visitNoteForm: emptyVisitNoteForm,
				hasVisitNoteFormText: false,
				lastServerDraftSignatureRef: lastSigRef,
				setServerDraftSyncState: () => {},
				setLastServerDraftSavedAt: () => {},
			});
			capturedLoad = api.loadServerVisitDraft;
			return null;
		}

		renderToStaticMarkup(
			<QueryClientProvider client={queryClient}>
				<AutosaveHarness />
			</QueryClientProvider>,
		);
		assert.ok(capturedLoad, "useVisitAutosave must expose loadServerVisitDraft");

		const prevFetch = globalThis.fetch;
		let fetchCalls = 0;
		globalThis.fetch = async () => {
			fetchCalls += 1;
			return new Response("{}", { status: 404 });
		};
		try {
			const nilRes = await capturedLoad(NIL_VISIT_UUID);
			assert.deepEqual(nilRes, { serverDraft: null });
			const syntheticRes = await capturedLoad("no-active-visit");
			assert.deepEqual(syntheticRes, { serverDraft: null });
			const emptyRes = await capturedLoad("");
			assert.deepEqual(emptyRes, { serverDraft: null });
			assert.equal(fetchCalls, 0, "Invalid/NIL visit IDs must trigger 0 network fetch calls");
		} finally {
			globalThis.fetch = prevFetch;
		}
	});

	it("6. SidebarNavList highlights exactly ONE item on #visit (no Visit+Documents collision), TopBar date uses Sentence case, Overlay & Toast are non-blocking", () => {
		const visitNavHtml = renderToStaticMarkup(
			<SidebarNavList
				allowedViews={[...appViews]}
				currentView="visit"
				locationHash="#visit"
				reorderItemsCount={0}
			/>,
		);
		const activeMatches = visitNavHtml.match(/aria-current="page"/g) ?? [];
		assert.equal(activeMatches.length, 1, "Sidebar must highlight strictly ONE active item on #visit");
		assert.ok(visitNavHtml.includes('class="nav-item active" href="#visit"'));
		assert.equal(visitNavHtml.includes('class="nav-item active" href="#documents"'), false);

		// Sentence case date formatting
		assert.equal(
			formatTopBarDateSentenceCase("понедельник, 21 декабря 2026 г."),
			"Понедельник · 21 декабря 2026",
		);
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const statusHtml = renderToStaticMarkup(
			<QueryClientProvider client={queryClient}>
				<WorkspaceTopBarStatusAndSearch
					clinicName="Стоматология Денте"
					formattedDate="понедельник, 21 декабря 2026 г."
					selectedWorkspaceRole="owner"
					staffRoleLabels={{
						owner: "Владелец",
						admin: "Администратор",
						head_doctor: "Главный врач",
						manager: "Управляющий",
						accountant: "Бухгалтер",
						senior_admin: "Старший администратор",
						administrator: "Администратор",
						registrar: "Регистратор",
						doctor: "Врач",
						senior_nurse: "Старшая медсестра",
						assistant: "Ассистент",
						curator: "Куратор",
						call_center_operator: "Оператор",
						marketer: "Маркетолог",
						dental_technician: "Зубной техник",
					}}
					availableRoles={["owner"]}
					onRoleChange={() => {}}
				/>
			</QueryClientProvider>,
		);
		assert.ok(statusHtml.includes("Понедельник · 21 декабря 2026"));

		const selectorHtml = renderToStaticMarkup(
			<TopBarClinicSelector
				clinicName="Денте"
				formattedDate="понедельник, 21 декабря 2026 г."
			/>,
		);
		assert.ok(selectorHtml.includes("Понедельник · 21 декабря 2026"));

		// Sidebar checklist has monochrome Lucide icon and 0 🚀 emoji
		const checklistHtml = renderToStaticMarkup(
			<QueryClientProvider client={queryClient}>
				<ProgressiveSetupChecklistWidget
					role="owner"
					variant="sidebar"
					forceVisible={true}
					initialChecklist={{
						onboardingCompleted: false,
						completionPercent: 60,
						items: [
							{ key: "1", title: "A", completed: true, href: "settings" },
							{ key: "2", title: "B", completed: true, href: "settings" },
							{ key: "3", title: "C", completed: true, href: "settings" },
							{ key: "4", title: "D", completed: false, href: "settings" },
							{ key: "5", title: "E", completed: false, href: "settings" },
						],
					}}
				/>
			</QueryClientProvider>,
		);
		assert.equal(checklistHtml.includes("🚀"), false, "Must NOT contain cartoon 🚀 emoji");
		assert.ok(checklistHtml.includes("lucide-rocket"));

		// OverlayLoadingFallback is a non-blocking slim top bar (never covers bottom Primary CTA)
		const overlayHtml = renderToStaticMarkup(<OverlayLoadingFallback />);
		assert.ok(overlayHtml.includes("pointer-events-none"));
		assert.ok(overlayHtml.includes("left-1/2"));
		assert.ok(overlayHtml.includes("top-0"), "Must sit at top edge, never overlapping bottom CTA");
		assert.equal(overlayHtml.includes("bottom-20"), false);
		assert.equal(overlayHtml.includes("inset-0"), false);

		// GlobalToastView moves to top when modal is open so it never covers modal footer CTAs
		const modalToastHtml = renderToStaticMarkup(
			<GlobalToastView
				toast={{ id: 1, text: "Черновик сохранён", type: "info", duration: 4000 }}
				isModalOpen={true}
			/>,
		);
		assert.ok(
			modalToastHtml.includes("md:top-2 md:bottom-auto md:left-1/2 md:-translate-x-1/2 md:right-auto"),
			"Desktop modal toast must sit centered in top strip above 88dvh modal header, not bottom footer",
		);
		assert.equal(modalToastHtml.includes("md:bottom-3"), false);
		assert.equal(modalToastHtml.includes("sm:bottom-3"), false);
		assert.equal(modalToastHtml.includes("sm:top-4"), false);
	});
});
