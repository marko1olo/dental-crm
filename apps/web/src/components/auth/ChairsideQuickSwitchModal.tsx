/**
 * ChairsideQuickSwitchModal.tsx — Мгновенное переключение врача или ассистента у кресла по PIN-коду.
 *
 * Mandate 8e: Doctor Autonomy (Zero Dead-Ends, смена оператора без разлогина и потери открытого черновика).
 * Mandate 8n: Solo Doctor Sovereignty (соло-врач работает без барьеров).
 * Mandate 8d & 8am: Apple HIG Modal Grid (h-14 header, p-6 body, h-16 footer, 44px touch targets).
 */

import React, { useEffect, useState } from "react";
import { AlertCircle, Check, Loader2, Lock } from "lucide-react";
import { staffRoleSchema, type StaffRole } from "@dental/shared";
import { HttpResponseError, isPlainRecord } from "../../lib/apiResponseHandler";
import { switchChairsideOperator } from "../../lib/chairsideSessionBarrier";
import { getCachedActiveStaffUser, getCachedStaffList } from "../../services/offline/offlineStorage";
import {
	fetchStaffDirectoryApi,
	switchStaffRoleApi,
} from "../../services/authApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";
import { getLocalizedStaffRole, useTranslation } from "../../i18n";

export interface ChairsideStaffMember {
	readonly id: string;
	readonly fullName: string;
	readonly role: StaffRole;
	readonly email?: string | null | undefined;
	readonly phone?: string | null | undefined;
	readonly active?: boolean | undefined;
}

function isChairsideStaffMember(value: unknown): value is ChairsideStaffMember {
	if (!isPlainRecord(value)) return false;
	if (typeof value.id !== "string" || value.id.length === 0) return false;
	if (typeof value.fullName !== "string") return false;
	return staffRoleSchema.safeParse(value.role).success;
}

export interface ChairsideQuickSwitchModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly onSuccess?: ((switchedUser: ChairsideStaffMember) => void) | undefined;
}

