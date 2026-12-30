/**
 * apps/web/src/features/settings-onboarding/shell/__tests__/settingsWorkspaceShellS3A.test.tsx
 *
 * 6Г Behavioral & SSR Inquisition Tests for Wave S3-A:
 * (a) RBAC visibility across all 12+ roles + solo_doctor mode
 * (b) Search by synonyms ("атол", "тормозит", "процент врача") + section/subtab targeting
 * (c) Backward-compatible redirect of all 23+ legacy #settings/* hashes
 * (d) Scope selector (0px at 1 branch vs override/reset at >1 branches), DirtySaveBar & AuditHistory
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { z } from "zod";
import {
	CONFIG_SETTING_VALUE_LABELS_RU,
	SETTINGS_BY_KEY,
	SETTINGS_REGISTRY,
	searchSettingsRegistry,
	type SettingsStaffRole,
} from "@dental/shared/settings";
import { settingsTabs } from "../../../../AppConstants.js";
import { AppLogicProvider } from "../../../../contexts/AppLogicContext.js";
import { hasDisabledButtonAttr } from "../../../../tests/helpers/htmlButtonAssertions.js";
import { resolveSettingsRouteFromHash } from "../../../../utils/routeUtils.js";
import { SettingsAuditHistoryPanel } from "../SettingsAuditHistoryPanel.js";
import { SettingsDirtySaveBar } from "../SettingsDirtySaveBar.js";
import {
	buildAggregatorDraft,
	SettingsObjectFieldEditor,
	validateAndBuildAggregatorObject,
} from "../SettingsObjectFieldEditor.js";
import { SettingsRegistryFieldList } from "../SettingsRegistryFieldList.js";
import {
	SettingInheritanceBadge,
	SettingsScopeSelector,
} from "../SettingsScopeSelector.js";
import { SettingsSearchBar } from "../SettingsSearchBar.js";
import { SettingsWorkspaceShell } from "../SettingsWorkspaceShell.js";
import {
	canRoleOpenSettingsSection,
	canRoleUseItAdminMode,
	getVisibleSettingsSections,
	getVisibleSubTabsForSection,
	normalizeStaffRoleForShell,
	resolveSubTabForSetting,
} from "../types.js";
import { resolveTargetScopeForSetting } from "../useSettingsV2.js";

function renderShellForRole(
	role: SettingsStaffRole,
	clinicMode: "solo_doctor" | "small_clinic" | "network_clinic" = "small_clinic",
): string {
	const queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return renderToStaticMarkup(
		React.createElement(
			QueryClientProvider,
			{ client: queryClient },
			React.createElement(
				AppLogicProvider,
				{ value: {} as Parameters<typeof AppLogicProvider>[0]["value"] },
				React.createElement(SettingsWorkspaceShell, {
					activeStaffUser: { id: `user-${role}`, role, fullName: "Тест Пользователь" },
					settingsProps: {},
					logic: {
						setSettingsTab: () => {},
					},
					flags: {
						hasMarketingModule: true,
						hasAnalyticsModule: true,
						hasClinicalRules: true,
						hasInsuranceCoPay: true,
						hasBpmWorkflows: true,
					},
					organizationId: "11111111-1111-7111-8111-111111111111",
					...(clinicMode === "solo_doctor" ? {} : {}),
				}),
			),
		),
	);
}

describe("Wave S3-A: SettingsWorkspaceShell RBAC (12+ ролей и solo_doctor)", () => {
	const expectedMatrix: Readonly<Record<SettingsStaffRole, readonly string[]>> = {
		owner: ["profile", "clinic", "team", "clinical", "finance", "hardware", "integrations", "ai", "data"],
		admin: ["profile", "clinic", "team", "clinical", "finance", "hardware", "integrations", "ai", "data"],
		head_doctor: ["profile", "clinic", "team", "clinical", "hardware", "integrations", "ai", "data"],
		manager: ["profile", "clinic", "team", "finance", "integrations", "data"],
		accountant: ["profile", "finance", "data"],
		senior_admin: ["profile", "clinic", "team", "finance", "hardware", "integrations"],
		administrator: ["profile", "clinic", "hardware", "integrations"],
		registrar: ["profile", "hardware"],
		doctor: ["profile", "clinical", "hardware", "ai"],
		senior_nurse: ["profile", "clinical", "integrations"],
		assistant: ["profile"],
		curator: ["profile", "integrations"],
		marketer: ["profile", "integrations"],
		lab_technician: ["profile"],
		system_admin: ["profile", "clinic", "team", "hardware", "integrations", "ai", "data"],
	};

	for (const [role, expectedIds] of Object.entries(expectedMatrix)) {
		it(`роль "${role}" видит строго свои разделы (${expectedIds.join(", ")}) и 0px it_admin по умолчанию`, () => {
			const visible = getVisibleSettingsSections({
				role,
				clinicMode: "small_clinic",
				showItAdmin: false,
			});
			assert.deepEqual(
				visible.map((s) => s.id),
				expectedIds,
			);
			assert.equal(
				canRoleOpenSettingsSection("it_admin", { role, clinicMode: "small_clinic", showItAdmin: false }),
				false,
			);
		});
	}

	it("режим solo_doctor физически скрывает раздел «Команда и права» и лишние финансовые/маркетинговые подвкладки", () => {
		const ownerSolo = getVisibleSettingsSections({
			role: "owner",
			clinicMode: "solo_doctor",
			isSoloDoctor: true,
		}).map((s) => s.id);
		assert.equal(ownerSolo.includes("team"), false);
		assert.equal(ownerSolo.includes("clinic"), true);
		assert.equal(ownerSolo.includes("finance"), true);

		const doctorSolo = getVisibleSettingsSections({
			role: "doctor",
			clinicMode: "solo_doctor",
			isSoloDoctor: true,
		}).map((s) => s.id);
		assert.equal(doctorSolo.includes("team"), false);
		assert.equal(doctorSolo.includes("clinical"), true);
		assert.equal(doctorSolo.includes("finance"), true);

		const financeSubTabsSolo = getVisibleSubTabsForSection("finance", {
			role: "owner",
			clinicMode: "solo_doctor",
			isSoloDoctor: true,
			flags: { hasInsuranceCoPay: true, hasAnalyticsModule: true },
		}).map((t) => t.id);
		assert.equal(financeSubTabsSolo.includes("commissions"), false);
		assert.equal(financeSubTabsSolo.includes("insurance"), false);
		assert.equal(financeSubTabsSolo.includes("cashbox"), true);
	});

	it("it_admin консоль доступна исключительно при явном включении для owner, system_admin и head_doctor", () => {
		assert.equal(canRoleUseItAdminMode("owner"), true);
		assert.equal(canRoleUseItAdminMode("system_admin"), true);
		assert.equal(canRoleUseItAdminMode("head_doctor"), true);
		assert.equal(canRoleUseItAdminMode("admin"), false);
		assert.equal(canRoleUseItAdminMode("doctor"), false);
		assert.equal(canRoleUseItAdminMode("registrar"), false);

		const withItOn = getVisibleSettingsSections({
			role: "system_admin",
			clinicMode: "network_clinic",
			showItAdmin: true,
		}).map((s) => s.id);
		assert.equal(withItOn.includes("it_admin"), true);

		const doctorWithItAttempt = getVisibleSettingsSections({
			role: "doctor",
			clinicMode: "network_clinic",
			showItAdmin: true,
		}).map((s) => s.id);
		assert.equal(doctorWithItAttempt.includes("it_admin"), false);
	});

	it("fail-closed: неизвестные и пустые роли в shell не получают права doctor", () => {
		for (const badRole of ["bogus", "superadmin", "", "   ", null, undefined]) {
			assert.equal(normalizeStaffRoleForShell(badRole), "unknown");
			assert.deepEqual(
				getVisibleSettingsSections({
					role: badRole,
					clinicMode: "small_clinic",
					showItAdmin: true,
				}),
				[],
			);
			assert.equal(canRoleUseItAdminMode(badRole), false);
			assert.deepEqual(
				searchSettingsRegistry({
					query: "атол",
					role: normalizeStaffRoleForShell(badRole),
				}),
				[],
			);
		}
		assert.equal(normalizeStaffRoleForShell("chief_doctor"), "head_doctor");
		assert.equal(normalizeStaffRoleForShell("nurse"), "senior_nurse");
		assert.equal(normalizeStaffRoleForShell("director"), "owner");
		assert.equal(normalizeStaffRoleForShell("receptionist"), "registrar");
	});

	it("реальный рендер SettingsWorkspaceShell изолирует навигацию для assistant, registrar и owner", () => {
		const assistantHtml = renderShellForRole("assistant");
		assert.equal(assistantHtml.includes('data-testid="settings-nav-profile"'), true);
		assert.equal(assistantHtml.includes('data-testid="settings-nav-finance"'), false);
		assert.equal(assistantHtml.includes('data-testid="settings-toggle-it-admin"'), false);

		const registrarHtml = renderShellForRole("registrar");
		assert.equal(registrarHtml.includes('data-testid="settings-nav-profile"'), true);
		assert.equal(registrarHtml.includes('data-testid="settings-nav-hardware"'), true);
		assert.equal(registrarHtml.includes('data-testid="settings-nav-finance"'), false);

		const ownerHtml = renderShellForRole("owner");
		assert.equal(ownerHtml.includes('data-testid="settings-nav-team"'), true);
		assert.equal(ownerHtml.includes('data-testid="settings-toggle-it-admin"'), true);
		assert.equal(ownerHtml.includes('data-testid="settings-nav-it_admin"'), false);
	});
});

describe("Wave S3-A: Поиск по синонимам и маршрутизация найденной настройки", () => {
	it("находит настройку ККТ АТОЛ по синониму «атол»", () => {
		const hits = searchSettingsRegistry({ query: "атол", role: "owner" });
		assert.ok(hits.length > 0);
		const kkt = hits.find((h) => h.definition.key === "hardware.kkt.driver_vendor");
		assert.ok(kkt, "Должен находиться ключ hardware.kkt.driver_vendor");
		assert.equal(kkt.definition.section, "hardware");
		assert.equal(resolveSubTabForSetting(kkt.definition), "parameters");
	});

	it("находит настройку режима слабого ПК по синониму «тормозит»", () => {
		const hits = searchSettingsRegistry({ query: "тормозит", role: "doctor" });
		const lowSpec = hits.find((h) => h.definition.key === "hardware.performance.low_spec_mode");
		assert.ok(lowSpec, "Должен находиться ключ hardware.performance.low_spec_mode");
		assert.equal(lowSpec.definition.section, "hardware");
	});

	it("находит настройку процента врача по «процент врача» для владельца и скрывает её в solo_doctor и у рядового врача", () => {
		const ownerHits = searchSettingsRegistry({
			query: "процент врача",
			role: "owner",
			clinicMode: "small_clinic",
		});
		const payrollDef = ownerHits.find(
			(h) => h.definition.key === "finance.payroll.default_doctor_commission_percent",
		);
		assert.ok(payrollDef, "Владелец должен находить базовый процент врача");
		assert.equal(payrollDef.definition.section, "finance");
		assert.equal(resolveSubTabForSetting(payrollDef.definition), "cashbox");

		const soloHits = searchSettingsRegistry({
			query: "процент врача",
			role: "owner",
			clinicMode: "solo_doctor",
			isSoloDoctor: true,
		});
		assert.equal(
			soloHits.some((h) => h.definition.key === "finance.payroll.default_doctor_commission_percent"),
			false,
		);

		const doctorHits = searchSettingsRegistry({
			query: "процент врача",
			role: "doctor",
			clinicMode: "small_clinic",
		});
		assert.equal(
			doctorHits.some((h) => h.definition.key === "finance.payroll.default_doctor_commission_percent"),
			false,
		);
	});

	it("SettingsRegistryFieldList рендерит nullable finance.payroll.default_doctor_commission_percent без 'null' и сохраняет 0% и 25%", () => {
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const renderCommission = (overrideValue: number | null) =>
			renderToStaticMarkup(
				React.createElement(
					QueryClientProvider,
					{ client: qc },
					React.createElement(SettingsRegistryFieldList, {
						sectionId: "finance",
						visibility: { role: "owner", clinicMode: "small_clinic" },
						scopeType: "org",
						highlightedKey: "finance.payroll.default_doctor_commission_percent",
						getEffectiveEntry: (key) => ({
							key,
							value:
								key === "finance.payroll.default_doctor_commission_percent"
									? overrideValue
									: (SETTINGS_BY_KEY.get(key)?.defaultValue ?? null),
							effectiveScope: overrideValue === null ? "default" : "org",
							effectiveScopeId: null,
							valueVersion: 0,
							updatedAt: null,
						}),
						onChangeValue: () => {},
						onResetToInherited: () => {},
					}),
				),
			);

		const nullHtml = renderCommission(null);
		assert.match(nullHtml, /type="number"[^>]*data-testid="setting-control-finance\.payroll\.default_doctor_commission_percent"/);
		assert.equal(nullHtml.includes('value="null"'), false);
		assert.equal(nullHtml.includes('value="30"'), false);
		assert.equal(nullHtml.includes('placeholder="Не задан"'), true);

		const zeroHtml = renderCommission(0);
		assert.match(zeroHtml, /data-testid="setting-control-finance\.payroll\.default_doctor_commission_percent"[^>]*value="0"/);

		const explicitHtml = renderCommission(25);
		assert.match(explicitHtml, /data-testid="setting-control-finance\.payroll\.default_doctor_commission_percent"[^>]*value="25"/);
	});

	it("SettingsRegistryFieldList рендерит nullable enum finance.fiscal.ofd_provider через DenteSelect без 'null' и 'Платформа ОФД' по умолчанию", () => {
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const renderOfd = (overrideValue: string | null) =>
			renderToStaticMarkup(
				React.createElement(
					QueryClientProvider,
					{ client: qc },
					React.createElement(SettingsRegistryFieldList, {
						sectionId: "finance",
						visibility: { role: "owner", clinicMode: "small_clinic" },
						scopeType: "org",
						highlightedKey: "finance.fiscal.ofd_provider",
						getEffectiveEntry: (key) => ({
							key,
							value:
								key === "finance.fiscal.ofd_provider"
									? overrideValue
									: (SETTINGS_BY_KEY.get(key)?.defaultValue ?? null),
							effectiveScope: overrideValue === null ? "default" : "org",
							effectiveScopeId: null,
							valueVersion: 0,
							updatedAt: null,
						}),
						onChangeValue: () => {},
						onResetToInherited: () => {},
					}),
				),
			);

		const nullHtml = renderOfd(null);
		const nullControl = nullHtml.match(/<button[^>]*data-testid="setting-control-finance\.fiscal\.ofd_provider"[\s\S]*?<\/button>/)?.[0] ?? "";
		assert.ok(nullControl.length > 0, "Nullable enum must render DenteSelect button, not raw text input");
		assert.equal(nullControl.includes("Не задан"), true);
		assert.equal(nullControl.includes("Платформа ОФД"), false);
		assert.equal(nullControl.includes(">null<"), false);

		const selectedHtml = renderOfd("taxcom");
		const selectedControl = selectedHtml.match(/<button[^>]*data-testid="setting-control-finance\.fiscal\.ofd_provider"[\s\S]*?<\/button>/)?.[0] ?? "";
		assert.equal(selectedControl.includes("Такском"), true);
		assert.equal(selectedControl.includes("Не задан"), false);
	});

	it("SettingsSearchBar рендерится с доступным input и без ошибок", () => {
		const html = renderToStaticMarkup(
			React.createElement(SettingsSearchBar, {
				visibility: { role: "owner", clinicMode: "small_clinic" },
				onSelectSetting: () => {},
			}),
		);
		assert.equal(html.includes('data-testid="settings-search-input"'), true);
	});
});

describe("Wave S3-A: Обратно-совместимый маппинг всех 23+ legacy хэшей #settings/*", () => {
	it("все 23 вкладки settingsTabs резолвятся в канонические 9 разделов с корректной подвкладкой", () => {
		const canonicalSections = new Set([
			"profile",
			"clinic",
			"team",
			"clinical",
			"finance",
			"hardware",
			"integrations",
			"ai",
			"data",
			"it_admin",
		]);
		for (const tab of settingsTabs) {
			const res = resolveSettingsRouteFromHash(`#settings/${tab.id}`);
			assert.ok(
				canonicalSections.has(res.section),
				`Legacy tab ${tab.id} resolved to unknown section ${res.section}`,
			);
			assert.ok(res.subTab.length > 0);
		}
	});

	it("резолвит точечные legacy-алиасы и ?focus=&scope= параметры", () => {
		assert.deepEqual(
			{
				section: resolveSettingsRouteFromHash("#settings/telegram").section,
				subTab: resolveSettingsRouteFromHash("#settings/telegram").subTab,
			},
			{ section: "integrations", subTab: "messengers" },
		);
		assert.deepEqual(
			{
				section: resolveSettingsRouteFromHash("#settings/commissions").section,
				subTab: resolveSettingsRouteFromHash("#settings/commissions").subTab,
			},
			{ section: "finance", subTab: "commissions" },
		);
		assert.deepEqual(
			{
				section: resolveSettingsRouteFromHash("#settings/backup").section,
				subTab: resolveSettingsRouteFromHash("#settings/backup").subTab,
			},
			{ section: "data", subTab: "backup" },
		);
		assert.deepEqual(
			{
				section: resolveSettingsRouteFromHash("#settings/deep-clinical").section,
				subTab: resolveSettingsRouteFromHash("#settings/deep-clinical").subTab,
			},
			{ section: "clinical", subTab: "deep-clinical" },
		);

		const deepLink = resolveSettingsRouteFromHash(
			"#settings/hardware?focus=hardware.kkt.driver_vendor&scope=branch:22222222-2222-7222-8222-222222222222",
		);
		assert.equal(deepLink.section, "hardware");
		assert.equal(deepLink.focusKey, "hardware.kkt.driver_vendor");
		assert.equal(deepLink.scopeType, "branch");
		assert.equal(deepLink.scopeId, "22222222-2222-7222-8222-222222222222");
	});
});

describe("Wave S3-A: ScopeSelector (0px при 1 филиале), Наследование, DirtySaveBar и История", () => {
	it("SettingsScopeSelector возвращает пустоту (0px) при 1 филиале и рендерится при 2+ филиалах", () => {
		const singleBranchHtml = renderToStaticMarkup(
			React.createElement(SettingsScopeSelector, {
				branches: [{ id: "b1", name: "Центральный" }],
				workstations: [],
				scopeType: "org",
				onScopeTypeChange: () => {},
				selectedBranchId: null,
				onBranchChange: () => {},
				selectedWorkstationId: null,
				onWorkstationChange: () => {},
				activeSection: "clinic",
			}),
		);
		assert.equal(singleBranchHtml, "");

		const multiBranchHtml = renderToStaticMarkup(
			React.createElement(SettingsScopeSelector, {
				branches: [
					{ id: "b1", name: "Центральный" },
					{ id: "b2", name: "На Ленина" },
				],
				workstations: [],
				scopeType: "branch",
				onScopeTypeChange: () => {},
				selectedBranchId: "b2",
				onBranchChange: () => {},
				selectedWorkstationId: null,
				onWorkstationChange: () => {},
				activeSection: "clinic",
			}),
		);
		assert.equal(multiBranchHtml.includes('data-testid="settings-scope-selector"'), true);
		assert.equal(multiBranchHtml.includes('data-testid="scope-tab-branch"'), true);
		assert.equal(multiBranchHtml.includes("На Ленина"), true);
	});

	it("SettingInheritanceBadge корректно отображает «Унаследовано» vs «Изменено [Сбросить]»", () => {
		const inheritedHtml = renderToStaticMarkup(
			React.createElement(SettingInheritanceBadge, {
				activeScope: "branch",
				effectiveScope: "org",
				allowedScopes: ["org", "branch"],
				onReset: () => {},
			}),
		);
		assert.equal(inheritedHtml.includes("Унаследовано от клиники"), true);
		assert.equal(inheritedHtml.includes("btn-reset-setting-scope"), false);

		const overriddenHtml = renderToStaticMarkup(
			React.createElement(SettingInheritanceBadge, {
				activeScope: "branch",
				effectiveScope: "branch",
				allowedScopes: ["org", "branch"],
				onReset: () => {},
			}),
		);
		assert.equal(overriddenHtml.includes("Изменено"), true);
		assert.equal(overriddenHtml.includes('data-testid="btn-reset-setting-scope"'), true);
		assert.equal(overriddenHtml.includes("Сбросить"), true);
	});

	it("resolveTargetScopeForSetting соблюдает allowedScopes из SETTINGS_REGISTRY", () => {
		const ctx = {
			orgId: "org-1",
			branchId: "branch-1",
			workstationId: "ws-1",
			userId: "user-1",
		};
		// profile.appearance.theme_mode allows only ["user"]
		assert.deepEqual(
			resolveTargetScopeForSetting("profile.appearance.theme_mode", "branch", ctx),
			{ scopeType: "user", scopeId: "user-1" },
		);
		// schedule.workday.start_time allows ["org", "branch"]
		assert.deepEqual(
			resolveTargetScopeForSetting("schedule.workday.start_time", "branch", ctx),
			{ scopeType: "branch", scopeId: "branch-1" },
		);
	});

	it("SettingsDirtySaveBar скрыт при dirtyCount=0 и рендерит 1 Primary CTA при dirtyCount>0", () => {
		const emptyBar = renderToStaticMarkup(
			React.createElement(SettingsDirtySaveBar, {
				dirtyCount: 0,
				isSaving: false,
				onSave: () => {},
				onDiscard: () => {},
			}),
		);
		assert.equal(emptyBar, "");

		const activeBar = renderToStaticMarkup(
			React.createElement(SettingsDirtySaveBar, {
				dirtyCount: 3,
				isSaving: false,
				onSave: () => {},
				onDiscard: () => {},
			}),
		);
		assert.equal(activeBar.includes('data-testid="settings-dirty-save-bar"'), true);
		assert.equal(activeBar.includes("Несохранённые изменения: 3"), true);
		assert.equal(activeBar.includes("Сохранить изменения"), true);
		assert.equal(activeBar.includes("Отменить"), true);
		assert.equal(hasDisabledButtonAttr(activeBar), false);
	});

	it("SettingsRegistryFieldList подсвечивает найденную настройку через data-highlighted", () => {
		const def = SETTINGS_BY_KEY.get("hardware.kkt.driver_vendor");
		assert.ok(def);
		const html = renderToStaticMarkup(
			React.createElement(SettingsRegistryFieldList, {
				sectionId: "hardware",
				visibility: { role: "owner", clinicMode: "small_clinic" },
				scopeType: "org",
				highlightedKey: "hardware.kkt.driver_vendor",
				getEffectiveEntry: (key) => ({
					key,
					value: SETTINGS_BY_KEY.get(key)?.defaultValue ?? null,
					effectiveScope: "default",
					effectiveScopeId: null,
					valueVersion: 0,
					updatedAt: null,
				}),
				onChangeValue: () => {},
				onResetToInherited: () => {},
			}),
		);
		assert.equal(
			html.includes('data-setting-key="hardware.kkt.driver_vendor" data-highlighted="true"'),
			true,
		);
	});

	it("SettingsRegistryFieldList и SettingsObjectFieldEditor рендерят структурированную мини-форму агрегатора без сырого JSON, сохраняют поля и переводят enum-значения", () => {
		const aggDef = SETTINGS_BY_KEY.get("integrations.aggregators.yandex_maps");
		assert.ok(aggDef, "Должен существовать ключ integrations.aggregators.yandex_maps");

		const existingAgg = {
			channel: "yandex_maps" as const,
			isEnabled: false,
			clinicExternalId: "ya-123",
			orgSlug: "dent-center",
			webhookUrl: "https://clinic.example.ru/hooks/ya",
			autoConfirmBookings: true,
			yandexBusinessPaidContract: true,
			commissionModel: "fixed_per_visit" as const,
			commissionKopecks: 35050,
			commissionBps: 0,
			slotHorizonDays: 14,
			lastAuthStatus: "connected" as const,
		};
		const draft = buildAggregatorDraft(existingAgg);
		assert.equal(draft.commissionRubInput, "350,5");

		const fixedRes = validateAndBuildAggregatorObject(
			existingAgg,
			{ ...draft, isEnabled: true, commissionRubInput: "500,25", slotHorizonDaysInput: "21" },
			aggDef.schema,
		);
		assert.equal(fixedRes.ok, true);
		if (fixedRes.ok) {
			assert.equal((fixedRes.value as { commissionKopecks: number }).commissionKopecks, 50025);
			assert.equal((fixedRes.value as { commissionBps: number }).commissionBps, 0);
			assert.equal((fixedRes.value as { orgSlug: string }).orgSlug, "dent-center");
			assert.equal((fixedRes.value as { webhookUrl: string }).webhookUrl, "https://clinic.example.ru/hooks/ya");
			assert.equal((fixedRes.value as { lastAuthStatus: string }).lastAuthStatus, "connected");
			assert.equal((fixedRes.value as { slotHorizonDays: number }).slotHorizonDays, 21);
		}

		const pctRes = validateAndBuildAggregatorObject(
			existingAgg,
			{
				...draft,
				commissionModel: "percent_first_visit",
				commissionPercentInput: "12,5",
			},
			aggDef.schema,
		);
		assert.equal(pctRes.ok, true);
		if (pctRes.ok) {
			assert.equal((pctRes.value as { commissionBps: number }).commissionBps, 1250);
			assert.equal((pctRes.value as { commissionKopecks: number }).commissionKopecks, 0);
		}

		assert.equal(
			validateAndBuildAggregatorObject(existingAgg, { ...draft, slotHorizonDaysInput: "0" }, aggDef.schema).ok,
			false,
		);
		assert.equal(
			validateAndBuildAggregatorObject(existingAgg, { ...draft, slotHorizonDaysInput: "91" }, aggDef.schema).ok,
			false,
		);
		assert.equal(
			validateAndBuildAggregatorObject(
				existingAgg,
				{ ...draft, commissionModel: "fixed_per_visit", commissionRubInput: "12.345" },
				aggDef.schema,
			).ok,
			false,
		);
		assert.equal(
			validateAndBuildAggregatorObject(
				existingAgg,
				{ ...draft, commissionModel: "percent_first_visit", commissionPercentInput: "105" },
				aggDef.schema,
			).ok,
			false,
		);

		const expandedYandexHtml = renderToStaticMarkup(
			React.createElement(SettingsObjectFieldEditor, {
				settingKey: "integrations.aggregators.yandex_maps",
				titleRu: "Яндекс Карты и Яндекс Медицина",
				value: existingAgg,
				schema: aggDef.schema,
				defaultExpanded: true,
				hasDirtySaveBar: false,
				onApply: () => {},
			}),
		);
		assert.equal(expandedYandexHtml.includes("<textarea"), false);
		assert.equal(expandedYandexHtml.includes('"yandex_maps"'), false);
		assert.equal(expandedYandexHtml.includes("clinicExternalId"), false);
		assert.equal(expandedYandexHtml.includes("commissionModel"), false);
		assert.equal(expandedYandexHtml.includes("autoConfirmBookings"), false);
		assert.equal(expandedYandexHtml.includes("Приём записей включён"), true);
		assert.equal(expandedYandexHtml.includes("Идентификатор клиники"), true);
		assert.equal(expandedYandexHtml.includes("Горизонт записи (дн)"), true);
		assert.equal(expandedYandexHtml.includes("Автоподтверждение записей"), true);
		assert.equal(expandedYandexHtml.includes("Платный контракт Яндекс Бизнеса"), true);
		assert.equal(expandedYandexHtml.includes("Модель комиссии"), true);
		assert.equal(expandedYandexHtml.includes("Сумма комиссии (₽)"), true);
		assert.equal(expandedYandexHtml.includes("Фикс за визит"), true);
		assert.match(
			expandedYandexHtml,
			/bg-\[var\(--primary\)\][^>]*data-testid="setting-object-apply-integrations\.aggregators\.yandex_maps"/,
		);

		const expandedWithDirtyBar = renderToStaticMarkup(
			React.createElement(SettingsObjectFieldEditor, {
				settingKey: "integrations.aggregators.two_gis",
				titleRu: "Онлайн-запись 2ГИС",
				value: { ...existingAgg, channel: "two_gis", commissionModel: "none" },
				schema: aggDef.schema,
				defaultExpanded: true,
				hasDirtySaveBar: true,
				onApply: () => {},
			}),
		);
		assert.equal(expandedWithDirtyBar.includes("Платный контракт Яндекс Бизнеса"), false);
		assert.equal(expandedWithDirtyBar.includes("Без комиссии"), true);
		assert.equal(
			/bg-\[var\(--primary\)\][^>]*data-testid="setting-object-apply-integrations\.aggregators\.two_gis"/.test(
				expandedWithDirtyBar,
			),
			false,
		);

		// R2 editorial copy assertions
		assert.equal(
			SETTINGS_BY_KEY.get("integrations.booking.horizon_days")?.titleRu,
			"Горизонт онлайн-записи (дн)",
		);
		assert.equal(
			SETTINGS_BY_KEY.get("integrations.booking.horizon_days")?.descriptionRu,
			"На сколько дней вперёд показывать свободные окна для онлайн-записи.",
		);
		assert.equal(
			SETTINGS_BY_KEY.get("integrations.aggregators.two_gis")?.titleRu,
			"Онлайн-запись 2ГИС",
		);
		assert.equal(
			SETTINGS_BY_KEY.get("integrations.gov.egisz_enabled")?.descriptionRu,
			"Подготавливает и отправляет электронные медицинские документы в ЕГИСЗ.",
		);

		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const renderSection = (sectionId: "integrations" | "hardware" | "finance", highlightedKey: string) =>
			renderToStaticMarkup(
				React.createElement(
					QueryClientProvider,
					{ client: qc },
					React.createElement(SettingsRegistryFieldList, {
						sectionId,
						visibility: { role: "owner", clinicMode: "small_clinic" },
						scopeType: "org",
						highlightedKey,
						getEffectiveEntry: (key) => ({
							key,
							value: SETTINGS_BY_KEY.get(key)?.defaultValue ?? null,
							effectiveScope: "default",
							effectiveScopeId: null,
							valueVersion: 0,
							updatedAt: null,
						}),
						onChangeValue: () => {},
						onResetToInherited: () => {},
					}),
				),
			);

		const integrationsHtml = renderSection("integrations", "integrations.aggregators.yandex_maps");
		assert.equal(integrationsHtml.includes("[object Object]"), false);
		assert.equal(
			integrationsHtml.includes('data-testid="setting-object-integrations.aggregators.yandex_maps"'),
			true,
		);
		assert.equal(integrationsHtml.includes("Выключено · Горизонт: 14 дн."), true);

		const requiredLabels: readonly (readonly [string, string])[] = [
			["rostelecom", "Ростелеком ВАТС"],
			["beeline", "Билайн ОАТС"],
			["mts_exolve", "МТС Exolve"],
			["megafon", "МегаФон ВАТС"],
			["sipuni", "Sipuni"],
			["cloud_kassir", "CloudKassir"],
			["komtet_kassa", "Комтет Касса"],
			["modul_kassa", "МодульКасса"],
			["life_pay", "LifePay"],
			["ofd_ru_ferma", "OFD.ru Ferma"],
			["orange_data", "OrangeData"],
			["evotor_cloud", "Эвотор (облако)"],
			["inventory_readonly", "Только чтение документов"],
			["mobcashier_preorder", "Предзаказ в «Мобильный кассир»"],
			["local_kkt", "Локальная касса клиники"],
			["acquirer_cloud_kkt", "Облачная касса банка"],
			["ecom_v1", "Новый шлюз"],
			["legacy_rbs", "Прежний шлюз"],
			["checkout_session", "Платёжная страница"],
			["payment_intent", "Встроенная форма"],
			["cloud_api", "Официальный канал"],
			["wazzup24", "Wazzup24"],
			["green_api", "Green-API"],
			["pact", "Pact"],
			["radist", "Radist.Online"],
			["whatsapp", "WhatsApp"],
			["telegram", "Telegram"],
			["viber", "Viber"],
			["vk", "ВКонтакте"],
			["consultations_only", "Только консультации"],
			["basic_treatments", "Базовое лечение"],
			["all_services", "Все услуги"],
		];
		for (const [slug, expectedRu] of requiredLabels) {
			assert.equal(
				CONFIG_SETTING_VALUE_LABELS_RU[slug],
				expectedRu,
				`Expected Russian label for "${slug}"`,
			);
		}

		// Ensure zero unmapped non-localization z.enum values remain in SETTINGS_REGISTRY
		// (ISO country/currency codes and localization style enums are documented separately in RATCHET)
		const missingEnumSlugs: string[] = [];
		for (const def of SETTINGS_REGISTRY) {
			if (def.key.startsWith("clinic.localization.")) continue;
			let unwrappedSchema: z.ZodTypeAny = def.schema;
			while (
				unwrappedSchema instanceof z.ZodNullable ||
				unwrappedSchema instanceof z.ZodOptional ||
				unwrappedSchema instanceof z.ZodDefault
			) {
				unwrappedSchema =
					unwrappedSchema instanceof z.ZodDefault
						? unwrappedSchema.removeDefault()
						: unwrappedSchema.unwrap();
			}
			const opts =
				"options" in unwrappedSchema && Array.isArray(unwrappedSchema.options)
					? unwrappedSchema.options
					: null;
			if (!opts) continue;
			for (const opt of opts) {
				if (typeof opt === "string" && !CONFIG_SETTING_VALUE_LABELS_RU[opt]) {
					missingEnumSlugs.push(`${def.key}:${opt}`);
				}
			}
		}
		assert.deepEqual(missingEnumSlugs, []);

		const hardwareHtml = renderSection("hardware", "hardware.kkt.cloud.evotor.mode");
		assert.equal(hardwareHtml.includes("Только чтение документов"), true);
		assert.equal(hardwareHtml.includes("inventory_readonly"), false);

		const financeHtml = renderSection("finance", "finance.acquiring.sberbank.gateway_mode");
		assert.equal(financeHtml.includes("Локальная касса клиники"), true);
		assert.equal(financeHtml.includes("Новый шлюз"), true);
		assert.equal(financeHtml.includes("Платёжная страница"), true);
		assert.equal(financeHtml.includes("local_kkt"), false);
	});

	it("SettingsAuditHistoryPanel рендерит кнопку отката для активного батча и бейдж для откаченного", () => {
		const html = renderToStaticMarkup(
			React.createElement(SettingsAuditHistoryPanel, {
				isLoading: false,
				isRollingBack: false,
				onRollbackBatch: () => {},
				entries: [
					{
						id: "a1",
						batchId: "b1",
						scopeType: "org",
						scopeId: "org-1",
						settingKey: "finance.tax.system",
						isSecret: false,
						oldValueJson: "usn_income",
						newValueJson: "osn",
						changeSource: "ui",
						actorUserId: "u1",
						actorDisplayName: "Орлов А.В.",
						reason: null,
						revertedAt: null,
						revertedByUserId: null,
						revertBatchId: null,
						createdAt: "2026-12-03T10:00:00.000Z",
					},
					{
						id: "a2",
						batchId: "b2",
						scopeType: "org",
						scopeId: "org-1",
						settingKey: "hardware.performance.low_spec_mode",
						isSecret: false,
						oldValueJson: "auto",
						newValueJson: "force_low_spec",
						changeSource: "ui",
						actorUserId: "u1",
						actorDisplayName: "Орлов А.В.",
						reason: null,
						revertedAt: "2026-12-03T11:00:00.000Z",
						revertedByUserId: "u1",
						revertBatchId: "b3",
						createdAt: "2026-12-03T09:00:00.000Z",
					},
				],
			}),
		);
		assert.equal(html.includes('data-testid="btn-rollback-batch-b1"'), true);
		assert.equal(html.includes('data-testid="btn-rollback-batch-b2"'), false);
		assert.equal(html.includes("Откачено"), true);
	});
});
