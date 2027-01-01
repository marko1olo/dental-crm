import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GRANULAR_ROLE_MATRIX, PERMISSION_DEFINITIONS } from "@dental/shared";
import { AppLogicProvider } from "../contexts/AppLogicContext.js";
import { SettingsAccessTab } from "../components/settings/SettingsAccessTab.js";
import { RoleActionButtons } from "../components/settings/roleMatrix/RoleActionButtons.js";
import {
	ALL_TWELVE_ROLES,
	HUMAN_PERM_TITLES,
	ROLE_DISPLAY_NAMES,
	SUPER_PERMISSIONS_MAP,
} from "../components/settings/roleMatrix/roleMatrixConstants.js";
import { StaffMemberCard } from "../components/settings/staff/StaffMemberCard.js";
import { StaffMemberCardActions } from "../components/settings/staff/StaffMemberCardActions.js";
import { SettingsPricesCategoryGroup } from "../components/settings/SettingsPricesCategoryGroup.js";
import { SettingsPricesTab } from "../components/settings/SettingsPricesTab.js";
import { BookingChannelsSettingsCard } from "../components/settings/integrations/BookingChannelsSettingsCard.js";
import { AggregatorsIntegrationCard } from "../components/settings/integrations/AggregatorsIntegrationCard.js";
import { CalendarSyncSettingsCard } from "../components/settings/integrations/CalendarSyncSettingsCard.js";
import { MedflexSettingsTab } from "../components/settings/integrations/MedflexSettingsTab.js";
import { WorkstationPassportAndSelfHealCard } from "../components/settings/hardware/WorkstationPassportAndSelfHealCard.js";
import { InventoryToolbarIdentity } from "../components/inventory/toolbarModules/InventoryToolbarIdentity.js";
import { InventoryOperationsDocsGroup } from "../components/inventory/operationsMenu/InventoryOperationsDocsGroup.js";
import { InventoryOperationsQuickGroup } from "../components/inventory/operationsMenu/InventoryOperationsQuickGroup.js";
import { InventoryViewContentRouter } from "../components/inventory/viewModules/InventoryViewContentRouter.js";
import { useInventoryQuickWriteoff } from "../components/inventory/useInventoryQuickWriteoff.js";
import { useInventoryLogic } from "../components/inventory/useInventoryLogic.js";
import { useAppStore } from "../store/appStore.js";
import { useSettingsStore } from "../store/settingsStore.js";
import {
	createDefaultDeviceConfig,
	getHardwarePresetById,
	loadHardwareConfigs,
	resolveHardwareStorageKey,
	saveHardwareConfigs,
} from "../services/hardware/hardwarePresets.js";
import {
	buildPortalTokenStorageKey,
	migrateLegacyPortalToken,
	PORTAL_TOKEN_LEGACY_KEY,
	removePortalTokenFromStorage,
	resolvePortalToken,
	savePortalTokenToStorage,
} from "../services/portalApi.js";
import { isSafeDeviceUiPrefKey } from "../lib/safeStorageModules/clinicScopedStorageCleanup.js";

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

function countPrimaryButtons(html: string): number {
	const matches = html.match(/<button\b[^>]*>/g) ?? [];
	return matches.filter(
		(tag) =>
			tag.includes("bg-[var(--primary)]") &&
			!tag.includes("border-[var(--primary)]"),
	).length;
}

