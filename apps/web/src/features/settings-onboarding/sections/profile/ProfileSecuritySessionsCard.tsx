import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
	AlertCircle,
	KeyRound,
	Lock,
	LogOut,
	MonitorSmartphone,
	RefreshCw,
	Shield,
	ShieldOff,
	Users,
} from "lucide-react";
import { showToast } from "../../../../components/GlobalToast";
import { navigateClinicHash } from "../../../../router/hashRouteBus";
import { staffRoleTitle } from "../../../../components/settings/settingsInviteRoles";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInput,
	DenteSelect,
} from "../../../../components/ui/index.js";
import { HttpResponseError } from "../../../../lib/apiResponseHandler.js";
import { hasAuthenticatedSession } from "../../../../lib/denteRequestHeaders.js";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_PRIVACY_SHIELD_LOCKED_KEY,
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageRemoveItem,
} from "../../../../lib/safeLocalStorage.js";
import {
	fetchAuthStatusApi,
	fetchMyAuthSessionsApi,
	fetchStaffDirectoryApi,
	fetchStaffSessionsTelemetryApi,
	logoutAuthSessionApi,
	revokeAllAuthSessionsApi,
	setClinicPasswordApi,
	setStaffPinByAdminApi,
	type AuthSessionEntryDto,
	type AuthStatusResult,
	type StaffSessionsTelemetryResult,
} from "../../../../services/authApi.js";
import { clientLogger } from "../../../../services/logging/clientLogger";
import type { SettingsVisibilityContext } from "../../shell/types.js";
import {
	canInspectTeamSecurity,
	canManageClinicSecurity,
	extractStaffSecurityOptions,
	formatSessionActivityTime,
	formatSessionDeviceLabel,
	resolveAuthStatusBadge,
	resolveEffectiveProfileRole,
	resolveOrganizationIdFromProps,
	type StaffSecurityOption,
} from "./profileSecurityHelpers.js";

export interface ProfileSecuritySessionsCardProps {
	readonly visibility?: SettingsVisibilityContext | undefined;
	readonly settingsProps?: Record<string, unknown> | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly onSessionLoggedOut?: (() => void) | undefined;
}

function resolveErrorText(err: unknown, fallback: string): string {
	if (err instanceof HttpResponseError) {
		return err.message;
	}
	if (err instanceof Error && err.message.trim().length > 0) {
		return err.message;
	}
	return fallback;
}

