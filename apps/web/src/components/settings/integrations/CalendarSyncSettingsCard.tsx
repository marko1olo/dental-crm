/**
 * CalendarSyncSettingsCard.tsx — Настройка двусторонней синхронизации календаря (CalDAV)
 * и персональной ссылки подписки iCal/webcal с ротацией токена и проверкой подключения.
 *
 * Подключает 5 канонических маршрутов `integrationsSyncApi.ts`:
 * GET/POST /api/integrations/calendar-sync/config,
 * GET /api/integrations/calendar-sync/feed-url,
 * POST /api/integrations/calendar-sync/feed-url/rotate,
 * POST /api/integrations/calendar-sync/probe.
 */

import React, { useCallback, useEffect, useState } from "react";
import {
	Calendar,
	Check,
	Copy,
	Key,
	RefreshCw,
	Save,
	Wifi,
} from "lucide-react";
import {
	fetchCalendarSyncConfigApi,
	fetchCalendarSyncFeedUrlApi,
	probeCalendarSyncApi,
	rotateCalendarSyncFeedUrlApi,
	saveCalendarSyncConfigApi,
	type CaldavProvider,
	type CalendarFeedUrlResponse,
	type CalendarProbeResponse,
} from "../../../services/integrationsSyncApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import {
	copyToClinicClipboard,
	DenteBadge,
	DenteButton,
	DenteCheckbox,
	DenteInput,
	DenteSelect,
} from "../../ui";

const CALDAV_PROVIDER_OPTIONS: readonly {
	readonly value: CaldavProvider;
	readonly label: string;
}[] = [
	{ value: "google_caldav", label: "Google Календарь (CalDAV)" },
	{ value: "apple_icloud", label: "Apple iCloud Календарь" },
	{ value: "yandex_caldav", label: "Яндекс Календарь (CalDAV)" },
	{ value: "generic_caldav", label: "Другой CalDAV-сервер" },
];

function parseCaldavProvider(val: string): CaldavProvider {
	if (
		val === "google_caldav" ||
		val === "apple_icloud" ||
		val === "yandex_caldav" ||
		val === "generic_caldav"
	) {
		return val;
	}
	return "yandex_caldav";
}

export interface CalendarSyncSettingsCardProps {
	readonly doctorUserId?: string | undefined;
	readonly compact?: boolean | undefined;
}

