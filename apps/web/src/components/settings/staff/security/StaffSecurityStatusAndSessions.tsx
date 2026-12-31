import type { StaffProfileExtended } from "@dental/shared";
import { AlertCircle, LogOut, MonitorSmartphone, RefreshCw, UserCheck, UserX } from "lucide-react";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HttpResponseError } from "../../../../lib/apiResponseHandler";
import { hasAuthenticatedSession } from "../../../../lib/denteRequestHeaders";
import {
	fetchStaffSessionsTelemetryApi,
	revokeSingleAuthSessionApi,
	type StaffTelemetrySessionDto,
} from "../../../../services/authApi";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	fetchStaffOffboardingSummaryApi,
	readSettingsErrorMessage,
	reassignStaffResponsibilitiesApi,
	settingsMutateVoid,
	settingsRequestRawResult,
	type StaffOffboardingSummaryDto,
} from "../../../../services/settingsApi";
import { showToast } from "../../../GlobalToast";
import { DenteBadge, DenteButton } from "../../../ui";
import { parseStaffMutationPayload } from "../../settingsInviteRoles";
import {
	formatReadableDeviceLabel,
	formatSessionLocationIp,
	formatSessionTimestampInClinicTz,
} from "../../profile/ProfileSessionsSection";
import {
	buildEmptyOffboardingSummary,
	buildOffboardingToastMessage,
	buildReassignOutcomeMessage,
	extractOffboardingSummary,
} from "./staffOffboardingHelpers";
import {
	StaffOffboardingSummaryBanner,
	type StaffReassignCandidate,
} from "./StaffOffboardingSummaryBanner";

const REASSIGN_DOCTOR_ROLES = new Set(["doctor", "head_doctor", "owner"]);

interface Props {
	staffMember: StaffProfileExtended;
	staffList?: readonly StaffProfileExtended[] | undefined;
	onSaved?: (() => void) | undefined;
	clinicTimezone?: string | null | undefined;
	initialSessions?: readonly StaffTelemetrySessionDto[] | undefined;
	initialFutureAppointmentsCount?: number | undefined;
	initialOffboardingSummary?: StaffOffboardingSummaryDto | null | undefined;
	skipInitialFetch?: boolean | undefined;
}

