/**
 * Honest 6G Regression Suite for ROT-041 (Wave 1):
 * 1. SSOT `clearClinicScopedLocalStorage` + barrier ordering (`parkDirtyVisitDraftForStaff` BEFORE clear)
 *    + debounced `pendingDiskWrites` wipe + org/user-scoped keys.
 * 2. Zero `data:image/` base64 and zero `"cbct-patient"` fallback in `localStorage` across CBCT/Endo/Lab/Photo/Odontogram.
 * 3. 3-timezone clinic TZ formatting (`Asia/Vladivostok`, `Europe/Samara`, `Europe/Moscow`) & invalid ISO `"—"`
 *    in `DoctorShiftTimeline`, `ManipulationsTableView`, `scheduleCollisionUtils`, `dateTimeUtils`.
 * 4. Mobile positioning & safe-area checks for `Dental3dMobileToolbar` and `ClinicControlCenterPopover`.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Appointment, DoctorShiftAppointment } from "@dental/shared";
import {
	clearClinicScopedLocalStorage,
	clearInMemoryStorageCache,
	flushPendingStorageWrites,
	SAFE_DEVICE_UI_PREF_KEYS,
	safeLocalStorageSetItem,
} from "../safeLocalStorage.js";
import {
	buildChairsideDraftKey,
	executeStaffLogoutBarrier,
	loadParkedVisitDraftForStaff,
	switchChairsideOperator,
} from "../chairsideSessionBarrier.js";
import { isolateBranchScopedClientState } from "../branchSwitchBarrier.js";
import { deleteOfflineDraft } from "../../services/offline/storage/idbDraftOps.js";
import { onClinicEvent } from "../clinicEventBus.js";
import { useAppStore } from "../../store/appStore.js";
import { usePatientStore } from "../../store/patientStore.js";
import { useVisitStore } from "../../store/visit/visitStoreCore.js";
import {
	consumePendingLabOrderDraft,
	getCbctEmrAttachments,
	getCbctPlanAttachments,
	clearCbctAttachmentMemoryStore,
} from "../../components/radiology/mpr/exports/cbctAttachmentMemoryStore.js";
import {
	executeExportToEmr,
	executeExportToPlan,
} from "../../components/radiology/mpr/exports/cbctTreatmentPlanExport.js";
import { executeExportToLab } from "../../components/radiology/mpr/exports/cbctReportGenerator.js";
import {
	exportEndoToDiary,
	exportEndoToTreatmentPlan,
} from "../../components/radiology/endoClinicalIntegrationBridge.js";
import {
	consumePendingLabShadePreset,
	buildPendingLabOrderDraftStorageKey,
	resolveCustomLabNamesStorageKey,
	resolveDefaultLabNameStorageKey,
} from "../../components/lab/labStorageKeys.js";
import { buildScheduleQuickBookingDraftStorageKey, buildOrgScopedStorageKey } from "../orgScope.js";
import { buildPlanDraftStorageKey } from "../../components/treatment-plans/studioModules/useStudioPlanLifecycle.js";
import { resolvePricelistStorageKey } from "../../components/catalog/pricelist/pricelistCatalogStorage.js";
import { resolvePaymentSagasStorageKey } from "../../components/shift/cashShiftClosing/shiftClosingApi.js";
import { resolvePerioCacheStorageKey } from "../../components/perio/perioStorageKeys.js";
import { dispatchOdontogramSoapAndBundle } from "../../components/odontogram/odontogramModuleConstants.js";
import { transferVitaShadeToLab } from "../../components/photography/VitaShadeSelector.js";
import { DoctorShiftTimeline } from "../../components/doctor-portal/mobileShiftModal/DoctorShiftTimeline.js";
import { ManipulationsTableView } from "../../components/doctor/pieceRateWallet/ManipulationsTableView.js";
import type { DoctorEarningsAppointmentItem } from "../../components/doctor/pieceRateWallet/types.js";
import {
	checkAppointmentResourceCollision,
	findNearestAvailableSlot,
} from "../../utils/scheduleCollisionUtils.js";
import {
	currentLocalDateTimeInputValue,
	toDateTimeLocalValue,
} from "../../utils/dateTimeUtils.js";
import { Dental3dMobileToolbar } from "../../components/imaging/dental3d/Dental3dMobileToolbar.js";
import { ClinicControlCenterPopover } from "../../components/headerModules/headerStatus/ClinicControlCenterPopover.js";
import type { ClinicSystemStatus } from "../../components/headerModules/headerStatus/headerStatusTypes.js";

function createMemoryStorage(): Storage {
	const map = new Map<string, string>();
	return {
		get length() {
			return map.size;
		},
		clear() {
			map.clear();
		},
		getItem(key: string) {
			return map.has(key) ? (map.get(key) ?? null) : null;
		},
		key(index: number) {
			return Array.from(map.keys())[index] ?? null;
		},
		removeItem(key: string) {
			map.delete(key);
		},
		setItem(key: string, value: string) {
			map.set(key, String(value));
		},
	};
}

const CLINICAL_KEYS_TO_WIPE: readonly string[] = [
	"dente_cached_dashboard_v1",
	"dente_ceph_pat-1",
	"dente_patient_emr_attachments_pat-1",
	"dente_patient_treatment_plan_attachments_pat-1",
	"dente_patient_endo_canals_pat-1_36",
	"dente_imaging_studies",
	"dente_pending_checkout",
	"dente_visit_draft_pat-1",
	"dente_plan_draft_pat-1",
	"dente_plan_draft_org-a:pat-1",
	"dente_plan_draft_org-a:current",
	"dente_photo_protocol_pat-1",
	"dente_dsd_analysis_pat-1",
	"dente_visit_dsd_visit-1",
	"dente_canonical_pricelist_v3",
	"dente_canonical_pricelist_v3:org-a",
	"dente_shift_payment_sagas_v1",
	"dente_shift_payment_sagas_v1:org-a:user-1",
	"dente_active_shift",
	"dente_sanpin_shift_2026-12-26",
	"dente_unassigned_photo_front_123",
	"dente_perio_cache_pat-1",
	"dente_perio_cache_org-a:pat-1",
	"dente_perio_draft_v2_pat-1",
	"dente_perio_draft_pat-1",
	"dente_schedule_quick_booking_draft",
	"dente_schedule_quick_booking_draft:org-a",
	"dente_pending_lab_order_draft",
	"dente_pending_lab_order_draft:org-a",
	"dente_chairside_ortho_order_draft",
	"dente_custom_plan_items_pat-1",
	"dente_active_lab_shade_preset",
	"dente_default_lab_name",
	"dente_default_lab_name:org-a",
	"dente_custom_lab_names",
	"dente_custom_lab_names:org-a",
	"dente_clinical_ai_personalize_settings",
];

const SAFE_PREF_FIXTURES: ReadonlyArray<readonly [string, string]> = [
	["dente_theme", "dark"],
	["dental_schedule_density_mode", "compact"],
	["dente_odontogram_3d_display_prefs_v1", '{"showRoots":true}'],
	["dente_odontogram_palette_preset_v1", "clinical_classic"],
	["dente_odontogram_custom_stamps_v1", "[]"],
	["dente_preferred_camera_device_id", "cam-usb-01"],
	["dente_portal_token", "portal-patient-jwt"],
	["dente_clinic_outbox_v1_unified_migrated_v6", "1"],
	["dente_offline_autonomy_mode", "normal"],
	["dente_portal_push_banner_dismissed:demo-clinic", "1"],
	["dente_sync_cursor_patients", "2026-12-26T00:00:00Z"],
	["sync_cursor:schedule", "cursor-42"],
	["dente_staff_token", "staff-jwt"],
	["dente_clinic_token", "clinic-jwt"],
	["dente_organization_id", "org-a"],
	["dente_offline_draft_v1:draft:org-a:doc-1:visit-1", '{"ownerStaffId":"doc-1"}'],
	["dente_offline_mutations_v1", "[]"],
];

describe("ROT-041 Wave 1: localStorage barriers, base64/phantom elimination, TZ & mobile HIG", () => {
	const origWindow = globalThis.window;
	const origLocalStorage = globalThis.localStorage;
	const origSessionStorage = globalThis.sessionStorage;

	let mockLocal: Storage;
	let mockSession: Storage;

	beforeEach(() => {
		clearInMemoryStorageCache();
		clearCbctAttachmentMemoryStore();
		consumePendingLabShadePreset();
		mockLocal = createMemoryStorage();
		mockSession = createMemoryStorage();

		const winTarget = Object.assign(new EventTarget(), {
			localStorage: mockLocal,
			sessionStorage: mockSession,
			innerWidth: 1440,
			location: { hash: "#schedule", origin: "" },
			dispatchEvent: EventTarget.prototype.dispatchEvent,
			addEventListener: EventTarget.prototype.addEventListener,
			removeEventListener: EventTarget.prototype.removeEventListener,
		});
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: winTarget,
		});
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			writable: true,
			value: mockLocal,
		});
		Object.defineProperty(globalThis, "sessionStorage", {
			configurable: true,
			writable: true,
			value: mockSession,
		});
	});

	afterEach(() => {
		clearInMemoryStorageCache();
		clearCbctAttachmentMemoryStore();
		consumePendingLabShadePreset();
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: origWindow,
		});
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			writable: true,
			value: origLocalStorage,
		});
		Object.defineProperty(globalThis, "sessionStorage", {
			configurable: true,
			writable: true,
			value: origSessionStorage,
		});
	});

	it("1. clearClinicScopedLocalStorage deletes all 26+ clinical keys + sessionStorage draft while keeping every SAFE_DEVICE_UI_PREF_KEYS entry", () => {
		mockLocal.setItem("dente_organization_id", "org-a");
		clearInMemoryStorageCache();
		for (const key of CLINICAL_KEYS_TO_WIPE) {
			mockLocal.setItem(key, `phi-${key}`);
		}
		for (const [key, val] of SAFE_PREF_FIXTURES) {
			mockLocal.setItem(key, val);
		}
		mockSession.setItem("dente_chairside_ortho_order_draft", '{"patientId":"pat-1"}');
		mockSession.setItem(buildOrgScopedStorageKey("dente_chairside_ortho_order_draft", "org-a"), '{"patientId":"pat-1"}');
		// Also queue a debounced write in memory and verify flushing after clear does NOT resurrect PHI
		safeLocalStorageSetItem("dente_visit_draft_queued", '{"complaint":"secret"}', false);

		const removed = clearClinicScopedLocalStorage();
		flushPendingStorageWrites();

		assert.ok(removed >= CLINICAL_KEYS_TO_WIPE.length, `expected >=${CLINICAL_KEYS_TO_WIPE.length} removals, got ${removed}`);
		for (const key of CLINICAL_KEYS_TO_WIPE) {
			assert.equal(mockLocal.getItem(key), null, `clinical key ${key} MUST be deleted`);
		}
		assert.equal(mockLocal.getItem("dente_visit_draft_queued"), null, "queued debounced PHI write MUST NOT resurrect after clear");
		assert.equal(mockSession.getItem("dente_chairside_ortho_order_draft"), null, "sessionStorage ortho draft MUST be cleared");
		assert.equal(
			mockSession.getItem(buildOrgScopedStorageKey("dente_chairside_ortho_order_draft", "org-a")),
			null,
			"org-scoped sessionStorage ortho draft MUST be cleared",
		);

		for (const [key, val] of SAFE_PREF_FIXTURES) {
			assert.equal(mockLocal.getItem(key), val, `safe/lifecycle key ${key} MUST survive`);
		}
		assert.ok(SAFE_DEVICE_UI_PREF_KEYS.has("dente_theme"));
		assert.ok(SAFE_DEVICE_UI_PREF_KEYS.has("dental_schedule_density_mode"));
		assert.ok(SAFE_DEVICE_UI_PREF_KEYS.has("dente_preferred_camera_device_id"));
		assert.ok(SAFE_DEVICE_UI_PREF_KEYS.has("dente_portal_token"));
	});

	it("2. Real barriers (switchChairsideOperator, executeStaffLogoutBarrier, isolateBranchScopedClientState) wipe clinical keys while preserving parked owner draft", async () => {
		const orgId = "org-rot041";
		const docA = "doc-a";
		const docB = "doc-b";
		const visitId = "visit-rot041";
		const draftKey = buildChairsideDraftKey(orgId, docA, visitId);
		const qc = new QueryClient();

		try {
			mockLocal.setItem("dente_theme", "light");
			mockLocal.setItem("dente_patient_emr_attachments_pat-1", '[{"id":"1"}]');
			mockLocal.setItem("dente_pending_checkout", '{"amount":1000}');
			mockLocal.setItem("dente_default_lab_name:org-rot041", "Лаб А");

			usePatientStore.getState().setSelectedPatientId("pat-1");
			useVisitStore.getState().setTranscript("Несохранённая запись врача А зуб 36");

			await switchChairsideOperator({
				nextStaffToken: "doc-b-token",
				nextUser: { id: docB, fullName: "Врач Б", role: "doctor" },
				prevUser: { id: docA, role: "doctor" },
				organizationId: orgId,
				visitId,
				queryClient: qc,
				currentHash: "#schedule",
				navigate: () => {},
			});

			assert.equal(mockLocal.getItem("dente_patient_emr_attachments_pat-1"), null);
			assert.equal(mockLocal.getItem("dente_pending_checkout"), null);
			assert.equal(mockLocal.getItem("dente_default_lab_name:org-rot041"), null);
			assert.equal(mockLocal.getItem("dente_theme"), "light");
			assert.equal(mockLocal.getItem("dente_staff_token"), "doc-b-token");

			const docAParked = await loadParkedVisitDraftForStaff(orgId, docA, visitId);
			assert.equal(docAParked?.transcript, "Несохранённая запись врача А зуб 36");
			assert.equal(await loadParkedVisitDraftForStaff(orgId, docB, visitId), null);

			// Branch switch barrier clears clinical keys too
			mockLocal.setItem("dente_canonical_pricelist_v3:org-rot041", "[]");
			mockLocal.setItem("dente_shift_payment_sagas_v1:org-rot041:doc-b", "[]");
			isolateBranchScopedClientState({ queryClient: qc, prevBranchId: "br-1", nextBranchId: "br-2" });
			assert.equal(mockLocal.getItem("dente_canonical_pricelist_v3:org-rot041"), null);
			assert.equal(mockLocal.getItem("dente_shift_payment_sagas_v1:org-rot041:doc-b"), null);
			assert.equal(mockLocal.getItem("dente_theme"), "light");

			// Logout barrier clears clinical keys too
			mockLocal.setItem("dente_ceph_pat-2", "{}");
			await executeStaffLogoutBarrier({ organizationId: orgId, queryClient: qc, skipRouteRedirect: true });
			assert.equal(mockLocal.getItem("dente_ceph_pat-2"), null);
			assert.equal(mockLocal.getItem("dente_theme"), "light");
		} finally {
			useVisitStore.getState().resetPatientVisitSession();
			await deleteOfflineDraft(draftKey);
			qc.clear();
		}
	});

	it("3. Org/user scoped key builders isolate different clinics and operators", () => {
		assert.notEqual(resolvePricelistStorageKey("org-a"), resolvePricelistStorageKey("org-b"));
		assert.notEqual(resolveDefaultLabNameStorageKey("org-a"), resolveDefaultLabNameStorageKey("org-b"));
		assert.notEqual(resolveCustomLabNamesStorageKey("org-a"), resolveCustomLabNamesStorageKey("org-b"));
		assert.notEqual(resolvePerioCacheStorageKey("pat-1", "org-a"), resolvePerioCacheStorageKey("pat-1", "org-b"));
		assert.notEqual(
			resolvePaymentSagasStorageKey({ organizationId: "org-a", userId: "user-1" }),
			resolvePaymentSagasStorageKey({ organizationId: "org-a", userId: "user-2" }),
		);
		assert.notEqual(
			resolvePaymentSagasStorageKey({ organizationId: "org-a", userId: "user-1" }),
			resolvePaymentSagasStorageKey({ organizationId: "org-b", userId: "user-1" }),
		);
		assert.notEqual(
			buildScheduleQuickBookingDraftStorageKey("org-a"),
			buildScheduleQuickBookingDraftStorageKey("org-b"),
		);
		assert.notEqual(
			buildPendingLabOrderDraftStorageKey("org-a"),
			buildPendingLabOrderDraftStorageKey("org-b"),
		);
		assert.notEqual(
			buildPlanDraftStorageKey("pat-1", "org-a"),
			buildPlanDraftStorageKey("pat-1", "org-b"),
		);
		assert.equal(buildPlanDraftStorageKey("pat-1", "org-a"), "dente_plan_draft_org-a:pat-1");
		assert.equal(buildPlanDraftStorageKey(null, "org-b"), "dente_plan_draft_org-b:current");
	});

	it("4. CBCT/Endo/Lab exports NEVER write data:image/ or 'cbct-patient' to localStorage while retaining previews in memory/event bus", () => {
		const fakeDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
		const stubCanvas = Object.assign(Object.create(null) as object, {
			toDataURL: () => fakeDataUrl,
		});
		const mockCanvasRef: { current: HTMLCanvasElement | null } = {
			current: Reflect.get({ c: stubCanvas }, "c") as HTMLCanvasElement,
		};
		const spec = {
			id: "imp-rot",
			brand: "osstem" as const,
			brandName: "Osstem TS III",
			lineName: "TS III",
			diameterMm: 4.0,
			lengthMm: 10.0,
			platformDiameterMm: 4.0,
			apexDiameterMm: 3.0,
			priceKopecks: 2500000,
			articleNumber: "TS34010",
		};
		const crossSection = {
			sliceIndex: 0,
			distanceAlongArchMm: 10,
			centerPointMm: { x: 0, y: 0, z: 0 },
			tangentVector2D: { x: 1, y: 0 },
			normalVector2D: { x: 0, y: 1 },
			widthMm: 24,
			heightMm: 32,
			pixelSpacingMm: 0.25,
			widthPx: 96,
			heightPx: 128,
			pixelData: new Uint8ClampedArray(96 * 128 * 4),
			nearestToothFdi: "36",
			toothLabelRu: "36 зуб",
		};
		const hu = {
			coronalCrestalHU: 800,
			trabecularCoreHU: 700,
			apicalBaseHU: 750,
			overallMeanHU: 750,
			corticalThicknessMm: 1.5,
			mischClass: "D2" as const,
			status: "measured" as const,
		};
		const misch = {
			mischClass: "D2" as const,
			classNameRu: "D2",
			anatomicalLocationRu: "НЧ",
			tactileFeelRu: "Плотная",
			vascularityLevel: "moderate" as const,
			recommendedDrillingRpm: "1200",
			underdrillingRecommended: false,
			underdrillingMm: 0,
			corticalTapRequired: false,
			countersinkRequired: false,
			estimatedInsertionTorqueNcm: { minNcm: 35, maxNcm: 45, expectedNcm: 40 },
			estimatedIsqScore: { minIsq: 70, maxIsq: 80, expectedIsq: 75 },
			isImmediateLoadingEligible: true,
			healingPeriodWeeks: 12,
			clinicalAdvice: [],
			clinicalDrillingRecommendation: "Стандартный протокол",
			finalDrillDiameterMm: 3.5,
		};
		const nerve = {
			distanceToCanalCenterMm: 5.0,
			netClearanceToCanalWallMm: 3.5,
			netClearanceToSafetyCorridorMm: 1.5,
			safetyStatus: "safe" as const,
			isDangerous: false,
			isWarning: false,
			shouldTriggerAudioAlarm: false,
			closestImplantPoint: { x: 0, y: 12 },
			closestNervePoint: { x: 0, y: 16 },
			clinicalMessageRu: "Безопасно",
		};

		// Anonymous patient (undefined) must NOT create cbct-patient keys
		executeExportToEmr({
			patientId: undefined,
			patientDisplayName: "Без ID",
			activeCrossSection: crossSection,
			effectiveRidgeHeightMm: 12,
			effectiveRidgeWidthMm: 7,
			currentImplantSpec: spec,
			implantAngulationDeg: 0,
			displayBoneClass: "D2",
			displayMeanHU: 750,
			displayNerveClearanceMm: 3.5,
			displayTorque: "35 Н·см",
			displayDrillingProtocol: "Стандарт",
			nerveAuditResult: nerve,
			huSamplingResult: hu,
			mischClassification: misch,
			crossSectionCanvasRef: mockCanvasRef,
		});
		const anonLab = executeExportToLab({
			patientId: undefined,
			patientDisplayName: "Без ID",
			isAnonymized: false,
			activeCrossSection: crossSection,
			currentImplantSpec: spec,
			currentImplantPose: { entryPoint: { x: 0, y: 2 }, angulationDeg: 0, implantSpec: spec },
			currentCanal: null,
			effectiveRidgeHeightMm: 12,
			effectiveRidgeWidthMm: 7,
			implantAngulationDeg: 0,
			displayBoneClass: "D2",
			displayMeanHU: 750,
			displayNerveClearanceMm: 3.5,
			displayTorque: "35 Н·см",
			displayDrillingProtocol: "Стандарт",
			nerveAuditResult: nerve,
			huSamplingResult: hu,
			mischClassification: misch,
			crossSectionCanvasRef: mockCanvasRef,
		});
		assert.equal(anonLab.patientId, "");
		assert.equal(anonLab.attachedImageUrl, fakeDataUrl);

		// Real patient exports (implant + endo)
		const endoCompass = {
			toothFdi: 36,
			rootCount: 2,
			canals: [],
			vertucciType: "I" as const,
			vertucciNameRu: "Тип I",
			overallRiskTier: "low" as const,
			recommendedTaper: "0.04",
			reciprocatingMotion: false,
			clinicalSummaryRu: "Норма",
		};
		executeExportToPlan({
			patientId: "pat-real-1",
			patientDisplayName: "Реальный П.",
			activeCrossSection: crossSection,
			effectiveRidgeHeightMm: 12,
			effectiveRidgeWidthMm: 7,
			currentImplantSpec: spec,
			implantAngulationDeg: 0,
			displayBoneClass: "D2",
			displayMeanHU: 750,
			displayNerveClearanceMm: 3.5,
			displayTorque: "35 Н·см",
			displayDrillingProtocol: "Стандарт",
			nerveAuditResult: nerve,
			huSamplingResult: hu,
			mischClassification: misch,
			crossSectionCanvasRef: mockCanvasRef,
		});
		executeExportToEmr({
			patientId: "pat-real-1",
			patientDisplayName: "Реальный П.",
			activeCrossSection: crossSection,
			effectiveRidgeHeightMm: 12,
			effectiveRidgeWidthMm: 7,
			currentImplantSpec: spec,
			implantAngulationDeg: 0,
			displayBoneClass: "D2",
			displayMeanHU: 750,
			displayNerveClearanceMm: 3.5,
			displayTorque: "35 Н·см",
			displayDrillingProtocol: "Стандарт",
			nerveAuditResult: nerve,
			huSamplingResult: hu,
			mischClassification: misch,
			crossSectionCanvasRef: mockCanvasRef,
		});
		exportEndoToDiary({
			patientId: "pat-real-1",
			patientDisplayName: "Реальный П.",
			toothFdi: 36,
			clinicalData: endoCompass,
			sliceDataUrl: fakeDataUrl,
		});
		exportEndoToTreatmentPlan({
			patientId: "pat-real-1",
			patientDisplayName: "Реальный П.",
			toothFdi: 36,
			clinicalData: endoCompass,
			sliceDataUrl: fakeDataUrl,
		});

		for (let i = 0; i < mockLocal.length; i++) {
			const key = mockLocal.key(i) ?? "";
			const val = mockLocal.getItem(key) ?? "";
			assert.equal(key.includes("cbct-patient"), false, `key ${key} must not use cbct-patient fallback`);
			assert.equal(val.includes("cbct-patient"), false, `value for ${key} must not contain cbct-patient`);
			assert.equal(val.includes("data:image/"), false, `value for ${key} must not contain base64 data:image/`);
		}
		assert.equal(mockLocal.getItem("dente_imaging_studies"), null, "write-only dente_imaging_studies must not be written");
		assert.equal(getCbctPlanAttachments("pat-real-1").length, 2);
		assert.equal(getCbctEmrAttachments("pat-real-1").length, 2);
		assert.equal(consumePendingLabOrderDraft()?.attachedImageUrl, fakeDataUrl);

		// Odontogram ortho draft: no A2/24000/7500 phantoms and no localStorage copy
		mockLocal.setItem("dente_organization_id", "org-a");
		clearInMemoryStorageCache();
		dispatchOdontogramSoapAndBundle({
			targets: [11, 21],
			state: "Crown",
			findings: [
				{ toothNumber: 11, state: "Crown" },
				{ toothNumber: 21, state: "Crown" },
			],
			patientId: "pat-real-1",
			isTreatmentPerformedToday: true,
		});
		assert.equal(mockLocal.getItem("dente_chairside_ortho_order_draft"), null);
		assert.equal(mockSession.getItem("dente_chairside_ortho_order_draft"), null);
		assert.equal(
			mockSession.getItem(buildOrgScopedStorageKey("dente_chairside_ortho_order_draft", "org-b")),
			null,
			"org-b must not see org-a chairside ortho draft",
		);
		const orthoDraft = JSON.parse(
			mockSession.getItem(buildOrgScopedStorageKey("dente_chairside_ortho_order_draft", "org-a")) ?? "{}",
		) as Record<string, unknown>;
		assert.equal(orthoDraft.colorVita, "");
		assert.equal("priceRub" in orthoDraft, false);
		assert.equal("costRub" in orthoDraft, false);

		// Shade transfer: event bus only, zero localStorage leak
		let sawShadeEvent = false;
		const unsub = onClinicEvent("lab:apply-shade", () => {
			sawShadeEvent = true;
		});
		try {
			transferVitaShadeToLab({
				beforeShadeCode: "A3",
				afterShadeCode: "A1",
				stratification: { cervical: "A3", body: "A1", incisal: "T1", stump: "" },
			});
			assert.equal(sawShadeEvent, true);
			assert.equal(mockLocal.getItem("dente_active_lab_shade_preset"), null);
			assert.equal(consumePendingLabShadePreset()?.afterShade, "A1");
		} finally {
			unsub();
		}
	});

	it("5. 3-timezone clinic TZ formatting (Vladivostok/Samara/Moscow) & invalid ISO '—' across timeline, wallet, collisions & dateTimeUtils", () => {
		const iso1430 = "2026-12-26T14:30:00.000Z";
		const iso2030 = "2026-12-26T20:30:00.000Z";

		// dateTimeUtils (no browser getTimezoneOffset dependency)
		assert.equal(toDateTimeLocalValue(iso1430, "Asia/Vladivostok"), "2026-12-27T00:30");
		assert.equal(toDateTimeLocalValue(iso1430, "Europe/Samara"), "2026-12-26T18:30");
		assert.equal(toDateTimeLocalValue(iso1430, "Europe/Moscow"), "2026-12-26T17:30");
		assert.equal(toDateTimeLocalValue(iso2030, "Europe/Samara"), "2026-12-27T00:30");
		assert.equal(toDateTimeLocalValue(iso1430), "2026-12-26T17:30", "default timezone must be Europe/Moscow");
		assert.match(currentLocalDateTimeInputValue("Asia/Vladivostok"), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);

		// DoctorShiftTimeline
		const baseShiftApt: DoctorShiftAppointment = {
			id: "apt-tz-1",
			doctorId: "doc-1",
			doctorFullName: "Д-р Тест",
			patientId: "pat-1",
			patientFullName: "Иванов И.",
			cardNumber: "К-1",
			startsAtIso: iso1430,
			endsAtIso: "2026-12-26T15:30:00.000Z",
			chairName: "Кресло 1",
			status: "waiting",
			emrCard043uStatus: "draft",
			services: [],
		};
		const earningsStub = {
			totalAppointmentsCount: 1,
			completedAppointmentsCount: 0,
			inChairAppointmentsCount: 0,
			waitingAppointmentsCount: 1,
			grossRevenueKop: 0,
			totalLabDeductionsKop: 0,
			totalMaterialDeductionsKop: 0,
			netBaseRevenueKop: 0,
			totalEarnedDealKop: 0,
			signedEmr043Count: 0,
			unsignedEmr043Count: 1,
		};
		for (const [tz, expected] of [
			["Asia/Vladivostok", "00:30"],
			["Europe/Samara", "18:30"],
			["Europe/Moscow", "17:30"],
		] as const) {
			const html = renderToStaticMarkup(
				React.createElement(DoctorShiftTimeline, {
					doctorAppointments: [baseShiftApt],
					filteredAppointments: [baseShiftApt],
					activeTab: "all",
					setActiveTab: () => {},
					expandedAptId: null,
					setExpandedAptId: () => {},
					earnings: earningsStub,
					unsignedAppointmentIds: [],
					clinicTimezone: tz,
					onStatusChange: () => {},
					onSessionPepSigning: () => {},
					onInitiateSingleSmsSigning: () => {},
					onEmergencyVisit: () => {},
				}),
			);
			assert.ok(html.includes(expected), `DoctorShiftTimeline for ${tz} must show ${expected}`);
		}
		const invalidTimelineHtml = renderToStaticMarkup(
			React.createElement(DoctorShiftTimeline, {
				doctorAppointments: [{ ...baseShiftApt, startsAtIso: "bad-iso", endsAtIso: "bad-iso" }],
				filteredAppointments: [{ ...baseShiftApt, startsAtIso: "bad-iso", endsAtIso: "bad-iso" }],
				activeTab: "all",
				setActiveTab: () => {},
				expandedAptId: null,
				setExpandedAptId: () => {},
				earnings: earningsStub,
				unsignedAppointmentIds: [],
				clinicTimezone: "Europe/Moscow",
				onStatusChange: () => {},
				onSessionPepSigning: () => {},
				onInitiateSingleSmsSigning: () => {},
				onEmergencyVisit: () => {},
			}),
		);
		assert.equal(invalidTimelineHtml.includes("09:00"), false, "invalid ISO must not fabricate 09:00");
		assert.ok(invalidTimelineHtml.includes("—"), "invalid ISO must render —");

		// ManipulationsTableView
		const walletApt: DoctorEarningsAppointmentItem = {
			appointmentId: "apt-w-1",
			visitId: "v-1",
			patientId: "p-1",
			patientFullName: "Петров П.",
			cardNumber: "К-2",
			startsAtIso: iso2030,
			endsAtIso: "2026-12-26T21:30:00.000Z",
			status: "completed",
			paymentStatus: "paid",
			grossRevenueRub: 1000,
			grossRevenueKop: 100000,
			labCostRub: 0,
			labCostKop: 0,
			materialsCostRub: 0,
			materialsCostKop: 0,
			netBaseRub: 1000,
			netBaseKop: 100000,
			doctorEarnedRub: 300,
			doctorEarnedKop: 30000,
			services: [
				{
					id: "s-1",
					nameRu: "Осмотр",
					category: "therapy",
					categoryRu: "Терапия",
					priceRub: 1000,
					priceKop: 100000,
					labCostRub: 0,
					labCostKop: 0,
					materialCostRub: 0,
					materialCostKop: 0,
					commissionPercent: 30,
					earnedRub: 300,
					earnedKop: 30000,
					isPaid: true,
				},
			],
			labOrders: [],
		};
		assert.ok(
			renderToStaticMarkup(
				React.createElement(ManipulationsTableView, {
					appointments: [walletApt],
					clinicTimezone: "Europe/Samara",
				}),
			).includes("00:30"),
			"20:30Z in Europe/Samara must show 00:30",
		);
		const badWalletHtml = renderToStaticMarkup(
			React.createElement(ManipulationsTableView, {
				appointments: [{ ...walletApt, startsAtIso: "invalid-iso" }],
				clinicTimezone: "Europe/Moscow",
			}),
		);
		assert.equal(badWalletHtml.includes("09:00"), false, "ManipulationsTableView must not fabricate 09:00");

		// scheduleCollisionUtils (default Europe/Moscow + explicit Samara/Vladivostok)
		const collisionAppt: Appointment = {
			id: "appt-tz",
			organizationId: "org-1",
			patientId: "pat-1",
			doctorUserId: "doc-1",
			assistantUserId: null,
			chairId: "ch-1",
			startsAt: iso1430,
			endsAt: "2026-12-26T15:30:00.000Z",
			status: "confirmed",
			reason: null,
			comment: null,
		};
		const samaraCollision = checkAppointmentResourceCollision(
			{ startsAt: iso1430, endsAt: "2026-12-26T15:30:00.000Z", doctorUserId: "doc-1" },
			[collisionAppt],
			{ clinicTimezone: "Europe/Samara" },
		);
		assert.ok(samaraCollision.message?.includes("18:30–19:30"), `got: ${samaraCollision.message}`);

		const moscowDefault = findNearestAvailableSlot(
			{ startsAt: "2026-12-26T14:30:00.000Z", endsAt: "2026-12-26T15:00:00.000Z", doctorUserId: "doc-1" },
			[collisionAppt],
		);
		assert.equal(moscowDefault?.timeDisplay, "18:30", "15:30Z in default Europe/Moscow is 18:30");

		const vladivostokSlot = findNearestAvailableSlot(
			{ startsAt: "2026-12-26T14:00:00.000Z", endsAt: "2026-12-26T15:00:00.000Z", doctorUserId: "doc-1" },
			[{ ...collisionAppt, startsAt: "2026-12-26T13:30:00.000Z", endsAt: "2026-12-26T14:30:00.000Z" }],
			{ clinicTimezone: "Asia/Vladivostok" },
		);
		assert.equal(vladivostokSlot?.timeDisplay, "00:30", "14:30Z in Asia/Vladivostok is 00:30");
	});

	it("6. Dental3dMobileToolbar scopes bottom bar with absolute in non-fullscreen and fixed in fullscreen; ClinicControlCenterPopover adds safe-area & z-[70]", () => {
		const embeddedHtml = renderToStaticMarkup(
			React.createElement(Dental3dMobileToolbar, {
				layerVisibility: { upper: true, lower: true, bite: true, prep: true, scanbody: true },
				onToggleLayer: () => {},
				materialMode: "truecolor",
				onChangeMaterialMode: () => {},
				isBiteClosed: true,
				onToggleBite: () => {},
				isCaliperActive: false,
				onToggleCaliper: () => {},
				onResetCamera: () => {},
				onOpenFilePicker: () => {},
				isFullscreen: false,
			}),
		);
		assert.ok(embeddedHtml.includes("absolute bottom-2"), "embedded mode must use absolute bottom-2");
		assert.equal(embeddedHtml.includes("fixed bottom-"), false, "embedded mode must not use fixed positioning");

		const fullscreenHtml = renderToStaticMarkup(
			React.createElement(Dental3dMobileToolbar, {
				layerVisibility: { upper: true, lower: true, bite: true, prep: true, scanbody: true },
				onToggleLayer: () => {},
				materialMode: "truecolor",
				onChangeMaterialMode: () => {},
				isBiteClosed: true,
				onToggleBite: () => {},
				isCaliperActive: false,
				onToggleCaliper: () => {},
				onResetCamera: () => {},
				onOpenFilePicker: () => {},
				isFullscreen: true,
			}),
		);
		assert.ok(fullscreenHtml.includes("fixed bottom-[max(0.5rem,env(safe-area-inset-bottom))]"));

		Object.assign(globalThis.window, { innerWidth: 390 });
		useAppStore.setState({ selectedWorkspaceRole: "doctor" });
		const mockStatus: ClinicSystemStatus = {
			cashboxShift: { isOpen: false, cashInDrawerRub: 0, receiptCount: 0, offlinePending: 0 },
			telephony: { status: "disconnected", label: "Нет связи", activeCallsCount: 0, missedCallsCount: 0 },
			sync: { isOnline: true, pendingCount: 0, status: "synced" },
			overallHealth: "ok",
		};
		const popoverHtml = renderToStaticMarkup(
			React.createElement(ClinicControlCenterPopover, {
				isOpen: true,
				status: mockStatus,
				onClose: () => {},
			}),
		);
		assert.ok(
			popoverHtml.includes("bottom-[calc(4.75rem+env(safe-area-inset-bottom))]"),
			"mobile sheet must clear MobileTabBar and home-indicator safe-area without double bottom padding",
		);
		assert.ok(popoverHtml.includes("env(safe-area-inset-bottom)"));
		assert.ok(popoverHtml.includes("pb-4"));
		assert.ok(popoverHtml.includes("z-[70]"), "mobile sheet must sit above MobileTabBar (z-40)");
	});
});