describe("Batch474 Audit28-RO: Settings Access pCTA=1, RBAC SSOT, Menus, Medflex, Inventory & Storage Scoping", () => {
	const origWindow = globalThis.window;
	const origLocalStorage = globalThis.localStorage;
	const origFetch = globalThis.fetch;
	let mockLocal: Storage;

	beforeEach(() => {
		mockLocal = createMemoryStorage();
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			writable: true,
			value: mockLocal,
		});
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: Object.assign(new EventTarget(), {
				localStorage: mockLocal,
				location: { pathname: "/", search: "", hash: "", origin: "http://127.0.0.1:5173" },
				innerWidth: 1440,
			}),
		});
	});

	afterEach(() => {
		globalThis.fetch = origFetch;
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
		useAppStore.setState({
			activeClinicId: undefined,
			dashboard: null,
		} as never);
		useSettingsStore.setState({
			clinicMode: null,
		} as never);
	});

	it("1. SettingsAccessTab renders exactly 1 Primary CTA and RoleActionButtons uses loading spinner instead of 'Сохранение...'", () => {
		const accessHtml = renderToStaticMarkup(
			<AppLogicProvider value={{}}>
				<SettingsAccessTab props={{}} />
			</AppLogicProvider>,
		);
		assert.equal(
			countPrimaryButtons(accessHtml),
			1,
			"SettingsAccessTab must render exactly 1 Primary CTA",
		);
		assert.ok(accessHtml.includes('data-testid="save-role-permissions-button"'));

		const savingHtml = renderToStaticMarkup(
			<RoleActionButtons
				onSave={() => {}}
				onReset={() => {}}
				isSaving={true}
				hasUnsavedChanges={true}
				grantedCount={10}
				blockedCount={2}
			/>,
		);
		assert.equal(savingHtml.includes("Сохранение..."), false);
		assert.ok(savingHtml.includes("Сохранить права"));
		assert.ok(savingHtml.includes("animate-spin") || savingHtml.includes('aria-busy="true"'));
	});

	it("2. RBAC constants match @dental/shared SSOT (billing.discounts_unlimited stays active per shared rbacMatrix)", () => {
		const sharedPermKeys = new Set(PERMISSION_DEFINITIONS.map((p) => p.key));
		assert.equal(
			sharedPermKeys.has("billing.discounts_unlimited"),
			true,
			"packages/shared/src/security/rbacMatrix.ts defines billing.discounts_unlimited — do not drop it on web layer",
		);
		assert.equal(GRANULAR_ROLE_MATRIX.doctor["billing.discounts_unlimited"], "full");
		assert.equal(GRANULAR_ROLE_MATRIX.accountant["billing.discounts_unlimited"], "none");
		assert.ok(HUMAN_PERM_TITLES["billing.discounts_unlimited"]);
		assert.ok(SUPER_PERMISSIONS_MAP["billing.discounts_unlimited"]);
		assert.equal(ALL_TWELVE_ROLES.length, 13);
		assert.ok(ROLE_DISPLAY_NAMES.system_admin);
		assert.ok(ROLE_DISPLAY_NAMES.lab_technician);
	});

	it("3. StaffMemberCard removes Latin 'S' and truncate conflict; menus use portal-safe DenteDropdownMenu; Prices use .dente-money and clean label", () => {
		const member = {
			id: "staff-1",
			fullName: "",
			role: "doctor",
			phone: "",
		} as never;
		const cardHtml = renderToStaticMarkup(
			<StaffMemberCard
				member={member}
				onOpenProfile={() => {}}
				onUpdatePhone={async () => {}}
				onUpdateCredential={async () => {}}
				onDeleteStaff={async () => {}}
				loading={false}
			/>,
		);
		assert.equal(cardHtml.includes(">S<"), false, "Empty staff name must not fall back to Latin 'S'");
		assert.equal(cardHtml.includes("break-words leading-snug truncate"), false);

		const actionsHtml = renderToStaticMarkup(
			<StaffMemberCardActions
				member={member}
				onOpenProfile={() => {}}
				onStartEdit={() => {}}
				onRequestDelete={() => {}}
			/>,
		);
		assert.equal(actionsHtml.includes("absolute right-0 bottom-full z-40"), false);
		assert.ok(actionsHtml.includes("Меню доступов"));

		const pricesGroupHtml = renderToStaticMarkup(
			<SettingsPricesCategoryGroup
				category="therapy"
				items={[{ id: "srv-1", title: "Осмотр", specialty: "therapist", basePriceKopecks: 150000 } as never]}
				categoryLimits={{}}
				setCategoryLimits={() => {}}
				serviceCategoryLabels={{}}
				specialtyLabels={{}}
				deletingServiceId={null}
				onEditService={() => {}}
				onDeleteService={() => {}}
			/>,
		);
		assert.ok(pricesGroupHtml.includes("dente-money"));
		assert.equal(pricesGroupHtml.includes("font-bold font-mono"), false);

		const pricesTabHtml = renderToStaticMarkup(
			<AppLogicProvider value={{}}>
				<SettingsPricesTab />
			</AppLogicProvider>,
		);
		assert.ok(pricesTabHtml.includes("Загрузить из текста или фото"));
		assert.equal(pricesTabHtml.includes("pricelist-tabs-header"), false);
		assert.equal(pricesTabHtml.includes("Excel / CSV / ИИ"), false);
	});

	it("4. Integrations cards keep pCTA=0 by default, honest badges, and Medflex hides unscoped URLs until clinicExternalId is set", () => {
		const bookingHtml = renderToStaticMarkup(<BookingChannelsSettingsCard />);
		assert.equal(countPrimaryButtons(bookingHtml), 0, "BookingChannelsSettingsCard must default to secondary action");

		const aggHtml = renderToStaticMarkup(<AggregatorsIntegrationCard />);
		assert.ok(aggHtml.includes("Включено: 0"));
		assert.equal(aggHtml.includes("Подключено:"), false);

		const calHtml = renderToStaticMarkup(<CalendarSyncSettingsCard />);
		assert.equal(calHtml.includes("Настроено"), false);
		assert.ok(calHtml.includes("Не подключено"));

		const medflexHtml = renderToStaticMarkup(<MedflexSettingsTab />);
		assert.ok(medflexHtml.includes('data-testid="medflex-urls-pending-clinic-id"'));
		assert.equal(medflexHtml.includes("Активно"), false, "MedflexSettingsTab must not flash 'Активно' before server responds");
		assert.equal(
			medflexHtml.includes('checked=""'),
			false,
			"MedflexSettingsTab must not render isActive/autoConfirmBookings checked before server responds",
		);
		assert.ok(medflexHtml.includes("Загрузка"));
		assert.ok(medflexHtml.includes('aria-busy="true"'), "Refresh button must expose loading state via aria-busy");
		assert.equal(medflexHtml.includes("/api/integrations/medflex/pricelist.xml"), false);
		assert.equal(medflexHtml.includes("/api/integrations/medflex/webhook/booking"), false);
		assert.equal(medflexHtml.includes("YML-фид"), false);
		assert.equal(medflexHtml.includes("URL входящего вебхука"), false);
		assert.equal(medflexHtml.includes("ID врача"), false);

		const passportHtml = renderToStaticMarkup(
			<WorkstationPassportAndSelfHealCard
				workstation={{
					workstationId: "ws-1",
					deviceFingerprint: "fp-1",
					displayName: "ПК-1",
					platform: "electron_win",
					nodeRole: "client_workstation",
					lowSpecOverride: "auto",
					lanIp: "192.168.1.10",
					lanHttpsPort: 4443,
					localAgentPort: 4412,
					secondMonitorDisplayId: null,
					firewallStatus: { isOpen: true },
					lastSelfHealAt: "2026-12-31T22:30:00.000Z",
				}}
				clinicTimezone="Asia/Vladivostok"
				onChangeNodeRole={() => {}}
				onChangeLowSpecMode={() => {}}
				onRunSelfHeal={() => {}}
				isSelfHealing={false}
				selfHealResult={null}
				selfHealError={null}
			/>,
		);
		assert.ok(
			passportHtml.includes("01.01.2027 08:30"),
			"WorkstationPassportAndSelfHealCard must format timestamp in clinicTimezone",
		);
	});

	it("5. InventoryToolbarIdentity & Router hide 'supply' for solo_doctor; Ops menus have no duplicates or 'валики'", () => {
		useSettingsStore.setState({ clinicMode: "solo_doctor" } as never);
		useAppStore.setState({
			dashboard: { clinicSettings: { profile: { mode: "solo_doctor" } } },
		} as never);
		const soloToolbarHtml = renderToStaticMarkup(
			<InventoryToolbarIdentity
				activeSubTab="supply"
				setActiveSubTab={() => {}}
				stockViewMode="standard"
				setStockViewMode={() => {}}
				itemsCount={3}
				rulesCount={1}
			/>,
		);
		assert.equal(soloToolbarHtml.includes('data-testid="inventory-tab-supply"'), false);

		const soloSupplyRouterHtml = renderToStaticMarkup(
			<InventoryViewContentRouter
				activeSubTab="supply"
				stockViewMode="standard"
				organizationId="org-solo"
				items={[]}
				rulesList={[]}
				isLoading={false}
				loadError={null}
				searchQuery=""
				inventorySlice={{ visibleItems: [], hasMore: false, remainingCount: 0, totalCount: 0 }}
				setDisplayLimit={() => {}}
				fetchItems={() => {}}
				getHeaders={() => ({})}
				handleApplyInventoryAudit={async () => {}}
				openEditModal={() => {}}
				openAddModal={() => {}}
				setAdjustingItem={() => {}}
				setAdjustType={() => {}}
				setAdjustAmount={() => {}}
				handleDeleteItem={() => {}}
				setIsAcceptanceWaybillsOpen={() => {}}
				setIsWarehouseManagerOpen={() => {}}
				setIsInventoryAuditOpen={() => {}}
				setIsClinicalWriteoffOpen={() => {}}
				handleQuickWriteoffCarpules={() => {}}
				isSoloDoctor={true}
			/>,
		);
		assert.equal(soloSupplyRouterHtml.includes('data-testid="warehouse-supply-tab"'), false);

		const docsHtml = renderToStaticMarkup(
			<InventoryOperationsDocsGroup
				onClose={() => {}}
				onOpenAcceptanceWaybills={() => {}}
				onOpenMdlpScanning={() => {}}
				onOpenClinicalWriteoff={() => {}}
				onOpenInventoryAudit={() => {}}
				onOpenAddModal={() => {}}
				onOpenProtocolDeduction={() => {}}
			/>,
		);
		assert.equal(docsHtml.includes("Управление складами и остатками"), false);
		assert.equal(docsHtml.includes("Списание по наряду"), false);
		assert.equal(docsHtml.includes("Нормы расхода"), false);
		assert.equal(docsHtml.includes("Списание маркированных препаратов"), false);
		assert.ok(docsHtml.includes("Пакетное списание смены"));

		const quickHtml = renderToStaticMarkup(
			<InventoryOperationsQuickGroup
				onClose={() => {}}
				onOpenShiftDeductionModal={() => {}}
				onOpenSterilizationCycleModal={() => {}}
				onQuickWriteoffStandardKit={() => {}}
				onQuickWriteoffSterilizationKit={() => {}}
				onQuickWriteoffVisitBundle={() => {}}
				onQuickWriteoffShiftBundle={() => {}}
			/>,
		);
		assert.equal(quickHtml.includes("Списать расходники смены"), false);
		assert.equal(quickHtml.includes("валики"), false);
		assert.equal(quickHtml.includes("1 лоток + перчатки"), false);
	});

	it("6. useInventoryQuickWriteoff sends generic drugName (zero Септанест/Убистезин) and omits silent carpulesCount=1", async () => {
		let capturedBody = "";
		globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
			capturedBody = typeof init?.body === "string" ? init.body : "";
			return new Response(JSON.stringify({ warnings: [], isOverdraft: false }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		let hookResult: ReturnType<typeof useInventoryQuickWriteoff> | null = null;
		const Probe = () => {
			hookResult = useInventoryQuickWriteoff({
				organizationId: "org-inv-1",
				getHeaders: (extra) => ({ ...(extra ?? {}) }),
				fetchItems: async () => {},
			});
			return null;
		};
		renderToStaticMarkup(<Probe />);
		assert.ok(hookResult);
		await (hookResult as ReturnType<typeof useInventoryQuickWriteoff>).handleQuickWriteoffAnestheticCarpule();

		assert.equal(capturedBody.includes("Септанест"), false);
		assert.equal(capturedBody.includes("Убистезин"), false);
		assert.equal(capturedBody.includes('"carpulesCount":1'), false);
		assert.ok(capturedBody.includes("Анестетик (карпульный)"));
	});

	it("7. hardwarePresets and portalApi isolate localStorage by orgId / clinicSlug+patientId, and useInventoryLogic fails closed without 'current'", () => {
		const keyA = resolveHardwareStorageKey("org-clinic-a");
		const keyB = resolveHardwareStorageKey("org-clinic-b");
		assert.notEqual(keyA, keyB);

		const vatech = getHardwarePresetById("vatech_ezdent");
		assert.ok(vatech);
		const cfgA = { ...createDefaultDeviceConfig(vatech, 1), id: "dev-a", hotFolderPath: "C:\\ClinicA\\RVG" };
		const cfgB = { ...createDefaultDeviceConfig(vatech, 1), id: "dev-b", hotFolderPath: "C:\\ClinicB\\RVG" };
		saveHardwareConfigs([cfgA], "org-clinic-a");
		saveHardwareConfigs([cfgB], "org-clinic-b");

		assert.equal(loadHardwareConfigs("org-clinic-a")[0]?.hotFolderPath, "C:\\ClinicA\\RVG");
		assert.equal(loadHardwareConfigs("org-clinic-b")[0]?.hotFolderPath, "C:\\ClinicB\\RVG");

		// Portal tokens isolated by clinicSlug and patientId
		assert.equal(
			buildPortalTokenStorageKey("clinic-a", "pat-1"),
			"dente_portal_token:clinic-a:pat-1",
		);
		assert.equal(isSafeDeviceUiPrefKey("dente_portal_token:clinic-a:pat-1"), true);

		savePortalTokenToStorage("tok-a-1", "clinic-a", "pat-1");
		savePortalTokenToStorage("tok-a-2", "clinic-a", "pat-2");
		savePortalTokenToStorage("tok-b-1", "clinic-b", "pat-1");

		assert.equal(resolvePortalToken(undefined, "clinic-a", "pat-1"), "tok-a-1");
		assert.equal(resolvePortalToken(undefined, "clinic-a", "pat-2"), "tok-a-2");
		assert.equal(resolvePortalToken(undefined, "clinic-b", "pat-1"), "tok-b-1");

		removePortalTokenFromStorage("clinic-a", "pat-1");
		assert.equal(resolvePortalToken(undefined, "clinic-a", "pat-1"), null);
		assert.equal(resolvePortalToken(undefined, "clinic-b", "pat-1"), "tok-b-1");

		// Legacy migration must NOT leak if another clinic-scoped token already exists
		mockLocal.setItem(PORTAL_TOKEN_LEGACY_KEY, "legacy-tok");
		assert.equal(migrateLegacyPortalToken("clinic-c"), null);
		mockLocal.clear();
		mockLocal.setItem(PORTAL_TOKEN_LEGACY_KEY, "legacy-tok-clean");
		assert.equal(migrateLegacyPortalToken("clinic-clean"), "legacy-tok-clean");
		assert.equal(mockLocal.getItem(PORTAL_TOKEN_LEGACY_KEY), null);
		assert.equal(resolvePortalToken(undefined, "clinic-clean"), "legacy-tok-clean");

		// useInventoryLogic must NOT fall back to "current" or leak stale cached staff user org
		const requestedUrls: string[] = [];
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			requestedUrls.push(String(input));
			return new Response(JSON.stringify({ items: [] }), { status: 200 });
		}) as typeof fetch;
		mockLocal.setItem("dente_cached_active_staff_user", JSON.stringify({ organizationId: "stale-org" }));
		let invState: ReturnType<typeof useInventoryLogic> | null = null;
		const InvProbe = () => {
			invState = useInventoryLogic("");
			return null;
		};
		renderToStaticMarkup(<InvProbe />);
		assert.ok(invState);
		assert.equal(requestedUrls.some((u) => u.includes("/current") || u.includes("/stale-org")), false);
	});
});
