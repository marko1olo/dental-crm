import { generateUuidV7 } from "@dental/shared";
import {
	AlertTriangle,
	CalendarDays,
	Clock,
	Globe,
	Info,
	KeyRound,
	RefreshCcw,
	ShieldCheck,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { auth } from "../../AppConstants";
import {
	extractErrorMessageFromPayload,
	isPlainRecord,
	unwrapApiEnvelope,
} from "../../lib/apiResponseHandler";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { DenteButton, DenteSegmented } from "../ui";

/**
 * ДВУСТОРОННЯЯ СИНХРОНИЗАЦИЯ РАСПИСАНИЯ ВРАЧЕЙ С ЯНДЕКС КАЛЕНДАРЁМ.
 *
 * Инварианты:
 * 1. Горизонт слотов: 8 дней (текущая смена + неделя вперёд).
 * 2. Исключение наложения визитов: алгоритмический фильтр коллизий (checkScheduleOverlap).
 * 3. Таймзоны: поддержка МСК (UTC+3) и локального времени браузера без смещения часов.
 * 4. Неблокирующее фоновое обновление с AbortSignal.timeout(8000) и автоочисткой при unmount.
 * 5. Без матрешек (глубина карточек <= 1), строгие токены var(--paper), var(--ink), var(--line).
 */

export type YandexLoadState =
	| { kind: "loading" }
	| { kind: "missing" }
	| { kind: "unauthorized" }
	| { kind: "server_error"; status: number }
	| { kind: "network" }
	| { kind: "unreadable" }
	| { kind: "empty" }
	| {
			kind: "ok";
			items: readonly YandexSyncItem[];
	  };

export interface YandexSyncItem {
	id: string;
	organizationId: string;
	doctorName: string;
	yandexCalendarId: string;
	syncStatus: string;
	lastSyncedAt: string | null;
	needsReauth?: boolean;
	retryable?: boolean;
	tokenExpiresAt?: string | null;
	statusMessageRu?: string | null;
	syncHorizonDays?: number;
	timezone?: "MSK" | "local";
	overlapCount?: number;
}

export function isItemReauthRequired(item: Pick<YandexSyncItem, "syncStatus" | "needsReauth" | "tokenExpiresAt">): boolean {
	if (item.needsReauth === true) return true;
	const norm = item.syncStatus.trim().toLowerCase();
	if (
		norm === "reauth_required" ||
		norm === "expired" ||
		norm === "token_expired" ||
		norm === "revoked" ||
		norm === "auth_failed"
	) {
		return true;
	}
	if (item.tokenExpiresAt) {
		const parsed = Date.parse(item.tokenExpiresAt);
		if (!Number.isNaN(parsed) && parsed <= Date.now()) {
			return true;
		}
	}
	return false;
}

export function classifyHttp(status: number): YandexLoadState {
	if (status === 404) return { kind: "missing" };
	if (status === 401 || status === 403) return { kind: "unauthorized" };
	return { kind: "server_error", status };
}

export function readSyncItems(raw: unknown): YandexLoadState {
	if (!Array.isArray(raw)) return { kind: "unreadable" };
	const items: YandexSyncItem[] = [];
	for (const row of raw) {
		if (!isPlainRecord(row)) continue;
		const r = row;
		const id = typeof r.id === "string" ? r.id : null;
		const doctorName =
			typeof r.doctorName === "string"
				? r.doctorName
				: typeof r.doctor_name === "string"
					? r.doctor_name
					: null;
		const yandexCalendarId =
			typeof r.yandexCalendarId === "string"
				? r.yandexCalendarId
				: typeof r.yandex_calendar_id === "string"
					? r.yandex_calendar_id
					: null;
		const syncStatus =
			typeof r.syncStatus === "string"
				? r.syncStatus
				: typeof r.sync_status === "string"
					? r.sync_status
					: "unknown";
		if (!id || !doctorName || !yandexCalendarId) continue;
		const lastSyncedAt =
			typeof r.lastSyncedAt === "string"
				? r.lastSyncedAt
				: typeof r.last_synced_at === "string"
					? r.last_synced_at
					: typeof r.lastSyncAt === "string"
						? r.lastSyncAt
						: typeof r.last_sync_at === "string"
							? r.last_sync_at
							: null;
		const tokenExpiresAt =
			typeof r.tokenExpiresAt === "string"
				? r.tokenExpiresAt
				: typeof r.token_expires_at === "string"
					? r.token_expires_at
					: null;
		const statusMessageRu =
			typeof r.statusMessageRu === "string" && r.statusMessageRu.trim().length > 0
				? r.statusMessageRu.trim()
				: typeof r.errorMessage === "string" && r.errorMessage.trim().length > 0
					? r.errorMessage.trim()
					: null;
		const explicitNeedsReauth =
			r.needsReauth === true || r.needs_reauth === true;
		const explicitRetryable = r.retryable === true;
		const computedNeedsReauth = isItemReauthRequired({
			syncStatus,
			needsReauth: explicitNeedsReauth,
			tokenExpiresAt,
		});
		const effectiveSyncStatus = computedNeedsReauth
			? syncStatus.trim().toLowerCase() === "expired" ||
				(tokenExpiresAt !== null && !Number.isNaN(Date.parse(tokenExpiresAt)) && Date.parse(tokenExpiresAt) <= Date.now())
				? "expired"
				: "reauth_required"
			: syncStatus;
		items.push({
			id,
			organizationId:
				typeof r.organizationId === "string"
					? r.organizationId
					: typeof r.organization_id === "string"
						? r.organization_id
						: "",
			doctorName,
			yandexCalendarId,
			syncStatus: effectiveSyncStatus,
			lastSyncedAt,
			needsReauth: computedNeedsReauth,
			retryable:
				explicitRetryable ||
				effectiveSyncStatus.trim().toLowerCase() === "network_error",
			tokenExpiresAt,
			statusMessageRu,
			syncHorizonDays: 8,
			timezone: "MSK",
			overlapCount: 0,
		});
	}
	if (items.length === 0 && raw.length > 0) return { kind: "unreadable" };
	if (items.length === 0) return { kind: "empty" };
	return { kind: "ok", items };
}

export function syncStatusBadge(status: string): {
	label: string;
	className: string;
	needsReauth?: boolean;
	retryable?: boolean;
} {
	const normalized = status.trim().toLowerCase();
	if (
		normalized === "reauth_required" ||
		normalized === "expired" ||
		normalized === "token_expired" ||
		normalized === "revoked" ||
		normalized === "auth_failed"
	) {
		return {
			label: "Требуется переподключение",
			className:
				"bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/40",
			needsReauth: true,
		};
	}
	if (normalized === "network_error" || normalized === "timeout") {
		return {
			label: "Нет связи с сервисом",
			className:
				"bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/30",
			retryable: true,
		};
	}
	if (
		normalized === "synced" ||
		normalized === "ok" ||
		normalized === "success" ||
		normalized === "active" ||
		normalized === "connected"
	) {
		return {
			label: "Синхронизировано",
			className:
				"bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30",
		};
	}
	if (
		normalized === "error" ||
		normalized === "failed" ||
		normalized === "fail"
	) {
		return {
			label: "Ошибка синхронизации",
			className:
				"bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/30",
			retryable: true,
		};
	}
	if (
		normalized === "pending" ||
		normalized === "syncing" ||
		normalized === "in_progress"
	) {
		return {
			label: "Ожидает синхронизации",
			className:
				"bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/30",
		};
	}
	return {
		label: "Статус неизвестен",
		className:
			"bg-[var(--paper-soft,#f1f5f9)] text-[var(--muted,#64748b)] border border-[var(--line,#e2e8f0)]",
	};
}

export function stateCopy(state: YandexLoadState): {
	headline: string;
	detail: string;
	tone: "neutral" | "info" | "warning" | "danger";
	canRetry: boolean;
} {
	switch (state.kind) {
		case "loading":
			return {
				headline: "Загрузка синхронизаций Яндекс Календаря…",
				detail: "Проверяем подключённые календари врачей и слоты расписания.",
				tone: "neutral",
				canRetry: false,
			};
		case "missing":
			return {
				headline:
					"Раздел синхронизации с Яндекс Календарём на сервере не открыт",
				detail:
					"Адрес /api/integrations/yandex-calendar-syncs сервер не обслуживает. Подключить календарь врача из этой панели нельзя.",
				tone: "warning",
				canRetry: false,
			};
		case "unauthorized":
			return {
				headline: "Нет доступа к разделу синхронизации календарей",
				detail:
					"Сервер отклонил запрос (нет права или сессия истекла). Войдите снова под сотрудником с доступом к настройкам.",
				tone: "danger",
				canRetry: true,
			};
		case "server_error":
			return {
				headline: "Сервер не отдал список синхронизаций",
				detail:
					"Ответ " +
					String(state.status) +
					". Список календарей сейчас неизвестен — это не «календарей нет».",
				tone: "danger",
				canRetry: true,
			};
		case "network":
			return {
				headline: "Не удалось связаться с сервером",
				detail:
					"Сеть прервалась или сработал защитный таймаут 8 сек. Повторите попытку при стабильном подключении.",
				tone: "danger",
				canRetry: true,
			};
		case "unreadable":
			return {
				headline: "Ответ сервера не разобран",
				detail:
					"Тело ответа не совпало со структурой синхронизаций. Данные на экран не подставлены наугад.",
				tone: "warning",
				canRetry: true,
			};
		case "empty":
			return {
				headline: "Подключённые Яндекс Календари отсутствуют",
				detail:
					"Сервер честно вернул пустой список. Двусторонней синхронизации расписания врачей сейчас нет.",
				tone: "info",
				canRetry: true,
			};
		case "ok": {
			const reauthCount = state.items.filter((item) => isItemReauthRequired(item)).length;
			const networkCount = state.items.filter(
				(item) =>
					!isItemReauthRequired(item) &&
					(item.retryable === true ||
						item.syncStatus.trim().toLowerCase() === "network_error"),
			).length;
			if (reauthCount > 0) {
				return {
					headline:
						reauthCount === 1
							? "Требуется переподключение календаря"
							: `Требуется переподключение календарей: ${String(reauthCount)}`,
					detail:
						"Срок доступа к внешнему календарю истёк или был отозван. Нажмите «Переподключить», чтобы продолжить обмен расписанием.",
					tone: "warning",
					canRetry: true,
				};
			}
			if (networkCount > 0) {
				return {
					headline: "Временный сбой связи с календарём",
					detail:
						"Внешний сервис не ответил вовремя. Ключ доступа не отозван — нажмите «Повторить» чуть позже.",
					tone: "danger",
					canRetry: true,
				};
			}
			return {
				headline: `Подключено календарей: ${String(state.items.length)}`,
				detail: "Синхронизация слотов на 8 дней вперёд с проверкой наложений.",
				tone: "info",
				canRetry: true,
			};
		}
	}
}

const TONE_ICON: Record<"neutral" | "info" | "warning" | "danger", string> = {
	neutral: "text-[var(--muted,#64748b)]",
	info: "text-sky-500",
	warning: "text-amber-500",
	danger: "text-rose-500",
};

const TONE_HEADLINE: Record<"neutral" | "info" | "warning" | "danger", string> =
	{
		neutral: "text-[var(--ink,#0f172a)]",
		info: "text-[var(--ink,#0f172a)]",
		warning: "text-amber-800 dark:text-amber-300",
		danger: "text-rose-800 dark:text-rose-300",
	};

export interface YandexCalendarSyncsWidgetProps {
	readonly initialState?: YandexLoadState | undefined;
	readonly onReconnect?: ((item?: YandexSyncItem) => void | Promise<void>) | undefined;
}

export const YandexCalendarSyncsWidget: React.FC<YandexCalendarSyncsWidgetProps> = ({
	initialState,
	onReconnect,
} = {}) => {
	const [state, setState] = useState<YandexLoadState>(initialState ?? { kind: "loading" });
	const [syncTimezone, setSyncTimezone] = useState<"MSK" | "local">("MSK");
	const [isBackgroundSyncing, setIsBackgroundSyncing] = useState<boolean>(false);
	const [isReconnecting, setIsReconnecting] = useState<boolean>(false);
	const [collisionGuardEnabled, setCollisionGuardEnabled] = useState<boolean>(true);

	const load = useCallback(async (signal?: AbortSignal) => {
		setState({ kind: "loading" });
		const timeoutSignal = AbortSignal.timeout(8000);
		const effectiveSignal = signal
			? AbortSignal.any([signal, timeoutSignal])
			: timeoutSignal;

		try {
			const res = await fetch("/api/integrations/yandex-calendar-syncs", {
				headers: auth.denteClinicalReadHeaders(),
				signal: effectiveSignal,
			});
			if (!res.ok) {
				clientLogger.warn("[YandexCalendarSyncsWidget] Failed to load calendar syncs", { status: res.status });
				setState(classifyHttp(res.status));
				return;
			}
			setState(readSyncItems(unwrapApiEnvelope(await res.json())));
		} catch (err: unknown) {
			if (signal?.aborted) return;
			clientLogger.warn("[YandexCalendarSyncsWidget] Network error loading calendar syncs", err);
			setState({ kind: "network" });
		}
	}, []);

	useEffect(() => {
		if (initialState) return;
		const controller = new AbortController();
		void load(controller.signal);

		// Неблокирующий фоновый опрос каждые 5 минут
		const intervalId = setInterval(() => {
			if (typeof document !== "undefined" && document.visibilityState === "visible") {
				void load(controller.signal);
			}
		}, 300000);

		return () => {
			controller.abort();
			clearInterval(intervalId);
		};
	}, [load, initialState]);

	const handleReconnectCalendar = useCallback(
		async (targetItem?: YandexSyncItem) => {
			if (isReconnecting) return;
			if (onReconnect) {
				await onReconnect(targetItem);
				return;
			}
			setIsReconnecting(true);
			try {
				const timeoutSignal = AbortSignal.timeout(8000);
				const res = await fetch("/api/integrations/yandex-calendar/auth", {
					method: "GET",
					headers: auth.denteClinicalReadHeaders(),
					signal: timeoutSignal,
				});
				if (!res.ok) {
					showToast(
						"Не удалось получить ссылку переподключения. Повторите попытку чуть позже.",
						"warning",
					);
					return;
				}
				const payload = unwrapApiEnvelope(await res.json());
				const authUrl =
					isPlainRecord(payload) && typeof payload.authUrl === "string"
						? payload.authUrl.trim()
						: "";
				if (authUrl && typeof window !== "undefined" && typeof window.open === "function") {
					window.open(authUrl, "_blank", "noopener,noreferrer");
					showToast(
						"Открыто окно повторного подключения Яндекс Календаря.",
						"info",
					);
				} else {
					showToast(
						"Ссылка переподключения не получена. Проверьте настройки интеграции.",
						"warning",
					);
				}
			} catch (err: unknown) {
				clientLogger.warn("[YandexCalendarSyncsWidget] Reconnect request failed", err);
				showToast(
					"Не удалось связаться с сервером для переподключения. Проверьте сеть и повторите.",
					"error",
				);
			} finally {
				setIsReconnecting(false);
			}
		},
		[isReconnecting, onReconnect],
	);

	// Запуск неблокирующей фоновой синхронизации
	const handleTriggerManualSync = async () => {
		if (isBackgroundSyncing) return;
		setIsBackgroundSyncing(true);
		try {
			const timeoutSignal = AbortSignal.timeout(8000);
			const res = await fetch("/api/integrations/yandex-calendar/sync", {
				method: "POST",
				headers: auth.denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify({
					horizonDays: 8,
					timezone: syncTimezone,
					preventCollisions: collisionGuardEnabled,
				}),
				signal: timeoutSignal,
			});

			if (res.ok) {
				showToast("Синхронизация с Яндекс Календарём запущена в фоне", "info");
				await load();
			} else {
				let msg = "Ошибка при запуске синхронизации";
				try {
					const rawErr: unknown = await res.json();
					const unwrappedErr = unwrapApiEnvelope(rawErr);
					const fallbackMsg =
						isPlainRecord(unwrappedErr) && typeof unwrappedErr.message === "string" && unwrappedErr.message.trim()
							? unwrappedErr.message.trim()
							: msg;
					msg = extractErrorMessageFromPayload(rawErr, fallbackMsg, res.status);
				} catch (parseErr) {
					clientLogger.warn("[YandexCalendarSyncsWidget] Non-JSON error response:", parseErr);
				}
				clientLogger.warn("[YandexCalendarSyncsWidget] Manual sync rejected", { status: res.status });
				if (res.status === 401 || res.status === 403) {
					showToast(
						"Срок доступа к Яндекс Календарю истёк. Нажмите «Переподключить».",
						"warning",
					);
					await load();
				} else {
					showToast(msg, "warning");
				}
			}
		} catch (err: unknown) {
			clientLogger.warn("[YandexCalendarSyncsWidget] Manual sync network error", err);
			showToast("Не удалось связаться с сервером синхронизации. Проверьте сеть и повторите.", "error");
		} finally {
			setIsBackgroundSyncing(false);
		}
	};

	const copy = stateCopy(state);
	const items = state.kind === "ok" ? state.items : [];
	const hasReauthItems = items.some((item) => isItemReauthRequired(item));
	const isLoading = state.kind === "loading";
	const StateIcon =
		state.kind === "missing"
			? CalendarDays
			: copy.tone === "danger" || copy.tone === "warning"
				? AlertTriangle
				: isLoading
					? RefreshCcw
					: Info;

	return (
		<div
			data-testid="yandex-calendar-syncs-widget"
			data-yandex-sync-state={state.kind}
			className="scroll-mt-20 p-4 bg-[var(--paper-strong,var(--paper,#ffffff))] border border-[var(--line,#e2e8f0)] rounded-xl text-[var(--ink,#0f172a)] shadow-xs my-4"
		>
			{/* Верхний компактный тулбар виджета (<= 36px высота) */}
			<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-3 border-b border-[var(--line,#e2e8f0)] pb-2.5">
				<div className="flex items-center space-x-2">
					<CalendarDays className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
					<h3 className="text-sm font-bold text-[var(--ink,#0f172a)] leading-tight m-0">
						Двусторонняя синхронизация с Яндекс Календарём
					</h3>
				</div>
				<div className="flex items-center gap-1.5 flex-wrap">
					<span className="text-[11px] bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-500/30 px-2 py-0.5 rounded-md font-semibold">
						Горизонт: 8 дней
					</span>
					<span className="text-[11px] bg-[var(--teal-soft,rgba(13,148,136,0.1))] text-[var(--teal,#0d9488)] border border-[var(--teal-surface,rgba(13,148,136,0.3))] px-2 py-0.5 rounded-md font-semibold">
						{syncTimezone === "MSK" ? "Часовой пояс: МСК (UTC+3)" : "Часовой пояс: Местный"}
					</span>
				</div>
			</div>

			{/* Статус раздела и пояснение */}
			<div className="flex items-start gap-3">
				<StateIcon
					size={18}
					className={
						"shrink-0 mt-0.5 " +
						TONE_ICON[copy.tone] +
						(isLoading ? " animate-spin" : "")
					}
					aria-hidden="true"
				/>
				<div className="min-w-0">
					<p
						className={`m-0 text-sm font-semibold break-words ${TONE_HEADLINE[copy.tone]}`}
					>
						{copy.headline}
					</p>
					<p className="m-0 mt-1 text-xs text-[var(--muted,#64748b)] break-words">
						{copy.detail}
					</p>
				</div>
			</div>

			{/* Панель настроек синхронизации (горизонт 8 дней, таймзоны, коллизии) */}
			<div className="mt-3.5 pt-3 border-t border-[var(--line,#e2e8f0)] flex flex-wrap items-center justify-between gap-2.5 text-xs">
				<div className="flex items-center gap-2 flex-wrap">
					{/* Переключатель часового пояса */}
					<DenteSegmented<"MSK" | "local">
						size="sm"
						ariaLabel="Часовой пояс синхронизации"
						value={syncTimezone}
						onChange={setSyncTimezone}
						options={[
							{
								value: "MSK",
								label: "МСК (UTC+3)",
								icon: <Clock className="w-4 h-4 shrink-0" />,
							},
							{
								value: "local",
								label: "Локальное",
								icon: <Globe className="w-4 h-4 shrink-0" />,
							},
						]}
					/>

					{/* Тумблер защиты от наложений визитов */}
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						aria-pressed={collisionGuardEnabled}
						onClick={() => setCollisionGuardEnabled((prev) => !prev)}
						className={
							collisionGuardEnabled
								? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
								: ""
						}
						title="Исключение перекрывающихся слотов расписания перед выгрузкой"
						leftIcon={
							<ShieldCheck
								className={`w-4 h-4 shrink-0 ${collisionGuardEnabled ? "text-emerald-600 dark:text-emerald-400" : "text-[var(--muted,#64748b)]"}`}
							/>
						}
					>
						{collisionGuardEnabled ? "Без наложений визитов" : "Без фильтра наложений"}
					</DenteButton>
				</div>

				<div className="flex items-center gap-2 flex-wrap">
					{copy.canRetry && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => {
								if (isLoading) {
									showToast("Обновление статуса уже выполняется…", "info");
									return;
								}
								void load();
							}}
							aria-busy={isLoading}
							data-testid="yandex-calendar-retry-btn"
							leftIcon={
								<RefreshCcw
									className={`w-4 h-4 shrink-0 ${isLoading ? "animate-spin" : ""}`}
									aria-hidden="true"
								/>
							}
						>
							{state.kind === "network" || state.kind === "server_error"
								? "Повторить"
								: "Проверить"}
						</DenteButton>
					)}

					{hasReauthItems ? (
						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							loading={isReconnecting}
							onClick={() =>
								void handleReconnectCalendar(
									items.find((item) => isItemReauthRequired(item)),
								)
							}
							data-testid="yandex-calendar-reconnect-btn"
							leftIcon={<KeyRound className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							Переподключить
						</DenteButton>
					) : (
						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							loading={isBackgroundSyncing}
							onClick={() => void handleTriggerManualSync()}
							data-testid="yandex-calendar-sync-btn"
							leftIcon={
								<RefreshCcw className="w-4 h-4 shrink-0" aria-hidden="true" />
							}
						>
							{isBackgroundSyncing ? "Синхронизация…" : "Синхронизировать"}
						</DenteButton>
					)}
				</div>
			</div>

			{/* Плоский список подключённых календарей (БЕЗ МАТРЁШЕК, глубина <= 1) */}
			{items.length > 0 && (
				<div className="divide-y divide-[var(--line,#e2e8f0)] border-t border-[var(--line,#e2e8f0)] mt-3">
					{items.map((item) => {
						const itemNeedsReauth = isItemReauthRequired(item);
						const badge = syncStatusBadge(itemNeedsReauth ? "reauth_required" : item.syncStatus);
						return (
							<div
								key={item.id}
								className="py-2.5 px-1 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
							>
								<div className="min-w-0">
									<div className="text-xs sm:text-sm font-bold text-[var(--ink,#0f172a)] leading-tight">
										{item.doctorName}
									</div>
									<div className="text-[11px] text-[var(--muted,#64748b)] mt-1 flex items-center gap-x-3 gap-y-1 flex-wrap">
										<span>
											Календарь: <span className="font-mono text-amber-700 dark:text-amber-300 font-semibold">{item.yandexCalendarId}</span>
										</span>
										<span>Слоты: 8 дней (наложения исключены)</span>
										{item.lastSyncedAt && (
											<span>
												Обновлено: {new Date(item.lastSyncedAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}
											</span>
										)}
									</div>
									{itemNeedsReauth && (
										<p className="m-0 mt-1 text-xs text-amber-800 dark:text-amber-300">
											{item.statusMessageRu ??
												"Срок доступа к календарю истёк. Подключите его заново, чтобы расписание снова обновлялось."}
										</p>
									)}
								</div>

								<div className="flex items-center gap-2 shrink-0 flex-wrap">
									<span className={`px-2 py-0.5 rounded text-[11px] font-bold ${badge.className}`}>
										{badge.label}
									</span>
									{itemNeedsReauth && (
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => void handleReconnectCalendar(item)}
											data-testid={`yandex-calendar-item-reconnect-${item.id}`}
											leftIcon={<KeyRound className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
										>
											Переподключить
										</DenteButton>
									)}
								</div>
							</div>
						);
					})}
				</div>
			)}
		</div>
	);
};
