import { useCallback, useEffect, useRef } from "react";
import type { Dashboard } from "@dental/shared";
import { WorkflowResponseError, responseErrorMessage } from "../../AppHelpers";
import {
	getErrorStatus,
	isDashboardPayload,
	isPlainRecord,
	parseJsonEnvelope,
} from "../../lib/apiResponseHandler";
import { logger } from "../../utils/logger";
import {
	cacheClinicDashboard,
	createOfflineFallbackDashboard,
	getCachedActiveStaffUser,
	getCachedClinicDashboard,
	getCachedClinicProfile,
	isDemoIdString,
	setOfflineAutonomyMode,
} from "../../services/offline/offlineStorage";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { getExplicitDemoScaleClinicMode, isDemoUrlActive } from "../../appModules/appRoutingHelpers";
import { resolveClinicMode } from "../../lib/clinicCapabilities";
import { denteQueryClient } from "../../lib/queryClient";
import { clinicQueryKeys, resolveActiveClinicQueryOrgId } from "../../lib/query/clinicQueryKeys";
import { extractStaffTokenClaims, hasClinicalAuthToken } from "../../lib/denteRequestHeaders";
import {
	readDenteClinicToken,
	readDenteStaffToken,
	safeLocalStorageGetItem,
} from "../../lib/safeLocalStorage";
import { staffRoleSchema, type StaffMember } from "@dental/shared";
import { useSettingsStore } from "../../store/settingsStore";
import { isPersistableVisitId } from "./visit/useVisitAutosave";

/**
 * Determines whether the root shell should trigger a single initial dashboard
 * hydration on boot. Refreshes fallback/cached dashboards once when real auth
 * tokens exist, without firing unauthenticated demo 401s or retry loops.
 */
export function shouldHydrateDashboardOnBoot(params: {
	readonly clinicAuthed: boolean;
	readonly staffAuthed: boolean;
	readonly hasDashboard: boolean;
	readonly hasAttempted: boolean;
	readonly hasAuthToken: boolean;
}): boolean {
	return (
		params.clinicAuthed &&
		params.staffAuthed &&
		!params.hasAttempted &&
		(!params.hasDashboard || params.hasAuthToken)
	);
}

function isRealNonDemoId(raw: unknown): raw is string {
	return typeof raw === "string" && raw.trim().length > 0 && !isDemoIdString(raw);
}

function readRealOfflineSessionContext(): {
	readonly profile: Record<string, unknown> | null;
	readonly activeStaffUser: Partial<StaffMember> | null;
} {
	const rawProfile = getCachedClinicProfile();
	const cachedProfile = isPlainRecord(rawProfile) ? rawProfile : null;
	const rawUser = getCachedActiveStaffUser();
	const cachedUser = isPlainRecord(rawUser) ? rawUser : null;

	const storedOrgId = safeLocalStorageGetItem("dente_organization_id")?.trim() ?? "";
	const profileOrgId =
		(cachedProfile && isRealNonDemoId(cachedProfile.organizationId) ? cachedProfile.organizationId.trim() : "") ||
		(cachedProfile && isRealNonDemoId(cachedProfile.id) ? cachedProfile.id.trim() : "") ||
		(cachedUser && isRealNonDemoId(cachedUser.organizationId) ? cachedUser.organizationId.trim() : "") ||
		(isRealNonDemoId(storedOrgId) ? storedOrgId : "");

	if (!profileOrgId) {
		return { profile: null, activeStaffUser: null };
	}

	const mergedProfile: Record<string, unknown> = {
		...(cachedProfile ?? {}),
		organizationId: profileOrgId,
		hasDemoData: false,
	};

	let activeStaffUser: Partial<StaffMember> | null = null;
	if (cachedUser && isRealNonDemoId(cachedUser.id)) {
		const roleParsed = staffRoleSchema.safeParse(cachedUser.role);
		activeStaffUser = {
			id: cachedUser.id.trim(),
			organizationId: profileOrgId,
			...(typeof cachedUser.fullName === "string" ? { fullName: cachedUser.fullName } : {}),
			...(roleParsed.success ? { role: roleParsed.data } : {}),
			...(typeof cachedUser.canSignMedicalRecords === "boolean"
				? { canSignMedicalRecords: cachedUser.canSignMedicalRecords }
				: {}),
			...(typeof cachedUser.canManageMoney === "boolean"
				? { canManageMoney: cachedUser.canManageMoney }
				: {}),
			...(typeof cachedUser.canManageImports === "boolean"
				? { canManageImports: cachedUser.canManageImports }
				: {}),
			...(typeof cachedUser.email === "string" ? { email: cachedUser.email } : {}),
			...(typeof cachedUser.phone === "string" ? { phone: cachedUser.phone } : {}),
			...(typeof cachedUser.color === "string" ? { color: cachedUser.color } : {}),
			active: cachedUser.active !== false,
		};
	}

	return { profile: mergedProfile, activeStaffUser };
}

