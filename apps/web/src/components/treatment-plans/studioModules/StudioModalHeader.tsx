/**
 * StudioModalHeader.tsx — Шапка студии планов лечения (SSOT).
 * Мандаты 8am, 8e, Apple HIG: сенсорные зоны >= 44x44px, свобода скидок врача до 100%,
 * фиксация цены плана, 3 режима скидки и Segmented switcher глубины (Экспресс / Эксперт).
 */

import React from "react";
import {
	AlertCircle,
	FileSignature,
	Lock,
	Percent,
	Printer,
	RefreshCw,
	Send,
	ShieldCheck,
	Stethoscope,
	X,
	Zap,
} from "lucide-react";
import type { PriceLockPolicyKind } from "@dental/shared/finance";
import type {
	PlanPriceFreezeStatusResponse,
	TreatmentPlanDiscountMode,
} from "../../../services/treatmentPlansApi";
import type { StudioDepthMode } from "./useStudioPlanLifecycle";
import { DenteButton } from "../../ui/DenteButton";
import { DenteSegmented } from "../../ui/DenteSegmented";
import { DenteSelect } from "../../ui/DenteSelect";
import { StudioHeaderMoreMenu } from "./StudioHeaderMoreMenu";

const DISCOUNT_PRESETS = [0, 5, 10, 15, 20, 50, 100] as const;

const PRICE_FREEZE_POLICY_OPTIONS: ReadonlyArray<{
	readonly value: PriceLockPolicyKind;
	readonly label: string;
}> = [
	{ value: "standard_30_days", label: "30 дней (терапия)" },
	{ value: "surgery_implant_90_days", label: "90 дней (хирургия и имплантация)" },
	{ value: "ortho_vip_180_days", label: "180 дней (ортодонтия и протезирование)" },
];

function parseFreezePolicyKind(value: string): PriceLockPolicyKind {
	if (
		value === "standard_30_days" ||
		value === "surgery_implant_90_days" ||
		value === "ortho_vip_180_days"
	) {
		return value;
	}
	return "standard_30_days";
}

export interface StudioModalHeaderProps {
	readonly patientName: string;
	readonly doctorFullName: string;
	readonly depthMode: StudioDepthMode;
	readonly setDepthMode: (mode: StudioDepthMode) => void;
	readonly doctorDiscountPercent: number;
	readonly setDoctorDiscountPercent: (pct: number) => void;
	readonly isDiscountBarOpen: boolean;
	readonly setIsDiscountBarOpen: React.Dispatch<React.SetStateAction<boolean>>;
	readonly discountMode?: TreatmentPlanDiscountMode | undefined;
	readonly onChangeDiscountMode?: ((mode: TreatmentPlanDiscountMode, overridePercent?: number) => void) | undefined;
	readonly discountModeError?: string | null | undefined;
	readonly isUpdatingDiscountMode?: boolean | undefined;
	readonly hasSavedServerPlan?: boolean | undefined;
	readonly isPriceFreezeBarOpen?: boolean | undefined;
	readonly setIsPriceFreezeBarOpen?: React.Dispatch<React.SetStateAction<boolean>> | undefined;
	readonly priceFreezeStatus?: PlanPriceFreezeStatusResponse | null | undefined;
	readonly priceFrozenUntilLabel?: string | null | undefined;
	readonly priceFreezeError?: string | null | undefined;
	readonly isFreezingPrice?: boolean | undefined;
	readonly selectedFreezePolicy?: PriceLockPolicyKind | undefined;
	readonly setSelectedFreezePolicy?: ((policy: PriceLockPolicyKind) => void) | undefined;
	readonly onFreezePrice?: ((policy: PriceLockPolicyKind) => void) | undefined;
	readonly onRefreshPriceFreeze?: (() => void) | undefined;
	readonly handleExportPdf: () => void;
	readonly onOpenSignature?: (() => void) | undefined;
	readonly onSendTelegramFollowup?: (() => void) | undefined;
	readonly isSendingTelegram?: boolean | undefined;
	readonly onClose: () => void;
}

