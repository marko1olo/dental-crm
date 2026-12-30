/**
 * apps/web/src/app/__tests__/w69DeepLinkAndSuspensePolish.test.tsx
 *
 * Wave W69 / S2 Behavioral Test Suite (6Г — 0 phantom-no-sut, 0 source-grep, 0 createRoot):
 * 1. `navigateClinicHash` / `buildAppViewHashUrl` сохраняют `patientId`, `visitId`, `date`, `subTab`, `demo`
 *    на сквозных переходах между модулями, не валят `#marketing` в `analytics` и честно сбрасывают
 *    контекст без `preserveParams` (ролевой барьер / logout).
 * 2. Канонические `OverlayLoadingFallback` и `InlinePanelLoadingFallback` рендерят неблокирующий
 *    zero-CLS интерфейс с `role="status"`, токенами и минимальной высотой (не `null` и без GPU-блюра),
 *    а `Suspense` с приостановленным lazy-компонентом показывает честный отклик сразу.
 * 3. `resolveOrchestratorMetadata`, `getWhatsAppUrl`, `getSmsUrl` не подставляют фейковые названия
 *    клиник («Клиника ДЕНТЕ» / «ООО «ДЕНТЕ»») и адреса («Долгоруковская» / «Тверская») вне демо-режима,
 *    а берут реальное имя организации из dashboard/store.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React, { Suspense } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Dashboard } from "@dental/shared";
import { createOfflineFallbackDashboard } from "../../services/offline/offlineStorage.js";
import {
	InlinePanelLoadingFallback,
	OverlayLoadingFallback,
} from "../orchestratorModules/OverlayLoadingFallback.js";
import { resolveOrchestratorMetadata } from "../orchestratorModules/orchestratorShared.js";
import {
	__resetClinicHashRouteBusForTests,
	buildAppViewHashUrl,
	getClinicHashRouteSnapshot,
	navigateClinicHash,
	subscribeClinicHashRoute,
	type ClinicHashRouteSnapshot,
} from "../../router/hashRouteBus.js";
import {
	getSmsUrl,
	getWhatsAppUrl,
} from "../../components/telephony/telephonyCatalogData.js";
import { selectSettingsTabHelper } from "../../views/settingsView/useSettingsViewLogic.js";
import { useAppStore } from "../../store/appStore.js";
import { useWorkspaceProfileStore } from "../../hooks/useWorkspaceProfile.js";
import { TopBarClinicSelector } from "../../components/appLayout/topBarModules/TopBarClinicSelector.js";
import { WorkspaceTopBarActions } from "../../workspaceShellModules/topBarModules/WorkspaceTopBarActions.js";
import { ViewRouterContainer } from "../../components/appLayout/viewRouterModules/ViewRouterContainer.js";
import { resolvePersistableAutosaveVisitId } from "../../components/visit/emkTabModules/useVisitEmkTabController.js";

function installMockWindow(initialHash: string) {
	const listeners = new Map<string, Set<() => void>>();
	const historyStack: string[] = [`/${initialHash}`];
	let historyIdx = 0;
	let currentHash = initialHash;

	const emit = (type: string) => {
		for (const fn of Array.from(listeners.get(type) ?? [])) {
			fn();
		}
	};

	const mockWin = {
		location: {
			pathname: "/",
			search: "",
			get hash() {
				return currentHash;
			},
			set hash(next: string) {
				const normalized = next ? (next.startsWith("#") ? next : `#${next}`) : "";
				if (normalized === currentHash) return;
				currentHash = normalized;
				historyStack.splice(historyIdx + 1);
				historyStack.push(`/${currentHash}`);
				historyIdx = historyStack.length - 1;
				emit("hashchange");
			},
		},
		history: {
			replaceState: (_state: unknown, _title: unknown, url: string) => {
				const parsed = new URL(url, "http://127.0.0.1:5173");
				currentHash = parsed.hash;
				historyStack[historyIdx] = `${parsed.pathname}${parsed.search}${parsed.hash}`;
			},
		},
		addEventListener: (type: string, fn: () => void) => {
			if (!listeners.has(type)) listeners.set(type, new Set());
			listeners.get(type)?.add(fn);
		},
		removeEventListener: (type: string, fn: () => void) => {
			listeners.get(type)?.delete(fn);
		},
	};

	const slot = globalThis as { window?: unknown };
	const prevWindow = slot.window;
	slot.window = mockWin;

	return {
		getHash: () => currentHash,
		goBack: () => {
			if (historyIdx <= 0) return;
			historyIdx -= 1;
			const entry = historyStack[historyIdx] ?? "/";
			const parsed = new URL(entry, "http://127.0.0.1:5173");
			currentHash = parsed.hash;
			emit("popstate");
		},
		restore: () => {
			__resetClinicHashRouteBusForTests();
			if (prevWindow === undefined) {
				delete slot.window;
			} else {
				slot.window = prevWindow;
			}
		},
	};
}

const prevDashboard = useAppStore.getState().dashboard;

afterEach(() => {
	__resetClinicHashRouteBusForTests();
	useAppStore.setState({ dashboard: prevDashboard });
});

describe("W69 DeepLink SSOT: сохранение patientId/visitId/date/subTab и защита от сброса контекста", () => {
	it("сохраняет patientId, visitId, date и demo на сквозном маршруте schedule -> visit -> finance -> lab и корректно отрабатывает Back", () => {
		const env = installMockWindow("#schedule?patientId=pat-501&visitId=vis-99&date=2026-07-14&demo=1");
		try {
			const seen: ClinicHashRouteSnapshot[] = [];
			const unsub = subscribeClinicHashRoute((snap) => seen.push(snap));

			const hVisit = navigateClinicHash({
				view: "visit",
				subTab: "emk",
				preserveParams: true,
			});
			assert.equal(
				hVisit,
				"#visit?patientId=pat-501&visitId=vis-99&date=2026-07-14&demo=1&subTab=emk",
			);

			const hFinance = navigateClinicHash({
				view: "finance",
				preserveParams: true,
			});
			assert.equal(
				hFinance,
				"#finance?patientId=pat-501&visitId=vis-99&date=2026-07-14&demo=1",
			);

			const hMarketing = navigateClinicHash({
				view: "marketing",
				subTab: "campaigns",
				preserveParams: true,
			});
			assert.equal(getClinicHashRouteSnapshot().appView, "marketing");
			assert.ok(hMarketing.startsWith("#marketing?"));
			assert.ok(hMarketing.includes("patientId=pat-501"));
			assert.ok(hMarketing.includes("date=2026-07-14"));

			// Back возвращает на #finance с тем же пациентом и датой
			env.goBack();
			const afterBack = seen[seen.length - 1];
			assert.equal(afterBack?.appView, "finance");
			assert.equal(afterBack?.params.get("patientId"), "pat-501");
			assert.equal(afterBack?.params.get("visitId"), "vis-99");
			assert.equal(afterBack?.params.get("date"), "2026-07-14");

			// Без preserveParams (например, ролевой барьер при смене врача) контекст старого пациента не утекает
			const hBarrier = navigateClinicHash({ view: "schedule" });
			assert.equal(hBarrier, "#schedule");
			assert.equal(getClinicHashRouteSnapshot().params.get("patientId"), null);
			assert.equal(getClinicHashRouteSnapshot().params.get("visitId"), null);

			unsub();
		} finally {
			env.restore();
		}
	});

	it("selectSettingsTabHelper переходит через hashRouteBus с сохранением patientId/date и правильным subTab", () => {
		const env = installMockWindow("#patients?patientId=pat-88&date=2026-08-01");
		try {
			const recordedTabs: string[] = [];
			selectSettingsTabHelper("messengers", (tab) => recordedTabs.push(tab));

			assert.deepEqual(recordedTabs, ["telegram"]);
			assert.ok(env.getHash().startsWith("#settings/"));
			assert.ok(env.getHash().includes("patientId=pat-88"));
			assert.ok(env.getHash().includes("date=2026-08-01"));
		} finally {
			env.restore();
		}
	});

	it("buildAppViewHashUrl явно перезаписывает date и patientId при передаче новых значений поверх preserveParams", () => {
		const next = buildAppViewHashUrl(
			{
				view: "schedule",
				patientId: "pat-new",
				date: "2026-09-20",
				preserveParams: true,
			},
			"#visit?patientId=pat-old&visitId=vis-7&date=2026-09-01",
		);
		assert.equal(next, "#schedule?patientId=pat-new&visitId=vis-7&date=2026-09-20");
	});
});

describe("W69 Suspense UX: честный неблокирующий zero-CLS fallback вместо fallback={null}", () => {
	it("OverlayLoadingFallback рендерит неблокирующую статус-плашку на дизайн-токенах без GPU-блюра", () => {
		const html = renderToStaticMarkup(
			React.createElement(OverlayLoadingFallback, { label: "Открытие карточки пациента…" }),
		);
		assert.ok(html.includes('role="status"'), "Ожидается role=status");
		assert.ok(html.includes('data-testid="orchestrator-loading-fallback"'));
		assert.ok(html.includes("Открытие карточки пациента…"));
		assert.ok(html.includes("bg-[var(--paper)]"));
		assert.equal(html.includes("backdrop-blur"), false, "Запрещён тяжёлый GPU-блюр на fallback");
		assert.equal(html.includes("#1e293b"), false, "Запрещён хардкод #1e293b");
	});

	it("InlinePanelLoadingFallback рендерит zero-CLS скелетон с min-h-[160px] на var(--paper-soft) и var(--line)", () => {
		const html = renderToStaticMarkup(
			React.createElement(InlinePanelLoadingFallback, { label: "Загрузка карты приёма…" }),
		);
		assert.ok(html.includes('role="status"'));
		assert.ok(html.includes('data-testid="inline-panel-loading-fallback"'));
		assert.ok(html.includes("min-h-[160px]"), "Должна быть резервная высота против CLS");
		assert.ok(html.includes("bg-[var(--paper-soft)]"));
		assert.ok(html.includes("border-[var(--line)]"));
		assert.ok(html.includes("Загрузка карты приёма…"));
		assert.equal(html.includes("backdrop-blur"), false);
	});

	it("Suspense с OverlayLoadingFallback/InlinePanelLoadingFallback не рендерит пустоту при ожидании ленивого узла", () => {
		const neverResolves = new Promise<void>(() => {
			// Намеренно не резолвится — имитация медленной сети/HDD при загрузке чанка
		});
		const PendingLazyModal: React.FC = () => {
			throw neverResolves;
		};

		const modalHtml = renderToStaticMarkup(
			React.createElement(
				Suspense,
				{ fallback: React.createElement(OverlayLoadingFallback) },
				React.createElement(PendingLazyModal),
			),
		);
		assert.ok(modalHtml.length > 0, "Fallback модалки не должен быть пустым (null)");
		assert.ok(modalHtml.includes('data-testid="orchestrator-loading-fallback"'));

		const panelHtml = renderToStaticMarkup(
			React.createElement(
				Suspense,
				{ fallback: React.createElement(InlinePanelLoadingFallback) },
				React.createElement(PendingLazyModal),
			),
		);
		assert.ok(panelHtml.length > 0, "Fallback панели не должен быть пустым (null)");
		assert.ok(panelHtml.includes('data-testid="inline-panel-loading-fallback"'));
	});
});

describe("W69 / W74: 0 фейковых названий клиник и адресов вне isDemoShowcaseMode()", () => {
	it("resolveOrchestratorMetadata возвращает пустой clinicName при отсутствии профиля вне демо и реальное имя клиники при наличии", () => {
		const emptyMeta = resolveOrchestratorMetadata({
			effectiveSurface: { kind: "loyalty", patientId: "pat-1" },
			selectedPatientId: "pat-1",
			appActivePatientId: null,
			dashboard: null,
			patientCoreFullName: undefined,
			bridgedDoctorFullName: undefined,
			activeDoctorName: null,
			brandingClinicName: undefined,
			selectedImagingStudyId: null,
			activeToothNumber: null,
		});
		assert.equal(emptyMeta.clinicName, "");
		assert.equal(emptyMeta.clinicName.includes("ДЕНТЕ"), false);
		assert.equal(emptyMeta.clinicName.includes("Долгоруковская"), false);

		const baseDashboard = createOfflineFallbackDashboard();
		const realDashboard: Dashboard = {
			...baseDashboard,
			clinicSettings: {
				...baseDashboard.clinicSettings,
				profile: {
					...baseDashboard.clinicSettings.profile,
					clinicName: "Стоматология Улыбка Плюс",
				},
			},
		};
		const realMeta = resolveOrchestratorMetadata({
			effectiveSurface: { kind: "loyalty", patientId: "pat-1" },
			selectedPatientId: "pat-1",
			appActivePatientId: null,
			dashboard: realDashboard,
			patientCoreFullName: undefined,
			bridgedDoctorFullName: undefined,
			activeDoctorName: null,
			brandingClinicName: undefined,
			selectedImagingStudyId: null,
			activeToothNumber: null,
		});
		assert.equal(realMeta.clinicName, "Стоматология Улыбка Плюс");
	});

	it("getWhatsAppUrl и getSmsUrl не подставляют фейковую «Клиника ДЕНТЕ» и используют реальное название клиники из стора", () => {
		useAppStore.setState({ dashboard: null });
		const waNoDashboard = decodeURIComponent(getWhatsAppUrl("+7 (926) 555-11-22"));
		const smsNoDashboard = decodeURIComponent(getSmsUrl("+7 (926) 555-11-22"));
		assert.equal(waNoDashboard.includes("ДЕНТЕ"), false);
		assert.equal(smsNoDashboard.includes("ДЕНТЕ"), false);
		assert.equal(waNoDashboard.includes("Стоматологическая клиника"), false);
		assert.equal(smsNoDashboard.includes("Стоматологическая клиника"), false);
		assert.ok(waNoDashboard.includes("Здравствуйте! Готовы ответить на ваши вопросы."));
		assert.ok(smsNoDashboard.includes("Подтверждение визита."));

		const namedDashboard: Dashboard = {
			...createOfflineFallbackDashboard(),
			clinicName: "Белый Кит",
		};
		useAppStore.setState({ dashboard: namedDashboard });
		const waWithClinic = decodeURIComponent(getWhatsAppUrl("+7 (926) 555-11-22"));
		const smsWithClinic = decodeURIComponent(getSmsUrl("+7 (926) 555-11-22"));
		assert.ok(waWithClinic.includes("Белый Кит"));
		assert.ok(smsWithClinic.includes("Белый Кит"));
	});
});

describe("Visual Commission VC-01 / VC-12 / VC-18: TopBar mobile space, zero 404 autosave, honest module-disabled copy", () => {
	it("VC-01: TopBarClinicSelector освобождает место под название (min-w-0 flex-1), а кнопка «?» скрывается на <640px (max-sm:hidden)", () => {
		const clinicHtml = renderToStaticMarkup(
			React.createElement(TopBarClinicSelector, {
				clinicName: "Клиника ДЕНТЕ Комфорт",
				formattedDate: "понедельник, 1 июня 2026 г.",
			}),
		);
		assert.ok(clinicHtml.includes("min-w-0 flex-1"));
		assert.equal(clinicHtml.includes("min-w-fit"), false);
		assert.ok(clinicHtml.includes("Клиника ДЕНТЕ Комфорт"));

		const actionsHtml = renderToStaticMarkup(
			React.createElement(WorkspaceTopBarActions, {
				effectiveView: "schedule",
				onGoToSchedule: () => {},
				onGoToDictation: () => {},
				showDoctorVisitShortcut: false,
				selectedWorkspaceRole: "owner",
				showAdministrationTopActions: true,
				onReopenOnboarding: () => {},
				onOpenLanQr: () => {},
				onLockSession: () => {},
			}),
		);
		const helpBtnMatch = actionsHtml.match(/<button[^>]*id="topbar-knowledge-base-btn"[^>]*>/);
		assert.ok(helpBtnMatch, "Кнопка Базы знаний должна рендериться для >=640px");
		assert.ok(
			helpBtnMatch[0].includes("max-sm:hidden"),
			"На мобилке (<640px) кнопка «?» должна скрываться, освобождая >=44px под заголовок клиники",
		);
	});

	it("VC-12: resolvePersistableAutosaveVisitId отсекает appointment.id и подписанный визит, пропуская только реальный draft visitId", () => {
		const apptId = "01a297f2-5c28-7641-a320-2932cc509c01";
		const visitId = "01a297f2-5c28-7641-a320-2932cc509c02";
		const patientId = "01a297f2-5c28-7641-a320-2932cc509c03";

		// Когда открыт приём по записи из расписания, но визит ещё не создан (openVisitId === appointment.id) -> null (0 фоновых 404)
		assert.equal(
			resolvePersistableAutosaveVisitId({
				activeVisit: null,
				appointments: [{ id: apptId }],
				activePatientId: patientId,
				openVisitId: apptId,
			}),
			null,
		);

		// Когда активный визит уже подписан -> null (0 фоновых 404)
		assert.equal(
			resolvePersistableAutosaveVisitId({
				activeVisit: { id: visitId, patientId, status: "signed" },
				appointments: [{ id: apptId }],
				activePatientId: patientId,
				openVisitId: visitId,
			}),
			null,
		);

		// Когда есть реальный draft activeVisit для того же пациента -> возвращает visitId
		assert.equal(
			resolvePersistableAutosaveVisitId({
				activeVisit: { id: visitId, patientId, status: "draft" },
				appointments: [{ id: apptId }],
				activePatientId: patientId,
				openVisitId: apptId,
			}),
			visitId,
		);
	});

	it("VC-18: ViewRouterContainer честно различает отключённый модуль клиники (owner + hasLeadsKanban:false) и отсутствие прав роли", () => {
		const prevLeadsFlag = useWorkspaceProfileStore.getState().hasLeadsKanban;
		const prevRole = useAppStore.getState().selectedWorkspaceRole;
		try {
			const queryClient = new QueryClient({
				defaultOptions: { queries: { retry: false } },
			});
			useWorkspaceProfileStore.setState({ hasLeadsKanban: false });
			useAppStore.setState({ selectedWorkspaceRole: "owner" });

			const ownerDisabledModuleHtml = renderToStaticMarkup(
				React.createElement(
					QueryClientProvider,
					{ client: queryClient },
					React.createElement(ViewRouterContainer, {
						currentView: "leads",
						dashboard: createOfflineFallbackDashboard(),
						topBar: null,
						activeStaffUser: { id: "u-owner", fullName: "Владелец", role: "owner" },
					}),
				),
			);
			assert.ok(ownerDisabledModuleHtml.includes('data-testid="view-router-module-disabled-card"'));
			assert.ok(ownerDisabledModuleHtml.includes("отключён в настройках клиники"));
			assert.equal(ownerDisabledModuleHtml.includes("У текущей роли нет прав"), false);

			useAppStore.setState({ selectedWorkspaceRole: "assistant" });
			const assistantNoRightsHtml = renderToStaticMarkup(
				React.createElement(
					QueryClientProvider,
					{ client: queryClient },
					React.createElement(ViewRouterContainer, {
						currentView: "analytics",
						dashboard: createOfflineFallbackDashboard(),
						topBar: null,
						activeStaffUser: { id: "u-asst", fullName: "Ассистент", role: "assistant" },
					}),
				),
			);
			assert.ok(assistantNoRightsHtml.includes('data-testid="view-router-role-restricted-card"'));
			assert.ok(assistantNoRightsHtml.includes("У текущей роли нет прав"));
		} finally {
			useWorkspaceProfileStore.setState({ hasLeadsKanban: prevLeadsFlag });
			useAppStore.setState({ selectedWorkspaceRole: prevRole });
		}
	});
});
