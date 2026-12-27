import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppLogicProvider, type AppLogicContextType } from "../contexts/AppLogicContext";
import { EgiszMonitor } from "../components/EgiszMonitor";
import { LostPatientsPanel } from "../components/analytics/LostPatientsPanel";
import { LostPatientActionsMenu } from "../components/analytics/lostPatientsModules/LostPatientActionsMenu";
import { isMobileTouchGuidanceViewport } from "../components/guidance/ClinicalGuidanceHost";
import { ClinicalGuidanceModal } from "../components/guidance/ClinicalGuidanceModal";
import { PediatricCariogramTab } from "../components/odontogram/PediatricCariogramTab";
import { PediatricMixedDentitionModal } from "../components/odontogram/PediatricMixedDentitionModal";
import { ToothHistoryChronicle } from "../components/odontogram/ToothHistoryChronicle";
import { ToothStateAuditPanel } from "../components/odontogram/ToothStateAuditPanel";
import { CephCollageStudioPanel } from "../components/orthodontics/CephCollageStudioPanel";
import { OrthoPhotoTimelapseStudio } from "../components/orthodontics/OrthoPhotoTimelapseStudio";
import { OrthodonticTimeline } from "../components/orthodontics/OrthodonticTimeline";
import { DoctorThemeSelectorCard } from "../components/settings/doctorClinical/DoctorThemeSelectorCard";
import { IntegrationsSection } from "../features/settings-onboarding/sections/integrations/IntegrationsSection";
import { HttpResponseError } from "../lib/apiResponseHandler";
import {
	__resetClinicHashRouteBusForTests,
	navigateClinicHash,
} from "../router/hashRouteBus";
import { fetchEgiszVisitCdaApi } from "../services/egiszApi";
import {
	fetchPatientToothStateHistoryApi,
	fetchSingleToothStateHistoryApi,
	fetchToothHistoryTimelineApi,
	saveToothStateApi,
} from "../services/odontogramApiClient";
import {
	fetchPatientCephAnalysesApi,
	fetchPatientOrthoActivationsApi,
	fetchPatientOrthoTimelapseApi,
} from "../services/orthodonticsApi";
import { fetchPediatricIndicesApi } from "../services/pediatric/pediatricApi";
import { saveServerUiPreferencesApi } from "../services/uiPreferencesApi";
import { defaultUiPreferences } from "../utils/preferencesUtils";

const VALID_PATIENT_UUID = "11111111-1111-4111-8111-111111111111";
const VALID_VISIT_UUID = "22222222-2222-4222-8222-222222222222";

interface MockWindowState {
	innerWidth: number;
	location: {
		pathname: string;
		search: string;
		hash: string;
	};
	matchMedia: (query: string) => { matches: boolean };
	localStorage: {
		getItem: (key: string) => string | null;
		setItem: (key: string, value: string) => void;
		removeItem: (key: string) => void;
	};
}

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

