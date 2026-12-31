/**
 * branchSwitchIsolationAndIntegrationsHealth6G.test.tsx — 6G поведенческие тесты
 * Волны 08X (Зоны #3 Переключение филиалов + #16 Протухшие OAuth/API токены интеграций).
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TopBarClinicSelector } from "../components/appLayout/topBarModules/TopBarClinicSelector";
import {
	isItemReauthRequired,
	readSyncItems,
	stateCopy,
	syncStatusBadge,
	YandexCalendarSyncsWidget,
	type YandexSyncItem,
} from "../components/integrations/YandexCalendarSyncsWidget";
import {
	getActiveBranchSwitchEpoch,
	getBranchSwitchPendingReason,
	hasDirtyBranchContextDraft,
	hasPendingBranchOfflineMutations,
	isolateBranchScopedClientState,
	switchActiveBranchWithIsolation,
} from "../lib/branchSwitchBarrier";
import { onClinicEvent } from "../lib/clinicEventBus";
import { clinicQueryKeys } from "../lib/query/clinicQueryKeys";
import { useAppStore } from "../store/appStore";
import {
	disposeDomainStoresBridgeForTests,
	ensureDomainStoresBridgeInitialized,
} from "../store/domainStoresBridge";
import {
	clearInMemoryOfflineStorage,
	inMemoryClinicalCacheMap,
} from "../services/offline/storage/idbMemory";
import {
	CLINICAL_CACHE_STORE_NAME,
	MUTATIONS_STORE_NAME,
} from "../services/offline/storage/constants";
import { resetOfflineDbConnection } from "../services/offline/offlineStorage";
import { useInventoryStore } from "../store/inventoryStore";
import { useOfflineStore } from "../store/offlineStore";
import { usePatientStore } from "../store/patientStore";
import { useScheduleStore } from "../store/scheduleStore";
import { useActivePatientWorkspaceStore } from "../store/useActivePatientWorkspaceStore";
import { useClinicShellStore } from "../store/useClinicShellStore";
import { useScheduleSurfaceStore } from "../store/useScheduleSurfaceStore";
import { useVisitStore } from "../store/visit/visitStoreCore";
import { buildCashShiftStorageKey } from "../views/financeView/hooks/useFinanceCashShift";
import type { BranchItem } from "../workspaceShellModules/topBarModules/BranchSelector";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const BRANCH_A_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BRANCH_B_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const MULTI_BRANCHES: readonly BranchItem[] = [
	{
		id: BRANCH_A_ID,
		name: "ДЕНТЕ Центр",
		address: "ул. Ленина, 10",
		chairCount: 4,
	},
	{
		id: BRANCH_B_ID,
		name: "ДЕНТЕ Север",
		address: "пр. Мира, 45",
		chairCount: 3,
	},
];

function resetAllTestStores(): void {
	disposeDomainStoresBridgeForTests();
	useVisitStore.getState().resetPatientVisitSession();
	usePatientStore.getState().resetDraft();
	useActivePatientWorkspaceStore.getState().clearForSessionBarrier();
	useScheduleStore.setState({
		scheduleChairFilterId: null,
		scheduleDefaultChairId: null,
		scheduleDoctorFilterId: null,
		scheduleAssistantFilterId: null,
		scheduleDefaultDoctorUserId: null,
		scheduleDefaultAssistantUserId: null,
		staffScheduleDirtyIds: new Set<string>(),
		chairScheduleDirtyIds: new Set<string>(),
		appointmentScheduleDirtyIds: new Set<string>(),
		pendingStageBooking: null,
	});
	useScheduleSurfaceStore.getState().resetFilters();
	useInventoryStore.getState().clearStore();
	useOfflineStore.setState({
		pendingMutations: [],
		pendingMutationCount: 0,
		activeBranchId: null,
	});
	useAppStore.setState({
		activeClinicId: null,
		clinicProfileDirty: false,
		editingAppointmentId: null,
		newAppointmentError: null,
	});
	useClinicShellStore.setState({
		activeBranchId: null,
	});
}

describe("08X Zone #3: Переключение филиалов и изоляция кэшей/сторов/черновиков", () => {
	afterEach(() => {
		resetAllTestStores();
	});

	it("Филиал А -> Филиал Б немедленно очищает филиальные React Query кэши, кресла/фильтры, склад и обновляет offlineStore.activeBranchId", () => {
		const qc = new QueryClient();
		qc.setQueryData(clinicQueryKeys.billing.cashShift(ORG_ID, `${BRANCH_A_ID}:shift`), {
			hasOpenShift: true,
			expectedCashInDrawerRub: 12500,
		});
		qc.setQueryData(
			clinicQueryKeys.schedule.range(ORG_ID, "2026-12-25", "2026-12-26", "all", BRANCH_A_ID),
			[{ id: "apt-branch-a" }],
		);
		qc.setQueryData(clinicQueryKeys.network.branches(ORG_ID), MULTI_BRANCHES);
		qc.setQueryData(clinicQueryKeys.catalogs.icd10(), [{ code: "K02.1" }]);

		useClinicShellStore.getState().setActiveBranchId(BRANCH_A_ID);
		useAppStore.getState().setActiveClinicId(BRANCH_A_ID);
		useScheduleStore.setState({
			scheduleChairFilterId: "chair-branch-a-1",
			scheduleDefaultChairId: "chair-branch-a-1",
			scheduleDoctorFilterId: "doc-branch-a-1",
		});
		useScheduleSurfaceStore.getState().setSelectedCabinetIds(["chair-branch-a-1"]);
		useScheduleSurfaceStore.getState().setSelectedDoctorIds(["doc-branch-a-1"]);
		useInventoryStore.getState().setItems([
			{
				id: "inv-a-1",
				name: "Композит Филиала А",
				stockQuantity: 12,
				criticalThreshold: 2,
				unitCostRub: 3500,
			},
		]);

		const events: unknown[] = [];
		const unsub = onClinicEvent("branch:changed", (detail) => {
			events.push(detail);
		});

		const prevEpoch = getActiveBranchSwitchEpoch();
		const res = switchActiveBranchWithIsolation({
			nextBranchId: BRANCH_B_ID,
			branchName: "ДЕНТЕ Север",
			queryClient: qc,
		});
		unsub();

		assert.equal(res.switched, true);
		assert.equal(res.blockedByDirtyDraft, false);
		assert.equal(res.prevBranchId, BRANCH_A_ID);
		assert.equal(res.nextBranchId, BRANCH_B_ID);
		assert.ok(res.epoch > prevEpoch, "Эпоха переключения должна монотонно расти");
		assert.equal(res.clearedQueryCount, 2, "Должны очиститься shift и schedule Филиала А");

		// Филиальные кэши удалены, а список филиалов сети и статический МКБ-10 сохранены
		assert.equal(
			qc.getQueryData(clinicQueryKeys.billing.cashShift(ORG_ID, `${BRANCH_A_ID}:shift`)),
			undefined,
			"Кэш кассы Филиала А обязан быть очищен",
		);
		assert.equal(
			qc.getQueryData(
				clinicQueryKeys.schedule.range(ORG_ID, "2026-12-25", "2026-12-26", "all", BRANCH_A_ID),
			),
			undefined,
			"Кэш расписания Филиала А обязан быть очищен",
		);
		assert.ok(
			qc.getQueryData(clinicQueryKeys.network.branches(ORG_ID)),
			"Список филиалов сети не должен исчезать при переключении",
		);
		assert.ok(
			qc.getQueryData(clinicQueryKeys.catalogs.icd10()),
			"Статический справочник МКБ-10 не должен удаляться",
		);

		// Сторы сброшены, активный филиал синхронизирован
		assert.equal(useClinicShellStore.getState().activeBranchId, BRANCH_B_ID);
		assert.equal(useAppStore.getState().activeClinicId, BRANCH_B_ID);
		assert.equal(useOfflineStore.getState().activeBranchId, BRANCH_B_ID);
		assert.equal(useScheduleStore.getState().scheduleChairFilterId, null);
		assert.equal(useScheduleStore.getState().scheduleDoctorFilterId, null);
		assert.deepEqual(useScheduleSurfaceStore.getState().selectedCabinetIds, []);
		assert.deepEqual(useScheduleSurfaceStore.getState().selectedDoctorIds, []);
		assert.equal(useInventoryStore.getState().items.length, 0);
		assert.equal(events.length, 1);

		// Ключи localStorage кассы строго разделены по branchId
		assert.notEqual(
			buildCashShiftStorageKey("dente_cash_shift_open", ORG_ID, BRANCH_A_ID),
			buildCashShiftStorageKey("dente_cash_shift_open", ORG_ID, BRANCH_B_ID),
		);
	});

	it("Защищает несохранённый isDirty черновик ЭМК и неотправленные офлайн-мутации от тихой потери при смене филиала", () => {
		const qc = new QueryClient();
		useClinicShellStore.getState().setActiveBranchId(BRANCH_A_ID);
		useAppStore.getState().setActiveClinicId(BRANCH_A_ID);
		useActivePatientWorkspaceStore.getState().setVisitDraftDirty(true);

		assert.equal(hasDirtyBranchContextDraft(), true);
		const blocked = switchActiveBranchWithIsolation({
			nextBranchId: BRANCH_B_ID,
			queryClient: qc,
		});
		assert.equal(blocked.switched, false);
		assert.equal(blocked.blockedByDirtyDraft, true);
		assert.ok(blocked.warningMessage && blocked.warningMessage.includes("несохранённые изменения"));
		assert.equal(useClinicShellStore.getState().activeBranchId, BRANCH_A_ID);

		// Офлайн-очередь тоже блокирует тихое переключение
		useActivePatientWorkspaceStore.getState().setVisitDraftDirty(false);
		useOfflineStore.setState({ pendingMutationCount: 2 });
		assert.equal(hasPendingBranchOfflineMutations(), true);
		assert.ok(getBranchSwitchPendingReason()?.includes("офлайн-операции"));
		const blockedOffline = switchActiveBranchWithIsolation({
			nextBranchId: BRANCH_B_ID,
			queryClient: qc,
		});
		assert.equal(blockedOffline.switched, false);
		assert.equal(blockedOffline.blockedByDirtyDraft, true);

		// При явном подтверждении (force: true) переключение выполняется и черновик сбрасывается
		useActivePatientWorkspaceStore.getState().setVisitDraftDirty(true);
		const forced = switchActiveBranchWithIsolation({
			nextBranchId: BRANCH_B_ID,
			force: true,
			queryClient: qc,
		});
		assert.equal(forced.switched, true);
		assert.equal(useClinicShellStore.getState().activeBranchId, BRANCH_B_ID);
		assert.equal(useActivePatientWorkspaceStore.getState().isVisitDraftDirty, false);
	});

	it("domainStoresBridge изолирует филиальные сторы даже при прямой записи setActiveClinicId мимо UI", () => {
		useClinicShellStore.getState().setActiveBranchId(BRANCH_A_ID);
		useAppStore.getState().setActiveClinicId(BRANCH_A_ID);
		ensureDomainStoresBridgeInitialized();

		useScheduleStore.setState({ scheduleChairFilterId: "chair-old-branch" });
		useInventoryStore.getState().setItems([
			{
				id: "inv-old",
				name: "Анестетик Филиала А",
				stockQuantity: 4,
				criticalThreshold: 2,
				unitCostRub: 800,
			},
		]);

		useAppStore.getState().setActiveClinicId(BRANCH_B_ID);

		assert.equal(useClinicShellStore.getState().activeBranchId, BRANCH_B_ID);
		assert.equal(useScheduleStore.getState().scheduleChairFilterId, null);
		assert.equal(useInventoryStore.getState().items.length, 0);
		assert.equal(useOfflineStore.getState().activeBranchId, BRANCH_B_ID);
	});

	it("domainStoresBridge сохраняет IDB PHI при смене филиала одной организации и полностью чистит PHI при смене organizationId (даже при branchId = null)", async () => {
		const clinicalStore = new Map<string, unknown>([
			["visit_vis-bridge-1", { cacheKey: "visit_vis-bridge-1", data: { fio: "Секрет А" } }],
			["pricelist:org-a", { cacheKey: "pricelist:org-a", data: [] }],
			["service_catalog_item_1", { cacheKey: "service_catalog_item_1", data: {} }],
		]);
		const mutationsStore = new Map<string, unknown>([
			["mut-bridge-1", { mutationId: "mut-bridge-1", organizationId: "org-a", status: "pending" }],
			["mut-org-b", { mutationId: "mut-org-b", organizationId: "org-b", status: "pending" }],
		]);
		const storesByName = new Map<string, Map<string, unknown>>([
			[CLINICAL_CACHE_STORE_NAME, clinicalStore],
			[MUTATIONS_STORE_NAME, mutationsStore],
		]);
		const prevIdb = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
		const fakeDb = {
			objectStoreNames: { contains: (name: string) => storesByName.has(name) },
			close: () => {},
			transaction: () => {
				const tx: {
					oncomplete: (() => void) | null;
					onerror: (() => void) | null;
					onabort: (() => void) | null;
					error: unknown;
					objectStore: (name: string) => {
						getAllKeys: () => { result: string[]; onsuccess: (() => void) | null; onerror: (() => void) | null; error: unknown };
						delete: (key: string) => { onsuccess: (() => void) | null; onerror: (() => void) | null; error: unknown };
					};
				} = {
					oncomplete: null,
					onerror: null,
					onabort: null,
					error: null,
					objectStore: (name: string) => {
						const backing = storesByName.get(name);
						const resolveKey = (value: unknown): string => {
							if (typeof value === "object" && value !== null && "key" in value) {
								const keyVal = Reflect.get(value, "key");
								if (typeof keyVal === "string") return keyVal;
							}
							return String(value);
						};
						return {
							get: (key: string) => {
								const req = { result: backing?.get(key), onsuccess: null as (() => void) | null, onerror: null as (() => void) | null, error: null };
								queueMicrotask(() => {
									req.onsuccess?.();
									queueMicrotask(() => tx.oncomplete?.());
								});
								return req;
							},
							getAll: () => {
								const req = { result: backing ? Array.from(backing.values()) : [], onsuccess: null as (() => void) | null, onerror: null as (() => void) | null, error: null };
								queueMicrotask(() => {
									req.onsuccess?.();
									queueMicrotask(() => tx.oncomplete?.());
								});
								return req;
							},
							put: (value: unknown, key?: string) => {
								const entryKey = typeof key === "string" ? key : resolveKey(value);
								backing?.set(entryKey, value);
								const req = { result: entryKey, onsuccess: null as (() => void) | null, onerror: null as (() => void) | null, error: null };
								queueMicrotask(() => {
									req.onsuccess?.();
									queueMicrotask(() => tx.oncomplete?.());
								});
								return req;
							},
							getAllKeys: () => {
								const req = { result: backing ? Array.from(backing.keys()) : [], onsuccess: null as (() => void) | null, onerror: null as (() => void) | null, error: null };
								queueMicrotask(() => {
									req.onsuccess?.();
									queueMicrotask(() => tx.oncomplete?.());
								});
								return req;
							},
							delete: (key: string) => {
								backing?.delete(key);
								const req = { onsuccess: null as (() => void) | null, onerror: null as (() => void) | null, error: null };
								queueMicrotask(() => req.onsuccess?.());
								return req;
							},
						};
					},
				};
				return tx;
			},
		};
		Object.defineProperty(globalThis, "indexedDB", {
			configurable: true,
			writable: true,
			value: {
				open: () => {
					const openReq = {
						result: fakeDb,
						error: null,
						onsuccess: null as (() => void) | null,
						onerror: null as (() => void) | null,
						onupgradeneeded: null as (() => void) | null,
						onblocked: null as (() => void) | null,
					};
					queueMicrotask(() => openReq.onsuccess?.());
					return openReq;
				},
			},
		});
		const prevDashboard = useAppStore.getState().dashboard;
		clearInMemoryOfflineStorage();
		resetOfflineDbConnection();
		inMemoryClinicalCacheMap.set("visit_vis-bridge-1", {
			cacheKey: "visit_vis-bridge-1",
			entityKind: "visit",
			entityId: "vis-bridge-1",
			data: { fio: "Секрет А" },
			cachedAtMs: Date.now(),
			cachedAtIso: new Date().toISOString(),
		});

		try {
			useAppStore.setState({
				activeClinicId: BRANCH_A_ID,
				dashboard: {
					clinicSettings: { profile: { organizationId: "org-a" } },
				} as typeof prevDashboard,
			});
			useClinicShellStore.getState().setActiveBranchId(BRANCH_A_ID);
			ensureDomainStoresBridgeInitialized();

			// 1. Same-org branch switch preserves offline IDB PHI
			useAppStore.getState().setActiveClinicId(BRANCH_B_ID);
			await new Promise((resolve) => setTimeout(resolve, 20));
			assert.equal(clinicalStore.has("visit_vis-bridge-1"), true);
			assert.equal(inMemoryClinicalCacheMap.has("visit_vis-bridge-1"), true);

			// 2. Cross-org switch even with branchId = null wipes all non-whitelisted PHI
			useClinicShellStore.getState().setActiveBranchId(null);
			useAppStore.setState({
				activeClinicId: null,
				dashboard: {
					clinicSettings: { profile: { organizationId: "org-b" } },
				} as typeof prevDashboard,
			});
			await new Promise((resolve) => setTimeout(resolve, 25));
			assert.equal(clinicalStore.has("visit_vis-bridge-1"), false);
			assert.equal(inMemoryClinicalCacheMap.has("visit_vis-bridge-1"), false);
			assert.equal(clinicalStore.has("pricelist:org-a"), true);
			assert.equal(clinicalStore.has("service_catalog_item_1"), true);
			// Batch406 (036636fcd5): cross-org switch purges foreign-org offline mutations (152-FZ), keeping only target org.
			assert.equal(mutationsStore.has("mut-bridge-1"), false);
			assert.equal(mutationsStore.has("mut-org-b"), true);
		} finally {
			useAppStore.setState({ dashboard: prevDashboard });
			clearInMemoryOfflineStorage();
			resetOfflineDbConnection();
			if (prevIdb) Object.defineProperty(globalThis, "indexedDB", prevIdb);
			else Reflect.deleteProperty(globalThis, "indexedDB");
		}
	});

	it("Медленная сеть (race): isolateBranchScopedClientState отменяет in-flight запрос Филиала А, не давая перетереть Филиал Б", async () => {
		const qc = new QueryClient();
		let abortedBranchA = false;
		const keyA = clinicQueryKeys.billing.cashShift(ORG_ID, `${BRANCH_A_ID}:shift`);

		const inflightPromise = qc
			.fetchQuery({
				queryKey: keyA,
				queryFn: ({ signal }) =>
					new Promise((resolve, reject) => {
						signal.addEventListener("abort", () => {
							abortedBranchA = true;
							reject(new Error("aborted"));
						});
						const timer = setTimeout(() => {
							resolve({ hasOpenShift: true, expectedCashInDrawerRub: 99999 });
						}, 300);
						timer.unref?.();
					}),
			})
			.catch(() => null);

		isolateBranchScopedClientState({
			queryClient: qc,
			prevBranchId: BRANCH_A_ID,
			nextBranchId: BRANCH_B_ID,
		});
		await inflightPromise;

		assert.equal(abortedBranchA, true, "In-flight запрос Филиала А обязан получить abort");
		assert.equal(qc.getQueryData(keyA), undefined, "Ответ отменённого Филиала А не должен попасть в кэш");
	});

	it("TopBarClinicSelector: 0px переключателя в solo_doctor и при 1 филиале, видимый переключатель >=44px на мобиле при >=2 филиалах", () => {
		const soloHtml = renderToStaticMarkup(
			<TopBarClinicSelector
				clinicName="Кабинет Иванова"
				clinicMode="solo_doctor"
				branches={MULTI_BRANCHES}
				activeBranchId={BRANCH_A_ID}
			/>,
		);
		assert.equal(soloHtml.includes("branch-selector-button"), false, "solo_doctor -> 0px селектора");

		const singleHtml = renderToStaticMarkup(
			<TopBarClinicSelector
				clinicName="ДЕНТЕ Центр"
				clinicMode="small_clinic"
				branches={[MULTI_BRANCHES[0]!]}
				activeBranchId={BRANCH_A_ID}
			/>,
		);
		assert.equal(singleHtml.includes("branch-selector-button"), false, "1 филиал -> 0px селектора");

		const multiHtml = renderToStaticMarkup(
			<TopBarClinicSelector
				clinicName="Сеть ДЕНТЕ"
				clinicMode="network_clinic"
				selectedWorkspaceRole="doctor"
				branches={MULTI_BRANCHES}
				activeBranchId={BRANCH_B_ID}
			/>,
		);
		assert.ok(multiHtml.includes("branch-selector-button"), "При >=2 филиалах рендерится селектор");
		assert.ok(multiHtml.includes("ДЕНТЕ Север"), "Показывает активный филиал без многоточия");
		assert.ok(multiHtml.includes("max-[769px]:min-h-[44px]"), "Тач-цель >=44px на мобильном");
	});
});

describe("08X Zone #16: YandexCalendarSyncsWidget — честный статус протухшего токена vs сбой сети", () => {
	it("При протухшем токене (tokenExpiresAt в прошлом или reauth_required) показывает «Требуется переподключение» и активную кнопку «Переподключить» без техжаргона", () => {
		const parsed = readSyncItems([
			{
				id: "sync-expired-1",
				organizationId: ORG_ID,
				doctorName: "Смирнов А.В.",
				yandexCalendarId: "cal-doctor-1",
				syncStatus: "synced", // даже если БД ещё хранила synced, истёкший tokenExpiresAt обязан переопределить статус!
				tokenExpiresAt: "2025-01-01T00:00:00.000Z",
				lastSyncedAt: "2026-12-20T09:00:00.000Z",
			},
		]);

		assert.equal(parsed.kind, "ok");
		if (parsed.kind !== "ok") return;
		const item = parsed.items[0];
		assert.ok(item);
		assert.equal(isItemReauthRequired(item), true);
		assert.equal(item.syncStatus, "expired");

		const badge = syncStatusBadge(item.syncStatus);
		assert.equal(badge.label, "Требуется переподключение");
		assert.equal(badge.needsReauth, true);

		const copy = stateCopy(parsed);
		assert.equal(copy.tone, "warning");
		assert.ok(copy.headline.includes("Требуется переподключение"));

		const html = renderToStaticMarkup(
			<YandexCalendarSyncsWidget initialState={parsed} />,
		);
		assert.ok(html.includes("Требуется переподключение"), "Виджет обязан показать предупреждение");
		assert.ok(html.includes("yandex-calendar-reconnect-btn"), "Виджет обязан показать кнопку «Переподключить»");
		assert.ok(html.includes("Переподключить"));
		const reconnectBtnMatch = html.match(
			/<button[^>]*data-testid="yandex-calendar-reconnect-btn"[^>]*>/,
		);
		assert.ok(reconnectBtnMatch, "Кнопка переподключения должна присутствовать в DOM");
		assert.equal(
			/\sdisabled(?:=|[\s>])/.test(reconnectBtnMatch[0]),
			false,
			"Кнопка «Переподключить» не должна иметь атрибут disabled",
		);
		assert.equal(html.includes("invalid_grant"), false, "Никакого техжаргона invalid_grant в UI");
		assert.equal(html.includes("OAuth 401"), false, "Никакого техжаргона OAuth 401 в UI");
		assert.equal(html.includes("Синхронизировано"), false, "Запрещён тихий зелёный бейдж при протухшем токене");
	});

	it("При сетевом сбое (network_error) показывает «Повторить» и НЕ путает с отозванным токеном", () => {
		const networkItem: YandexSyncItem = {
			id: "sync-net-1",
			organizationId: ORG_ID,
			doctorName: "Петрова О.И.",
			yandexCalendarId: "cal-doctor-2",
			syncStatus: "network_error",
			retryable: true,
			needsReauth: false,
			lastSyncedAt: "2026-12-24T10:00:00.000Z",
		};
		const state = { kind: "ok" as const, items: [networkItem] };
		const copy = stateCopy(state);
		assert.equal(copy.tone, "danger");
		assert.ok(copy.headline.includes("сбой связи"));

		const html = renderToStaticMarkup(
			<YandexCalendarSyncsWidget initialState={{ kind: "network" }} />,
		);
		assert.ok(html.includes("Повторить"), "При сетевом сбое нужна кнопка «Повторить»");
		assert.equal(html.includes("yandex-calendar-reconnect-btn"), false, "При сбое сети не требовать переподключения токена");
	});
});