export const StudioModalHeaderActions: React.FC<
	Pick<
		StudioModalHeaderProps,
		| "depthMode"
		| "setDepthMode"
		| "doctorDiscountPercent"
		| "isDiscountBarOpen"
		| "setIsDiscountBarOpen"
		| "isPriceFreezeBarOpen"
		| "setIsPriceFreezeBarOpen"
		| "priceFreezeStatus"
		| "priceFrozenUntilLabel"
		| "handleExportPdf"
		| "onOpenSignature"
		| "onSendTelegramFollowup"
		| "isSendingTelegram"
	>
> = ({
	depthMode,
	setDepthMode,
	doctorDiscountPercent,
	setIsDiscountBarOpen,
	setIsPriceFreezeBarOpen,
	priceFreezeStatus,
	priceFrozenUntilLabel,
	handleExportPdf,
	onOpenSignature,
	onSendTelegramFollowup,
	isSendingTelegram = false,
}) => {
	const isPriceFrozen = Boolean(priceFreezeStatus?.hasActiveFreeze && priceFrozenUntilLabel);
	const isPriceFreezeExpired = Boolean(
		!isPriceFrozen && priceFreezeStatus?.token?.isExpired && priceFrozenUntilLabel,
	);

	return (
		<div className="flex flex-wrap max-sm:flex-nowrap items-center gap-1 sm:gap-2 min-w-0 max-lg:w-full max-sm:w-auto lg:shrink-0">
			<div className="tp-depth-switch hidden sm:flex">
				<DenteSegmented
					size="sm"
					value={depthMode}
					onChange={setDepthMode}
					ariaLabel="Режим студии планов лечения"
					options={[
						{
							value: "express",
							label: "Экспресс",
							icon: <Zap className="w-3.5 h-3.5" />,
							testId: "depth-mode-express-btn",
						},
						{
							value: "expert",
							label: "Эксперт",
							icon: <ShieldCheck className="w-3.5 h-3.5" />,
							testId: "depth-mode-expert-btn",
						},
					]}
				/>
			</div>

			<DenteButton
				variant="secondary"
				size="sm"
				onClick={() => setDepthMode(depthMode === "express" ? "expert" : "express")}
				className="sm:!hidden max-md:min-h-[44px] max-md:!px-2 max-md:gap-1 text-xs"
				title={depthMode === "express" ? "Переключить в режим Эксперт" : "Переключить в режим Экспресс"}
				data-testid="toggle-depth-mode-mobile-btn"
				leftIcon={
					depthMode === "express" ? (
						<Zap className="w-3.5 h-3.5 text-[var(--primary-text)]" />
					) : (
						<ShieldCheck className="w-3.5 h-3.5 text-[var(--primary-text)]" />
					)
				}
			>
				{depthMode === "express" ? "Экспресс" : "Эксперт"}
			</DenteButton>

			{setIsPriceFreezeBarOpen && (
				<DenteButton
					variant="ghost"
					size="md"
					onClick={() => setIsPriceFreezeBarOpen((prev) => !prev)}
					className={`tp-studio-header-btn !hidden sm:!inline-flex ${
						isPriceFrozen
							? "!bg-[var(--primary-soft)] !text-[var(--primary-text)]"
							: isPriceFreezeExpired
								? "!bg-amber-500/15 !text-amber-800 dark:!text-amber-300"
								: ""
					}`}
					title={
						isPriceFrozen
							? `Цена зафиксирована до ${priceFrozenUntilLabel}`
							: isPriceFreezeExpired
								? `Срок фиксации истёк ${priceFrozenUntilLabel}`
								: "Зафиксировать цену плана"
					}
					data-testid="toggle-price-freeze-btn"
					leftIcon={<Lock className="w-4 h-4 shrink-0" />}
				>
					<span>
						{isPriceFrozen ? (
							`До ${priceFrozenUntilLabel}`
						) : isPriceFreezeExpired ? (
							"Срок истёк"
						) : (
							<>
								<span className="hidden min-[1400px]:inline">Фиксация цены</span>
								<span className="min-[1400px]:hidden">Фиксация</span>
							</>
						)}
					</span>
				</DenteButton>
			)}

			<DenteButton
				variant="ghost"
				size="sm"
				onClick={() => setIsDiscountBarOpen((prev) => !prev)}
				className={`sm:!hidden max-md:min-h-[44px] max-md:min-w-[44px] !px-0 ${
					doctorDiscountPercent > 0
						? "!bg-[var(--primary-soft)] !text-[var(--primary-text)]"
						: ""
				}`}
				aria-label={
					doctorDiscountPercent > 0
						? `Скидка врача ${doctorDiscountPercent}%`
						: "Скидка врача до 100%"
				}
				title={
					doctorDiscountPercent > 0
						? `Скидка врача ${doctorDiscountPercent}%`
						: "Скидка врача до 100%"
				}
				data-testid="toggle-discount-mobile-btn"
				leftIcon={<Percent className="w-4 h-4 shrink-0" />}
			/>

			<DenteButton
				variant="ghost"
				size="md"
				onClick={() => setIsDiscountBarOpen((prev) => !prev)}
				className={`tp-studio-header-btn !hidden sm:!inline-flex ${
					doctorDiscountPercent > 0
						? "!bg-[var(--primary-soft)] !text-[var(--primary-text)]"
						: ""
				}`}
				title="Скидка врача до 100%"
				data-testid="toggle-discount-btn"
				leftIcon={<Percent className="w-4 h-4 shrink-0" />}
			>
				<span>{doctorDiscountPercent > 0 ? `Скидка ${doctorDiscountPercent}%` : "Скидка"}</span>
			</DenteButton>

			{/* MOBILE ALTERNATIVE: StudioHeaderMoreMenu ("studio-more-print-plan-btn") */}
			<DenteButton
				variant="ghost"
				size="md"
				onClick={handleExportPdf}
				className="!hidden sm:!inline-flex"
				title="Печать плана и договора"
				data-testid="print-plan-btn"
				id="print-plan-btn"
				leftIcon={<Printer className="w-4 h-4" />}
			>
				Печать
			</DenteButton>

			{onOpenSignature && (
				<>
					{/* MOBILE ALTERNATIVE: StudioHeaderMoreMenu ("studio-more-sign-plan-btn") */}
					<DenteButton
						variant="ghost"
						size="md"
						onClick={onOpenSignature}
						className="!hidden lg:!inline-flex"
						title="Подписать план лечения (СМС, QR или на бумаге)"
						data-testid="open-plan-signature-btn"
						leftIcon={<FileSignature className="w-4 h-4" />}
					>
						Подписать
					</DenteButton>
				</>
			)}

			{onSendTelegramFollowup && (
				<>
					{/* MOBILE ALTERNATIVE: StudioHeaderMoreMenu ("studio-more-telegram-plan-btn") */}
					<DenteButton
						variant="ghost"
						size="md"
						loading={isSendingTelegram}
						onClick={onSendTelegramFollowup}
						className="!hidden min-[1400px]:!inline-flex"
						title="Отправить план пациенту в мессенджер"
						data-testid="send-plan-telegram-followup-btn"
						leftIcon={<Send className="w-4 h-4" />}
					>
						Отправить
					</DenteButton>
				</>
			)}

			<StudioHeaderMoreMenu
				handleExportPdf={handleExportPdf}
				onOpenSignature={onOpenSignature}
				onSendTelegramFollowup={onSendTelegramFollowup}
				isSendingTelegram={isSendingTelegram}
				onTogglePriceFreeze={
					setIsPriceFreezeBarOpen
						? () => setIsPriceFreezeBarOpen((prev) => !prev)
						: undefined
				}
				isPriceFrozen={isPriceFrozen}
				priceFrozenUntilLabel={priceFrozenUntilLabel}
			/>
		</div>
	);
};