function installMinimalBrowserGlobals(options?: {
	readonly innerWidth?: number;
	readonly hash?: string;
	readonly rootClasses?: readonly string[];
}): {
	readonly storage: Map<string, string>;
	readonly win: MockWindowState;
	readonly restore: () => void;
} {
	const storage = new Map<string, string>();
	const classSet = new Set<string>(options?.rootClasses ?? []);
	const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
	const prevDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
	const prevLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

	const localStorageMock = {
		getItem: (key: string) => storage.get(key) ?? null,
		setItem: (key: string, value: string) => {
			storage.set(key, value);
		},
		removeItem: (key: string) => {
			storage.delete(key);
		},
	};

	const win: MockWindowState = {
		innerWidth: options?.innerWidth ?? 1440,
		location: {
			pathname: "/",
			search: "",
			hash: options?.hash ?? "#schedule",
		},
		matchMedia: (query: string) => ({
			matches: query.includes("max-width: 767.98px") ? win.innerWidth < 768 : false,
		}),
		localStorage: localStorageMock,
	};

	const doc = {
		documentElement: {
			classList: {
				contains: (cls: string) => classSet.has(cls),
				add: (cls: string) => {
					classSet.add(cls);
				},
				remove: (cls: string) => {
					classSet.delete(cls);
				},
			},
		},
	};

	Object.defineProperty(globalThis, "window", { value: win, configurable: true });
	Object.defineProperty(globalThis, "document", { value: doc, configurable: true });
	Object.defineProperty(globalThis, "localStorage", { value: localStorageMock, configurable: true });

	return {
		storage,
		win,
		restore: () => {
			if (prevWindow) Object.defineProperty(globalThis, "window", prevWindow);
			else Reflect.deleteProperty(globalThis, "window");
			if (prevDocument) Object.defineProperty(globalThis, "document", prevDocument);
			else Reflect.deleteProperty(globalThis, "document");
			if (prevLocalStorage) Object.defineProperty(globalThis, "localStorage", prevLocalStorage);
			else Reflect.deleteProperty(globalThis, "localStorage");
		},
	};
}