export const StaffSecurityStatusAndSessions: React.FC<Props> = ({
	staffMember,
	staffList,
	onSaved,
	clinicTimezone,
	initialSessions,
	initialFutureAppointmentsCount = 0,
	initialOffboardingSummary = null,
	skipInitialFetch = false,
}) => {
	const [isActive, setIsActive] = useState<boolean>(staffMember.active !== false);
	const [isToggling, setIsToggling] = useState(false);
	const [isLoggingOut, setIsLoggingOut] = useState(false);
	const [offboardingSummary, setOffboardingSummary] =
		useState<StaffOffboardingSummaryDto | null>(() => {
			if (initialOffboardingSummary) return initialOffboardingSummary;
			if (initialFutureAppointmentsCount > 0) {
				return buildEmptyOffboardingSummary(initialFutureAppointmentsCount);
			}
			return null;
		});
	const [offboardingLoading, setOffboardingLoading] = useState(false);
	const [offboardingError, setOffboardingError] = useState<string | null>(null);
	const [isReassigning, setIsReassigning] = useState(false);
	const [conflictingAppointmentsCount, setConflictingAppointmentsCount] = useState(0);
	const offboardingAbortRef = useRef<AbortController | null>(null);
	const skipNextInactiveFetchRef = useRef(false);
	const [sessions, setSessions] = useState<StaffTelemetrySessionDto[]>(
		() => (initialSessions ? [...initialSessions] : []),
	);
	const [sessionsLoading, setSessionsLoading] = useState(false);
	const [sessionsError, setSessionsError] = useState<string | null>(null);
	const [sessionsForbidden, setSessionsForbidden] = useState(false);
	const [revokingSessionId, setRevokingSessionId] = useState<string | null>(null);

	const reassignCandidates = useMemo<StaffReassignCandidate[]>(() => {
		if (!staffList || staffList.length === 0) return [];
		return staffList
			.filter(
				(member) =>
					member.id !== staffMember.id &&
					member.active !== false &&
					REASSIGN_DOCTOR_ROLES.has(member.role),
			)
			.map((member) => ({
				id: member.id,
				fullName: member.fullName,
				role: member.role,
			}));
	}, [staffList, staffMember.id]);

	const loadOffboardingSummary = useCallback(async () => {
		offboardingAbortRef.current?.abort();
		const controller = new AbortController();
		offboardingAbortRef.current = controller;
		setOffboardingLoading(true);
		setOffboardingError(null);
		try {
			const loaded = await fetchStaffOffboardingSummaryApi(staffMember.id, {
				signal: controller.signal,
			});
			if (controller.signal.aborted) return;
			setOffboardingSummary((prev) => ({
				...loaded,
				sessionsRevokedCount:
					loaded.sessionsRevokedCount > 0
						? loaded.sessionsRevokedCount
						: (prev?.sessionsRevokedCount ?? 0),
				telegramUnlinkedCount:
					loaded.telegramUnlinkedCount > 0
						? loaded.telegramUnlinkedCount
						: (prev?.telegramUnlinkedCount ?? 0),
			}));
		} catch (err: unknown) {
			if (controller.signal.aborted) return;
			if (err instanceof DOMException && err.name === "AbortError") return;
			clientLogger.warn(
				"[StaffSecurityStatusAndSessions] Failed to load offboarding summary",
				err,
			);
			const baseMsg = readSettingsErrorMessage(
				err,
				"Не удалось загрузить незакрытые дела сотрудника",
			);
			setOffboardingError(
				`${baseMsg}. Статус сотрудника не изменился — попробуйте повторить.`,
			);
		} finally {
			if (offboardingAbortRef.current === controller) {
				setOffboardingLoading(false);
			}
		}
	}, [staffMember.id]);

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

	useEffect(() => {
		if (isActive || skipInitialFetch || !hasAuthenticatedSession()) return;
		if (skipNextInactiveFetchRef.current) {
			skipNextInactiveFetchRef.current = false;
			return;
		}
		void loadOffboardingSummary();
		return () => {
			offboardingAbortRef.current?.abort();
		};
	}, [isActive, skipInitialFetch, loadOffboardingSummary]);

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
				const parsedSummary = extractOffboardingSummary(res.text);
				setOffboardingError(null);
				setConflictingAppointmentsCount(0);
				if (parsedSummary) {
					skipNextInactiveFetchRef.current = true;
					setOffboardingSummary(parsedSummary);
				} else {
					setOffboardingSummary(null);
				}
				setSessions([]);
				const toastPayload = buildOffboardingToastMessage(
					parsedSummary,
					staffMember.fullName,
				);
				showToast(toastPayload.message, toastPayload.tone);
			} else {
				offboardingAbortRef.current?.abort();
				setOffboardingSummary(null);
				setOffboardingError(null);
				setConflictingAppointmentsCount(0);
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

	const handleReassignResponsibilities = async (targetDoctorId: string) => {
		const trimmedTargetId = targetDoctorId.trim();
		if (!trimmedTargetId) {
			showToast("Выберите врача-преемника для передачи дел", "warning");
			return;
		}
		setIsReassigning(true);
		try {
			const result = await reassignStaffResponsibilitiesApi(staffMember.id, {
				targetDoctorId: trimmedTargetId,
			});
			setOffboardingSummary((prev) => ({
				...result.offboardingSummary,
				sessionsRevokedCount:
					result.offboardingSummary.sessionsRevokedCount > 0
						? result.offboardingSummary.sessionsRevokedCount
						: (prev?.sessionsRevokedCount ?? 0),
				telegramUnlinkedCount:
					result.offboardingSummary.telegramUnlinkedCount > 0
						? result.offboardingSummary.telegramUnlinkedCount
						: (prev?.telegramUnlinkedCount ?? 0),
			}));
			setConflictingAppointmentsCount(result.conflictingAppointmentsCount);
			setOffboardingError(null);
			const outcome = buildReassignOutcomeMessage(result);
			showToast(outcome.message, outcome.tone);
			onSaved?.();
		} catch (err: unknown) {
			clientLogger.warn(
				"[StaffSecurityStatusAndSessions] Failed to reassign staff responsibilities",
				err,
			);
			const baseMsg = readSettingsErrorMessage(
				err,
				"Не удалось передать дела сотрудника",
			);
			showToast(
				`${baseMsg}. Приёмы, планы и наряды остались за прежним сотрудником.`,
				"error",
			);
		} finally {
			setIsReassigning(false);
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
			<div className="flex items-start justify-between flex-wrap gap-3">
				<div className="min-w-0 flex-1 pr-2">
					<h5 className="m-0 text-sm font-semibold text-[var(--ink)]">Статус в клинике</h5>
					<p className="text-xs text-[var(--muted)] m-0">
						{isActive ? "Сотрудник ведёт приём и отображается в расписании" : "Вход в систему закрыт"}
					</p>
				</div>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleToggleActive}
					disabled={isToggling}
					className={`min-h-[44px] md:min-h-[36px] shrink-0 ${
						isActive
							? "!border-[var(--ok-border)] !bg-[var(--ok-bg)] !text-[var(--ok-fg)] hover:!bg-[var(--ok-bg)] hover:opacity-90"
							: "!border-[var(--bad-line)] !bg-[var(--bad-bg)] !text-[var(--bad-fg)] hover:!bg-[var(--bad-bg)] hover:opacity-90"
					}`}
					leftIcon={isActive ? <UserCheck size={14} className="text-current shrink-0" /> : <UserX size={14} className="text-current shrink-0" />}
				>
					<span>{isActive ? "Активен" : "Заблокирован"}</span>
				</DenteButton>
			</div>

			{!isActive ? (
				<StaffOffboardingSummaryBanner
					summary={offboardingSummary}
					loading={offboardingLoading}
					error={offboardingError}
					onRetry={() => void loadOffboardingSummary()}
					reassignCandidates={reassignCandidates}
					isReassigning={isReassigning}
					conflictingAppointmentsCount={conflictingAppointmentsCount}
					onReassign={(targetDoctorId) => void handleReassignResponsibilities(targetDoctorId)}
				/>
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
								className="min-h-[44px] md:min-h-[36px]"
								leftIcon={<RefreshCw size={13} className="text-current shrink-0" />}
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
								className="min-h-[44px] md:min-h-[36px] max-md:flex-1"
								leftIcon={<LogOut size={13} className="text-current shrink-0" />}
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
						className="rounded-lg border border-[var(--bad-line)] bg-[var(--bad-bg)] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--bad-fg)]"
					>
						<span className="inline-flex items-center gap-1.5 min-w-0">
							<AlertCircle size={14} className="text-current shrink-0" aria-hidden="true" />
							<span className="break-words">{sessionsError}</span>
						</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void loadStaffSessions()}
							className="min-h-[44px] md:min-h-[36px]"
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
											className="shrink-0 mt-0.5 sm:mt-0 text-[var(--primary-text)]"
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
											className="min-h-[44px] md:min-h-[32px] w-full sm:w-auto shrink-0"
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
