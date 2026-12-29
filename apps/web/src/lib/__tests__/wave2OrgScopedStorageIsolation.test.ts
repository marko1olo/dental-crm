import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	ORG_IDENTITY_STORAGE_KEYS,
	UNSCOPED_OFFLINE_ORG_SCOPE,
	buildOrgScopedStorageKey,
	resolveActiveOfflineOrgScope,
} from "../orgScope.js";
import { ORG_IDENTITY_STORAGE_KEYS as HOOK_ORG_IDENTITY_STORAGE_KEYS } from "../../hooks/useOrgSwitchGeneration.js";
import { clearInMemoryStorageCache } from "../safeLocalStorage.js";
import { dispatchOdontogramSoapAndBundle } from "../../components/odontogram/odontogramModuleConstants.js";
import { resolveActiveClinicExtensions } from "../../components/telephony/IncomingCallPastHistory.js";
import { executeExportToPlan, executeExportToEmr } from "../../components/radiology/mpr/exports/cbctTreatmentPlanExport.js";
import { exportEndoToDiary, exportEndoToTreatmentPlan } from "../../components/radiology/endoClinicalIntegrationBridge.js";
import { clearCbctAttachmentMemoryStore } from "../../components/radiology/mpr/exports/cbctAttachmentMemoryStore.js";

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