export function sanitizeDashboardActiveVisit(dashboard: Dashboard): Dashboard {
	if (
		dashboard.activeVisit &&
		!isPersistableVisitId(dashboard.activeVisit.id)
	) {
		return { ...dashboard, activeVisit: null };
	}
	return dashboard;
}

export interface DashboardLoaderLogicProps {
	authRef: {
		current: {
			denteClinicalReadHeaders: (
				headers?: Record<string, string>,
				adminSecret?: string,
			) => Record<string, string>;
			[key: string]: unknown;
		} | null;
	};
	setDashboard: (dashboard: Dashboard | null) => void;
	setAccessUnlockRequired: (required: boolean) => void;
	setAccessUnlockMessage: (message: string) => void;
	showToast: (message: string, type?: "success" | "error" | "info" | "warning") => void;
	setError: (error: string) => void;
	loadPersistenceHealthRef: {
		current?: ((options?: { silent?: boolean; adminSecret?: string }) => Promise<void> | void) | null | undefined;
	};
	refreshSpeechRuntimeRef: {
		current?: ((options?: { silent?: boolean }) => Promise<void> | void) | null | undefined;
	};
}

export function useDashboardLoaderLogic({
	authRef,
	setDashboard,
	setAccessUnlockRequired,
	setAccessUnlockMessage,
	showToast,
	setError,
	loadPersistenceHealthRef,
	refreshSpeechRuntimeRef,
}: DashboardLoaderLogicProps) {
	const dashboardRequestSeqRef = useRef(0);
	const dashboardAbortRef = useRef<AbortController | null>(null);
	const activeOrgRef = useRef<string>(resolveActiveClinicQueryOrgId());

	useEffect(() => {
		const handleAbortOnOrgOrUnload = () => {
			const nextOrg = resolveActiveClinicQueryOrgId();
			if (nextOrg !== activeOrgRef.current) {
				activeOrgRef.current = nextOrg;
				dashboardRequestSeqRef.current += 1;
				dashboardAbortRef.current?.abort();
				dashboardAbortRef.current = null;
			}
		};
		if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
			window.addEventListener("storage", handleAbortOnOrgOrUnload);
			window.addEventListener("dente:auth-updated", handleAbortOnOrgOrUnload);
		}
		return () => {
			dashboardAbortRef.current?.abort();
			if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
				window.removeEventListener("storage", handleAbortOnOrgOrUnload);
				window.removeEventListener("dente:auth-updated", handleAbortOnOrgOrUnload);
			}
		};
	}, []);

	const loadDashboard = useCallback(
		async (options: { adminSecret?: string } = {}) => {
			// БЫЛО: защиты от гонки не было, а loadDashboard вызывается из 34 мест.
			// Сценарий: загрузка при открытии экрана ещё идёт, врач сохраняет запись
			// приёма — сохранение тоже вызывает loadDashboard и получает свежие данные,
			// но МЕДЛЕННЫЙ первый ответ приходит последним и перезаписывает состояние
			// данными ДО сохранения. Только что записанный приём исчезал с экрана
			// до ручного обновления страницы.
			// Применяем только ответ последнего по времени запроса.
			dashboardAbortRef.current?.abort();
			const controller = new AbortController();
			dashboardAbortRef.current = controller;
			const requestId = ++dashboardRequestSeqRef.current;
			const requestOrgId = resolveActiveClinicQueryOrgId();
			activeOrgRef.current = requestOrgId;
			const isStaleResponse = () =>
				controller.signal.aborted ||
				requestId !== dashboardRequestSeqRef.current ||
				resolveActiveClinicQueryOrgId() !== requestOrgId;
			
			let loadedOk = false;
			try {
				const response = await fetch("/api/dashboard", {
					cache: "no-store",
					signal: controller.signal,
					headers: authRef.current
						? authRef.current.denteClinicalReadHeaders({}, options.adminSecret)
						: {},
				});
				if (!response.ok) {
					const message = await responseErrorMessage(
						response,
						"Данные клиники не загружены",
					);
					throw new WorkflowResponseError(message, response.status);
				}
				const payload = await parseJsonEnvelope(
					response,
					isDashboardPayload,
					"Данные клиники не загружены",
				);
				// Пока ждали ответ, стартовал более свежий запрос — его результат
				// актуальнее, этот молча игнорируем.
				if (isStaleResponse()) return;
				const sanitizedPayload = sanitizeDashboardActiveVisit(payload);
				setDashboard(sanitizedPayload);
				if (typeof window !== "undefined") {
					denteQueryClient.setQueryData(
						clinicQueryKeys.dashboard(requestOrgId),
						sanitizedPayload,
					);
				}
				const applyHydratedClinicMode = (rawMode: unknown) => {
					const settingsStore = useSettingsStore.getState();
					if (isDemoUrlActive()) {
						const explicitDemoScale = getExplicitDemoScaleClinicMode();
						if (explicitDemoScale !== null) {
							if (settingsStore.clinicMode === null) {
								settingsStore.setClinicMode(explicitDemoScale);
							}
							return;
						}
					}
					settingsStore.setClinicMode(resolveClinicMode(rawMode));
				};
				applyHydratedClinicMode(sanitizedPayload?.clinicSettings?.profile?.mode);
				cacheClinicDashboard(sanitizedPayload);
				setOfflineAutonomyMode(false);
				setAccessUnlockRequired(false);
				setAccessUnlockMessage("");
				loadedOk = true;
			} catch (err) {
				if (isStaleResponse() || (err instanceof Error && err.name === "AbortError")) return;
				logger.error("[Dente] Не удалось загрузить данные клиники:", err);
				const status = getErrorStatus(err);
				const isAuthError =
					status === 401 ||
					status === 403 ||
					(err instanceof Error &&
						/401|403|Требуется авторизация|Сессия истекла/i.test(err.message));
				if (isAuthError && !isDemoShowcaseMode()) {
					setAccessUnlockRequired(true);
					setAccessUnlockMessage(
						"Сессия истекла. Войдите в кабинет клиники заново.",
					);
				} else {
					// СЕТЕВАЯ ОШИБКА / ОФФЛАЙН / ЛОКАЛЬНАЯ СЕТЬ (Мандаты 8e, 8n)
					// Поднимаем закэшированный снимок клиники, чтобы не блокировать приём
					const cachedDashboard = getCachedClinicDashboard();
					if (cachedDashboard) {
						const sanitizedCached =
							sanitizeDashboardActiveVisit(cachedDashboard);
						setDashboard(sanitizedCached);
						const settingsStore = useSettingsStore.getState();
						const explicitDemoScale = isDemoUrlActive()
							? getExplicitDemoScaleClinicMode()
							: null;
						if (explicitDemoScale !== null) {
							if (settingsStore.clinicMode === null) {
								settingsStore.setClinicMode(explicitDemoScale);
							}
						} else {
							settingsStore.setClinicMode(
								resolveClinicMode(
									sanitizedCached?.clinicSettings?.profile?.mode,
								),
							);
						}
						setOfflineAutonomyMode(true);
						showToast(
							"Связь с сервером прервана. Включён автономный режим (Локальная сеть).",
							"warning",
						);
						setError("");
					} else if (isDemoShowcaseMode()) {
						// В демо-режиме без кэша открываем витрину
						const fallbackDashboard = sanitizeDashboardActiveVisit(
							createOfflineFallbackDashboard(),
						);
						setDashboard(fallbackDashboard);
						const settingsStore = useSettingsStore.getState();
						const explicitDemoScale = isDemoUrlActive()
							? getExplicitDemoScaleClinicMode()
							: null;
						if (explicitDemoScale !== null) {
							if (settingsStore.clinicMode === null) {
								settingsStore.setClinicMode(explicitDemoScale);
							}
						} else {
							settingsStore.setClinicMode(
								resolveClinicMode(fallbackDashboard?.clinicSettings?.profile?.mode),
							);
						}
						setOfflineAutonomyMode(true);
						showToast(
							"Сервер клиники недоступен. Открыт автономный режим.",
							"warning",
						);
						setError("");
					} else {
						// Реальная клиника без сохранённого снимка: никогда не подставляем
						// DEMO_SHOWCASE_ORG_ID или demo-doctor-chief.
						const realSession = readRealOfflineSessionContext();
						if (realSession.profile) {
							const fallbackDashboard = sanitizeDashboardActiveVisit(
								createOfflineFallbackDashboard(realSession.profile, {
									withDemoData: false,
									activeStaffUser: realSession.activeStaffUser,
								}),
							);
							setDashboard(fallbackDashboard);
							const settingsStore = useSettingsStore.getState();
							settingsStore.setClinicMode(
								resolveClinicMode(fallbackDashboard?.clinicSettings?.profile?.mode),
							);
							setOfflineAutonomyMode(true);
							showToast(
								"Сервер клиники недоступен. Открыт автономный режим — данные обновятся после восстановления связи.",
								"warning",
							);
							setError("");
						} else {
							setOfflineAutonomyMode(true);
							const offlineMessage =
								"Сервер клиники временно недоступен. Проверьте подключение и повторите загрузку.";
							showToast(
								"Сервер клиники недоступен. Включён автономный режим — повторите загрузку, когда связь восстановится.",
								"warning",
							);
							setError(offlineMessage);
						}
					}
				}
				// Прежнее состояние НЕ затираем: пусть на экране останутся последние
				// корректные данные, а не подделка.
				//
				// Ошибку намеренно НЕ пробрасываем: loadDashboard вызывается из 34 мест,
				// часть — через \`void loadDashboard()\`, и бросок превратился бы в
				// необработанные отклонения промисов. Вместо этого истёкшая сессия
				// обрабатывается прямо здесь (setAccessUnlockRequired выше) — именно
				// этого добивались внешние .catch(), которые раньше не срабатывали.
			}
			if (loadedOk && hasClinicalAuthToken()) {
				const tokenRole = extractStaffTokenClaims(
					readDenteStaffToken() || readDenteClinicToken(),
				).role;
				const canCheckPersistence =
					options.adminSecret !== undefined || tokenRole === "superadmin";
				if (canCheckPersistence) {
					void loadPersistenceHealthRef.current?.({
						silent: true,
						...(options.adminSecret !== undefined ? { adminSecret: options.adminSecret } : {}),
					});
				}
				void refreshSpeechRuntimeRef.current?.({ silent: true });
			}
		},
		[
			authRef,
			setDashboard,
			setAccessUnlockRequired,
			setAccessUnlockMessage,
			showToast,
			setError,
			loadPersistenceHealthRef,
			refreshSpeechRuntimeRef,
		],
	);

	return {
		loadDashboard,
		hydrateInitialDashboard: loadDashboard,
	};
}
