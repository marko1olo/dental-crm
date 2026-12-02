/**
 * StudioModalHeader.tsx — Шапка студии планов лечения (SSOT).
 * Мандаты 8am, 8e, Apple HIG: сенсорные зоны >= 44x44px, свобода скидок врача до 100%,
 * Segmented switcher глубины (Экспресс / Эксперт).
 */

import React from "react";
import { Stethoscope, Percent, Printer, X, Zap, ShieldCheck } from "lucide-react";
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
	readonly onClose: () => void;
}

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
			<header className="tp-studio-header flex items-center justify-between gap-3 px-4 sm:px-6 py-3 border-b border-[var(--line)] bg-[var(--paper-soft)] shrink-0 min-h-[52px]">
				<div className="flex items-center gap-2.5 min-w-0">
					<div className="w-9 h-9 rounded-xl bg-[var(--teal-soft,rgba(13,148,136,0.12))] text-[var(--primary,#0d9488)] flex items-center justify-center shrink-0">
						<Stethoscope className="w-5 h-5" />
					</div>
					<div className="flex flex-col min-w-0">
						<h2 id="treatment-studio-title" className="text-sm sm:text-base font-bold text-[var(--ink)] truncate m-0">
							<span className="sm:hidden">План лечения</span>
							<span className="hidden sm:inline">Комплексный план лечения</span>
						</h2>
						<div className="flex items-center gap-1.5 sm:gap-2 text-xs text-[var(--ink-muted)] truncate">
							<span className="font-semibold text-[var(--ink)] truncate">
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

				<div className="flex items-center gap-2 shrink-0">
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

					{/* Скидка врача до 100% */}
					<DenteButton
						variant="secondary"
						size="md"
						onClick={() => setIsDiscountBarOpen((prev) => !prev)}
						className={`tp-studio-header-btn max-md:min-h-[44px] max-md:min-w-[44px] ${
							doctorDiscountPercent > 0 ? "!bg-[var(--primary-soft)] !text-[var(--primary)] !border-[var(--primary)]" : ""
						}`}
						title="Скидка врача до 100%"
						data-testid="toggle-discount-btn"
						leftIcon={<Percent className="w-4 h-4" />}
					>
						<span className="hidden sm:inline">{doctorDiscountPercent > 0 ? `Скидка ${doctorDiscountPercent}%` : "Скидка врача"}</span>
					</DenteButton>

					{/* Печать плана (Мандат 8e: ровно одна лаконичная кнопка в шапке) */}
					<DenteButton
						variant="secondary"
						size="md"
						onClick={handleExportPdf}
						className="!hidden sm:!inline-flex"
						title="Печать плана и договора"
						data-testid="print-plan-btn"
						id="print-plan-btn"
						leftIcon={<Printer className="w-4 h-4" />}
					>
						Печать плана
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

			{/* Мобильный компактный переключатель глубины (только на <640px) */}
			<div className="sm:hidden flex items-center justify-between px-4 py-2 bg-[var(--paper-soft)] border-b border-[var(--line-subtle)] shrink-0">
				<span className="text-xs font-medium text-[var(--ink-muted)]">Режим сметы:</span>
				<DenteSegmented
					size="sm"
					value={depthMode}
					onChange={setDepthMode}
					ariaLabel="Мобильный режим сметы"
					options={[
						{
							value: "express",
							label: "Экспресс",
							icon: <Zap className="w-3.5 h-3.5" />,
							testId: "depth-mode-express-btn-mobile",
						},
						{
							value: "expert",
							label: "Эксперт",
							icon: <ShieldCheck className="w-3.5 h-3.5" />,
							testId: "depth-mode-expert-btn-mobile",
						},
					]}
				/>
			</div>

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