describe("Wave 2 org-scoped localStorage/sessionStorage tenant isolation", () => {
	const origWindow = globalThis.window;
	const origLocal = globalThis.localStorage;
	const origSession = globalThis.sessionStorage;

	let mockLocal: Storage;
	let mockSession: Storage;

	beforeEach(() => {
		clearInMemoryStorageCache();
		clearCbctAttachmentMemoryStore();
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
		Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: winTarget });
		Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: mockLocal });
		Object.defineProperty(globalThis, "sessionStorage", { configurable: true, writable: true, value: mockSession });
	});

	afterEach(() => {
		clearInMemoryStorageCache();
		clearCbctAttachmentMemoryStore();
		Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: origWindow });
		Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: origLocal });
		Object.defineProperty(globalThis, "sessionStorage", { configurable: true, writable: true, value: origSession });
	});

	it("1. Active shift extensions never leak from org-a (or unscoped legacy key) to org-b", () => {
		mockLocal.setItem(
			"dente_active_shift",
			JSON.stringify({ activeDoctors: [{ ext: "999", cabinet: "LEGACY", name: "Утечка" }] }),
		);
		mockLocal.setItem(
			buildOrgScopedStorageKey("dente_active_shift", "org-a"),
			JSON.stringify({ activeDoctors: [{ ext: "201", cabinet: "А", name: "Врач А" }] }),
		);

		mockLocal.setItem("dente_organization_id", "org-a");
		clearInMemoryStorageCache();
		const orgAExt = resolveActiveClinicExtensions();
		assert.equal(orgAExt[0]?.ext, "201");

		mockLocal.setItem("dente_organization_id", "org-b");
		clearInMemoryStorageCache();
		const orgBExt = resolveActiveClinicExtensions();
		assert.equal(orgBExt.some((e) => e.ext === "201"), false);
		assert.equal(orgBExt.some((e) => e.ext === "999"), false);
	});

	it("2. Odontogram chairside ortho draft in sessionStorage is strictly scoped to active orgId", () => {
		mockLocal.setItem("dente_organization_id", "org-alpha");
		clearInMemoryStorageCache();
		dispatchOdontogramSoapAndBundle({
			targets: [11, 21],
			state: "Crown",
			findings: [
				{ toothNumber: 11, state: "Crown" },
				{ toothNumber: 21, state: "Crown" },
			],
			patientId: "pat-1",
			isTreatmentPerformedToday: true,
		});

		assert.equal(mockSession.getItem("dente_chairside_ortho_order_draft"), null);
		assert.notEqual(
			mockSession.getItem(buildOrgScopedStorageKey("dente_chairside_ortho_order_draft", "org-alpha")),
			null,
		);
		assert.equal(
			mockSession.getItem(buildOrgScopedStorageKey("dente_chairside_ortho_order_draft", "org-beta")),
			null,
		);
	});

	it("3. CBCT & Endo EMR/Plan attachment metadata keys isolate org-alpha from org-beta", () => {
		const fakeDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
		const stubCanvas = Object.assign(Object.create(null) as object, {
			toDataURL: () => fakeDataUrl,
		});
		const mockCanvasRef: { current: HTMLCanvasElement | null } = {
			current: Reflect.get({ c: stubCanvas }, "c") as HTMLCanvasElement,
		};
		const spec = {
			id: "imp-iso",
			brand: "osstem" as const,
			brandName: "System TS",
			lineName: "TS",
			diameterMm: 4.0,
			lengthMm: 10.0,
			platformDiameterMm: 4.0,
			apexDiameterMm: 3.0,
			priceKopecks: 2500000,
			articleNumber: "TS1",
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

		mockLocal.setItem("dente_organization_id", "org-alpha");
		clearInMemoryStorageCache();
		assert.equal(resolveActiveOfflineOrgScope(), "org-alpha");

		executeExportToPlan({
			patientId: "pat-shared-id",
			patientDisplayName: "Пациент А",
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
			patientId: "pat-shared-id",
			patientDisplayName: "Пациент А",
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
			patientId: "pat-shared-id",
			patientDisplayName: "Пациент А",
			toothFdi: 36,
			clinicalData: endoCompass,
			sliceDataUrl: fakeDataUrl,
		});
		exportEndoToTreatmentPlan({
			patientId: "pat-shared-id",
			patientDisplayName: "Пациент А",
			toothFdi: 36,
			clinicalData: endoCompass,
			sliceDataUrl: fakeDataUrl,
		});

		assert.equal(mockLocal.getItem("dente_patient_treatment_plan_attachments_pat-shared-id"), null);
		assert.equal(mockLocal.getItem("dente_patient_emr_attachments_pat-shared-id"), null);
		assert.notEqual(mockLocal.getItem("dente_patient_treatment_plan_attachments_pat-shared-id:org-alpha"), null);
		assert.notEqual(mockLocal.getItem("dente_patient_emr_attachments_pat-shared-id:org-alpha"), null);
		assert.equal(mockLocal.getItem("dente_patient_treatment_plan_attachments_pat-shared-id:org-beta"), null);
		assert.equal(mockLocal.getItem("dente_patient_emr_attachments_pat-shared-id:org-beta"), null);
	});

	it("4. ORG_IDENTITY_STORAGE_KEYS is a single SSOT shared with useOrgSwitchGeneration and never falls back to default", () => {
		assert.equal(ORG_IDENTITY_STORAGE_KEYS, HOOK_ORG_IDENTITY_STORAGE_KEYS);
		assert.deepEqual(Array.from(ORG_IDENTITY_STORAGE_KEYS), [
			"dente_organization_id",
			"dente_active_organization_id",
			"dental-crm:organization-id",
		]);

		clearInMemoryStorageCache();
		assert.equal(resolveActiveOfflineOrgScope(), UNSCOPED_OFFLINE_ORG_SCOPE);
		assert.notEqual(resolveActiveOfflineOrgScope(), "default");

		mockLocal.setItem("dental-crm:organization-id", "org-legacy-key");
		clearInMemoryStorageCache();
		assert.equal(resolveActiveOfflineOrgScope(), "org-legacy-key");

		mockLocal.setItem("dente_active_organization_id", "org-active-key");
		clearInMemoryStorageCache();
		assert.equal(resolveActiveOfflineOrgScope(), "org-active-key");

		mockLocal.setItem("dente_organization_id", "org-primary-key");
		clearInMemoryStorageCache();
		assert.equal(resolveActiveOfflineOrgScope(), "org-primary-key");
	});
});