export interface StudioPriceFreezeBarProps {
	readonly isOpen: boolean;
	readonly hasSavedServerPlan: boolean;
	readonly priceFreezeStatus: PlanPriceFreezeStatusResponse | null;
	readonly priceFrozenUntilLabel: string | null;
	readonly priceFreezeError: string | null;
	readonly isFreezingPrice: boolean;
	readonly selectedPolicy: PriceLockPolicyKind;
	readonly onSelectPolicy: (policy: PriceLockPolicyKind) => void;
	readonly onFreezePrice: (policy: PriceLockPolicyKind) => void;
	readonly onRefreshStatus: () => void;
}

export const StudioPriceFreezeBar: React.FC<StudioPriceFreezeBarProps> = ({
	isOpen,
	hasSavedServerPlan,
	priceFreezeStatus,
	priceFrozenUntilLabel,
	priceFreezeError,
	isFreezingPrice,
	selectedPolicy,
	onSelectPolicy,
	onFreezePrice,
	onRefreshStatus,
}) => {
	if (!isOpen) return null;
	const token = priceFreezeStatus?.token ?? null;
	const isActive = Boolean(priceFreezeStatus?.hasActiveFreeze && priceFrozenUntilLabel);
	const isExpired = Boolean(token?.isExpired && priceFrozenUntilLabel);

	return (
		<div
			className="px-4 sm:px-6 py-2.5 bg-[var(--paper-soft)] border border-[var(--line)] rounded-xl flex flex-col gap-2 text-xs mb-2"
			data-testid="plan-price-freeze-bar"
		>
			<div className="flex flex-wrap items-center gap-2.5">
				<span className="inline-flex items-center gap-1.5 font-semibold text-[var(--ink)] shrink-0">
					<Lock className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
					<span>Фиксация цены</span>
				</span>

				{isActive && (
					<span
						className="px-2 py-0.5 rounded-full bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold shrink-0"
						data-testid="plan-price-freeze-active-badge"
					>
						Цена зафиксирована до {priceFrozenUntilLabel}
						{token && token.daysRemaining > 0 ? ` (осталось ${token.daysRemaining} дн.)` : ""}
					</span>
				)}

				{!isActive && isExpired && (
					<span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300 font-semibold shrink-0">
						Срок фиксации истёк {priceFrozenUntilLabel}
					</span>
				)}

				<div className="w-full sm:w-64">
					<DenteSelect
						ariaLabel="Срок фиксации цены"
						placeholder="Срок фиксации"
						testId="select-price-freeze-policy"
						value={selectedPolicy}
						onChange={(val) => onSelectPolicy(parseFreezePolicyKind(val))}
						options={PRICE_FREEZE_POLICY_OPTIONS}
					/>
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					loading={isFreezingPrice}
					onClick={() => onFreezePrice(selectedPolicy)}
					className="max-md:min-h-[44px]"
					data-testid="confirm-freeze-plan-price-btn"
					leftIcon={<Lock className="w-3.5 h-3.5 shrink-0" />}
				>
					{isActive ? "Обновить срок" : "Зафиксировать цену"}
				</DenteButton>
			</div>

			{!hasSavedServerPlan && (
				<p className="m-0 text-[var(--ink-muted)]" data-testid="plan-price-freeze-unsaved-hint">
					Сначала сохраните план, чтобы зафиксировать цену.
				</p>
			)}

			{priceFreezeError && (
				<div
					className="flex flex-wrap items-center justify-between gap-2 text-rose-600 dark:text-rose-400"
					role="alert"
					data-testid="plan-price-freeze-error"
				>
					<span className="inline-flex items-center gap-1.5">
						<AlertCircle className="w-3.5 h-3.5 shrink-0" />
						<span>{priceFreezeError}</span>
					</span>
					{hasSavedServerPlan && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onRefreshStatus}
							className="max-md:min-h-[44px]"
							leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
						>
							Повторить
						</DenteButton>
					)}
				</div>
			)}
		</div>
	);
};

