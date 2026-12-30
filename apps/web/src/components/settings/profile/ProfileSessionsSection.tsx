import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { AlertCircle, LogOut, MonitorSmartphone, RefreshCw, Shield, ShieldOff } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { HttpResponseError } from "../../../lib/apiResponseHandler";
import { hasAuthenticatedSession } from "../../../lib/denteRequestHeaders";
import {
	fetchMyAuthSessionsApi,
	revokeAllAuthSessionsApi,
	revokeSingleAuthSessionApi,
	type AuthSessionEntryDto,
} from "../../../services/authApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import { DenteBadge, DenteButton } from "../../ui";

const UUID_LIKE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function formatReadableDeviceLabel(
	deviceLabel?: string | null,
	userAgent?: string | null,
): string {
	const cleanedLabel = typeof deviceLabel === "string" ? deviceLabel.trim() : "";
	if (cleanedLabel && !UUID_LIKE_RE.test(cleanedLabel)) {
		return cleanedLabel;
	}

	const ua = typeof userAgent === "string" ? userAgent : "";
	if (!ua.trim()) {
		return "Рабочее место клиники";
	}

	let platform = "ПК";
	if (/iPhone/i.test(ua)) platform = "iPhone";
	else if (/iPad/i.test(ua)) platform = "iPad";
	else if (/Android/i.test(ua)) platform = "Android";
	else if (/Windows/i.test(ua)) platform = "Windows";
	else if (/Macintosh|Mac OS/i.test(ua)) platform = "Mac";
	else if (/Linux/i.test(ua)) platform = "Linux";

	let client = "Браузер";
	if (/Electron/i.test(ua)) client = "Приложение DENTE";
	else if (/YaBrowser/i.test(ua)) client = "Яндекс Браузер";
	else if (/Edg\//i.test(ua)) client = "Edge";
	else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) client = "Chrome";
	else if (/Firefox\//i.test(ua)) client = "Firefox";
	else if (/Safari\//i.test(ua)) client = "Safari";

	return `${client} · ${platform}`;
}

export function formatSessionTimestampInClinicTz(
	iso?: string | null,
	clinicTimezone?: string | null,
): string {
	if (!iso || typeof iso !== "string") return "—";
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return "—";
	const tz = resolveClinicTimeZone(clinicTimezone);
	return formatInClinicTz(parsed, tz, "DD.MM.YYYY HH:mm");
}

export function formatSessionLocationIp(ipAddress?: string | null): string | null {
	if (!ipAddress || !ipAddress.trim()) return null;
	const trimmed = ipAddress.trim();
	if (trimmed === "127.0.0.1" || trimmed === "::1" || trimmed === "::ffff:127.0.0.1") {
		return "Локальный вход";
	}
	return trimmed;
}

function resolveSessionError(err: unknown, fallback: string): string {
	if (err instanceof HttpResponseError && err.message.trim()) return err.message;
	if (err instanceof Error && err.message.trim()) return err.message;
	return fallback;
}

export interface ProfileSessionsSectionProps {
	readonly clinicTimezone?: string | null | undefined;
	readonly initialSessions?: readonly AuthSessionEntryDto[] | undefined;
	readonly skipInitialFetch?: boolean | undefined;
}

export const ProfileSessionsSection: React.FC<ProfileSessionsSectionProps> = ({
	clinicTimezone,
	initialSessions,
	skipInitialFetch = false,
}) => {
	const [sessions, setSessions] = useState<AuthSessionEntryDto[]>(
		() => (initialSessions ? [...initialSessions] : []),
	);
	const [loading, setLoading] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [revokingId, setRevokingId] = useState<string | null>(null);
	const [revokingAll, setRevokingAll] = useState(false);

	const loadSessions = useCallback(async () => {
		setLoading(true);
		setLoadError(null);
		try {
			const list = await fetchMyAuthSessionsApi();
			setSessions(list);
		} catch (err: unknown) {
			clientLogger.warn("[ProfileSessionsSection] Failed to load sessions", err);
			setLoadError(resolveSessionError(err, "Не удалось загрузить активные устройства"));
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		if (skipInitialFetch || !hasAuthenticatedSession()) return;
		void loadSessions();
	}, [skipInitialFetch, loadSessions]);

	const handleRevokeOne = async (session: AuthSessionEntryDto) => {
		const targetKey = session.sessionKey || session.id;
		setRevokingId(targetKey);
		try {
			await revokeSingleAuthSessionApi(targetKey);
			setSessions((prev) =>
				prev.filter((item) => item.sessionKey !== session.sessionKey && item.id !== session.id),
			);
			showToast("Сессия на выбранном устройстве завершена", "success");
		} catch (err: unknown) {
			clientLogger.warn("[ProfileSessionsSection] Failed to revoke single session", err);
			showToast(resolveSessionError(err, "Не удалось завершить сессию"), "error");
		} finally {
			setRevokingId(null);
		}
	};

	const handleRevokeOtherDevices = async () => {
		setRevokingAll(true);
		try {
			const res = await revokeAllAuthSessionsApi({ includeCurrent: false });
			showToast(
				res.revokedCount > 0
					? `Вышли на других устройствах: ${res.revokedCount}`
					: "Других активных устройств не найдено",
				"success",
			);
			if (!skipInitialFetch) {
				await loadSessions();
			} else {
				setSessions((prev) => prev.filter((item) => item.isCurrent));
			}
		} catch (err: unknown) {
			clientLogger.warn("[ProfileSessionsSection] Failed to revoke other sessions", err);
			showToast(resolveSessionError(err, "Не удалось выйти на остальных устройствах"), "error");
		} finally {
			setRevokingAll(false);
		}
	};

	const activeSessions = sessions.filter((s) => !s.revokedAt);
	const hasOtherActiveSessions = activeSessions.some((s) => !s.isCurrent);

	return (
		<section
			className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-5 shadow-xs space-y-4"
			data-testid="profile-sessions-section"
		>
			<div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--line)]">
				<div className="flex items-center gap-3 min-w-0">
					<div className="w-8 h-8 shrink-0 rounded-xl bg-[var(--primary-soft)] flex items-center justify-center text-[var(--primary-text)]">
						<MonitorSmartphone size={18} aria-hidden="true" />
					</div>
					<div className="min-w-0">
						<h3 className="text-sm font-bold text-[var(--ink)] m-0">
							Активные устройства и сессии
						</h3>
						<p className="text-xs text-[var(--muted)] m-0">
							Контроль компьютеров и телефонов, с которых открыт ваш профиль
						</p>
					</div>
				</div>
				<div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 w-full sm:w-auto">
					{hasOtherActiveSessions ? (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							multiline={true}
							loading={revokingAll}
							disabled={revokingAll}
							onClick={() => void handleRevokeOtherDevices()}
							leftIcon={<ShieldOff className="w-4 h-4 shrink-0" aria-hidden="true" />}
							className="max-md:min-h-[44px] w-full sm:w-auto"
							data-testid="btn-profile-revoke-other-devices"
						>
							Выйти на других устройствах
						</DenteButton>
					) : null}
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={loading}
						onClick={() => void loadSessions()}
						leftIcon={<RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />}
						className="max-md:min-h-[44px] w-full sm:w-auto"
						data-testid="profile-sessions-refresh-btn"
					>
						Обновить
					</DenteButton>
				</div>
			</div>

			{loadError ? (
				<div
					role="alert"
					className="rounded-xl border border-[var(--bad-fg)]/25 bg-[var(--bad-bg)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--bad-fg)]"
					data-testid="profile-sessions-section-error"
				>
					<span className="inline-flex items-center gap-2 min-w-0">
						<AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
						<span className="break-words">{loadError}</span>
					</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void loadSessions()}
						className="max-md:min-h-[44px] max-md:h-11"
					>
						Повторить
					</DenteButton>
				</div>
			) : null}

			{activeSessions.length > 0 ? (
				<div className="space-y-2.5" data-testid="profile-sessions-section-list">
					{activeSessions.map((session) => {
						const rowKey = session.sessionKey || session.id;
						const deviceName = formatReadableDeviceLabel(
							session.deviceLabel,
							session.userAgent,
						);
						const activityTime = formatSessionTimestampInClinicTz(
							session.lastSeenAt || session.createdAt,
							clinicTimezone,
						);
						const locationLabel = formatSessionLocationIp(session.ipAddress);
						const isBusy = revokingId === rowKey;
						return (
							<div
								key={session.id}
								className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/60 px-3 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3"
								data-testid={`profile-session-row-${rowKey}`}
							>
								<div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
									<div className="w-8 h-8 rounded-lg bg-[var(--paper)] border border-[var(--line)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
										<MonitorSmartphone className="w-4 h-4 shrink-0" aria-hidden="true" />
									</div>
									<div className="min-w-0 flex-1">
										<div className="flex flex-wrap items-center gap-2">
											<span className="text-sm font-medium text-[var(--ink)] break-words">
												{deviceName}
											</span>
											{session.isCurrent ? (
												<DenteBadge tone="success" dot>
													Это устройство
												</DenteBadge>
											) : null}
										</div>
										<div className="text-xs text-[var(--muted)] break-words">
											Активность: {activityTime}
											{locationLabel ? ` · ${locationLabel}` : ""}
										</div>
									</div>
								</div>

								{!session.isCurrent ? (
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										loading={isBusy}
										disabled={isBusy || revokingAll}
										onClick={() => void handleRevokeOne(session)}
										leftIcon={<LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />}
										className="max-md:min-h-[44px] max-md:h-11 w-full sm:w-auto shrink-0"
										data-testid={`btn-revoke-session-${rowKey}`}
									>
										Завершить
									</DenteButton>
								) : null}
							</div>
						);
					})}
				</div>
			) : !loading && !loadError ? (
				<div
					className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 px-3.5 py-3 flex items-center gap-2.5 text-xs text-[var(--muted)]"
					data-testid="profile-sessions-section-empty"
				>
					<Shield className="w-4 h-4 shrink-0 text-[var(--primary-text)]" aria-hidden="true" />
					<span>Других активных устройств сейчас нет. Новые входы появятся в этом списке.</span>
				</div>
			) : null}

			{hasOtherActiveSessions ? (
				<p className="m-0 pt-0.5 text-xs text-[var(--muted)]">
					Если забыли выйти на чужом компьютере, завершите лишние сессии кнопкой выше.
				</p>
			) : null}
		</section>
	);
};
