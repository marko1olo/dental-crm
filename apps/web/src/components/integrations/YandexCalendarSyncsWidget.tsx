import {
	buildYandexCalendarSubscriptionUrl,
	generateUuidV7,
} from "@dental/shared";
import {
	AlertTriangle,
	CalendarDays,
	Check,
	Clock,
	Copy,
	Download,
	ExternalLink,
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
import { createCombinedAbortSignal } from "../../lib/query/combinedAbortSignal";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { parseProfilePayload } from "../settings/settingsProfileLoad";
import { copyToClinicClipboard, DenteButton, DenteSegmented } from "../ui";

/**
 * СИНХРОНИЗАЦИЯ РАСПИСАНИЯ ВРАЧЕЙ С ЯНДЕКС КАЛЕНДАРЁМ.
 *
 * Инварианты:
 * 1. Горизонт показа: 8 дней вперёд (текущая смена + неделя вперёд).
 * 2. Честный статус при `not_configured`: только выгрузка по ссылке `.ics` без ложных обещаний.
 * 3. Таймзоны: поддержка МСК (UTC+3) и времени устройства без смещения часов.
 * 4. Неблокирующее фоновое обновление через createCombinedAbortSignal (таймаут 8 сек) с гарантированной очисткой в finally и при unmount.
 * 5. Без матрешек (глубина карточек <= 1), строгие токены var(--paper), var(--ink), var(--line).
 */

export const YANDEX_NOT_CONFIGURED_DETAIL_RU =
	"Работает подписка по ссылке: новые записи и переносы сразу попадают в файл расписания, а Яндекс Календарь обновляет его по своему графику (обычно от 15 минут до нескольких часов). Данные о лечении не передаются.";

export function resolveYandexExternalSubscriptionUrl(
	icsFeedUrl: string | null | undefined,
	serverWebcalUrl: string | null | undefined,
	browserOrigin: string,
): string | null {
	const rawFeed = sanitizeCalendarUrl(icsFeedUrl);
	if (!rawFeed) return null;
	if (/^https?:\/\//i.test(rawFeed)) {
		return buildYandexCalendarSubscriptionUrl(rawFeed);
	}
	if (typeof serverWebcalUrl === "string" && /^webcal:\/\/[^/\s]+/i.test(serverWebcalUrl.trim())) {
		const httpsFeed = serverWebcalUrl.trim().replace(/^webcal:\/\//i, "https://");
		return buildYandexCalendarSubscriptionUrl(httpsFeed);
	}
	const cleanOrigin = browserOrigin.trim().replace(/\/+$/, "");
	if (/^https:\/\/[^/\s]+$/i.test(cleanOrigin)) {
		if (!URL.canParse(cleanOrigin)) {
			return null;
		}
		const parsed = new URL(cleanOrigin);
		const host = parsed.hostname.toLowerCase();
		if (
			host === "localhost" ||
			host === "127.0.0.1" ||
			host === "::1" ||
			host === "[::1]" ||
			host.endsWith(".localhost") ||
			/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
		) {
			return null;
		}
		return buildYandexCalendarSubscriptionUrl(rawFeed, cleanOrigin);
	}
	return null;
}

export interface YandexNotConfiguredInfo {
	readonly icsFeedAvailable: boolean;
	readonly icsFeedUrl: string | null;
	readonly webcalUrl: string | null;
	readonly message: string;
}

export function sanitizeCalendarUrl(raw: unknown): string | null {
	if (typeof raw !== "string") return null;
	const trimmed = raw.trim();
	if (!trimmed) return null;
	if (/^\/[^/]/.test(trimmed)) return trimmed;
	if (/^(https?|webcal):\/\//i.test(trimmed)) return trimmed;
	return null;
}

function sanitizeNotConfiguredMessage(raw: unknown): string {
	if (typeof raw !== "string") return YANDEX_NOT_CONFIGURED_DETAIL_RU;
	const trimmed = raw.trim();
	if (!trimmed) return YANDEX_NOT_CONFIGURED_DETAIL_RU;
	if (
		/YANDEX_CALENDAR_CLIENT_ID|\b501\b|\bOAuth\b|\bCalDAV\b|\bENV\b/i.test(trimmed)
	) {
		return YANDEX_NOT_CONFIGURED_DETAIL_RU;
	}
	return trimmed;
}

export function parseYandexNotConfiguredPayload(
	status: number,
	raw: unknown,
): YandexNotConfiguredInfo | null {
	const unwrapped = unwrapApiEnvelope(raw);
	const record = isPlainRecord(unwrapped)
		? unwrapped
		: isPlainRecord(raw)
			? raw
			: null;
	const errorCode =
		typeof record?.error === "string" ? record.error.trim() : "";
	const syncStatus =
		typeof record?.status === "string"
			? record.status.trim().toLowerCase()
			: typeof record?.syncStatus === "string"
				? record.syncStatus.trim().toLowerCase()
				: "";
	const isNotConfigured =
		status === 501 ||
		errorCode === "YandexCalendarNotConfigured" ||
		errorCode === "YandexCalendarSyncNotConfigured" ||
		syncStatus === "not_configured" ||
		record?.configured === false;
	if (!isNotConfigured) return null;
	const icsFeedUrl = sanitizeCalendarUrl(record?.icsFeedUrl ?? record?.feedUrl);
	const webcalUrl = sanitizeCalendarUrl(record?.webcalUrl);
	const icsFeedAvailable =
		record?.icsFeedAvailable === true ||
		Boolean(icsFeedUrl) ||
		status === 501 ||
		syncStatus === "not_configured";
	return {
		icsFeedAvailable,
		icsFeedUrl,
		webcalUrl: webcalUrl && /^webcal:\/\//i.test(webcalUrl) ? webcalUrl : null,
		message: sanitizeNotConfiguredMessage(record?.message),
	};
}

export type YandexLoadState =
	| { kind: "loading" }
	| { kind: "missing" }
	| { kind: "unauthorized" }
	| {
			kind: "not_configured";
			icsFeedAvailable: boolean;
			icsFeedUrl?: string | null | undefined;
			webcalUrl?: string | null | undefined;
			message?: string | null | undefined;
	  }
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
	if (status === 501) {
		return {
			kind: "not_configured",
			icsFeedAvailable: true,
			message: YANDEX_NOT_CONFIGURED_DETAIL_RU,
		};
	}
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
	if (
		normalized === "not_configured" ||
		normalized === "unconfigured"
	) {
		return {
			label: "Не настроено",
			className:
				"bg-[var(--paper-soft,#f1f5f9)] text-[var(--ink-muted,#64748b)] border border-[var(--line,#e2e8f0)]",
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
		case "not_configured":
			return {
				headline: "Прямая синхронизация не подключена",
				detail:
					state.message?.trim() || YANDEX_NOT_CONFIGURED_DETAIL_RU,
				tone: "info",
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
					"Список подключений пуст. Прямой синхронизации расписания врачей сейчас нет.",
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
			const allNotConfigured =
				state.items.length > 0 &&
				state.items.every((item) => {
					const norm = item.syncStatus.trim().toLowerCase();
					return norm === "not_configured" || norm === "unconfigured";
				});
			if (allNotConfigured) {
				return {
					headline: "Прямая синхронизация не подключена",
					detail: YANDEX_NOT_CONFIGURED_DETAIL_RU,
					tone: "info",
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
		neutral: "text-[var(--ink)]",
		info: "text-[var(--ink)]",
		warning: "text-amber-800 dark:text-amber-300",
		danger: "text-rose-800 dark:text-rose-300",
	};

export interface YandexCalendarSyncsWidgetProps {
	readonly initialState?: YandexLoadState | undefined;
	readonly doctorUserId?: string | undefined;
	readonly onReconnect?: ((item?: YandexSyncItem) => void | Promise<void>) | undefined;
}

export const YandexCalendarSyncsWidget: React.FC<YandexCalendarSyncsWidgetProps> = ({
	initialState,
	doctorUserId,
	onReconnect,
} = {}) => {
	const [state, setState] = useState<YandexLoadState>(initialState ?? { kind: "loading" });
	const [syncTimezone, setSyncTimezone] = useState<"MSK" | "local">("MSK");
	const [isBackgroundSyncing, setIsBackgroundSyncing] = useState<boolean>(false);
	const [isReconnecting, setIsReconnecting] = useState<boolean>(false);
	const [isLoadingIcsFeed, setIsLoadingIcsFeed] = useState<boolean>(false);
	const [resolvedIcsFeedUrl, setResolvedIcsFeedUrl] = useState<string | null>(
		initialState?.kind === "not_configured" ? sanitizeCalendarUrl(initialState.icsFeedUrl) : null,
	);
	const [resolvedWebcalUrl, setResolvedWebcalUrl] = useState<string | null>(
		initialState?.kind === "not_configured" ? sanitizeCalendarUrl(initialState.webcalUrl) : null,
	);
	const [icsCopied, setIcsCopied] = useState<boolean>(false);
	const [collisionGuardEnabled, setCollisionGuardEnabled] = useState<boolean>(true);

	const load = useCallback(async (signal?: AbortSignal) => {
		setState((prev) =>
			prev.kind === "loading" || prev.kind === "network" || prev.kind === "server_error"
				? { kind: "loading" }
				: prev,
		);
		const { signal: effectiveSignal, cleanup } = createCombinedAbortSignal(signal, 8000);

		try {
			const res = await fetch("/api/integrations/yandex-calendar-syncs", {
				headers: auth.denteClinicalReadHeaders(),
				signal: effectiveSignal,
			});
			if (signal?.aborted) return;
			if (!res.ok) {
				if (res.status === 501) {
					let raw501: unknown = null;
					try {
						raw501 = await res.json();
					} catch (parseErr: unknown) {
						if (signal?.aborted) return;
						clientLogger.warn("[YandexCalendarSyncsWidget] Non-JSON 501 response", parseErr);
					}
					if (signal?.aborted) return;
					const info = parseYandexNotConfiguredPayload(res.status, raw501);
					if (info) {
						setResolvedIcsFeedUrl(info.icsFeedUrl);
						setResolvedWebcalUrl(info.webcalUrl);
						setState({
							kind: "not_configured",
							icsFeedAvailable: info.icsFeedAvailable,
							icsFeedUrl: info.icsFeedUrl,
							webcalUrl: info.webcalUrl,
							message: info.message,
						});
						return;
					}
				}
				clientLogger.warn("[YandexCalendarSyncsWidget] Failed to load calendar syncs", { status: res.status });
				setState(classifyHttp(res.status));
				return;
			}
			const data: unknown = await res.json();
			if (signal?.aborted) return;
			setState(readSyncItems(unwrapApiEnvelope(data)));
		} catch (err: unknown) {
			if (signal?.aborted) return;
			clientLogger.warn("[YandexCalendarSyncsWidget] Network error loading calendar syncs", err);
			setState({ kind: "network" });
		} finally {
			cleanup();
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

	const handleLoadIcsFeed = useCallback(async () => {
		if (isLoadingIcsFeed) return;
		setIsLoadingIcsFeed(true);
		const { signal: timeoutSignal, cleanup } = createCombinedAbortSignal(undefined, 8000);
		try {
			let targetDoctorId = doctorUserId?.trim() || "";
			if (!targetDoctorId) {
				const meRes = await fetch("/api/auth/user/me", {
					method: "GET",
					headers: auth.denteClinicalReadHeaders(),
					signal: timeoutSignal,
				});
				const meBody = await meRes.text();
				const parsedProfile = parseProfilePayload(meRes.status, meBody);
				if (parsedProfile.ok) {
					targetDoctorId = parsedProfile.profile.id;
				}
			}
			if (!targetDoctorId) {
				showToast(
					"Войдите под учётной записью врача, чтобы получить персональную ссылку .ics.",
					"info",
				);
				return;
			}
			const feedRes = await fetch(
				`/api/schedule/ical/doctor/${encodeURIComponent(targetDoctorId)}/feed-url`,
				{
					method: "GET",
					headers: auth.denteClinicalReadHeaders(),
					signal: timeoutSignal,
				},
			);
			if (!feedRes.ok) {
				clientLogger.warn("[YandexCalendarSyncsWidget] Failed to load iCal feed URL", {
					status: feedRes.status,
				});
				showToast(
					"Не удалось получить ссылку подписки .ics. Повторите попытку позже.",
					"warning",
				);
				return;
			}
			const feedPayload = unwrapApiEnvelope(await feedRes.json());
			const url =
				isPlainRecord(feedPayload)
					? sanitizeCalendarUrl(feedPayload.feedUrl ?? feedPayload.icsFeedUrl)
					: null;
			const safeServerWebcal =
				isPlainRecord(feedPayload)
					? sanitizeCalendarUrl(feedPayload.webcalUrl)
					: null;
			if (url) {
				setResolvedIcsFeedUrl(url);
				setResolvedWebcalUrl(
					safeServerWebcal && /^webcal:\/\//i.test(safeServerWebcal)
						? safeServerWebcal
						: null,
				);
				showToast("Ссылка подписки .ics готова.", "info");
			} else {
				showToast(
					"Сервер не вернул ссылку подписки .ics. Повторите попытку позже.",
					"warning",
				);
			}
		} catch (err: unknown) {
			clientLogger.warn("[YandexCalendarSyncsWidget] Network error loading iCal feed URL", err);
			showToast(
				"Не удалось связаться с сервером для получения ссылки .ics. Проверьте сеть и повторите.",
				"error",
			);
		} finally {
			cleanup();
			setIsLoadingIcsFeed(false);
		}
	}, [doctorUserId, isLoadingIcsFeed]);

	const handleCopyIcsFeed = useCallback(() => {
		if (!resolvedIcsFeedUrl) return;
		const origin = typeof window !== "undefined" ? window.location.origin : "";
		const absoluteUrl =
			/^https?:\/\//i.test(resolvedIcsFeedUrl) || /^webcal:\/\//i.test(resolvedIcsFeedUrl)
				? resolvedIcsFeedUrl
				: `${origin}${resolvedIcsFeedUrl}`;
		void copyToClinicClipboard(absoluteUrl).then((ok) => {
			if (!ok) {
				showToast("Не удалось скопировать ссылку — выделите её вручную.", "warning");
				return;
			}
			setIcsCopied(true);
			showToast("Ссылка подписки .ics скопирована.", "info");
		});
	}, [resolvedIcsFeedUrl]);

	const handleReconnectCalendar = useCallback(
		async (targetItem?: YandexSyncItem) => {
			if (isReconnecting) return;
			if (onReconnect) {
				await onReconnect(targetItem);
				return;
			}
			setIsReconnecting(true);
			const { signal: timeoutSignal, cleanup } = createCombinedAbortSignal(undefined, 8000);
			try {
				const res = await fetch("/api/integrations/yandex-calendar/auth", {
					method: "GET",
					headers: auth.denteClinicalReadHeaders(),
					signal: timeoutSignal,
				});
				if (!res.ok) {
					let rawPayload: unknown = null;
					try {
						rawPayload = await res.json();
					} catch (parseErr: unknown) {
						clientLogger.warn("[YandexCalendarSyncsWidget] Non-JSON auth error response", parseErr);
					}
					const notConfigured = parseYandexNotConfiguredPayload(res.status, rawPayload);
					if (notConfigured) {
						if (notConfigured.icsFeedUrl) {
							setResolvedIcsFeedUrl(notConfigured.icsFeedUrl);
							setResolvedWebcalUrl(notConfigured.webcalUrl);
						}
						setState({
							kind: "not_configured",
							icsFeedAvailable: notConfigured.icsFeedAvailable,
							icsFeedUrl: notConfigured.icsFeedUrl,
							webcalUrl: notConfigured.webcalUrl,
							message: notConfigured.message,
						});
						showToast(
							"Прямая синхронизация пока не подключена — используйте подписку по ссылке .ics.",
							"info",
						);
						return;
					}
					showToast(
						"Не удалось получить ссылку переподключения. Повторите попытку чуть позже.",
						"warning",
					);
					return;
				}
				const payload = unwrapApiEnvelope(await res.json());
				const notConfigured = parseYandexNotConfiguredPayload(res.status, payload);
				if (notConfigured) {
					if (notConfigured.icsFeedUrl) {
						setResolvedIcsFeedUrl(notConfigured.icsFeedUrl);
					}
					setState({
						kind: "not_configured",
						icsFeedAvailable: notConfigured.icsFeedAvailable,
						icsFeedUrl: notConfigured.icsFeedUrl,
						message: notConfigured.message,
					});
					showToast(
						"Прямая синхронизация пока не подключена — используйте подписку по ссылке .ics.",
						"info",
					);
					return;
				}
				const authUrl =
					isPlainRecord(payload) ? sanitizeCalendarUrl(payload.authUrl) : null;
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
				cleanup();
				setIsReconnecting(false);
			}
		},
		[isReconnecting, onReconnect],
	);

	// Запуск неблокирующей фоновой синхронизации
	const handleTriggerManualSync = async () => {
		if (isBackgroundSyncing) return;
		setIsBackgroundSyncing(true);
		const { signal: timeoutSignal, cleanup } = createCombinedAbortSignal(undefined, 8000);
		try {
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
				let rawErr: unknown = null;
				try {
					rawErr = await res.json();
				} catch (parseErr) {
					clientLogger.warn("[YandexCalendarSyncsWidget] Non-JSON error response:", parseErr);
				}
				const notConfigured = parseYandexNotConfiguredPayload(res.status, rawErr);
				if (notConfigured) {
					if (notConfigured.icsFeedUrl) {
						setResolvedIcsFeedUrl(notConfigured.icsFeedUrl);
					}
					setState({
						kind: "not_configured",
						icsFeedAvailable: notConfigured.icsFeedAvailable,
						icsFeedUrl: notConfigured.icsFeedUrl,
						message: notConfigured.message,
					});
					showToast(
						"Прямая синхронизация пока не подключена — доступна подписка по ссылке .ics.",
						"info",
					);
					return;
				}
				const unwrappedErr = unwrapApiEnvelope(rawErr);
				const fallbackMsg =
					isPlainRecord(unwrappedErr) && typeof unwrappedErr.message === "string" && unwrappedErr.message.trim()
						? unwrappedErr.message.trim()
						: "Не удалось запустить синхронизацию";
				const msg = extractErrorMessageFromPayload(rawErr, fallbackMsg, res.status);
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
			cleanup();
			setIsBackgroundSyncing(false);
		}
	};

	const copy = stateCopy(state);
	const items = state.kind === "ok" ? state.items : [];
	const hasReauthItems = items.some((item) => isItemReauthRequired(item));
	const allItemsNotConfigured =
		items.length > 0 &&
		items.every((item) => {
			const norm = item.syncStatus.trim().toLowerCase();
			return norm === "not_configured" || norm === "unconfigured";
		});
	const showIcsFallback = state.kind === "not_configured" || allItemsNotConfigured;
	const activeIcsFeedUrl =
		resolvedIcsFeedUrl ??
		(state.kind === "not_configured" ? sanitizeCalendarUrl(state.icsFeedUrl) : null);
	const activeWebcalUrl =
		resolvedWebcalUrl ??
		(state.kind === "not_configured" ? sanitizeCalendarUrl(state.webcalUrl) : null);
	const browserOrigin = typeof window !== "undefined" ? window.location.origin : "";
	const yandexSubUrl = resolveYandexExternalSubscriptionUrl(
		activeIcsFeedUrl,
		activeWebcalUrl,
		browserOrigin,
	);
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
			className="scroll-mt-24 sm:scroll-mt-48 p-3.5 sm:p-4 bg-[var(--paper-strong)] border border-[var(--line)] rounded-xl text-[var(--ink)] shadow-xs my-4"
		>
			{/* Верхний компактный тулбар виджета */}
			<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-3 border-b border-[var(--line)] pb-2.5">
				<div className="flex items-center space-x-2">
					<CalendarDays className="w-5 h-5 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
					<h3 className="text-sm font-bold text-[var(--ink)] leading-tight m-0">
						Синхронизация с Яндекс Календарём
					</h3>
				</div>
				<div className="flex items-center gap-1.5 flex-wrap">
					<span className="text-[11px] bg-[var(--paper-soft)] text-[var(--ink)] border border-[var(--line)] px-2 py-0.5 rounded-md font-semibold">
						Расписание на 8 дней вперёд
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
								label: "Время устройства",
								icon: <Globe className="w-4 h-4 shrink-0" />,
							},
						]}
					/>

					{/* При работе только по ссылке .ics DENTE не видит события Яндекса — показываем честный нейтральный статус */}
					{showIcsFallback ? (
						<span
							data-testid="yandex-calendar-export-only-chip"
							className="h-8 px-2.5 rounded-md text-xs font-medium gap-1.5 inline-flex items-center shrink-0 bg-[var(--paper-soft)] text-[var(--ink)]"
						>
							<Info className="w-3.5 h-3.5 shrink-0 text-[var(--muted,#64748b)]" aria-hidden="true" />
							<span>Только выгрузка из DENTE</span>
						</span>
					) : (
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
					)}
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
								: "Проверить связь"}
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
					) : !showIcsFallback ? (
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
							{isBackgroundSyncing ? "Синхронизируем" : "Синхронизировать"}
						</DenteButton>
					) : null}
				</div>
			</div>

			{showIcsFallback && (
				<div
					data-testid="yandex-calendar-ics-banner"
					className="mt-3 rounded-lg bg-[var(--paper-soft,#f8fafc)] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
				>
					<div className="min-w-0">
						<div className="font-semibold text-[var(--ink)]">
							Подписка по ссылке
						</div>
						<p className="m-0 mt-0.5 text-[var(--muted,#64748b)]">
							Добавьте ссылку в Яндекс Календарь, чтобы видеть время приёмов без данных о лечении.
						</p>
					</div>
					<div className="flex items-center gap-2 shrink-0 flex-wrap">
						{activeIcsFeedUrl ? (
							<>
								{yandexSubUrl && (
									<a
										href={yandexSubUrl}
										target="_blank"
										rel="noopener noreferrer"
										data-testid="yandex-calendar-ics-open-link"
										className="h-8 px-2.5 max-md:min-h-[44px] rounded-md text-xs font-medium gap-1.5 inline-flex items-center justify-center shrink-0 bg-[var(--paper)] text-[var(--ink)] hover:text-[var(--primary-text)] transition-colors no-underline whitespace-nowrap"
									>
										<ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
										<span>Открыть в Яндекс Календаре</span>
									</a>
								)}
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={handleCopyIcsFeed}
									onBlur={() => setIcsCopied(false)}
									data-testid="yandex-calendar-ics-copy-btn"
									className="whitespace-nowrap"
									leftIcon={
										icsCopied ? (
											<Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
										) : (
											<Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
										)
									}
								>
									{icsCopied ? "Скопировано" : "Скопировать ссылку"}
								</DenteButton>
								<a
									href={activeIcsFeedUrl}
									data-testid="yandex-calendar-ics-download-link"
									className="h-8 px-2.5 max-md:min-h-[44px] rounded-md text-xs font-medium gap-1.5 inline-flex items-center justify-center shrink-0 text-[var(--primary-text)] hover:underline no-underline whitespace-nowrap"
								>
									<Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
									<span>Скачать файл (.ics)</span>
								</a>
							</>
						) : (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={isLoadingIcsFeed}
								onClick={() => void handleLoadIcsFeed()}
								data-testid="yandex-calendar-load-ics-btn"
								leftIcon={<CalendarDays className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							>
								Подключить подписку
							</DenteButton>
						)}
					</div>
				</div>
			)}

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
									<div className="text-xs sm:text-sm font-bold text-[var(--ink)] leading-tight">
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