export const ProfileSecuritySessionsCard: React.FC<ProfileSecuritySessionsCardProps> = ({
	visibility,
	settingsProps,
	clinicTimezone,
	onSessionLoggedOut,
}) => {
	const effectiveRole = resolveEffectiveProfileRole(visibility, settingsProps);
	const canManageClinicPw = canManageClinicSecurity(effectiveRole);
	const canManageTeamSecurity = canInspectTeamSecurity(visibility, effectiveRole);
	const orgId = resolveOrganizationIdFromProps(settingsProps);

	const propsStaffOptions = useMemo(
		() => extractStaffSecurityOptions(settingsProps),
		[settingsProps],
	);

	const [directoryStaff, setDirectoryStaff] = useState<StaffSecurityOption[]>([]);
	const staffList = useMemo(
		() => (propsStaffOptions.length > 0 ? propsStaffOptions : directoryStaff),
		[propsStaffOptions, directoryStaff],
	);

	const [authStatus, setAuthStatus] = useState<AuthStatusResult | null>(null);
	const [mySessions, setMySessions] = useState<AuthSessionEntryDto[]>([]);
	const [isLoading, setIsLoading] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);

	const [isRevokingOthers, setIsRevokingOthers] = useState(false);
	const [isLoggingOut, setIsLoggingOut] = useState(false);
	const [showAllSessions, setShowAllSessions] = useState(false);

	const [clinicPassword, setClinicPassword] = useState("");
	const [clinicPasswordError, setClinicPasswordError] = useState<string | undefined>(undefined);
	const [isSavingClinicPw, setIsSavingClinicPw] = useState(false);

	const [selectedStaffId, setSelectedStaffId] = useState<string>("");
	const [staffTelemetry, setStaffTelemetry] = useState<StaffSessionsTelemetryResult | null>(null);
	const [staffTelemetryLoading, setStaffTelemetryLoading] = useState(false);
	const [staffTelemetryError, setStaffTelemetryError] = useState<string | null>(null);

	const [staffPin, setStaffPin] = useState("");
	const [staffPinError, setStaffPinError] = useState<string | undefined>(undefined);
	const [isSavingStaffPin, setIsSavingStaffPin] = useState(false);

	const loadSecurityState = useCallback(async () => {
		setIsLoading(true);
		setLoadError(null);
		try {
			const status = await fetchAuthStatusApi();
			setAuthStatus(status);

			if (status.staffUnlocked) {
				const sessions = await fetchMyAuthSessionsApi();
				setMySessions(sessions);
			} else {
				setMySessions([]);
			}

			if (canManageTeamSecurity && propsStaffOptions.length === 0 && (status.staffUnlocked || status.clinicUnlocked)) {
				try {
					const members = await fetchStaffDirectoryApi();
					setDirectoryStaff(
						members.map((m) => ({
							id: m.id,
							fullName: m.fullName,
							role: m.role,
						})),
					);
				} catch (dirErr: unknown) {
					clientLogger.warn("[profileSecurity] Не удалось загрузить список сотрудников", dirErr);
				}
			}
		} catch (err: unknown) {
			const msg = resolveErrorText(err, "Не удалось загрузить статус безопасности");
			clientLogger.warn("[profileSecurity] Ошибка загрузки сессий", err);
			setLoadError(msg);
		} finally {
			setIsLoading(false);
		}
	}, [canManageTeamSecurity, propsStaffOptions.length]);

	useEffect(() => {
		if (!hasAuthenticatedSession()) {
			return;
		}
		void loadSecurityState();
	}, [loadSecurityState]);

	useEffect(() => {
		if (!canManageTeamSecurity) return;
		if (!selectedStaffId && staffList.length > 0) {
			const first = staffList[0];
			if (first) setSelectedStaffId(first.id);
		}
	}, [canManageTeamSecurity, selectedStaffId, staffList]);

	const loadSelectedStaffSessions = useCallback(async (staffId: string) => {
		if (!staffId) {
			setStaffTelemetry(null);
			setStaffTelemetryError(null);
			return;
		}
		setStaffTelemetryLoading(true);
		setStaffTelemetryError(null);
		try {
			const result = await fetchStaffSessionsTelemetryApi(staffId);
			setStaffTelemetry(result);
		} catch (err: unknown) {
			const msg = resolveErrorText(err, "Не удалось загрузить сессии сотрудника");
			clientLogger.warn("[profileSecurity] Ошибка загрузки сессий сотрудника", err);
			setStaffTelemetryError(msg);
		} finally {
			setStaffTelemetryLoading(false);
		}
	}, []);

	useEffect(() => {
		if (!canManageTeamSecurity || !selectedStaffId || !authStatus?.staffUnlocked) {
			return;
		}
		void loadSelectedStaffSessions(selectedStaffId);
	}, [canManageTeamSecurity, selectedStaffId, authStatus?.staffUnlocked, loadSelectedStaffSessions]);

	const handleRevokeOtherSessions = async () => {
		setIsRevokingOthers(true);
		try {
			const result = await revokeAllAuthSessionsApi({ includeCurrent: false });
			showToast(
				result.revokedCount > 0
					? `Завершено других сессий: ${result.revokedCount}`
					: "Других активных сессий не найдено",
				"success",
			);
			await loadSecurityState();
		} catch (err: unknown) {
			const msg = resolveErrorText(err, "Не удалось завершить другие сессии");
			clientLogger.error("[profileSecurity] Ошибка отзыва сессий", err);
			showToast(msg, "error");
		} finally {
			setIsRevokingOthers(false);
		}
	};

	const handleLogoutCurrent = async () => {
		setIsLoggingOut(true);
		try {
			await logoutAuthSessionApi();
			safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
			safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
			safeLocalStorageRemoveItem(DENTE_PRIVACY_SHIELD_LOCKED_KEY);
			safeLocalStorageRemoveItem("dente_session_locked");
			resetInMemoryAuthTokens();
			showToast("Выход на этом устройстве выполнен", "success");
			if (onSessionLoggedOut) {
				onSessionLoggedOut();
			} else {
				navigateClinicHash("#/auth/login");
			}
		} catch (err: unknown) {
			const msg = resolveErrorText(err, "Не удалось выйти из сессии");
			clientLogger.error("[profileSecurity] Ошибка выхода из сессии", err);
			showToast(msg, "error");
		} finally {
			setIsLoggingOut(false);
		}
	};

	const handleUpdateClinicPassword = async (e: React.FormEvent) => {
		e.preventDefault();
		if (clinicPassword.length < 8) {
			setClinicPasswordError("Пароль клиники должен быть не короче 8 символов");
			return;
		}
		setClinicPasswordError(undefined);
		setIsSavingClinicPw(true);
		try {
			const result = await setClinicPasswordApi({
				newPassword: clinicPassword,
				...(orgId ? { organizationId: orgId } : {}),
			});
			showToast(result.message || "Пароль клиники обновлён", "success");
			setClinicPassword("");
		} catch (err: unknown) {
			const msg = resolveErrorText(err, "Не удалось обновить пароль клиники");
			clientLogger.error("[profileSecurity] Ошибка смены пароля клиники", err);
			setClinicPasswordError(msg);
			showToast(msg, "error");
		} finally {
			setIsSavingClinicPw(false);
		}
	};

	const handleSetStaffPin = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!selectedStaffId) {
			setStaffPinError("Выберите сотрудника");
			return;
		}
		if (!/^\d{4,12}$/.test(staffPin)) {
			setStaffPinError("PIN-код должен содержать от 4 до 12 цифр");
			return;
		}
		setStaffPinError(undefined);
		setIsSavingStaffPin(true);
		try {
			const result = await setStaffPinByAdminApi({
				userId: selectedStaffId,
				newPin: staffPin,
			});
			showToast(result.message || "PIN-код сотрудника обновлён", "success");
			setStaffPin("");
			await loadSelectedStaffSessions(selectedStaffId);
		} catch (err: unknown) {
			const msg = resolveErrorText(err, "Не удалось установить PIN-код сотрудника");
			clientLogger.error("[profileSecurity] Ошибка смены PIN сотрудника", err);
			setStaffPinError(msg);
			showToast(msg, "error");
		} finally {
			setIsSavingStaffPin(false);
		}
	};

	const statusBadge = resolveAuthStatusBadge(authStatus, loadError);
	const activeSessions = mySessions.filter((s) => !s.revokedAt);
	const sourceSessions = activeSessions.length > 0 ? activeSessions : mySessions;
	const visibleSessions = showAllSessions ? sourceSessions.slice(0, 10) : sourceSessions.slice(0, 2);
	const hiddenSessionsCount = Math.max(0, sourceSessions.length - 2);

	return (
		<DenteCard
			className="max-md:p-2.5"
			data-testid="profile-security-sessions-card"
		>
			<div className="space-y-3.5">
				<div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
					<div className="min-w-0">
						<h2 className="m-0 text-sm sm:text-base font-semibold leading-snug text-[var(--ink)]">
							Безопасность и активные сессии
						</h2>
						<p className="m-0 mt-0.5 text-xs leading-relaxed text-[var(--ink-muted)]">
							Контроль устройств входа и быстрый выход
						</p>
					</div>
					<div className="flex flex-wrap items-center gap-2 shrink-0">
						<DenteBadge tone={statusBadge.tone} dot>
							{statusBadge.label}
						</DenteBadge>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={isLoading}
							onClick={() => void loadSecurityState()}
							leftIcon={<RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />}
							className="max-md:min-h-[44px] max-md:h-11 max-md:px-3"
							data-testid="btn-refresh-auth-sessions"
						>
							Обновить
						</DenteButton>
					</div>
				</div>

				{/* Зона 1: Активные сессии текущего сотрудника */}
				<div className="space-y-2.5" data-testid="profile-sessions-zone">
					{authStatus?.activeUser ? (
						<div className="flex flex-wrap items-center justify-between gap-1.5 text-xs text-[var(--ink-muted)]">
							<span>
								Текущий вход:{" "}
								<span className="font-medium text-[var(--ink)]">
									{authStatus.activeUser.fullName}
								</span>
								{authStatus.activeUser.role ? ` (${staffRoleTitle(authStatus.activeUser.role)})` : ""}
							</span>
							{activeSessions.length > 0 ? (
								<span className="text-[var(--ink-muted)]">
									Активных входов: {activeSessions.length}
								</span>
							) : null}
						</div>
					) : null}

					{loadError ? (
						<div
							role="alert"
							className="rounded-xl border border-[var(--bad-fg)]/25 bg-[var(--bad-bg)] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--bad-fg)]"
							data-testid="profile-sessions-error"
						>
							<span className="inline-flex items-center gap-2 min-w-0">
								<AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
								<span className="break-words">{loadError}</span>
							</span>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => void loadSecurityState()}
								className="max-md:min-h-[44px] max-md:h-11 max-md:px-3"
							>
								Повторить
							</DenteButton>
						</div>
					) : null}

					{visibleSessions.length > 0 ? (
						<div className="space-y-2" data-testid="profile-sessions-list">
							{visibleSessions.map((session) => {
								const isRevoked = Boolean(session.revokedAt);
								const deviceName = formatSessionDeviceLabel(
									session.deviceLabel,
									session.userAgent,
								);
								const lastSeen = formatSessionActivityTime(
									session.lastSeenAt || session.createdAt,
									clinicTimezone,
								);
								const locationLabel =
									session.ipAddress === "127.0.0.1" ||
									session.ipAddress === "::1" ||
									session.ipAddress === "::ffff:127.0.0.1"
										? "Локальный вход"
										: session.ipAddress;
								return (
									<div
										key={session.id}
										className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/60 px-2.5 sm:px-3 py-2 flex items-center justify-between gap-2.5"
									>
										<div className="flex items-center gap-2.5 min-w-0">
											<div className="w-8 h-8 rounded-lg bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
												<MonitorSmartphone className="w-4 h-4 shrink-0" aria-hidden="true" />
											</div>
											<div className="min-w-0">
												<div className="text-sm font-medium text-[var(--ink)] break-words">
													{deviceName}
												</div>
												<div className="text-xs text-[var(--ink-muted)] break-words">
													{lastSeen}
													{locationLabel ? ` · ${locationLabel}` : ""}
												</div>
											</div>
										</div>
										<DenteBadge tone={isRevoked ? "neutral" : "success"} className="shrink-0">
											{isRevoked ? "Завершена" : "Активна"}
										</DenteBadge>
									</div>
								);
							})}
							{hiddenSessionsCount > 0 ? (
								<div>
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										onClick={() => setShowAllSessions((v) => !v)}
										className="max-md:min-h-[44px] max-md:h-11 max-md:px-3 max-md:w-full"
										data-testid="btn-toggle-all-sessions"
									>
										{showAllSessions
											? "Свернуть список"
											: `Показать ещё (${hiddenSessionsCount})`}
									</DenteButton>
								</div>
							) : null}
						</div>
					) : (
						<div
							className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 px-3.5 py-2.5 flex items-center gap-2.5 text-xs text-[var(--ink-muted)]"
							data-testid="profile-sessions-empty"
						>
							<Shield className="w-4 h-4 shrink-0 text-[var(--primary-text)]" aria-hidden="true" />
							<span>
								{authStatus?.staffUnlocked
									? "Дополнительных активных устройств не обнаружено"
									: "Список устройств появится после входа по личному профилю"}
							</span>
						</div>
					)}

					<div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 pt-0.5">
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							multiline={true}
							loading={isRevokingOthers}
							onClick={() => void handleRevokeOtherSessions()}
							leftIcon={<ShieldOff className="w-4 h-4 shrink-0" aria-hidden="true" />}
							data-testid="btn-revoke-other-sessions"
						>
							Завершить все остальные
						</DenteButton>
						<DenteButton
							type="button"
							variant="destructive"
							size="md"
							multiline={true}
							loading={isLoggingOut}
							onClick={() => void handleLogoutCurrent()}
							leftIcon={<LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />}
							data-testid="btn-auth-logout"
						>
							Выйти на этом устройстве
						</DenteButton>
					</div>
				</div>

				{/* Зона 2: Пароль кабинета клиники (строго для owner/admin/administrator) */}
				{canManageClinicPw ? (
					<form
						onSubmit={handleUpdateClinicPassword}
						className="border-t border-[var(--line)] pt-3.5 space-y-2"
						data-testid="clinic-password-security-zone"
					>
						<div className="flex items-center gap-2">
							<Lock className="w-4 h-4 shrink-0 text-[var(--primary-text)]" aria-hidden="true" />
							<h3 className="m-0 text-sm font-semibold text-[var(--ink)]">
								Пароль кабинета клиники
							</h3>
						</div>
						<p className="m-0 text-xs text-[var(--ink-muted)]">
							Общий пароль для первичного входа в кабинет на новых устройствах
						</p>
						<div className="flex flex-col sm:flex-row sm:items-start gap-2.5">
							<div className="flex-1 min-w-0">
								<DenteInput
									type="password"
									aria-label="Новый пароль кабинета клиники"
									placeholder="Новый пароль (от 8 символов)"
									value={clinicPassword}
									onChange={(e) => {
										setClinicPassword(e.target.value);
										if (clinicPasswordError) setClinicPasswordError(undefined);
									}}
									error={clinicPasswordError}
									disabled={isSavingClinicPw}
									data-testid="input-clinic-set-password"
								/>
							</div>
							<DenteButton
								type="submit"
								variant="secondary"
								size="md"
								multiline={true}
								clinicalAutonomy={true}
								loading={isSavingClinicPw}
								leftIcon={<KeyRound className="w-4 h-4 shrink-0" aria-hidden="true" />}
								data-testid="btn-clinic-set-password"
							>
								Обновить пароль кабинета
							</DenteButton>
						</div>
					</form>
				) : null}

				{/* Зона 3: Контроль сессий и сброс PIN сотрудника (только админ/владелец и НЕ solo_doctor) */}
				{canManageTeamSecurity ? (
					<div
						className="border-t border-[var(--line)] pt-3.5 space-y-2.5"
						data-testid="staff-security-management-zone"
					>
						<div className="flex items-center gap-2">
							<Users className="w-4 h-4 shrink-0 text-[var(--primary-text)]" aria-hidden="true" />
							<h3 className="m-0 text-sm font-semibold text-[var(--ink)]">
								Доступ и сессии сотрудника
							</h3>
						</div>

						{staffList.length > 0 ? (
							<div className="space-y-2.5">
								<div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
									<div className="flex-1 min-w-0">
										<DenteSelect
											ariaLabel="Сотрудник для проверки сессий и PIN"
											value={selectedStaffId}
											onChange={(val) => {
												setSelectedStaffId(val);
												setStaffPinError(undefined);
											}}
											options={staffList.map((member) => ({
												value: member.id,
												label: member.role
													? `${member.fullName} — ${staffRoleTitle(member.role)}`
													: member.fullName,
											}))}
											testId="select-staff-security-member"
										/>
									</div>
									{staffTelemetry ? (
										<DenteBadge
											tone={staffTelemetry.hasActiveSession ? "success" : "neutral"}
											dot
											className="self-start sm:self-center"
										>
											{staffTelemetry.hasActiveSession
												? "В сети сейчас"
												: "Нет активных сессий"}
										</DenteBadge>
									) : staffTelemetryLoading ? (
										<DenteBadge tone="neutral" className="self-start sm:self-center">
											Проверка...
										</DenteBadge>
									) : null}
								</div>

								{staffTelemetryError ? (
									<div className="text-xs text-[var(--bad-fg)]">{staffTelemetryError}</div>
								) : null}

								<form
									onSubmit={handleSetStaffPin}
									className="flex flex-col sm:flex-row sm:items-start gap-2.5"
								>
									<div className="flex-1 min-w-0">
										<DenteInput
											type="password"
											inputMode="numeric"
											maxLength={12}
											aria-label="Новый PIN-код сотрудника"
											placeholder="Новый PIN сотрудника (4–12 цифр)"
											value={staffPin}
											onChange={(e) => {
												setStaffPin(e.target.value.replace(/\D/g, ""));
												if (staffPinError) setStaffPinError(undefined);
											}}
											error={staffPinError}
											disabled={isSavingStaffPin}
											data-testid="input-staff-admin-set-pin"
										/>
									</div>
									<DenteButton
										type="submit"
										variant="secondary"
										size="md"
										multiline={true}
										clinicalAutonomy={true}
										loading={isSavingStaffPin}
										leftIcon={<Shield className="w-4 h-4 shrink-0" aria-hidden="true" />}
										data-testid="btn-staff-admin-set-pin"
									>
										Установить PIN
									</DenteButton>
								</form>
							</div>
						) : (
							<div className="text-xs text-[var(--ink-muted)]">
								Добавьте сотрудников в разделе «Команда и права», чтобы управлять их быстрым входом и сессиями.
							</div>
						)}
					</div>
				) : null}
			</div>
		</DenteCard>
	);
};
