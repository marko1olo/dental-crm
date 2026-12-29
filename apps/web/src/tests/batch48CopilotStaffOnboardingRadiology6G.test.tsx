/**
 * batch48CopilotStaffOnboardingRadiology6G.test.tsx
 *
 * Real 6G Contract & Boundary Verification Suite for Batch 48:
 * 1. CopilotStudioHeaderAndTabs: mobile history trigger visible (>=44x44px),
 *    compact status badge on <640px, mobile agent<->chat toggle semantics (aria-pressed, data-interaction-mode, >=44px).
 * 2. contextStoreReader: reads useModalOrchestratorStore directly (even when appStore.activeSurfaceSnapshot is null/stale),
 *    extracts safe non-PII fields for cbct_direct/orthodontics/treatment_plan_presenter/lab_order/tooth_context/shift_close/doctor_payroll_detail,
 *    records modalStackDepth in additionalContext, and stays strictly within API Zod .strict() activeSurfaceSnapshot keys.
 * 3. deriveDefaultStaffAuthorityFlags: aligns all 14+ roles with @dental/shared RBAC matrix
 *    (head_doctor can sign, non-solo doctor does NOT get cashbox, senior_admin/registrar/accountant/manager DO get cashbox,
 *    unknown role fails closed to false/false/false).
 * 4. roleOnboardingCatalog + WelcomeSlideshowModal + RoleWelcomeSheet:
 *    accountant, marketer, dental_technician/lab_technician get dedicated 5-step tracks
 *    (0 dictation/odontogram leakage, valid route targets, editorial purity, valid slideshow decks).
 * 5. radiologyPriceFallback + radiologyPriceSource + bridges/catalogs:
 *    returns strict null on Day-1 (!isDemoShowcaseMode()) without fake rubles/kopecks or 0 ₽ totals,
 *    returns exact demo integers in isDemoShowcaseMode(), and honors PG18 pricelist items first.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CopilotStudioHeaderAndTabs } from "../components/copilot/studio/CopilotStudioHeaderAndTabs";
import { getCurrentCopilotUiContext } from "../components/copilot/contextSync/contextStoreReader";
import { useAppStore } from "../store/appStore";
import { useModalOrchestratorStore } from "../store/modalOrchestratorStore";
import { deriveDefaultStaffAuthorityFlags } from "../components/settings/staff/authority/authorityTypes";
import {
	ROLE_ONBOARDING_TRACKS,
	buildOnboardingStepTargetHash,
	getRoleOnboardingTrack,
	resolveOnboardingRoleKey,
} from "../components/onboarding/roleOnboardingCatalog";
import { getWelcomeSlidesForRole } from "../components/onboarding/WelcomeSlideshowModal";
import {
	RoleWelcomeSheet,
	resolveRoleWelcomeProfile,
} from "../features/settings-onboarding/onboarding/RoleWelcomeSheet";
import {
	resolvedClinicRouteToAppView,
	resolveClinicRoute,
} from "../router/routeResolver";
import { setRuntimeDemoMode } from "../lib/demoMode";
import {
	fallbackRubToKopecks,
	getFallbackBoneGraftRub,
	getFallbackBoneGraftSmallRub,
	getFallbackCbctRub,
	getFallbackEndoBuildupRub,
	getFallbackEndoCanalPrepRub,
	getFallbackEndoCofferdamRub,
	getFallbackEndoObturationRub,
	getFallbackGbrRub,
	getFallbackHealingAbutmentPriceKopecks,
	getFallbackHealingAbutmentStageRub,
	getFallbackImplantFixturePriceKopecks,
	getFallbackImplantGenericRub,
	getFallbackImplantPriceRub,
	getFallbackProstheticAbutmentPriceKopecks,
	getFallbackRvgRub,
	getFallbackSinusLiftClosedRub,
	getFallbackSinusLiftOpenRub,
	getFallbackSurgicalGuideLabRub,
} from "../components/radiology/radiologyPriceFallback";
import { resolvePricelistStorageKey } from "../components/catalog/pricelist/pricelistCatalogStorage";
import { resolveRadiologyPrice } from "../components/radiology/radiologyPriceSource";
import {
	STATUTORY_CBCT_804N,
	addCbctServiceToTreatmentPlan,
	addCbctServiceToVisitFinanceAct,
	addCbctSurgicalToVisitFinance,
	buildImplantTreatmentPlanItem,
} from "../components/radiology/ctImplantIntegrationBridge";
import { buildEndoTreatmentPlanSuite } from "../components/radiology/endoClinicalIntegrationBridge";
import {
	STANDARD_HEALING_ABUTMENTS,
	STANDARD_IMPLANT_CATALOG,
	STANDARD_PROSTHETIC_ABUTMENTS,
	buildImplantProstheticSuite,
} from "../components/radiology/implantSafetyEngine";
import { FULL_IMPLANT_LIBRARY } from "../components/radiology/implantLibrary";
import { buildClinicalImplantSpec } from "../components/implants/implantClinicalGeometry";
import { executeExportToLab } from "../components/radiology/mpr/exports/cbctReportGenerator";
import { performCbctPlanningAudit } from "../components/radiology/nerveSafety/nerveProtocolFormatter";
import { useDocumentStore } from "../store/documentStore";
import { useVisitStore } from "../store/visitStore";

const ALLOWED_ACTIVE_SURFACE_KEYS = new Set([
	"studioKind",
	"subTab",
	"entityId",
	"entityType",
	"periodFilter",
	"activeShiftId",
	"activeStudyUid",
	"lastUiError",
]);

function renderHeader(interactionMode: "agent" | "chat") {
	return renderToStaticMarkup(
		React.createElement(CopilotStudioHeaderAndTabs, {
			ctxSnapshot: {
				patientId: "pat-b48",
				patientName: "Кузнецов Михаил Викторович",
				activeVisitId: null,
				activeTooth: 36,
				activeDoctor: "Морозова Е.И.",
				activeView: "visit",
				activeViewLabel: "Приём",
				allergies: undefined,
				somaticHistory: undefined,
				clinicalContextNote: undefined,
			},
			activeTab: "dialog",
			setActiveTab: () => {},
			interactionMode,
			onInteractionModeChange: () => {},
			onToggleTtsAutoSpeak: () => {},
			onOpenHistory: () => {},
			onOpenSettings: () => {},
			onCollapseToHud: () => {},
			onClose: () => {},
		}),
	);
}

describe("Batch 48: Copilot header/modal context, Staff default flags, Onboarding roles & Day-1 Radiology Pricing (6G)", () => {
	afterEach(() => {
		setRuntimeDemoMode(false);
		useModalOrchestratorStore.setState({
			active: null,
			backStack: [],
			boundPatientId: null,
		});
		useAppStore.setState({ activeSurfaceSnapshot: null });
	});

	it("1. CopilotStudioHeaderAndTabs keeps history & agent/chat toggles reachable on 390px with >=44px hit areas and clear aria state", () => {
		const agentHtml = renderHeader("agent");
		const historyBtn = /<button[^>]*data-testid="copilot-history-trigger"[^>]*>/.exec(agentHtml)?.[0] ?? "";
		assert.ok(historyBtn.length > 0, "History trigger must exist");
		assert.equal(historyBtn.includes("max-md:hidden"), false);
		assert.ok(historyBtn.includes("max-md:min-h-[44px]"));
		assert.ok(historyBtn.includes("max-md:min-w-[44px]"));

		const mobileModeBtn = /<button[^>]*data-testid="copilot-mobile-mode-toggle"[^>]*>/.exec(agentHtml)?.[0] ?? "";
		assert.ok(mobileModeBtn.length > 0, "Mobile mode toggle must exist");
		assert.ok(mobileModeBtn.includes("min-h-[44px]"));
		assert.ok(mobileModeBtn.includes("min-w-[44px]"));
		assert.ok(mobileModeBtn.includes('aria-pressed="true"'));
		assert.ok(mobileModeBtn.includes('data-interaction-mode="agent"'));
		assert.ok(mobileModeBtn.includes("переключить на Чат"));

		const chatHtml = renderHeader("chat");
		const chatModeBtn = /<button[^>]*data-testid="copilot-mobile-mode-toggle"[^>]*>/.exec(chatHtml)?.[0] ?? "";
		assert.ok(chatModeBtn.includes('aria-pressed="false"'));
		assert.ok(chatModeBtn.includes('data-interaction-mode="chat"'));
		assert.ok(chatModeBtn.includes("переключить на Агент"));

		assert.ok(agentHtml.includes('<span class="hidden sm:inline">Готов</span>'));
	});

	it("2. contextStoreReader reads useModalOrchestratorStore directly (even unsynced), strips PII, and conforms strictly to API Zod .strict() keys", () => {
		// Unsynced direct state write into ModalOrchestrator while appStore.activeSurfaceSnapshot is stale from another studio
		useAppStore.setState({
			activeSurfaceSnapshot: {
				studioKind: "stale_studio",
				subTab: "stale_tab",
				entityId: "stale-id",
				entityType: "invoice",
				periodFilter: "month",
				lastUiError: "Сбой сети",
			},
		});
		useModalOrchestratorStore.setState({
			active: {
				kind: "lab_order",
				payload: {
					orderId: "ord-42",
					patientId: "pat-99",
					patientName: "Секретное ФИО Пациента",
					clinicalNotes: "Приватная заметка",
				},
			},
			backStack: [{ kind: "shift_close" }],
			boundPatientId: "pat-99",
		});

		const ctxLab = getCurrentCopilotUiContext();
		const snapLab = ctxLab.activeSurfaceSnapshot;
		assert.ok(snapLab);
		assert.equal(snapLab.studioKind, "lab_order");
		assert.equal(snapLab.entityId, "ord-42");
		assert.equal(snapLab.entityType, "lab_order");
		assert.equal(snapLab.subTab, undefined, "Stale subTab from another studio must NOT leak");
		assert.equal(snapLab.periodFilter, "month");
		assert.equal(snapLab.lastUiError, "Сбой сети");
		assert.equal(ctxLab.additionalContext?.openModalKind, "lab_order");
		assert.equal(ctxLab.additionalContext?.modalStackDepth, 1);

		const serializedSnap = JSON.stringify(snapLab);
		assert.equal(serializedSnap.includes("Секретное ФИО"), false);
		assert.equal(serializedSnap.includes("Приватная заметка"), false);
		for (const key of Object.keys(snapLab)) {
			assert.ok(ALLOWED_ACTIVE_SURFACE_KEYS.has(key), `Unexpected non-strict key: ${key}`);
		}

		// Verify cbct_direct, treatment_plan_presenter, tooth_context, doctor_payroll_detail, shift_close
		useModalOrchestratorStore.setState({
			active: { kind: "cbct_direct", patientId: "pat-cbct", studyId: "study-uid-123" },
			backStack: [],
			boundPatientId: "pat-cbct",
		});
		const snapCbct = getCurrentCopilotUiContext().activeSurfaceSnapshot;
		assert.equal(snapCbct?.studioKind, "cbct_direct");
		assert.equal(snapCbct?.activeStudyUid, "study-uid-123");
		assert.equal(snapCbct?.entityId, "pat-cbct");
		assert.equal(snapCbct?.entityType, "patient");

		useModalOrchestratorStore.setState({
			active: { kind: "tooth_context", toothNumber: 36 },
			backStack: [],
			boundPatientId: null,
		});
		const snapTooth = getCurrentCopilotUiContext().activeSurfaceSnapshot;
		assert.equal(snapTooth?.studioKind, "tooth_context");
		assert.equal(snapTooth?.entityId, "36");
		assert.equal(snapTooth?.entityType, "tooth");

		useModalOrchestratorStore.setState({
			active: {
				kind: "doctor_payroll_detail",
				detail: { doctorId: "doc-77", doctor: { doctorName: "Скрытое Имя Врача" } },
			},
			backStack: [],
			boundPatientId: null,
		});
		const snapPayroll = getCurrentCopilotUiContext().activeSurfaceSnapshot;
		assert.equal(snapPayroll?.studioKind, "doctor_payroll_detail");
		assert.equal(snapPayroll?.entityId, "doc-77");
		assert.equal(snapPayroll?.entityType, "doctor_payroll");
		assert.equal(JSON.stringify(snapPayroll).includes("Скрытое Имя Врача"), false);

		useModalOrchestratorStore.setState({
			active: { kind: "shift_close" },
			backStack: [],
			boundPatientId: null,
		});
		const snapShift = getCurrentCopilotUiContext().activeSurfaceSnapshot;
		assert.equal(snapShift?.studioKind, "shift_close");

		// Invalid tooth number (e.g., 99) must NOT emit entityType='tooth'
		useModalOrchestratorStore.setState({
			active: { kind: "tooth_context", toothNumber: 99 },
			backStack: [],
			boundPatientId: null,
		});
		assert.equal(getCurrentCopilotUiContext().activeSurfaceSnapshot?.entityType, undefined);
	});

	it("3. deriveDefaultStaffAuthorityFlags aligns all roles with @dental/shared RBAC matrix and fails closed", () => {
		assert.deepEqual(deriveDefaultStaffAuthorityFlags("owner"), {
			canSignMedicalRecords: true,
			canManageMoney: true,
			canManageImports: true,
		});
		assert.deepEqual(deriveDefaultStaffAuthorityFlags("head_doctor"), {
			canSignMedicalRecords: true,
			canManageMoney: false,
			canManageImports: false,
		});
		assert.deepEqual(deriveDefaultStaffAuthorityFlags("doctor"), {
			canSignMedicalRecords: true,
			canManageMoney: false,
			canManageImports: false,
		});
		assert.deepEqual(deriveDefaultStaffAuthorityFlags("doctor", { isSoloDoctor: true }), {
			canSignMedicalRecords: true,
			canManageMoney: true,
			canManageImports: true,
		});
		for (const cashierRole of ["senior_admin", "administrator", "registrar", "accountant", "manager"]) {
			assert.deepEqual(
				deriveDefaultStaffAuthorityFlags(cashierRole),
				{
					canSignMedicalRecords: false,
					canManageMoney: true,
					canManageImports: false,
				},
				`Role ${cashierRole} must get cashbox without EMR signing or imports`,
			);
		}
		for (const nonCashierRole of ["assistant", "senior_nurse", "curator", "call_center_operator", "marketer", "dental_technician", "unknown_role", "", null, undefined]) {
			assert.deepEqual(
				deriveDefaultStaffAuthorityFlags(nonCashierRole),
				{
					canSignMedicalRecords: false,
					canManageMoney: false,
					canManageImports: false,
				},
				`Role ${String(nonCashierRole)} must fail closed to false/false/false`,
			);
		}
	});

	it("4. accountant, marketer, and dental_technician receive dedicated 5-step onboarding tracks & slideshows with zero doctor dictation leakage", () => {
		assert.equal(resolveOnboardingRoleKey("accountant"), "accountant");
		assert.equal(resolveOnboardingRoleKey("financier"), "accountant");
		assert.equal(resolveOnboardingRoleKey("marketer"), "marketer");
		assert.equal(resolveOnboardingRoleKey("smm"), "marketer");
		assert.equal(resolveOnboardingRoleKey("dental_technician"), "dental_technician");
		assert.equal(resolveOnboardingRoleKey("lab_technician"), "dental_technician");

		const doctorLeakRe = /диктовк|одонтограмм|зубн(?:ая|ой)\s+формул|молочн|shift\+n/i;
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

		for (const roleKey of ["accountant", "marketer", "dental_technician"] as const) {
			const track = ROLE_ONBOARDING_TRACKS[roleKey];
			assert.equal(track.steps.length, 5);
			assert.equal(getRoleOnboardingTrack(roleKey).key, roleKey);
			const slides = getWelcomeSlidesForRole(roleKey);
			assert.equal(slides.length, 5);

			const text = track.steps.map((s) => `${s.title} ${s.description} ${s.beaconText ?? ""}`).join(" ");
			assert.equal(doctorLeakRe.test(text), false, `Role ${roleKey} leaked doctor instructions: ${text}`);
			assert.equal(/1\s*клик|54-ФЗ|043\/у|804н|257\/у/i.test(text), false);

			for (const step of track.steps) {
				const hash = buildOnboardingStepTargetHash(step);
				const resolved = resolvedClinicRouteToAppView(resolveClinicRoute("", hash));
				assert.equal(resolved, step.targetView, `Step ${step.id} hash ${hash} must resolve to ${step.targetView}`);
			}

			const profile = resolveRoleWelcomeProfile(roleKey);
			assert.equal(profile.steps.length, 5);
			const html = renderToStaticMarkup(
				React.createElement(
					QueryClientProvider,
					{ client: qc },
					React.createElement(RoleWelcomeSheet, {
						open: true,
						onClose: () => {},
						role: roleKey,
					}),
				),
			);
			assert.ok(html.includes("5 шагов"));
		}

		// Role isolation checks
		const marketerViews = ROLE_ONBOARDING_TRACKS.marketer.steps.map((s) => s.targetView);
		assert.equal(marketerViews.includes("finance"), false);
		assert.equal(marketerViews.includes("visit"), false);

		const techViews = ROLE_ONBOARDING_TRACKS.dental_technician.steps.map((s) => s.targetView);
		assert.deepEqual(new Set(techViews), new Set(["lab"]));
	});

	it("5. radiologyPriceFallback & bridges return strict null on Day-1 production and exact prices only in demo mode", () => {
		setRuntimeDemoMode(false);
		useDocumentStore.getState().setCompletedActTotalRub("0");
		useDocumentStore.getState().setCompletedActServicesSummary("");
		useDocumentStore.getState().setTreatmentPlanEstimatedTotalRub("0");
		useDocumentStore.getState().setTreatmentPlanStages("");
		useVisitStore.getState().setVisitNoteForm((prev) => ({ ...prev, treatmentPlan: "" }));

		assert.equal(getFallbackCbctRub(), null);
		assert.equal(getFallbackRvgRub(), null);
		assert.equal(getFallbackImplantPriceRub("straumann"), null);
		assert.equal(getFallbackImplantFixturePriceKopecks("osstem"), null);
		assert.equal(getFallbackImplantGenericRub(), null);
		assert.equal(getFallbackHealingAbutmentStageRub(), null);
		assert.equal(getFallbackSinusLiftOpenRub(), null);
		assert.equal(getFallbackSinusLiftClosedRub(), null);
		assert.equal(getFallbackBoneGraftRub(), null);
		assert.equal(getFallbackBoneGraftSmallRub(), null);
		assert.equal(getFallbackGbrRub(), null);
		assert.equal(getFallbackEndoCofferdamRub(), null);
		assert.equal(getFallbackEndoCanalPrepRub("mild"), null);
		assert.equal(getFallbackEndoCanalPrepRub("moderate"), null);
		assert.equal(getFallbackEndoCanalPrepRub("severe"), null);
		assert.equal(getFallbackEndoObturationRub("mild"), null);
		assert.equal(getFallbackEndoObturationRub("severe"), null);
		assert.equal(getFallbackEndoBuildupRub(), null);
		assert.equal(getFallbackSurgicalGuideLabRub(), null);
		assert.equal(getFallbackHealingAbutmentPriceKopecks("dentium"), null);
		assert.equal(getFallbackProstheticAbutmentPriceKopecks("mis"), null);
		assert.equal(fallbackRubToKopecks(125), 12500);

		assert.deepEqual(resolveRadiologyPrice("A06.07.013", 3500), {
			priceKopecks: null,
			priceRub: null,
			fromPricelist: false,
		});

		// Verify real localStorage handling: empty -> null, inactive -> null, corrupt -> null, real active item -> fromPricelist: true, demo -> fallback
		const origWindow = globalThis.window;
		const storageMap = new Map<string, string>();
		const mockStorage = {
			get length() {
				return storageMap.size;
			},
			clear() {
				storageMap.clear();
			},
			getItem(key: string) {
				return storageMap.has(key) ? (storageMap.get(key) ?? null) : null;
			},
			key(i: number) {
				return Array.from(storageMap.keys())[i] ?? null;
			},
			removeItem(key: string) {
				storageMap.delete(key);
			},
			setItem(key: string, value: string) {
				storageMap.set(key, String(value));
			},
		};
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: { localStorage: mockStorage },
		});
		try {
			const storageKey = resolvePricelistStorageKey();
			assert.deepEqual(resolveRadiologyPrice("A06.07.013", 3500), {
				priceKopecks: null,
				priceRub: null,
				fromPricelist: false,
			});

			storageMap.set(storageKey, "{broken-json");
			assert.deepEqual(resolveRadiologyPrice("A06.07.013", 3500), {
				priceKopecks: null,
				priceRub: null,
				fromPricelist: false,
			});

			storageMap.set(
				storageKey,
				JSON.stringify([
					{
						id: "srv-inactive",
						code: "A06.07.013",
						title: "КЛКТ архив",
						category: "diagnostics",
						priceKopecks: 99900,
						costKopecks: 0,
						durationMin: 20,
						isActive: false,
					},
				]),
			);
			assert.deepEqual(resolveRadiologyPrice("A06.07.013", 3500), {
				priceKopecks: null,
				priceRub: null,
				fromPricelist: false,
			});

			storageMap.set(
				storageKey,
				JSON.stringify([
					{
						id: "srv-real-cbct",
						code: "A06.07.013",
						serviceCode: "A06.07.013",
						title: "КЛКТ обеих челюстей",
						category: "diagnostics",
						priceKopecks: 420000,
						costKopecks: 50000,
						durationMin: 20,
						isActive: true,
					},
				]),
			);
			assert.deepEqual(resolveRadiologyPrice("A06.07.013", null), {
				priceKopecks: 420000,
				priceRub: 4200,
				fromPricelist: true,
			});

			storageMap.clear();
			setRuntimeDemoMode(true);
			assert.deepEqual(resolveRadiologyPrice("A06.07.013", 3500), {
				priceKopecks: 350000,
				priceRub: 3500,
				fromPricelist: false,
			});
			setRuntimeDemoMode(false);
		} finally {
			Object.defineProperty(globalThis, "window", {
				configurable: true,
				writable: true,
				value: origWindow,
			});
		}

		assert.equal(STATUTORY_CBCT_804N.basePriceRub, null);
		assert.equal(STATUTORY_CBCT_804N.basePriceKopecks, null);

		const actRes = addCbctServiceToVisitFinanceAct({ toothFdi: 36 });
		assert.equal(actRes.priceRub, null);
		assert.equal(actRes.priceKopecks, null);
		assert.equal(actRes.amountKopecks, null);
		assert.ok(useVisitStore.getState().visitNoteForm.treatmentPlan.includes("цена не задана"));
		assert.equal(useDocumentStore.getState().completedActTotalRub, "0");

		const cbctPlanItem = addCbctServiceToTreatmentPlan({ toothFdi: 36 });
		assert.equal(cbctPlanItem.fromCatalog, false);
		assert.equal(cbctPlanItem.isDraft, true);
		assert.equal(cbctPlanItem.requiresManualPricing, true);

		const implantSpec = STANDARD_IMPLANT_CATALOG[0];
		assert.ok(implantSpec);
		assert.equal(implantSpec.priceKopecks, null);
		assert.equal(FULL_IMPLANT_LIBRARY[0]?.priceKopecks, null);
		assert.equal(buildClinicalImplantSpec("osstem", 4.0, 10.0).priceKopecks, null);
		assert.equal(STANDARD_HEALING_ABUTMENTS.straumann.priceKopecks, null);
		assert.equal(STANDARD_PROSTHETIC_ABUTMENTS.straumann.priceKopecks, null);

		const surgRes = addCbctSurgicalToVisitFinance({
			toothFdi: 46,
			implantSpec,
			ridgeHeightMm: 12,
			ridgeWidthMm: 7,
		});
		assert.equal(surgRes.hasUnpricedServices, true);
		assert.equal(surgRes.totalRub, null);
		assert.equal(surgRes.totalKopecks, null);

		const planImplant = buildImplantTreatmentPlanItem({
			toothFdi: 46,
			implantSpec,
			angulationDeg: 0,
			meanHU: null,
			nerveClearanceMm: null,
			recommendedTorqueNcm: "—",
			drillingProtocol: "—",
		});
		assert.equal(planImplant.requiresManualPricing, true);
		assert.equal(planImplant.isDraft, true);

		const suite = buildImplantProstheticSuite(implantSpec, 46);
		assert.equal(suite.totalPriceKopecks, null);
		assert.equal(suite.totalPriceRub, null);

		const endoSuite = buildEndoTreatmentPlanSuite({
			toothFdi: 36,
			clinicalData: {
				toothFdi: 36,
				rootCount: 2,
				canals: [
					{
						id: "c1",
						name: "MB1",
						anatomicalLengthMm: 21,
						physiologicalLengthMm: 20.5,
						schneiderAngleDeg: 10,
						minRadiusMm: 9,
						radiusTier: "low",
						riskTier: "low",
					},
				],
				vertucciType: "I",
				vertucciNameRu: "Тип I",
				overallRiskTier: "low",
				recommendedTaper: "0.04",
				reciprocatingMotion: false,
				clinicalSummaryRu: "Тест",
			},
		});
		assert.equal(endoSuite.totalPriceRub, null);
		assert.ok(endoSuite.items.every((it) => it.requiresManualPricing && it.isDraft));

		const audit = performCbctPlanningAudit({
			toothFdi: 46,
			implantPose: { entryPoint: { x: 0, y: 0 }, angulationDeg: 0, implantSpec },
			huSampling: { coronalCrestalHU: 0, trabecularCoreHU: 0, apicalBaseHU: 0, overallMeanHU: 0, status: "unmeasured" },
		});
		assert.equal(audit.treatmentPlanItem.priceKopecks, null);
		assert.equal(audit.treatmentPlanItem.priceFormattedRu, "Цена не задана");

		const labDraft = executeExportToLab({
			patientDisplayName: "Тест",
			isAnonymized: false,
			activeCrossSection: null,
			currentImplantSpec: implantSpec,
			currentImplantPose: { entryPoint: { x: 0, y: 0 }, angulationDeg: 0, implantSpec },
			currentCanal: null,
			effectiveRidgeHeightMm: null,
			effectiveRidgeWidthMm: null,
			implantAngulationDeg: 0,
			displayBoneClass: "—",
			displayMeanHU: null,
			displayNerveClearanceMm: null,
			displayTorque: "—",
			displayDrillingProtocol: "—",
			nerveAuditResult: {
				distanceToCanalCenterMm: 0,
				netClearanceToCanalWallMm: 0,
				netClearanceToSafetyCorridorMm: 0,
				safetyStatus: "unmeasured",
				isDangerous: false,
				isWarning: false,
				closestImplantPoint: { x: 0, y: 0 },
				closestNervePoint: { x: 0, y: 0 },
				clinicalMessageRu: "Канал не размечен",
			},
			huSamplingResult: { coronalCrestalHU: 0, trabecularCoreHU: 0, apicalBaseHU: 0, overallMeanHU: 0, status: "unmeasured" },
			mischClassification: {
				mischClass: "unmeasured",
				classNameRu: "—",
				anatomicalLocationRu: "—",
				tactileFeelRu: "—",
				vascularityLevel: "moderate",
				recommendedDrillingRpm: "—",
				underdrillingRecommended: false,
				underdrillingMm: 0,
				corticalTapRequired: false,
				countersinkRequired: false,
				estimatedInsertionTorqueNcm: { minNcm: 0, maxNcm: 0, expectedNcm: 0 },
				estimatedIsqScore: { minIsq: 0, maxIsq: 0, expectedIsq: 0 },
				isImmediateLoadingEligible: false,
				healingPeriodWeeks: 0,
				clinicalAdvice: [],
				clinicalDrillingRecommendation: "—",
				finalDrillDiameterMm: 0,
			},
		});
		assert.equal(labDraft.priceRub, null);

		// Demo mode restores exact prices
		setRuntimeDemoMode(true);
		assert.equal(getFallbackCbctRub(), 3500);
		assert.equal(getFallbackSurgicalGuideLabRub(), 7500);
		assert.equal(STATUTORY_CBCT_804N.basePriceRub, 3500);
		assert.equal(STATUTORY_CBCT_804N.basePriceKopecks, 350000);
		assert.equal(STANDARD_IMPLANT_CATALOG[0]?.priceKopecks, 3850000);
		assert.equal(STANDARD_HEALING_ABUTMENTS.straumann.priceKopecks, 650000);
		assert.equal(STANDARD_PROSTHETIC_ABUTMENTS.straumann.priceKopecks, 1250000);
	});
});
