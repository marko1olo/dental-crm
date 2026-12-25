import type { StaffProfileExtended } from "@dental/shared";
import { AlertCircle, CalendarClock, LogOut, MonitorSmartphone, RefreshCw, UserCheck, UserX } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { HttpResponseError, unwrapApiEnvelope } from "../../../../lib/apiResponseHandler";
import { hasAuthenticatedSession } from "../../../../lib/denteRequestHeaders";
import { navigateClinicHash } from "../../../../router/hashRouteBus";
import {
	fetchStaffSessionsTelemetryApi,
	revokeSingleAuthSessionApi,
	type StaffTelemetrySessionDto,
} from "../../../../services/authApi";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	readSettingsErrorMessage,
	settingsMutateVoid,
	settingsRequestRawResult,
} from "../../../../services/settingsApi";
import { showToast } from "../../../GlobalToast";
import { DenteBadge, DenteButton } from "../../../ui";
import { parseStaffMutationPayload } from "../../settingsInviteRoles";
import {
	formatReadableDeviceLabel,
	formatSessionLocationIp,
	formatSessionTimestampInClinicTz,
} from "../../profile/ProfileSessionsSection";

export function extractFutureAppointmentsCount(rawText: string): number {
	if (!rawText.trim()) return 0;
	try {
		const parsed: unknown = JSON.parse(rawText);
		const unwrapped = unwrapApiEnvelope(parsed);
		const candidate =
			typeof unwrapped === "object" && unwrapped !== null
				? unwrapped
				: typeof parsed === "object" && parsed !== null
					? parsed
					: null;
		if (!candidate) return 0;
		const topCount = Reflect.get(candidate, "futureAppointmentsCount");
		if (typeof topCount === "number" && Number.isFinite(topCount) && topCount > 0) {
			return Math.trunc(topCount);
		}
		const summary = Reflect.get(candidate, "offboardingSummary");
		if (typeof summary === "object" && summary !== null) {
			const nestedCount = Reflect.get(summary, "futureAppointmentsCount");
			if (typeof nestedCount === "number" && Number.isFinite(nestedCount) && nestedCount > 0) {
				return Math.trunc(nestedCount);
			}
		}
		return 0;
	} catch (err: unknown) {
		clientLogger.debug("[StaffSecurityStatusAndSessions] Could not parse offboarding summary", {
			error: err instanceof Error ? err.message : String(err),
		});
		return 0;
	}
}

interface Props {
	staffMember: StaffProfileExtended;
	onSaved?: (() => void) | undefined;
	clinicTimezone?: string | null | undefined;
	initialSessions?: readonly StaffTelemetrySessionDto[] | undefined;
	initialFutureAppointmentsCount?: number | undefined;
	skipInitialFetch?: boolean | undefined;
}