export function resolveDiscountModeForPreset(
	currentMode: TreatmentPlanDiscountMode,
	presetPercent: number,
): TreatmentPlanDiscountMode {
	if (currentMode === "on_selection") return "on_selection";
	if (presetPercent === 0 && currentMode === "none") return "none";
	return "plan_fixed";
}

export const StudioDoctorDiscountBar: React.FC<
	Pick<
		StudioModalHeaderProps,
		| "isDiscountBarOpen"
		| "doctorDiscountPercent"
		| "setDoctorDiscountPercent"
		| "discountMode"
		| "onChangeDiscountMode"
		| "discountModeError"
		| "isUpdatingDiscountMode"
		| "hasSavedServerPlan"
	> & {
		readonly onRetryDiscountMode?: (() => void) | undefined;
	}
> = ({
	isDiscountBarOpen,
	doctorDiscountPercent,
	setDoctorDiscountPercent,
	discountMode = "plan_fixed",
	onChangeDiscountMode,
	discountModeError = null,
	isUpdatingDiscountMode = false,
	hasSavedServerPlan = false,
	onRetryDiscountMode,
}) =>
	isDiscountBarOpen ? (
		<div
			className="px-4 sm:px-6 py-2.5 bg-[var(--paper-soft)] border border-[var(--line)] rounded-xl flex flex-col gap-2 text-xs mb-2"
			data-testid="doctor-discount-bar"
		>
			<div className="flex items-center gap-3 flex-wrap">
				<span className="font-bold text-[var(--ink)]">Скидка врача:</span>
				<div className="flex items-center gap-1.5 flex-wrap">
					{DISCOUNT_PRESETS.map((pct) => (
						<DenteButton
							key={pct}
							variant="secondary"
							size="sm"
							loading={isUpdatingDiscountMode && doctorDiscountPercent === pct}
							onClick={() => {
								if (onChangeDiscountMode) {
									onChangeDiscountMode(
										resolveDiscountModeForPreset(discountMode, pct),
										pct,
									);
								} else {
									setDoctorDiscountPercent(pct);
								}
							}}
							className={
								doctorDiscountPercent === pct
									? "!bg-[var(--primary-soft)] !text-[var(--primary-text)] !border-[var(--primary)] font-bold"
									: ""
							}
						>
							{pct === 100 ? "100% (Гарантия)" : `${pct}%`}
						</DenteButton>
					))}
				</div>
				{doctorDiscountPercent > 0 && (
					<span className="text-[var(--primary-text)] font-semibold ml-auto">
						Применена скидка {doctorDiscountPercent}% на все варианты
					</span>
				)}
			</div>

			{onChangeDiscountMode && (
				<div className="flex flex-wrap items-center gap-2.5 pt-1 border-t border-[var(--line)]">
					<span className="font-semibold text-[var(--ink-muted)]">Режим скидки:</span>
					<DenteSegmented<TreatmentPlanDiscountMode>
						size="sm"
						value={discountMode}
						onChange={(nextMode) => onChangeDiscountMode(nextMode)}
						ariaLabel="Режим применения скидки"
						options={[
							{ value: "plan_fixed", label: "На весь план", testId: "discount-mode-plan-fixed" },
							{ value: "on_selection", label: "При переносе в счёт", testId: "discount-mode-on-selection" },
							{ value: "none", label: "Без скидок", testId: "discount-mode-none" },
						]}
					/>
					{!hasSavedServerPlan && (
						<span className="text-[var(--ink-muted)]">
							Режим скидки сохранится вместе с планом.
						</span>
					)}
				</div>
			)}

			{discountModeError && (
				<div
					className="flex flex-wrap items-center justify-between gap-2 text-rose-600 dark:text-rose-400"
					role="alert"
					data-testid="discount-mode-error"
				>
					<span className="inline-flex items-center gap-1.5">
						<AlertCircle className="w-3.5 h-3.5 shrink-0" />
						<span>{discountModeError}</span>
					</span>
					{(onRetryDiscountMode || onChangeDiscountMode) && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => {
								if (onRetryDiscountMode) {
									onRetryDiscountMode();
								} else if (onChangeDiscountMode) {
									onChangeDiscountMode(discountMode, doctorDiscountPercent);
								}
							}}
							className="max-md:min-h-[44px]"
							data-testid="retry-discount-mode-btn"
							leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
						>
							Повторить
						</DenteButton>
					)}
				</div>
			)}
		</div>
	) : null;

