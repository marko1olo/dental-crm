import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { Calendar, Check, Copy, Download, ExternalLink, Info } from "lucide-react";
import { extractErrorMessageFromPayload, isPlainRecord } from "../../lib/apiResponseHandler";
import { settingsMutateVoid, settingsRequestRawResult } from "../../services/settingsApi";
import { logger } from "../../utils/logger";
import { showToast } from "../GlobalToast";
import {
	parseYandexNotConfiguredPayload,
	resolveYandexExternalSubscriptionUrl,
	sanitizeCalendarUrl,
	YANDEX_NOT_CONFIGURED_DETAIL_RU,
} from "../integrations/YandexCalendarSyncsWidget";
import { copyToClinicClipboard, DenteButton, DenteInput } from "../ui";
import type { StaffProfile } from "./settingsProfileLoad";

interface NotConfiguredState {
	readonly message: string;
	readonly icsFeedUrl: string | null;
	readonly webcalUrl?: string | null | undefined;
}

interface SettingsProfileYandexSectionProps {
	profile: StaffProfile | null;
	initialNotConfigured?: NotConfiguredState | null | undefined;
}

export function SettingsProfileYandexSection({
	profile,
	initialNotConfigured = null,
}: SettingsProfileYandexSectionProps) {
	const [yandexCalendarId, setYandexCalendarId] = useState("");
	const [yandexCalendarToken, setYandexCalendarToken] = useState("");
	const [yandexLoading, setYandexLoading] = useState(false);
	const [yandexSyncLoading, setYandexSyncLoading] = useState(false);
	const [yandexConnectLoading, setYandexConnectLoading] = useState(false);
	const [icsFeedLoading, setIcsFeedLoading] = useState(false);
	const [icsCopied, setIcsCopied] = useState(false);
	const [notConfigured, setNotConfigured] = useState<NotConfiguredState | null>(
		initialNotConfigured,
	);

	useEffect(() => {
		if (profile) {
			setYandexCalendarId(profile.yandexCalendarId || "");
			setYandexCalendarToken(
				profile.yandexCalendarToken
					? JSON.stringify(profile.yandexCalendarToken)
					: "",
			);
		}
	}, [profile]);

	const handleUpdateYandexSettings = async (e: React.FormEvent) => {
		e.preventDefault();
		setYandexLoading(true);
		try {
			let parsedToken = null;
			if (yandexCalendarToken.trim()) {
				try {
					parsedToken = JSON.parse(yandexCalendarToken);
				} catch (_e) {
					showToast("Токен должен быть валидным JSON объектом", "warning");
					setYandexLoading(false);
					return;
				}
			}
			await settingsMutateVoid(
				"POST",
				"/api/integrations/yandex-calendar/settings",
				{
					yandexCalendarId: yandexCalendarId || null,
					yandexCalendarToken: parsedToken,
				},
				undefined,
				"Ошибка сохранения настроек",
			);
			showToast("Настройки Яндекс Календаря сохранены", "success");
		} catch (err) {
			logger.error("[Yandex] update failed", err);
			showToast("Не удалось сохранить настройки Яндекс Календаря. Повторите попытку.", "error");
		} finally {
			setYandexLoading(false);
		}
	};

	const loadDoctorIcsFeed = useCallback(async (): Promise<string | null> => {
		if (!profile?.id) return null;
		setIcsFeedLoading(true);
		try {
			const res = await settingsRequestRawResult(
				"GET",
				`/api/schedule/ical/doctor/${encodeURIComponent(profile.id)}/feed-url`,
			);
			if (!res.ok) {
				logger.warn("[Yandex] iCal feed-url request failed", { status: res.status });
				showToast("Не удалось получить ссылку подписки .ics. Повторите попытку.", "warning");
				return null;
			}
			const url = isPlainRecord(res.data)
				? sanitizeCalendarUrl(res.data.feedUrl ?? res.data.icsFeedUrl)
				: null;
			const safeServerWebcal = isPlainRecord(res.data)
				? sanitizeCalendarUrl(res.data.webcalUrl)
				: null;
			if (url) {
				setNotConfigured((prev) => ({
					message: prev?.message ?? YANDEX_NOT_CONFIGURED_DETAIL_RU,
					icsFeedUrl: url,
					webcalUrl:
						safeServerWebcal && /^webcal:\/\//i.test(safeServerWebcal)
							? safeServerWebcal
							: null,
				}));
			}
			return url;
		} catch (err: unknown) {
			logger.warn("[Yandex] iCal feed-url network error", err);
			showToast("Не удалось связаться с сервером для получения ссылки .ics.", "error");
			return null;
		} finally {
			setIcsFeedLoading(false);
		}
	}, [profile?.id]);

	const handleSyncYandexCalendar = async () => {
		setYandexSyncLoading(true);
		try {
			const res = await settingsRequestRawResult(
				"POST",
				"/api/integrations/yandex-calendar/sync",
			);
			const info = parseYandexNotConfiguredPayload(res.status, res.data);
			if (info) {
				setNotConfigured({
					message: info.message,
					icsFeedUrl: info.icsFeedUrl,
					webcalUrl: info.webcalUrl,
				});
				if (!info.icsFeedUrl && profile?.id) {
					void loadDoctorIcsFeed();
				}
				showToast(
					"Прямая синхронизация пока не подключена — используйте подписку по ссылке .ics.",
					"info",
				);
				return;
			}
			if (!res.ok) {
				const msg = extractErrorMessageFromPayload(
					res.data,
					"Не удалось запустить синхронизацию Яндекс Календаря.",
					res.status,
				);
				showToast(msg, "warning");
				return;
			}
			setNotConfigured(null);
			showToast("Синхронизация Яндекс Календаря запущена", "success");
		} catch (err) {
			logger.error("[Yandex] sync failed", err);
			showToast("Не удалось связаться с сервером синхронизации. Повторите попытку.", "error");
		} finally {
			setYandexSyncLoading(false);
		}
	};

	const handleConnectYandexCalendar = async () => {
		setYandexConnectLoading(true);
		try {
			const res = await settingsRequestRawResult(
				"GET",
				"/api/integrations/yandex-calendar/auth",
			);
			const info = parseYandexNotConfiguredPayload(res.status, res.data);
			if (info) {
				setNotConfigured({
					message: info.message,
					icsFeedUrl: info.icsFeedUrl,
					webcalUrl: info.webcalUrl,
				});
				if (!info.icsFeedUrl && profile?.id) {
					void loadDoctorIcsFeed();
				}
				showToast(
					"Прямая синхронизация пока не подключена — доступна подписка по ссылке .ics.",
					"info",
				);
				return;
			}
			if (!res.ok) {
				const msg = extractErrorMessageFromPayload(
					res.data,
					"Не удалось получить ссылку подключения Яндекс Календаря.",
					res.status,
				);
				showToast(msg, "warning");
				return;
			}
			const authUrl = isPlainRecord(res.data)
				? sanitizeCalendarUrl(res.data.authUrl)
				: null;
			if (authUrl && typeof window !== "undefined" && typeof window.open === "function") {
				window.open(authUrl, "_blank", "noopener,noreferrer");
				showToast("Открыто окно подключения Яндекс Календаря.", "info");
			} else {
				showToast("Ссылка подключения не получена. Проверьте настройки интеграции.", "warning");
			}
		} catch (err: unknown) {
			logger.warn("[Yandex] auth request failed", err);
			showToast("Не удалось связаться с сервером для подключения календаря.", "error");
		} finally {
			setYandexConnectLoading(false);
		}
	};

	const handleCopyIcs = () => {
		const rawUrl = notConfigured?.icsFeedUrl;
		if (!rawUrl) return;
		const origin = typeof window !== "undefined" ? window.location.origin : "";
		const fullUrl =
			/^https?:\/\//i.test(rawUrl) || /^webcal:\/\//i.test(rawUrl)
				? rawUrl
				: `${origin}${rawUrl}`;
		void copyToClinicClipboard(fullUrl).then((ok) => {
			if (!ok) {
				showToast("Не удалось скопировать ссылку — выделите её вручную.", "warning");
				return;
			}
			setIcsCopied(true);
			showToast("Ссылка подписки скопирована.", "info");
		});
	};

	const icsFeedUrl = notConfigured?.icsFeedUrl ?? null;
	const browserOrigin = typeof window !== "undefined" ? window.location.origin : "";
	const yandexSubUrl = resolveYandexExternalSubscriptionUrl(
		icsFeedUrl,
		notConfigured?.webcalUrl,
		browserOrigin,
	);

	return (
		<section
			data-testid="settings-profile-yandex-section"
			className="rounded-2xl border border-[var(--line)] bg-[var(--paper-card)] p-5 shadow-xs"
		>
			<div className="flex items-center gap-3 pb-3 border-b border-[var(--line)] mb-4">
				<div className="w-8 h-8 shrink-0 rounded-xl bg-[var(--primary-soft)] flex items-center justify-center text-[var(--primary-text)]">
					<Calendar size={18} aria-hidden="true" />
				</div>
				<div>
					<h3 className="text-sm font-bold text-[var(--ink)] m-0">
						Яндекс Календарь
					</h3>
					<p className="text-xs text-[var(--muted)] m-0">
						Синхронизация персонального графика визитов и приёмов
					</p>
				</div>
			</div>

			{notConfigured && (
				<div
					data-testid="settings-yandex-ics-info"
					className="mb-4 rounded-lg bg-[var(--paper-soft)] p-3 text-xs text-[var(--ink)] space-y-2.5"
				>
					<div className="flex items-start gap-2.5">
						<Info className="w-4 h-4 shrink-0 mt-0.5 text-[var(--primary-text)]" aria-hidden="true" />
						<div className="min-w-0">
							<div className="font-semibold text-[var(--ink)]">
								Подписка по ссылке
							</div>
							<p className="m-0 mt-0.5 text-[var(--muted)]">
								{notConfigured.message}
							</p>
						</div>
					</div>
					<div className="flex flex-wrap items-center gap-2 pl-6">
						{icsFeedUrl ? (
							<>
								{yandexSubUrl && (
									<a
										href={yandexSubUrl}
										target="_blank"
										rel="noopener noreferrer"
										data-testid="settings-yandex-ics-open-link"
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
									onClick={handleCopyIcs}
									onBlur={() => setIcsCopied(false)}
									data-testid="settings-yandex-ics-copy-btn"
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
									href={icsFeedUrl}
									data-testid="settings-yandex-ics-download-link"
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
								loading={icsFeedLoading}
								onClick={() => void loadDoctorIcsFeed()}
								data-testid="settings-yandex-load-ics-btn"
								leftIcon={<Calendar className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							>
								Подключить подписку
							</DenteButton>
						)}
					</div>
				</div>
			)}

			<form onSubmit={handleUpdateYandexSettings} className="grid grid-cols-1 md:grid-cols-2 gap-4">
				<DenteInput
					type="text"
					label="ID Календаря"
					value={yandexCalendarId}
					onChange={(e) => setYandexCalendarId(e.target.value)}
					placeholder="Идентификатор календаря"
					disabled={yandexLoading}
				/>
				<DenteInput
					type="text"
					label="Токен интеграции (JSON)"
					value={yandexCalendarToken}
					onChange={(e) => setYandexCalendarToken(e.target.value)}
					placeholder='{"access_token": "..."}'
					disabled={yandexLoading}
				/>
				<div className="md:col-span-2 pt-2 flex items-center gap-3 flex-wrap">
					<DenteButton
						type="submit"
						variant="secondary"
						multiline={true}
						className="max-w-full"
						loading={yandexLoading}
					>
						{yandexLoading ? "Сохраняем" : "Сохранить настройки"}
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						multiline={true}
						className="max-w-full"
						onClick={() => void handleSyncYandexCalendar()}
						loading={yandexSyncLoading}
						data-testid="settings-yandex-sync-btn"
					>
						{yandexSyncLoading ? "Проверяем" : "Запустить синхронизацию"}
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						multiline={true}
						className="max-w-full"
						loading={yandexConnectLoading}
						onClick={() => void handleConnectYandexCalendar()}
						data-testid="settings-yandex-connect-btn"
					>
						Подключить Яндекс Календарь
					</DenteButton>
				</div>
			</form>
		</section>
	);
}
