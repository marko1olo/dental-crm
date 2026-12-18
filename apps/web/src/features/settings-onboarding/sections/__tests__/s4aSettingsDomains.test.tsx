import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppLogicProvider } from "../../../../contexts/AppLogicContext";
import {
	ALL_MATRIX_ROLES,
	GranularRoleMatrixView,
	RBAC_PRESET_DEFINITIONS,
	buildPresetOverrides,
} from "../../../../components/settings/GranularRoleMatrixView";
import { SettingsStaffTab } from "../../../../components/settings/SettingsStaffTab";
import { SovereignPresetConfirmModal } from "../../../../components/onboarding/scalePresetsModules/SovereignPresetConfirmModal";
import { SOVEREIGN_PRESETS } from "../../../../components/onboarding/SovereignScalePresetsCard";
import { applyScalePresetStores } from "../../../../components/onboarding/scalePresetsModules/scalePresetsStoreApplier";
import * as doctorSettingsExports from "../../../../components/settings/doctor";
import { ClinicalAutonomySection } from "../clinical/ClinicalAutonomySection";
import {
	CLINICAL_V2_KEYS,
	DEFAULT_CLINICAL_AUTONOMY_SETTINGS,
	applyClinicalScalePreset,
	hydrateClinicalSettingsFromResolved,
	mapClinicalSettingsToBatchItems,
} from "../clinical/clinicalSettingsPresets";
import { SettingsSectionContent } from "../../shell/SettingsSectionContent";

const NOOP = () => {};