export const StudioModalHeader: React.FC<StudioModalHeaderProps> = ({
	patientName,
	doctorFullName,
	depthMode,
	setDepthMode,
	doctorDiscountPercent,
	setDoctorDiscountPercent,
	isDiscountBarOpen,
	setIsDiscountBarOpen,
	discountMode,
	onChangeDiscountMode,
	discountModeError,
	isUpdatingDiscountMode,
	hasSavedServerPlan,
	handleExportPdf,
	onClose,
}) => {
	const cleanDoctorFullName = doctorFullName.replace(/^(доктор|д-р|врач|dr\.?|د\.?)\.?\s+/iu, "").trim();
	return (
		<>
			<header className="tp-studio-header flex items-center justify-between gap-2 sm:gap-3 px-3 sm:px-6 py-0.5 sm:py-2 border-b border-[var(--line)] bg-[var(--paper-soft)] shrink-0 min-h-[44px] sm:min-h-[50px]">
				<div className="flex items-center gap-2.5 min-w-0">
					<div className="hidden sm:flex w-9 h-9 rounded-xl bg-[var(--teal-soft,rgba(13,148,136,0.12))] text-[var(--primary-text)] items-center justify-center shrink-0">
						<Stethoscope className="w-5 h-5" />
					</div>
					<div className="flex flex-col min-w-0">
						<h2 id="treatment-studio-title" className="text-sm sm:text-base font-bold text-[var(--ink)] truncate m-0 leading-tight">
							<span className="sm:hidden">План лечения</span>
							<span className="hidden sm:inline">Комплексный план лечения</span>
						</h2>
						<div className="flex items-center gap-2 text-xs text-[var(--ink-muted)] min-w-0">
							<span className="font-semibold text-[var(--ink)] whitespace-nowrap">
								{patientName || "Пациент не выбран"}
							</span>
							{cleanDoctorFullName && (
								<>
									<span className="hidden sm:inline">·</span>
									<span className="hidden sm:inline truncate">{cleanDoctorFullName}</span>
								</>
							)}
						</div>
					</div>
				</div>

				<div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
					<div className="tp-depth-switch hidden sm:flex">
						<DenteSegmented
							size="sm"
							value={depthMode}
							onChange={setDepthMode}
							ariaLabel="Режим студии планов лечения"
							options={[
								{
									value: "express",
									label: "Экспресс",
									icon: <Zap className="w-3.5 h-3.5" />,
									testId: "depth-mode-express-btn",
								},
								{
									value: "expert",
									label: "Эксперт",
									icon: <ShieldCheck className="w-3.5 h-3.5" />,
									testId: "depth-mode-expert-btn",
								},
							]}
						/>
					</div>

					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => setDepthMode(depthMode === "express" ? "expert" : "express")}
						className="sm:!hidden max-md:min-h-[44px] px-2.5 text-xs"
						title={depthMode === "express" ? "Переключить в режим Эксперт" : "Переключить в режим Экспресс"}
						data-testid="toggle-depth-mode-mobile-btn"
						leftIcon={
							depthMode === "express" ? (
								<Zap className="w-3.5 h-3.5 text-[var(--primary-text)]" />
							) : (
								<ShieldCheck className="w-3.5 h-3.5 text-[var(--primary-text)]" />
							)
						}
					>
						{depthMode === "express" ? "Экспресс" : "Эксперт"}
					</DenteButton>

					<DenteButton
						variant="ghost"
						size="md"
						onClick={() => setIsDiscountBarOpen((prev) => !prev)}
						className={`tp-studio-header-btn !hidden sm:!inline-flex ${
							doctorDiscountPercent > 0
								? "!bg-[var(--primary-soft)] !text-[var(--primary-text)]"
								: ""
						}`}
						title="Скидка врача до 100%"
						data-testid="toggle-discount-btn"
						leftIcon={<Percent className="w-4 h-4 shrink-0" />}
					>
						<span>{doctorDiscountPercent > 0 ? `Скидка ${doctorDiscountPercent}%` : "Скидка"}</span>
					</DenteButton>

					<DenteButton
						variant="ghost"
						size="md"
						onClick={handleExportPdf}
						className="!hidden sm:!inline-flex"
						title="Печать плана и договора"
						data-testid="print-plan-btn"
						id="print-plan-btn"
						leftIcon={<Printer className="w-4 h-4" />}
					>
						Печать
					</DenteButton>

					<DenteButton
						variant="ghost"
						size="md"
						onClick={onClose}
						className="tp-studio-header-btn max-md:min-h-[44px] max-md:min-w-[44px] sm:!w-9 !px-0"
						aria-label="Закрыть студию планов лечения"
						data-testid="close-studio-btn"
						leftIcon={<X className="w-5 h-5" />}
					/>
				</div>
			</header>

			<StudioDoctorDiscountBar
				isDiscountBarOpen={isDiscountBarOpen}
				doctorDiscountPercent={doctorDiscountPercent}
				setDoctorDiscountPercent={setDoctorDiscountPercent}
				discountMode={discountMode}
				onChangeDiscountMode={onChangeDiscountMode}
				discountModeError={discountModeError}
				isUpdatingDiscountMode={isUpdatingDiscountMode}
				hasSavedServerPlan={hasSavedServerPlan}
			/>
		</>
	);
};