export const CalendarSyncSettingsCard: React.FC<CalendarSyncSettingsCardProps> = ({
	doctorUserId,
	compact = false,
}) => {
	const [provider, setProvider] = useState<CaldavProvider>("yandex_caldav");
	const [calendarUrl, setCalendarUrl] = useState("");
	const [username, setUsername] = useState("");
	const [passwordOrToken, setPasswordOrToken] = useState("");
	const [zeroPhiMode, setZeroPhiMode] = useState(true);
	const [syncEnabled, setSyncEnabled] = useState(true);
	const [hasCredential, setHasCredential] = useState(false);

	const [feed, setFeed] = useState<CalendarFeedUrlResponse | null>(null);
	const [probeResult, setProbeResult] = useState<CalendarProbeResponse | null>(null);
	const [isLoading, setIsLoading] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [busyKey, setBusyKey] = useState<string | null>(null);
	const [copied, setCopied] = useState(false);
	const [confirmRotateOpen, setConfirmRotateOpen] = useState(false);

	const loadCalendarState = useCallback(async () => {
		setIsLoading(true);
		setLoadError(null);
		try {
			const [cfgRes, feedRes] = await Promise.all([
				fetchCalendarSyncConfigApi(doctorUserId),
				fetchCalendarSyncFeedUrlApi(doctorUserId),
			]);
			if (cfgRes.config.provider) {
				setProvider(parseCaldavProvider(cfgRes.config.provider));
			}
			setCalendarUrl(cfgRes.config.calendarUrl ?? "");
			setUsername(cfgRes.config.username ?? "");
			setZeroPhiMode(cfgRes.config.zeroPhiMode ?? true);
			setSyncEnabled(cfgRes.config.syncEnabled ?? true);
			setHasCredential(Boolean(cfgRes.hasCredential));
			setFeed(feedRes);
		} catch (err: unknown) {
			clientLogger.warn("[CalendarSyncSettingsCard] Load calendar sync failed", err);
			setLoadError(
				err instanceof Error
					? err.message
					: "Не удалось загрузить настройки календаря. Повторите попытку.",
			);
		} finally {
			setIsLoading(false);
		}
	}, [doctorUserId]);

	useEffect(() => {
		void loadCalendarState();
	}, [loadCalendarState]);

	const runStep = async (key: string, task: () => Promise<void>) => {
		setBusyKey(key);
		try {
			await task();
		} catch (err: unknown) {
			clientLogger.warn(`[CalendarSyncSettingsCard] Action ${key} failed`, err);
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось выполнить операцию с календарём. Повторите попытку.",
				"error",
			);
		} finally {
			setBusyKey(null);
		}
	};

	const handleSaveConfig = () => {
		if (!calendarUrl.trim()) {
			showToast("Укажите адрес CalDAV-календаря перед сохранением", "warning");
			return;
		}
		void runStep("save", async () => {
			await saveCalendarSyncConfigApi({
				...(doctorUserId ? { doctorUserId } : {}),
				provider,
				calendarUrl: calendarUrl.trim(),
				...(username.trim() ? { username: username.trim() } : {}),
				...(passwordOrToken.trim()
					? { passwordOrToken: passwordOrToken.trim() }
					: {}),
				zeroPhiMode,
				syncEnabled,
			});
			setPasswordOrToken("");
			setProbeResult(null);
			showToast("Настройки синхронизации календаря сохранены", "success");
			await loadCalendarState();
		});
	};

	const handleProbe = () => {
		void runStep("probe", async () => {
			const res = await probeCalendarSyncApi(doctorUserId);
			setProbeResult(res);
			const text =
				res.humanMessageRu ||
				res.message ||
				(res.ok ? "Подключение к календарю работает" : "Не удалось подключиться к календарю");
			showToast(text, res.ok ? "success" : "warning");
		});
	};

	const handleRotateFeed = () => {
		void runStep("rotate", async () => {
			const rotated = await rotateCalendarSyncFeedUrlApi(doctorUserId);
			setFeed(rotated);
			setCopied(false);
			setConfirmRotateOpen(false);
			showToast(
				"Ссылка подписки обновлена. Старую ссылку нужно заменить в приложении календаря.",
				"success",
			);
		});
	};

	const handleCopyFeed = () => {
		const target = feed?.webcalUrl || feed?.feedUrl || "";
		if (!target) {
			showToast("Ссылка подписки ещё не загружена — нажмите «Обновить»", "warning");
			return;
		}
		void copyToClinicClipboard(target).then((ok) => {
			if (!ok) {
				showToast("Не удалось скопировать ссылку — выделите её вручную", "warning");
				return;
			}
			setCopied(true);
			showToast("Ссылка подписки скопирована", "success");
		});
	};

	return (
		<section
			className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-5 shadow-xs space-y-4"
			data-testid="calendar-sync-settings-card"
		>
			<div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
				<div className="flex items-center gap-3 min-w-0">
					<div className="w-8 h-8 shrink-0 rounded-xl bg-[var(--teal-surface)] text-[var(--primary-text)] flex items-center justify-center">
						<Calendar className="w-4 h-4 text-current shrink-0" aria-hidden="true" />
					</div>
					<div className="min-w-0">
						<h3 className="text-sm font-bold text-[var(--ink)] m-0">
							Синхронизация календаря врача (CalDAV и подписка iCal)
						</h3>
						<p className="text-xs text-[var(--ink-muted)] m-0">
							Google, Apple iCloud и Яндекс Календарь без передачи диагнозов
						</p>
					</div>
				</div>
				<div className="flex items-center gap-2 shrink-0">
					<DenteBadge
						tone={
							probeResult?.ok === true
								? "success"
								: probeResult?.ok === false
									? "danger"
									: syncEnabled && calendarUrl && hasCredential
										? "warning"
										: "neutral"
						}
					>
						{probeResult?.ok === true
							? "Подключено"
							: probeResult?.ok === false
								? "Ошибка связи"
								: syncEnabled && calendarUrl && hasCredential
									? "Не проверено"
									: "Не подключено"}
					</DenteBadge>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => void loadCalendarState()}
						leftIcon={<RefreshCw className={`w-3.5 h-3.5 text-current shrink-0 ${isLoading ? "animate-spin" : ""}`} />}
					>
						Обновить
					</DenteButton>
				</div>
			</div>

			{loadError ? (
				<div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-xs text-[var(--ink)]">
					<span>{loadError}</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void loadCalendarState()}
					>
						Повторить
					</DenteButton>
				</div>
			) : null}

			{/* Ссылка подписки iCal / webcal */}
			{!compact ? (
				<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-2.5">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<span className="text-xs font-semibold text-[var(--ink)]">
							Ссылка подписки на расписание (только инициалы пациента)
						</span>
						{feed?.tokenVersion !== undefined ? (
							<DenteBadge tone="neutral">Версия {feed.tokenVersion}</DenteBadge>
						) : null}
					</div>
					<div className="flex flex-wrap items-center gap-2">
						<DenteInput
							type="text"
							readOnly
							aria-label="Ссылка подписки на календарь"
							value={feed?.webcalUrl || feed?.feedUrl || ""}
							placeholder="Загрузка ссылки подписки"
							containerClassName="flex-1 min-w-[200px]"
							className="font-mono text-xs"
							data-testid="calendar-sync-feed-url-input"
						/>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={handleCopyFeed}
							onBlur={() => setCopied(false)}
							leftIcon={copied ? <Check className="w-3.5 h-3.5 text-current shrink-0" /> : <Copy className="w-3.5 h-3.5 text-current shrink-0" />}
						>
							{copied ? "Скопировано" : "Копировать"}
						</DenteButton>
						{!confirmRotateOpen ? (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setConfirmRotateOpen(true)}
								leftIcon={<Key className="w-3.5 h-3.5 text-current shrink-0" />}
								data-testid="calendar-sync-rotate-btn"
							>
								Обновить ссылку
							</DenteButton>
						) : null}
					</div>
					{confirmRotateOpen ? (
						<div className="rounded-lg border border-[var(--bad-line)] bg-[var(--bad-bg)] p-2.5 text-xs space-y-2">
							<p className="m-0 text-[var(--ink)]">
								Старая ссылка перестанет работать на всех устройствах. После обновления вставьте новую ссылку в приложение календаря.
							</p>
							<div className="flex justify-end gap-2">
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => setConfirmRotateOpen(false)}
								>
									Отмена
								</DenteButton>
								<DenteButton
									type="button"
									variant="destructive"
									size="sm"
									loading={busyKey === "rotate"}
									onClick={handleRotateFeed}
									data-testid="calendar-sync-rotate-confirm-btn"
								>
									Выпустить новую ссылку
								</DenteButton>
							</div>
						</div>
					) : null}
				</div>
			) : null}

			{/* Настройка CalDAV */}
			<div className="grid grid-cols-1 md:grid-cols-2 gap-3">
				<DenteSelect
					label="Сервис календаря"
					value={provider}
					onChange={(val) => {
						setProvider(parseCaldavProvider(val));
						setProbeResult(null);
					}}
					options={[...CALDAV_PROVIDER_OPTIONS]}
					testId="calendar-sync-provider-select"
				/>
				<DenteInput
					label="Адрес CalDAV-календаря"
					value={calendarUrl}
					onChange={(e) => {
						setCalendarUrl(e.target.value);
						setProbeResult(null);
					}}
					placeholder="https://caldav.yandex.ru/calendars/..."
					data-testid="calendar-sync-url-input"
				/>
				<DenteInput
					label="Логин (электронная почта)"
					value={username}
					onChange={(e) => setUsername(e.target.value)}
					placeholder="doctor@clinic.ru"
				/>
				<DenteInput
					type="password"
					label={hasCredential ? "Пароль приложения (сохранён, введите для замены)" : "Пароль приложения"}
					value={passwordOrToken}
					onChange={(e) => setPasswordOrToken(e.target.value)}
					placeholder="••••••••••••"
				/>
			</div>

			<div className="flex flex-wrap items-center gap-4">
				<DenteCheckbox
					checked={syncEnabled}
					onCheckedChange={setSyncEnabled}
					label="Синхронизировать расписание"
				/>
				<DenteCheckbox
					checked={zeroPhiMode}
					onCheckedChange={setZeroPhiMode}
					label="Передавать только инициалы пациента без диагнозов"
				/>
			</div>

			<div className="flex flex-wrap items-center gap-2">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					loading={busyKey === "save"}
					onClick={handleSaveConfig}
					leftIcon={<Save className="w-3.5 h-3.5 text-current shrink-0" />}
					data-testid="calendar-sync-save-btn"
				>
					Сохранить настройки
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					loading={busyKey === "probe"}
					onClick={handleProbe}
					leftIcon={<Wifi className="w-3.5 h-3.5 text-current shrink-0" />}
					data-testid="calendar-sync-probe-btn"
				>
					Проверить подключение
				</DenteButton>
			</div>

			{probeResult ? (
				<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-xs text-[var(--ink)]">
					{probeResult.humanMessageRu ||
						probeResult.message ||
						(probeResult.ok ? "Подключение подтверждено" : "Календарь не ответил")}
				</div>
			) : null}
		</section>
	);
};
