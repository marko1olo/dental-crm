/**
 * StudioModalHeader.tsx — Шапка студии планов лечения (SSOT).
 * Мандаты 8am, 8e, Apple HIG: сенсорные зоны >= 44x44px, свобода скидок врача до 100%,
 * Segmented switcher глубины (Экспресс / Эксперт).
 */

import React from "react";
import { Stethoscope, Percent, Printer, X, Zap, ShieldCheck, FileSignature, Send } from "lucide-react";
import type { StudioDepthMode } from "./useStudioPlanLifecycle";
import { DenteButton } from "../../ui/DenteButton";
import { DenteSegmented } from "../../ui/DenteSegmented";

const DISCOUNT_PRESETS = [0, 5, 10, 15, 20, 50, 100] as const;

export interface StudioModalHeaderProps {
	readonly patientName: string;
	readonly doctorFullName: string;
	readonly depthMode: StudioDepthMode;
	readonly setDepthMode: (mode: StudioDepthMode) => void;
	readonly doctorDiscountPercent: number;
	readonly setDoctorDiscountPercent: (pct: number) => void;
	readonly isDiscountBarOpen: boolean;
	readonly setIsDiscountBarOpen: React.Dispatch<React.SetStateAction<boolean>>;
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
	handleExportPdf,
	onOpenSignature,
	onSendTelegramFollowup,
	isSendingTelegram = false,
}) => (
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
			leftIcon={depthMode === "express" ? <Zap className="w-3.5 h-3.5 text-[var(--primary)]" /> : <ShieldCheck className="w-3.5 h-3.5 text-[var(--primary)]" />}
		>
			{depthMode === "express" ? "Экспресс" : "Эксперт"}
		</DenteButton>

		<DenteButton
			variant="ghost"
			size="md"
			onClick={() => setIsDiscountBarOpen((prev) => !prev)}
			className={`tp-studio-header-btn !hidden sm:!inline-flex ${
				doctorDiscountPercent > 0 ? "!bg-[var(--primary-soft)] !text-[var(--primary)]" : ""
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

		{onOpenSignature && (
			<DenteButton
				variant="ghost"
				size="md"
				onClick={onOpenSignature}
				className="!hidden md:!inline-flex"
				title="Подписать план лечения (СМС, QR или на бумаге)"
				data-testid="open-plan-signature-btn"
				leftIcon={<FileSignature className="w-4 h-4" />}
			>
				Подписать
			</DenteButton>
		)}

		{onSendTelegramFollowup && (
			<DenteButton
				variant="ghost"
				size="md"
				loading={isSendingTelegram}
				onClick={onSendTelegramFollowup}
				className="!hidden lg:!inline-flex"
				title="Отправить напоминание по плану в Telegram"
				data-testid="send-plan-telegram-followup-btn"
				leftIcon={<Send className="w-4 h-4" />}
			>
				Telegram
			</DenteButton>
		)}
	</div>
);

export const StudioDoctorDiscountBar: React.FC<
	Pick<
		StudioModalHeaderProps,
		"isDiscountBarOpen" | "doctorDiscountPercent" | "setDoctorDiscountPercent"
	>
> = ({ isDiscountBarOpen, doctorDiscountPercent, setDoctorDiscountPercent }) =>
	isDiscountBarOpen ? (
		<div className="px-4 sm:px-6 py-2.5 bg-[var(--paper-soft)] border border-[var(--line)] rounded-xl flex items-center gap-3 flex-wrap text-xs mb-2" data-testid="doctor-discount-bar">
			<span className="font-bold text-[var(--ink)]">Скидка врача:</span>
			<div className="flex items-center gap-1.5 flex-wrap">
				{DISCOUNT_PRESETS.map((pct) => (
					<DenteButton
						key={pct}
						variant="secondary"
						size="sm"
						onClick={() => setDoctorDiscountPercent(pct)}
						className={doctorDiscountPercent === pct ? "!bg-[var(--primary-soft)] !text-[var(--primary)] !border-[var(--primary)] font-bold" : ""}
					>
						{pct === 100 ? "100% (Гарантия)" : `${pct}%`}
					</DenteButton>
				))}
			</div>
			{doctorDiscountPercent > 0 && <span className="text-[var(--primary)] font-semibold ml-auto">Применена скидка {doctorDiscountPercent}% на все варианты</span>}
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
	handleExportPdf,
	onClose,
}) => {
	return (
		<>
			<header className="tp-studio-header flex items-center justify-between gap-2 sm:gap-3 px-3 sm:px-6 py-0.5 sm:py-2 border-b border-[var(--line)] bg-[var(--paper-soft)] shrink-0 min-h-[44px] sm:min-h-[50px]">
				<div className="flex items-center gap-2.5 min-w-0">
					<div className="hidden sm:flex w-9 h-9 rounded-xl bg-[var(--teal-soft,rgba(13,148,136,0.12))] text-[var(--primary,#0d9488)] items-center justify-center shrink-0">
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
							{doctorFullName && (
								<>
									<span className="hidden sm:inline">·</span>
									<span className="hidden sm:inline truncate">{doctorFullName}</span>
								</>
							)}
						</div>
					</div>
				</div>

				<div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
					{/* Переключатель глубины на десктопе: Экспресс vs Эксперт (Apple Segmented Control) */}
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

					{/* Компактный переключатель глубины на смартфоне прямо в шапке (<640px) */}
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => setDepthMode(depthMode === "express" ? "expert" : "express")}
						className="sm:!hidden max-md:min-h-[44px] px-2.5 text-xs"
						title={depthMode === "express" ? "Переключить в режим Эксперт" : "Переключить в режим Экспресс"}
						data-testid="toggle-depth-mode-mobile-btn"
						leftIcon={depthMode === "express" ? <Zap className="w-3.5 h-3.5 text-[var(--primary)]" /> : <ShieldCheck className="w-3.5 h-3.5 text-[var(--primary)]" />}
					>
						{depthMode === "express" ? "Экспресс" : "Эксперт"}
					</DenteButton>

					{/* Скидка врача до 100% (на мобильных не загромождает шапку иконкой %) */}
					<DenteButton
						variant="ghost"
						size="md"
						onClick={() => setIsDiscountBarOpen((prev) => !prev)}
						className={`tp-studio-header-btn !hidden sm:!inline-flex ${
							doctorDiscountPercent > 0 ? "!bg-[var(--primary-soft)] !text-[var(--primary)]" : ""
						}`}
						title="Скидка врача до 100%"
						data-testid="toggle-discount-btn"
						leftIcon={<Percent className="w-4 h-4 shrink-0" />}
					>
						<span>{doctorDiscountPercent > 0 ? `Скидка ${doctorDiscountPercent}%` : "Скидка"}</span>
					</DenteButton>

					{/* Печать плана (Мандат 8e: ровно одна лаконичная кнопка в шапке) */}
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

					{/* Закрытие модалки */}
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

			{/* Панель скидки врача: свобода скидки до 100% без паролей */}
			{isDiscountBarOpen && (
				<div className="px-4 sm:px-6 py-2.5 bg-[var(--paper-soft)] border-b border-[var(--line)] flex items-center gap-3 flex-wrap text-xs" data-testid="doctor-discount-bar">
					<span className="font-bold text-[var(--ink)]">Скидка врача:</span>
					<div className="flex items-center gap-1.5 flex-wrap">
						{DISCOUNT_PRESETS.map((pct) => (
							<DenteButton
								key={pct}
								variant="secondary"
								size="sm"
								onClick={() => setDoctorDiscountPercent(pct)}
								className={doctorDiscountPercent === pct ? "!bg-[var(--primary-soft)] !text-[var(--primary)] !border-[var(--primary)] font-bold" : ""}
							>
								{pct === 100 ? "100% (Гарантия)" : `${pct}%`}
							</DenteButton>
						))}
					</div>
					{doctorDiscountPercent > 0 && <span className="text-[var(--primary)] font-semibold ml-auto">Применена скидка {doctorDiscountPercent}% на все варианты</span>}
				</div>
			)}
		</>
	);
};