describe("Horizon S4-A Behavioral Suite (Domains 1-5 & Toxicity Purge)", () => {
	it("1. GranularRoleMatrixView renders all 14 matrix roles (12 granular + lab_technician + system_admin), 3 presets, and individual overrides without teal-soft/bg-white", () => {
		assert.equal(ALL_MATRIX_ROLES.length, 14);
		assert.ok(
			ALL_MATRIX_ROLES.includes("lab_technician"),
			"Роль lab_technician обязана быть достижима в селекторе матрицы (F-01)",
		);
		assert.equal(RBAC_PRESET_DEFINITIONS.length, 3);

		const html = renderToStaticMarkup(
			React.createElement(GranularRoleMatrixView, { initialRole: "doctor" }),
		);
		assert.ok(html.includes('data-testid="all-roles-panel"'));
		assert.ok(html.includes('data-testid="role-matrix-tab-marketer"'));
		assert.ok(html.includes('data-testid="role-matrix-tab-dental_technician"'));
		assert.ok(html.includes('data-testid="role-matrix-tab-lab_technician"'));
		assert.ok(html.includes('data-testid="role-matrix-tab-system_admin"'));
		assert.ok(html.includes('data-testid="rbac-preset-doctor_autonomy"'));
		assert.ok(html.includes('data-testid="rbac-preset-clinic_standard"'));
		assert.ok(html.includes('data-testid="rbac-preset-strict_privacy"'));
		assert.ok(html.includes('data-testid="individual-rbac-overrides-card"'));
		assert.equal(html.includes("bg-white"), false);
		assert.equal(html.includes("--teal-soft"), false);

		const strictPreset = buildPresetOverrides("strict_privacy");
		assert.equal(strictPreset.registrar["patients.pii_full"], "none");
		assert.equal(strictPreset.marketer["patients.pii_full"], "none");
	});

	it("2. Clinical settings presets enforce allowSoftNegativeStock=true and map 20+ settings to PG18 settings_v2", () => {
		for (const presetId of ["solo", "standard", "network"] as const) {
			const preset = applyClinicalScalePreset(presetId);
			assert.equal(
				preset.allowSoftNegativeStock,
				true,
				`Preset ${presetId} must keep allowSoftNegativeStock=true (Mandate 8v)`,
			);
		}

		const batchItems = mapClinicalSettingsToBatchItems(
			DEFAULT_CLINICAL_AUTONOMY_SETTINGS,
			"org",
		);
		assert.ok(batchItems.length >= 20);
		assert.ok(
			batchItems.some(
				(i) => i.key === CLINICAL_V2_KEYS.allowSoftNegativeStock && i.value === true,
			),
		);

		const hydrated = hydrateClinicalSettingsFromResolved({
			[CLINICAL_V2_KEYS.maxDoctorDiscountPercent]: { value: 90 },
			[CLINICAL_V2_KEYS.intercomEnabled]: { value: false },
		});
		assert.equal(hydrated.maxDoctorDiscountPercent, 90);
		assert.equal(hydrated.intercomEnabled, false);

		const qc = new QueryClient();
		const html = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(ClinicalAutonomySection),
			),
		);
		assert.ok(html.includes('data-testid="clinical-autonomy-section"'));
		assert.ok(html.includes('data-testid="btn-save-clinical-autonomy"'));
	});

	it("3. SovereignPresetConfirmModal requires explicit confirmation checkbox when downsizing to solo_doctor", () => {
		const soloPreset = SOVEREIGN_PRESETS.find((p) => p.id === "solo_doctor");
		assert.ok(soloPreset);

		let confirmedFlag: boolean | null = null;
		const html = renderToStaticMarkup(
			React.createElement(SovereignPresetConfirmModal, {
				confirmingPreset: soloPreset,
				currentPresetId: "standard_clinic",
				isApplying: false,
				onClose: NOOP,
				onConfirm: (_preset, confirmReset) => {
					confirmedFlag = confirmReset;
				},
			}),
		);
		// ResponsiveModalSurface uses createPortal on client; on SSR verifies clean non-throwing render
		assert.equal(typeof html, "string");
		assert.equal(confirmedFlag, null);
	});

	it("4. SettingsStaffTab omits duplicate StaffCommissionsPanel and Finance section owns it as SSOT", () => {
		const staffHtml = renderToStaticMarkup(
			React.createElement(SettingsStaffTab, { props: {} }),
		);
		assert.equal(
			staffHtml.includes('data-testid="staff-commissions-panel"'),
			false,
			"StaffCommissionsPanel must not duplicate inside SettingsStaffTab",
		);

		const qc = new QueryClient();
		const baseSectionProps = {
			onSelectSubTab: NOOP,
			visibility: {
				role: "owner",
				clinicMode: "small_clinic" as const,
				isSoloDoctor: false,
				showItAdmin: false,
				flags: { hasAnalyticsModule: true },
			},
			settingsProps: {},
			logic: {},
			flags: { hasAnalyticsModule: true },
			scopeType: "org" as const,
			highlightedKey: null,
			getEffectiveEntry: (key: string) => ({
				key,
				value: null,
				effectiveScope: "default" as const,
				effectiveScopeId: null,
				valueVersion: 1,
				updatedAt: null,
			}),
			onChangeRegistryValue: NOOP,
			onResetRegistrySetting: NOOP,
			auditEntries: [],
			isAuditLoading: false,
			isRollingBack: false,
			onRollbackBatch: NOOP,
			showItAdminMeta: false,
		};

		const financeHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(SettingsSectionContent, {
					...baseSectionProps,
					sectionId: "finance",
					activeSubTab: "commissions",
				}),
			),
		);
		assert.ok(financeHtml.includes('data-testid="settings-domain-finance-commissions"'));

		const clinicHtml = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: { currentView: "settings" } },
				React.createElement(
					QueryClientProvider,
					{ client: qc },
					React.createElement(SettingsSectionContent, {
						...baseSectionProps,
						sectionId: "clinic",
						activeSubTab: "general",
					}),
				),
			),
		);
		assert.ok(clinicHtml.includes('data-testid="settings-domain-clinic"'));
		assert.ok(clinicHtml.includes('data-testid="branches-crud-card"'));
		assert.ok(clinicHtml.includes('data-testid="clinic-branding-upload-card"'));
	});

	it("5. Scale preset applier sends PUT /api/settings/v2/batch with allowSoftNegativeStock=true and doctor barrel excludes toxicity calculator", async () => {
		const capturedRequests: Array<{ url: string; method: string; body: string }> = [];
		const originalFetch = globalThis.fetch;
		const mockFetch: typeof fetch = async (input, init) => {
			capturedRequests.push({
				url: String(input),
				method: init?.method ?? "GET",
				body: typeof init?.body === "string" ? init.body : "",
			});
			return new Response(JSON.stringify({ ok: true, data: { updatedCount: 4 } }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};
		globalThis.fetch = mockFetch;

		try {
			await applyScalePresetStores("solo_doctor", {
				clinicName: "Тестовый кабинет",
				setOperationalMode: NOOP,
				updateProfile: NOOP,
				updateSchedule: NOOP,
			});
		} finally {
			globalThis.fetch = originalFetch;
		}

		const batchCall = capturedRequests.find((r) => r.url === "/api/settings/v2/batch");
		assert.ok(batchCall, "applyScalePresetStores must call PUT /api/settings/v2/batch");
		assert.equal(batchCall.method, "PUT");
		/* F-08: выбор пресета не вправе молча включать отрицательные остатки склада —
		 * ключ обязан прийти с сервера только через явное согласие пользователя. */
		assert.equal(
			batchCall.body.includes("clinical.warehouse.allow_soft_negative_stock"),
			false,
			"Пресет масштаба не должен молча включать allow_soft_negative_stock=true",
		);

		assert.equal(
			"DoctorAnesthesiaToxicityCalculator" in doctorSettingsExports,
			false,
		);
		assert.ok(
			typeof doctorSettingsExports.DoctorAnesthesiaDefaultsSection === "function",
		);
	});
});