export const StaffSecurityStatusAndSessions: React.FC<Props> = ({
	staffMember,
	onSaved,
	clinicTimezone,
	initialSessions,
	initialFutureAppointmentsCount = 0,
	skipInitialFetch = false,
}) => {
	const [isActive, setIsActive] = useState<boolean>(staffMember.active !== false);
	const [isToggling, setIsToggling] = useState(false);
	const [isLoggingOut, setIsLoggingOut] = useState(false);
	const [futureAppointmentsWarning, setFutureAppointmentsWarning] = useState<number>(
		initialFutureAppointmentsCount,
	);
	const [sessions, setSessions] = useState<StaffTelemetrySessionDto[]>(
		() => (initialSessions ? [...initialSessions] : []),
	);
	const [sessionsLoading, setSessionsLoading] = useState(false);
	const [sessionsError, setSessionsError] = useState<string | null>(null);
	const [sessionsForbidden, setSessionsForbidden] = useState(false);
	const [revokingSessionId, setRevokingSessionId] = useState<string | null>(null);

	const loadStaffSessions = useCallback(async () => {
		setSessionsLoading(true);
		setSessionsError(null);
		setSessionsForbidden(false);
		try {
			const res = await fetchStaffSessionsTelemetryApi(staffMember.id);
			setSessions(res.sessions);
		} catch (err: unknown) {
			clientLogger.warn("[StaffSecurityStatusAndSessions] Failed to load staff sessions", err);
			if (err instanceof HttpResponseError && err.status === 403) {
				setSessionsForbidden(true);
				return;
			}
			const msg =
				err instanceof HttpResponseError && err.message.trim()
					? err.message
					: "Не удалось загрузить активные устройства сотрудника";
			setSessionsError(msg);
		} finally {
			setSessionsLoading(false);
		}
	}, [staffMember.id]);

	useEffect(() => {
		setIsActive(staffMember.active !== false);
	}, [staffMember.id, staffMember.active]);

	useEffect(() => {
		if (skipInitialFetch || !hasAuthenticatedSession()) return;
		void loadStaffSessions();
	}, [skipInitialFetch, loadStaffSessions]);

	const handleToggleActive = async () => {
		const nextState = !isActive;
		setIsToggling(true);
		try {
			const res = await settingsRequestRawResult(
				"PUT",
				`/api/staff/${encodeURIComponent(staffMember.id)}/profile`,
				{ active: nextState },
			);
			const outcome = parseStaffMutationPayload(res.status, res.text);
			if (!outcome.ok) {
				showToast(
					outcome.message ?? "Не удалось изменить статус сотрудника",
					"error",
				);
				return;
			}
			setIsActive(nextState);
			if (!nextState) {
				const futureCount = extractFutureAppointmentsCount(res.text);
				setFutureAppointmentsWarning(futureCount);
				setSessions([]);
				showToast(
					futureCount > 0
						? `Сотрудник отключён. Осталось будущих записей: ${futureCount}.`
						: "Сотрудник деактивирован: активные сессии завершены, уведомления в Telegram отключены",
					futureCount > 0 ? "warning" : "success",
				);
			} else {
				setFutureAppointmentsWarning(0);
				showToast("Сотрудник снова активен в клинике", "success");
			}
			onSaved?.();
		} catch (err: unknown) {
			clientLogger.warn("[StaffSecurityStatusAndSessions] Failed to toggle status", err);
			showToast(
				readSettingsErrorMessage(err, "Не удалось изменить статус сотрудника"),
				"error",
			);
		} finally {
			setIsToggling(false);
		}
	};

	const handleRevokeOneSession = async (session: StaffTelemetrySessionDto) => {
		setRevokingSessionId(session.sessionId);
		try {
			await revokeSingleAuthSessionApi(session.sessionId);
			setSessions((prev) => prev.filter((item) => item.sessionId !== session.sessionId));
			showToast("Сессия на выбранном устройстве завершена", "success");
			onSaved?.();
		} catch (err: unknown) {
			clientLogger.warn("[StaffSecurityStatusAndSessions] Failed to revoke single session", err);
			showToast(
				readSettingsErrorMessage(err, "Не удалось завершить выбранную сессию"),
				"error",
			);
		} finally {
			setRevokingSessionId(null);
		}
	};

	const handleTerminateSessions = async () => {
		setIsLoggingOut(true);
		try {
			await settingsMutateVoid(
				"POST",
				`/api/staff/${encodeURIComponent(staffMember.id)}/terminate-session`,
				undefined,
				undefined,
				"Не удалось завершить сессию сотрудника",
			);
			setSessions([]);
			showToast("Все активные сессии сотрудника завершены", "success");
			onSaved?.();
		} catch (err: unknown) {
			clientLogger.warn("[StaffSecurityStatusAndSessions] Failed to terminate session", err);
			showToast(
				readSettingsErrorMessage(err, "Не удалось завершить сессию сотрудника"),
				"error",
			);
		} finally {
			setIsLoggingOut(false);
		}
	};

	return (
		<div
			className="p-4 border border-[var(--line)] rounded-xl bg-[var(--paper)] space-y-4"
			data-testid="staff-security-status-and-sessions"
		>
			<div className="flex items-center justify-between flex-wrap gap-2">
				<div>
					<h5 className="m-0 text-sm font-semibold text-[var(--ink)]">Статус в клинике</h5>
					<p className="text-xs text-[var(--muted)] m-0">
						{isActive ? "Сотрудник ведёт приём и отображается в расписании" : "Доступ заблокирован"}
					</p>
				</div>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleToggleActive}
					disabled={isToggling}
					className={`min-h-[44px] sm:min-h-[36px] ${
						isActive
							? "border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
							: "border-rose-500/20 bg-rose-500/10 text-rose-600 dark:text-rose-400"
					}`}
					leftIcon={isActive ? <UserCheck size={14} /> : <UserX size={14} />}
				>
					<span>{isActive ? "Активен" : "Заблокирован"}</span>
				</DenteButton>
			</div>

			{!isActive && futureAppointmentsWarning > 0 ? (
				<div
					role="status"
					className="rounded-lg border border-[var(--line)] bg-[var(--warn-bg,var(--paper-soft))] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-xs text-[var(--ink)]"
					data-testid="staff-offboarding-future-appointments-banner"
				>
					<span className="inline-flex items-center gap-2 min-w-0">
						<CalendarClock className="w-4 h-4 shrink-0 text-[var(--warn-fg,var(--primary))]" aria-hidden="true" />
						<span className="break-words">
							У сотрудника осталось будущих записей в расписании:{" "}
							<strong className="font-semibold tabular-nums">
								{futureAppointmentsWarning}
							</strong>
							. Перенесите их к другому врачу.
						</span>
					</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => navigateClinicHash("#schedule")}
						className="min-h-[44px] sm:min-h-[32px] shrink-0"
						data-testid="btn-offboarding-open-schedule"
					>
						Открыть расписание
					</DenteButton>
				</div>
			) : null}

			<div className="pt-3 border-t border-[var(--line-subtle)] space-y-3">
				<div className="flex items-center justify-between flex-wrap gap-2">
					<div>
						<h5 className="m-0 text-xs font-semibold text-[var(--ink)]">Активные входы и устройства</h5>
						<p className="text-[11px] text-[var(--muted)] m-0">
							Точечный отзыв устройства или выход со всех устройств сразу
						</p>
					</div>
					{!sessionsForbidden ? (
						<div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={sessionsLoading}
								onClick={() => void loadStaffSessions()}
								className="min-h-[44px] sm:min-h-[36px]"
								leftIcon={<RefreshCw size={13} />}
							>
								Обновить
							</DenteButton>
							<DenteButton
								type="button"
								variant="destructive"
								size="sm"
								multiline={true}
								onClick={handleTerminateSessions}
								disabled={isLoggingOut}
								className="min-h-[44px] sm:min-h-[36px] max-sm:flex-1"
								leftIcon={<LogOut size={13} />}
								data-testid="btn-staff-terminate-all-sessions"
							>
								<span>Завершить все сессии</span>
							</DenteButton>
						</div>
					) : null}
				</div>

				{sessionsForbidden ? (
					<div className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]/50 px-3 py-2 text-xs text-[var(--muted)]">
						Управление активными сессиями этого сотрудника доступно руководителю клиники.
					</div>
				) : null}

				{sessionsError ? (
					<div
						role="alert"
						className="rounded-lg border border-[var(--bad-fg)]/25 bg-[var(--bad-bg)] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--bad-fg)]"
					>
						<span className="inline-flex items-center gap-1.5 min-w-0">
							<AlertCircle size={14} className="shrink-0" aria-hidden="true" />
							<span className="break-words">{sessionsError}</span>
						</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void loadStaffSessions()}
							className="min-h-[44px] sm:min-h-[36px]"
						>
							Повторить
						</DenteButton>
					</div>
				) : null}

				{sessions.length > 0 ? (
					<div className="space-y-2" data-testid="staff-security-sessions-list">
						{sessions.map((session) => {
							const deviceName = formatReadableDeviceLabel(
								session.deviceLabel,
								session.userAgent,
							);
							const lastActivity = formatSessionTimestampInClinicTz(
								session.lastActivityAt || session.connectedAt,
								clinicTimezone,
							);
							const location = formatSessionLocationIp(session.ipAddress);
							const isRowBusy = revokingSessionId === session.sessionId;
							return (
								<div
									key={session.sessionId}
									className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]/60 px-3 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5"
									data-testid={`staff-session-row-${session.sessionId}`}
								>
									<div className="flex items-start sm:items-center gap-2 min-w-0 flex-1">
										<MonitorSmartphone
											size={15}
											className="shrink-0 mt-0.5 sm:mt-0 text-[var(--primary)]"
											aria-hidden="true"
										/>
										<div className="min-w-0 flex-1">
											<div className="flex flex-wrap items-center gap-1.5">
												<span className="text-xs font-medium text-[var(--ink)] break-words">
													{deviceName}
												</span>
												{session.isCurrent ? (
													<DenteBadge tone="success" dot>
														Это устройство
													</DenteBadge>
												) : null}
											</div>
											<div className="text-[11px] text-[var(--muted)] break-words">
												Активность: {lastActivity}
												{location ? ` · ${location}` : ""}
											</div>
										</div>
									</div>

									{!session.isCurrent ? (
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											loading={isRowBusy}
											disabled={isRowBusy || isLoggingOut}
											onClick={() => void handleRevokeOneSession(session)}
											className="min-h-[44px] sm:min-h-[32px] w-full sm:w-auto shrink-0"
											data-testid={`btn-revoke-staff-session-${session.sessionId}`}
										>
											Завершить
										</DenteButton>
									) : null}
								</div>
							);
						})}
					</div>
				) : !sessionsLoading && !sessionsError && !sessionsForbidden ? (
					<div
						className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]/50 px-3 py-2 text-xs text-[var(--muted)]"
						data-testid="staff-security-sessions-empty"
					>
						Активных входов у сотрудника сейчас нет.
					</div>
				) : null}
			</div>
		</div>
	);
};