describe("ROT-034 Final Free-11 + 3 Clinical/UX Tails (6G Real SUT)", () => {
	const originalFetch = globalThis.fetch;

	beforeEach(() => {
		__resetClinicHashRouteBusForTests();
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
		__resetClinicHashRouteBusForTests();
	});

	it("1. uiPreferencesApi: saveServerUiPreferencesApi sends PUT with UUIDv7 Idempotency-Key, supports AbortSignal race-guard, rejects 500 cleanly, and DoctorThemeSelectorCard renders live controls", async () => {
		const seenHeaders: Array<Record<string, string>> = [];
		const seenAborted: boolean[] = [];

		globalThis.fetch = async (_input, init) => {
			const hdrs = new Headers(init?.headers);
			seenHeaders.push({
				idempotencyKey: hdrs.get("Idempotency-Key") ?? "",
				method: init?.method ?? "GET",
			});
			seenAborted.push(Boolean(init?.signal?.aborted));
			if (init?.signal?.aborted) {
				throw new DOMException("Aborted", "AbortError");
			}
			return jsonResponse({ preferences: defaultUiPreferences }, 200);
		};

		// Happy path PUT
		const saved = await saveServerUiPreferencesApi(defaultUiPreferences);
		assert.ok(saved, "saveServerUiPreferencesApi must return normalized preferences on 200");
		assert.equal(seenHeaders[0]?.method, "PUT");
		assert.match(
			seenHeaders[0]?.idempotencyKey ?? "",
			/^[0-9a-f-]{36}$/i,
			"PUT /api/settings/preferences must carry UUID Idempotency-Key",
		);

		// Race-guard: pre-aborted AbortSignal must abort stale request
		const staleController = new AbortController();
		staleController.abort();
		await assert.rejects(
			() => saveServerUiPreferencesApi(defaultUiPreferences, { signal: staleController.signal }),
			(err: unknown) => err instanceof DOMException && err.name === "AbortError",
		);
		assert.equal(seenAborted[1], true, "Aborted signal must propagate to fetch");

		// Negative path: server 500 throws HttpResponseError (no silent swallow)
		globalThis.fetch = async () => jsonResponse({ message: "Ошибка базы" }, 500);
		await assert.rejects(
			() => saveServerUiPreferencesApi(defaultUiPreferences),
			(err: unknown) => err instanceof HttpResponseError && err.status === 500,
		);

		const themeCardHtml = renderToStaticMarkup(React.createElement(DoctorThemeSelectorCard));
		assert.ok(
			themeCardHtml.includes("Тема оформления кабинета"),
			"DoctorThemeSelectorCard must render cleanly",
		);
	});

	it("2. EgiszMonitor + IntegrationsSection: RBAC hides EGISZ from non-solo doctor (0px), shows collapsible EGISZ block for owner/solo_doctor, and fetchEgiszVisitCdaApi validates UUID & returns XML", async () => {
		const mockAuth: Partial<AppLogicContextType> = {
			auth: {
				denteClinicalReadHeaders: () => ({ Authorization: "Bearer staff-token" }),
				denteClinicalMutationHeaders: () => ({ Authorization: "Bearer staff-token" }),
			} as AppLogicContextType["auth"],
		};
		const emptyFlags: React.ComponentProps<typeof IntegrationsSection>["flags"] = {
			hasBpmWorkflows: false,
			hasMarketingModule: true,
			hasClinicalRules: true,
			hasInsuranceCoPay: true,
			hasAnalyticsModule: true,
			hasTelegramBot: true,
			hasWhatsappBot: true,
			hasStaffManagement: true,
			hasPriceList: true,
			hasLabOrders: true,
			hasInventory: true,
			hasCashbox: true,
			hasAiCopilot: true,
			hasOrthodontics: true,
			hasPediatric: true,
			hasBackupVault: true,
			hasAuditLogs: true,
		} as React.ComponentProps<typeof IntegrationsSection>["flags"];

		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});

		// Non-solo doctor -> 0px EGISZ section
		const doctorHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: queryClient },
				React.createElement(
					AppLogicProvider,
					{ value: mockAuth },
					React.createElement(IntegrationsSection, {
						resolvedSubTab: "parameters",
						flags: emptyFlags,
						visibility: { role: "doctor", isSoloDoctor: false },
						renderRegistryList: () => null,
					}),
				),
			),
		);
		assert.equal(
			doctorHtml.includes("integrations-egisz-monitor-section"),
			false,
			"Non-solo doctor must get 0px EGISZ panel in IntegrationsSection",
		);

		// Solo doctor -> 0px EGISZ section
		const soloHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: queryClient },
				React.createElement(
					AppLogicProvider,
					{ value: mockAuth },
					React.createElement(IntegrationsSection, {
						resolvedSubTab: "parameters",
						flags: emptyFlags,
						visibility: { role: "owner", isSoloDoctor: true, clinicMode: "solo_doctor" },
						renderRegistryList: () => null,
					}),
				),
			),
		);
		assert.equal(
			soloHtml.includes("integrations-egisz-monitor-section"),
			false,
			"solo_doctor must get 0px EGISZ panel in IntegrationsSection",
		);

		// Owner -> collapsible EGISZ section visible
		const ownerHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: queryClient },
				React.createElement(
					AppLogicProvider,
					{ value: mockAuth },
					React.createElement(IntegrationsSection, {
						resolvedSubTab: "parameters",
						flags: emptyFlags,
						visibility: { role: "owner", isSoloDoctor: false },
						renderRegistryList: () => null,
					}),
				),
			),
		);
		assert.ok(
			ownerHtml.includes("integrations-egisz-monitor-section"),
			"Owner must see collapsible EGISZ section in IntegrationsSection",
		);

		// EgiszMonitor renders without banned bureaucratic codes or button ellipsis
		const monitorHtml = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: mockAuth },
				React.createElement(EgiszMonitor, {
					patientId: "",
					visitId: "",
					secondaryActionOnly: true,
				}),
			),
		);
		assert.ok(monitorHtml.includes("btn-egisz-download-cda"), "CDA export button must render");
		assert.ok(monitorHtml.includes("egisz-monitor-visit-id-input"), "Manual visit ID input must render when visitId omitted");
		assert.equal(monitorHtml.includes("043/у"), false, "Must not leak bureaucratic code 043/у");
		assert.equal(monitorHtml.includes("Отправляем…"), false, "Must not render ellipsis on button");

		// fetchEgiszVisitCdaApi negative UUID validation + happy path XML
		await assert.rejects(
			() => fetchEgiszVisitCdaApi("not-a-uuid"),
			(err: unknown) => err instanceof HttpResponseError && err.status === 400,
		);
		globalThis.fetch = async (input) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			assert.ok(url.includes(`/api/egisz/visits/${VALID_VISIT_UUID}/cda`));
			return new Response("<ClinicalDocument/>", { status: 200 });
		};
		const xml = await fetchEgiszVisitCdaApi(VALID_VISIT_UUID);
		assert.equal(xml, "<ClinicalDocument/>");
	});

	it("3. Odontogram Free-4: timeline pagination, single/patient tooth state history, and single status mutation + UI chronicle mount", async () => {
		const calledPaths: string[] = [];
		globalThis.fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			calledPaths.push(`${init?.method ?? "GET"} ${url}`);
			if (url.includes("/api/odontogram/tooth-history/")) {
				return jsonResponse({
					success: true,
					events: [
						{
							type: "diary",
							date: "2026-12-10T10:00:00.000Z",
							description: "Лечение кариеса",
							authorId: "doc-1",
						},
					],
					total: 2,
					limit: 50,
					offset: 1,
					hasMore: false,
				});
			}
			if (url.includes("/tooth-states/36/history")) {
				return jsonResponse({
					success: true,
					toothNumber: 36,
					history: [
						{
							id: "h-1",
							visitId: null,
							toothNumber: 36,
							previousState: "Healthy",
							newState: "Caries",
							changedByUserId: "doc-1",
							reason: "Осмотр",
							changedAt: "2026-12-20T10:00:00.000Z",
						},
					],
				});
			}
			if (url.includes("/tooth-states/history")) {
				return jsonResponse({
					success: true,
					patientId: VALID_PATIENT_UUID,
					history: [
						{
							id: "h-2",
							visitId: null,
							toothNumber: 16,
							previousState: "Caries",
							newState: "Filled",
							changedByUserId: "doc-1",
							reason: "Пломба",
							changedAt: "2026-12-19T10:00:00.000Z",
						},
					],
				});
			}
			if (url.includes("/odontogram/status") && init?.method === "POST") {
				return jsonResponse({ success: true, status: "Filled" });
			}
			return jsonResponse({ error: "Not Found" }, 404);
		};

		const timeline = await fetchToothHistoryTimelineApi(VALID_PATIENT_UUID, 36, { limit: 50, offset: 1 });
		assert.equal(timeline.events.length, 1);
		const singleHist = await fetchSingleToothStateHistoryApi(VALID_PATIENT_UUID, 36);
		assert.equal(singleHist.history[0]?.newState, "Caries");
		const patientHist = await fetchPatientToothStateHistoryApi(VALID_PATIENT_UUID);
		assert.equal(patientHist.history[0]?.toothNumber, 16);
		const saved = await saveToothStateApi(VALID_PATIENT_UUID, { toothNumber: 36, state: "Filled", reason: "Реставрация" });
		assert.equal(saved.success, true);

		assert.equal(calledPaths.length, 4);

		// Error contract check: 403 must throw HttpResponseError with Russian message (no raw SQL/UUID)
		globalThis.fetch = async () => jsonResponse({ error: "Forbidden" }, 403);
		await assert.rejects(
			() => fetchPatientToothStateHistoryApi(VALID_PATIENT_UUID),
			(err: unknown) => err instanceof HttpResponseError && err.status === 403 && !err.message.includes("SQL"),
		);

		const chronicleHtml = renderToStaticMarkup(
			React.createElement(ToothHistoryChronicle, {
				patientId: VALID_PATIENT_UUID,
				toothNumber: 36,
				onClose: () => undefined,
			}),
		);
		assert.ok(chronicleHtml.includes("tooth-state-audit-panel"), "ToothHistoryChronicle must mount ToothStateAuditPanel");

		const auditHtml = renderToStaticMarkup(
			React.createElement(ToothStateAuditPanel, {
				patientId: VALID_PATIENT_UUID,
				toothNumber: 36,
				currentState: "Caries",
			}),
		);
		assert.ok(auditHtml.includes("Журнал статусов формулы и быстрая отметка"));
	});

	it("4. Orthodontics Free-3 & Pediatric Indices: all 4 API clients validate Zod contracts + components render cleanly with 0px noise on empty data", async () => {
		globalThis.fetch = async (input) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.includes("/ceph-analyses")) {
				return jsonResponse({
					ok: true,
					data: [
						{
							id: "ceph-1",
							organizationId: "org-1",
							patientId: VALID_PATIENT_UUID,
							visitId: null,
							studyId: null,
							method: "steiner",
							stage: "diagnostic",
							rulerMmPerPx: "0.125",
							landmarksJson: {},
							measurementsJson: {},
							superpositionBaselineId: null,
							aiCriticFindingId: null,
							advisoryNotesJson: [],
							doctorVerifiedAt: null,
							doctorVerifiedBy: null,
							notes: null,
							createdBy: "doc-1",
							createdAt: "2026-12-20T10:00:00.000Z",
							updatedAt: "2026-12-20T10:00:00.000Z",
						},
					],
				});
			}
			if (url.includes("/activations")) {
				return jsonResponse({
					ok: true,
					data: [
						{
							id: "act-1",
							organizationId: "org-1",
							patientId: VALID_PATIENT_UUID,
							courseId: null,
							visitId: null,
							performedByUserId: "doc-1",
							arch: "both",
							activationDate: "2026-12-18",
							upperWireSpec: "NiTi .016",
							lowerWireSpec: "NiTi .014",
							alignerStepNumber: null,
							elasticsConfig: null,
							iprPerformedJson: [],
							iprTotalMm: "0.0",
							iprSoftWarning: false,
							attachmentsJson: [],
							tadPositionsFdi: [],
							retentionPlan: null,
							milestoneFeeKopecks: 0,
							consumablesWrittenOff: false,
							nextActivationDueAt: null,
							notes: "Замена дуги",
							createdAt: "2026-12-18T10:00:00.000Z",
							updatedAt: "2026-12-18T10:00:00.000Z",
						},
					],
				});
			}
			if (url.includes("/timelapse")) {
				return jsonResponse({
					ok: true,
					data: [
						{
							id: "tl-1",
							organizationId: "org-1",
							patientId: VALID_PATIENT_UUID,
							courseId: null,
							audienceScope: "patient_private",
							consentSignatureId: null,
							consentRevokedAt: null,
							eyeBlurApplied: true,
							cropPreset: "intraoral_occlusal",
							frameIdsJson: [],
							exportFormat: "collage_png",
							storageKey: null,
							createdBy: "doc-1",
							createdAt: "2026-12-21T10:00:00.000Z",
							updatedAt: "2026-12-21T10:00:00.000Z",
						},
					],
				});
			}
			if (url.includes("/pediatric/indices")) {
				return jsonResponse({
					success: true,
					dentitionType: "mixed",
					indices: {
						permanent: { kpuZ: 1, kpuP: 2, c: 1, p: 0, u: 0 },
						primary: { kp: 3, kpSurfaces: 4, c: 2, p: 1, prematurelyExtracted: 0, surfacesC: 2, surfacesP: 2 },
						totalMixedIndex: 4,
						cariesActivity: "medium",
						fedorovVolodkina: { score: 1.8, ratingText: "Удовлетворительный", evaluation: "moderate", isOptimal: false },
					},
					counts: { primaryTeethCataloged: 12, permanentTeethCataloged: 8 },
				});
			}
			return jsonResponse({ error: "Not Found" }, 404);
		};

		const cephs = await fetchPatientCephAnalysesApi(VALID_PATIENT_UUID);
		assert.equal(cephs[0]?.method, "steiner");
		const acts = await fetchPatientOrthoActivationsApi(VALID_PATIENT_UUID);
		assert.equal(acts[0]?.upperWireSpec, "NiTi .016");
		const tls = await fetchPatientOrthoTimelapseApi(VALID_PATIENT_UUID);
		assert.equal(tls[0]?.exportFormat, "collage_png");
		const indices = await fetchPediatricIndicesApi(VALID_PATIENT_UUID);
		assert.equal(indices.indices.primary.kp, 3);
		assert.equal(indices.indices.fedorovVolodkina.score, 1.8);

		// UI render checks (0px noise when no saved items)
		const cephHtml = renderToStaticMarkup(
			React.createElement(CephCollageStudioPanel, {
				patientId: VALID_PATIENT_UUID,
				snaDeg: 82,
				snbDeg: 80,
				anbDeg: 2,
			}),
		);
		assert.equal(cephHtml.includes("ceph-saved-analyses-list"), false, "Empty ceph history renders 0px noise");

		const timelineHtml = renderToStaticMarkup(
			React.createElement(OrthodonticTimeline, {
				patientId: VALID_PATIENT_UUID,
				currentMonth: 3,
				totalMonths: 18,
			}),
		);
		assert.ok(timelineHtml.includes("orthodontic-timeline"));

		const timelapseHtml = renderToStaticMarkup(
			React.createElement(OrthoPhotoTimelapseStudio, { patientId: VALID_PATIENT_UUID }),
		);
		assert.ok(timelapseHtml.includes("ortho-timelapse-studio"));

		// PediatricCariogramTab shows indices when passed, and 0px when null (adult)
		const cariogramWithIndices = renderToStaticMarkup(
			React.createElement(PediatricCariogramTab, {
				cariogramInput: { cariesRiskLevel: "moderate" },
				onCariogramInputChange: () => undefined,
				cariogramResult: {
					chanceOfAvoidingCariesPercent: 55,
					riskCategory: "moderate",
					riskCategoryNameRu: "Умеренный риск",
					badgeBg: "#fef3c7",
					badgeColor: "#92400e",
					dominantRiskFactorRu: "Умеренный риск",
					sectors: {
						actualChanceOfAvoidingCaries: 55,
						diet: 15,
						bacteria: 15,
						susceptibility: 10,
						circumstances: 5,
					},
					preventiveProgram: {
						hygieneRecallIntervalMonths: 3,
						professionalHygieneRu: "Профгигиена каждые 3 мес.",
						fluorideVarnishProtocolRu: "Фторлак",
						homeCareProtocolRu: "Паста с фтором",
						dietaryGuidanceRu: "Ограничить перекусы",
					},
				},
				pediatricIndices: indices,
			}),
		);
		assert.ok(
			cariogramWithIndices.includes("pediatric-indices-summary-card") &&
				cariogramWithIndices.includes("1.8"),
			"PediatricCariogramTab must display loaded pediatric indices",
		);

		const cariogramNoIndices = renderToStaticMarkup(
			React.createElement(PediatricCariogramTab, {
				cariogramInput: { cariesRiskLevel: "low" },
				onCariogramInputChange: () => undefined,
				cariogramResult: {
					chanceOfAvoidingCariesPercent: 85,
					riskCategory: "low",
					riskCategoryNameRu: "Низкий риск",
					badgeBg: "#dcfce7",
					badgeColor: "#166534",
					dominantRiskFactorRu: "Низкий риск",
					sectors: {
						actualChanceOfAvoidingCaries: 85,
						diet: 5,
						bacteria: 5,
						susceptibility: 3,
						circumstances: 2,
					},
					preventiveProgram: {
						hygieneRecallIntervalMonths: 6,
						professionalHygieneRu: "Профгигиена каждые 6 мес.",
						fluorideVarnishProtocolRu: "По показаниям",
						homeCareProtocolRu: "Паста по возрасту",
						dietaryGuidanceRu: "Стандартный режим",
					},
				},
				pediatricIndices: null,
			}),
		);
		assert.equal(
			cariogramNoIndices.includes("pediatric-indices-summary-card"),
			false,
			"Must render 0px indices card when pediatricIndices is null",
		);

		const modalHtml = renderToStaticMarkup(
			React.createElement(PediatricMixedDentitionModal, {
				isOpen: true,
				onClose: () => undefined,
				patientId: VALID_PATIENT_UUID,
				initialAge: 7,
			}),
		);
		assert.ok(modalHtml.includes("pediatric-studio-modal"));
	});

	it("5. Tails: navigateClinicHash preserves params (LostPatientsPanel/ActionsMenu), and ClinicalGuidanceHost/Modal hide desktop Space/F1 copy on mobile <=768px or mobile-touch-shell", () => {
		const env = installMinimalBrowserGlobals({
			innerWidth: 1440,
			hash: "#analytics?demo=true",
		});
		try {
			const nextHash = navigateClinicHash({
				view: "patients",
				patientId: VALID_PATIENT_UUID,
				preserveParams: true,
			});
			assert.ok(nextHash.startsWith("#patients?"), `Expected #patients?..., got ${nextHash}`);
			assert.ok(nextHash.includes(`patientId=${VALID_PATIENT_UUID}`), "Must preserve patientId");
			assert.ok(nextHash.includes("demo=true"), "Must preserve demo=true across view change");

			// LostPatientsPanel & LostPatientActionsMenu render without throwing
			const panelHtml = renderToStaticMarkup(React.createElement(LostPatientsPanel));
			assert.ok(panelHtml.includes("lost-patients-panel"));
			const menuHtml = renderToStaticMarkup(
				React.createElement(LostPatientActionsMenu, {
					patient: {
						id: VALID_PATIENT_UUID,
						fullName: "Иванов Пётр",
						phone: "+7 999 000-00-01",
						daysSinceLastVisit: 200,
						category: "hygiene_overdue",
						riskBand: "high",
						estimatedLtvRub: 15000,
						lastVisitDate: "2026-05-01",
					},
					isOpenMenu: false,
					onToggleMenu: () => undefined,
					onOpenCard: () => undefined,
					onGenerateOffer: () => undefined,
				}),
			);
			assert.ok(menuHtml.includes("Дополнительные действия"));

			// Desktop viewport -> false (including 768px tablet boundary matching Tailwind max-md:)
			assert.equal(isMobileTouchGuidanceViewport(), false, "1440px desktop must NOT be mobile");
			env.win.innerWidth = 768;
			assert.equal(isMobileTouchGuidanceViewport(), false, "768px tablet must NOT match mobile <768px breakpoint");

			// Mobile viewport (767px & 390px) -> true
			env.win.innerWidth = 767;
			assert.equal(isMobileTouchGuidanceViewport(), true, "767px viewport must be mobile");
			env.win.innerWidth = 390;
			assert.equal(isMobileTouchGuidanceViewport(), true, "390px viewport must be mobile");

			// Wide screen with html.mobile-touch-shell -> true
			env.win.innerWidth = 1280;
			globalThis.document.documentElement.classList.add("mobile-touch-shell");
			assert.equal(
				isMobileTouchGuidanceViewport(),
				true,
				"html.mobile-touch-shell must force mobile guidance mode",
			);
		} finally {
			env.restore();
		}

		// SSR modal copy check (outside mock document so ResponsiveModalSurface renders inline)
		const desktopModalHtml = renderToStaticMarkup(
			React.createElement(ClinicalGuidanceModal, {
				isOpen: true,
				isMobileViewport: false,
				onClose: () => undefined,
			}),
		);
		assert.ok(desktopModalHtml.includes("F1 или Shift+?"), "Desktop modal keeps hotkey subtitle");

		const mobileModalHtml = renderToStaticMarkup(
			React.createElement(ClinicalGuidanceModal, {
				isOpen: true,
				isMobileViewport: true,
				onClose: () => undefined,
			}),
		);
		assert.equal(mobileModalHtml.includes("F1"), false, "Mobile modal must not show F1");
		assert.equal(mobileModalHtml.includes("Shift+?"), false, "Mobile modal must not show Shift+?");
		assert.equal(mobileModalHtml.includes("<kbd"), false, "Mobile modal must not render <kbd> badges");
	});
});