export function ChairsideQuickSwitchModal({
	isOpen,
	onClose,
	onSuccess,
}: ChairsideQuickSwitchModalProps) {
	const { t } = useTranslation("auth");
	const [staffList, setStaffList] = useState<readonly ChairsideStaffMember[]>([]);
	const [selectedStaff, setSelectedStaff] = useState<ChairsideStaffMember | null>(null);
	const [pinCode, setPinCode] = useState<string>("");
	const [isLoading, setIsLoading] = useState<boolean>(false);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const [loadWarning, setLoadWarning] = useState<string | null>(null);

	// Сброс состояния при открытии/закрытии (Мандат 8bn: Zero-Leak Draft)
	useEffect(() => {
		if (!isOpen) {
			setSelectedStaff(null);
			setPinCode("");
			setErrorMessage(null);
			setLoadWarning(null);
			setIsLoading(false);
			return;
		}

		let cancelled = false;

		// Загрузка доступного персонала из кэша как мгновенный fallback
		const currentUser = getCachedActiveStaffUser();
		const currentUserId =
			currentUser && typeof currentUser === "object" && "id" in currentUser && typeof currentUser.id === "string"
				? currentUser.id
				: null;
		const pickInitialStaff = (list: readonly ChairsideStaffMember[]): ChairsideStaffMember | null =>
			(currentUserId ? list.find((m) => m.id === currentUserId) : undefined) ?? list[0] ?? null;

		const rawCached = getCachedStaffList();
		const cachedActive = Array.isArray(rawCached)
			? rawCached.filter(isChairsideStaffMember).filter((s) => s.active !== false)
			: [];
		if (cachedActive.length > 0) {
			setStaffList(cachedActive);
			setSelectedStaff((prev) => prev ?? pickInitialStaff(cachedActive));
		}
		setLoadWarning(null);

		const loadStaff = async () => {
			try {
				const normalized = await fetchStaffDirectoryApi();
				if (!cancelled) {
					const activeServer = normalized.filter((s) => s.active !== false);
					setStaffList(activeServer);
					setSelectedStaff((prev) => prev ?? pickInitialStaff(activeServer));
					setLoadWarning(null);
				}
			} catch (err: unknown) {
				if (err instanceof HttpResponseError) {
					clientLogger.warn(
						"[ChairsideQuickSwitchModal] Ошибка загрузки списка сотрудников",
						{ status: err.status, message: err.message },
						{ module: "Auth" },
					);
					if (!cancelled) {
						const warningText =
							err.status === 401 || err.status === 403
								? t("auth.quickSwitchErrNoAccess")
								: cachedActive.length > 0
									? t("auth.quickSwitchWarnCached", { message: err.message })
									: err.message;
						setLoadWarning(warningText);
						showToast(warningText, err.status === 401 || err.status === 403 ? "error" : "warning");
					}
					return;
				}
				clientLogger.warn(
					"[ChairsideQuickSwitchModal] Сетевой сбой при загрузке списка сотрудников",
					err,
					{ module: "Auth" },
				);
				if (!cancelled) {
					const fallbackMsg =
						cachedActive.length > 0
							? t("auth.quickSwitchWarnOfflineCached")
							: t("auth.quickSwitchErrNetworkList");
					setLoadWarning(fallbackMsg);
					showToast(fallbackMsg, "warning");
				}
			}
		};

		void loadStaff();
		return () => {
			cancelled = true;
		};
	}, [isOpen, t]);

	if (!isOpen) return null;

	const handlePinDigit = (digit: string) => {
		if (pinCode.length < 8) {
			setPinCode((prev) => prev + digit);
			setErrorMessage(null);
		}
	};

	const handlePinBackspace = () => {
		setPinCode((prev) => prev.slice(0, -1));
		setErrorMessage(null);
	};

	const handlePinClear = () => {
		setPinCode("");
		setErrorMessage(null);
	};

	const handleSubmitSwitch = async (e?: React.FormEvent) => {
		if (e) e.preventDefault();
		if (!selectedStaff) {
			setErrorMessage(t("auth.quickSwitchErrSelectStaff"));
			return;
		}

		setIsLoading(true);
		setErrorMessage(null);

		try {
			const result = await switchStaffRoleApi({
				targetRole: selectedStaff.role,
				targetUserId: selectedStaff.id,
				pinCode: pinCode.trim() || undefined,
			});

			// Успешная смена: атомарный барьер изоляции сессии (FE-01: парковка черновика ->
			// смена токена -> сброс React Query и приватных Zustand-слайсов -> проверка маршрута)
			const nextOperator =
				result.user && isChairsideStaffMember(result.user)
					? result.user
					: selectedStaff;
			await switchChairsideOperator({
				nextStaffToken: result.staffToken,
				nextUser: nextOperator,
			});

			onSuccess?.(nextOperator);
			onClose();
		} catch (err: unknown) {
			if (err instanceof HttpResponseError) {
				clientLogger.warn(
					"[ChairsideQuickSwitchModal] Ошибка переключения сотрудника",
					{ status: err.status, message: err.message },
					{ module: "Auth" },
				);
				setErrorMessage(err.message);
				showToast(err.message, "error");
				return;
			}
			clientLogger.warn(
				"[ChairsideQuickSwitchModal] Сетевой сбой при переключении сотрудника",
				err,
				{ module: "Auth" },
			);
			const msg =
				err instanceof Error && err.message
					? err.message
					: t("auth.quickSwitchErrNetworkSwitch");
			setErrorMessage(msg);
			showToast(msg, "error");
		} finally {
			setIsLoading(false);
		}
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title={t("auth.quickSwitchTitle")}
			subtitle={t("auth.quickSwitchSubtitle")}
			size="sm"
			testId="chairside-quick-switch-modal"
			footer={
				<>
					<DenteButton
						variant="secondary"
						size="lg"
						type="button"
						className="secondary-button min-h-[44px] h-11 px-4 rounded-xl text-base font-medium"
						onClick={onClose}
						disabled={isLoading}
					>
						{t("common.cancel")}
					</DenteButton>
					<DenteButton
						variant="primary"
						size="lg"
						type="button"
						className="primary-button min-h-[44px] h-11 px-5 rounded-xl text-base font-semibold shadow-sm"
						onClick={() => void handleSubmitSwitch()}
						disabled={!selectedStaff || isLoading}
					>
						{isLoading ? (
							<>
								<Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
								<span>{t("auth.quickSwitchBusy")}</span>
							</>
						) : (
							<span>{t("auth.quickSwitchSubmit")}</span>
						)}
					</DenteButton>
				</>
			}
		>
					{loadWarning ? (
						<div
							className="p-3 rounded-xl bg-[var(--warn-bg)] border border-[var(--warn-fg)]/20 text-[var(--warn-fg)] text-xs flex items-center gap-2"
							role="status"
						>
							<AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
							<span>{loadWarning}</span>
						</div>
					) : null}
					{errorMessage ? (
						<div
							className="p-3 rounded-xl bg-[var(--bad-bg)] border border-[var(--bad-fg)]/20 text-[var(--bad-fg)] text-xs flex items-center gap-2"
							role="alert"
						>
							<AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
							<span>{errorMessage}</span>
						</div>
					) : null}

					{/* Выбор сотрудника */}
					<div>
						<label className="block text-xs font-medium text-[var(--ink-muted)] mb-2">
							{t("auth.quickSwitchSelectLabel")}
						</label>
						<div className="grid grid-cols-1 gap-2 max-h-48 overflow-y-auto pe-1">
							{staffList.length > 0 ? (
								staffList.map((member) => {
									const isSelected = selectedStaff?.id === member.id;
									return (
										<DenteButton
											key={member.id}
											variant="secondary"
											size="lg"
											fullWidth
											type="button"
											aria-pressed={isSelected}
											data-selected={isSelected ? "true" : "false"}
											className={`w-full min-h-[48px] h-auto py-2 px-3 rounded-xl text-start [&>span.truncate]:flex [&>span.truncate]:w-full [&>span.truncate]:items-center [&>span.truncate]:justify-between [&>span.truncate]:gap-3 ${
												isSelected
													? "!border-2 !border-[var(--primary)] !bg-[var(--teal-surface)] ring-2 ring-[var(--primary)]/20 text-[var(--ink)]"
													: "!border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)] text-[var(--ink)]"
											}`}
											onClick={() => {
												setSelectedStaff(member);
												setErrorMessage(null);
											}}
										>
											<div className="flex items-center gap-2.5 min-w-0">
												<div
													className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-medium shrink-0 ${
														isSelected
															? "bg-[var(--primary)] text-[var(--primary-fg)]"
															: "bg-[var(--paper-soft)] text-[var(--ink-muted)]"
													}`}
												>
													{member.fullName.slice(0, 1) || "?"}
												</div>
												<div className="min-w-0 truncate">
													<div className="text-sm font-medium leading-tight truncate">
														{member.fullName}
													</div>
													<div className="text-xs text-[var(--ink-muted)]">
														{getLocalizedStaffRole(member.role, t)}
													</div>
												</div>
											</div>
											<span
												className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border ${
													isSelected
														? "bg-[var(--primary)] border-[var(--primary)] text-[var(--primary-fg)]"
														: "border-[var(--line-strong)] bg-[var(--paper)]"
												}`}
												aria-hidden="true"
											>
												{isSelected ? <Check className="w-3.5 h-3.5" strokeWidth={2.5} /> : null}
											</span>
										</DenteButton>
									);
								})
							) : (
								<div className="py-6 text-center text-xs text-[var(--ink-muted)]">
									{t("auth.quickSwitchNoStaff")}
								</div>
							)}
						</div>
					</div>

					{/* Ввод PIN-кода (если сотрудник выбран) */}
					{selectedStaff ? (
						<div className="space-y-3 pt-2 border-t border-[var(--line)] animate-in fade-in duration-150">
							<div className="flex items-center justify-between">
								<label
									htmlFor="chairside-pin-input"
									className="text-xs font-medium text-[var(--ink-muted)] flex items-center gap-1.5"
								>
									<Lock className="w-3.5 h-3.5" aria-hidden="true" />
									<span>{t("auth.quickSwitchPinLabel")}</span>
								</label>
								<DenteButton
									variant="ghost"
									size="sm"
									type="button"
									className="h-auto min-h-0 max-md:min-h-[44px] max-md:px-2 px-1.5 py-0.5 text-xs text-[var(--primary-text)] hover:underline"
									onClick={handlePinClear}
								>
									{t("common.reset")}
								</DenteButton>
							</div>

							<div className="flex justify-center gap-2">
								{[0, 1, 2, 3].map((index) => {
									const hasDigit = index < pinCode.length;
									return (
										<div
											key={index}
											className={`w-11 h-12 rounded-xl border flex items-center justify-center text-lg font-mono font-bold transition-all ${
												hasDigit
													? "border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--ink)]"
													: "border-[var(--line)] bg-[var(--paper-soft)] text-[var(--ink-muted)]"
											}`}
										>
											{hasDigit ? "•" : ""}
										</div>
									);
								})}
							</div>

							{/* Скрытый инпут для аппаратной клавиатуры */}
							<DenteInput
								id="chairside-pin-input"
								type="password"
								dir="ltr"
								inputMode="numeric"
								pattern="[0-9]*"
								maxLength={8}
								value={pinCode}
								onChange={(e) => {
									const val = e.target.value.replace(/\D/g, "");
									setPinCode(val);
									setErrorMessage(null);
								}}
								containerClassName="sr-only"
								autoFocus
							/>

							{/* Сенсорный цифровой блок 44x44px по Apple HIG */}
							<div dir="ltr" className="grid grid-cols-3 gap-1.5 max-w-[240px] mx-auto pt-1">
								{["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "←"].map(
									(key) => {
										const isAction = key === "C" || key === "←";
										return (
											<DenteButton
												key={key}
												variant={isAction ? "ghost" : "secondary"}
												size="lg"
												type="button"
												className={`min-h-[44px] h-11 rounded-xl text-sm font-semibold ${
													isAction
														? "bg-[var(--paper-soft)] text-[var(--ink-muted)] hover:bg-[var(--line)]"
														: "bg-[var(--paper)] border border-[var(--line)] text-[var(--ink)] hover:bg-[var(--paper-soft)] active:scale-95"
												}`}
												onClick={() => {
													if (key === "C") handlePinClear();
													else if (key === "←") handlePinBackspace();
													else handlePinDigit(key);
												}}
											>
												{key}
											</DenteButton>
										);
									},
								)}
							</div>
						</div>
					) : null}
		</ResponsiveModalSurface>
	);
}
