/**
 * DENTE CRM — CBCT Contrast & Slice Tuner Header
 * Single Primary CTA, patient switcher, responsive drawer triggers, Apple HIG touch ergonomics.
 * Strict adherence to Mandates 8e, 8am, 8b (< 800 lines).
 */

import React from "react";
import {
	Check,
	Copy,
	Eye,
	Layers,
	Paperclip,
	Sliders,
	X,
} from "lucide-react";
import type { TunerPatientOption } from "../useCbctTunerData";
import { DenteButton, DenteSelect } from "../../../ui";

export interface CbctTunerHeaderProps {
	readonly patients?: readonly TunerPatientOption[] | undefined;
	readonly isPatientsLoading?: boolean | undefined;
	readonly patientsError?: string | null | undefined;
	readonly selectedPatientId: string;
	readonly onSelectPatientId: (id: string) => void;
	readonly mobileSection: "slices" | "controls";
	readonly onSetMobileSection: (section: "slices" | "controls") => void;
	readonly viewLayout: "stacked" | "columns";
	readonly onToggleViewLayout: () => void;
	readonly onCopyParams: () => void;
	readonly copiedFeedback: boolean;
	readonly onAttachToVisit: () => void;
	readonly attachFeedback: boolean;
	readonly onClose?: (() => void) | undefined;
}

export const CbctTunerHeader: React.FC<CbctTunerHeaderProps> = ({
	patients = [],
	isPatientsLoading = false,
	patientsError = null,
	selectedPatientId,
	onSelectPatientId,
	mobileSection,
	onSetMobileSection,
	viewLayout,
	onToggleViewLayout,
	onCopyParams,
	copiedFeedback,
	onAttachToVisit,
	attachFeedback,
	onClose,
}) => {
	const selectPlaceholder = isPatientsLoading
		? "Загружаем снимки"
		: patientsError
			? "Список недоступен"
			: patients.length === 0
				? "Снимки не найдены"
				: "Выберите снимок КЛКТ";

	return (
		<header className="h-12 border-b border-[var(--line)] bg-[color-mix(in_srgb,var(--palette-graphite-950)_95%,transparent)] px-2 sm:px-3 flex items-center justify-between shrink-0 backdrop-blur-md gap-1.5 z-20">
			{/* Left: 3D Badge + Patient Selector */}
			<div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
				<span className="px-2 py-0.5 rounded bg-[var(--teal-soft)] border border-[var(--palette-teal-400)]/40 text-[var(--palette-teal-200)] text-[10px] font-bold shrink-0">
					3D КЛКТ
				</span>
				<span className="hidden xl:inline text-cyan-400 font-bold text-xs tracking-wide shrink-0">
					Тюнер контраста
				</span>

				<div className="min-w-[130px] sm:min-w-[180px]">
					<DenteSelect
						ariaLabel="Выбор пациента КЛКТ"
						value={selectedPatientId}
						placeholder={selectPlaceholder}
						options={patients.map((p) => ({
							value: p.id,
							label: p.name,
						}))}
						onChange={onSelectPatientId}
						testId="cbct-tuner-patient-select"
					/>
				</div>
			</div>

			{/* Center: Mobile View Switcher (<= 1024px) */}
			<div
				className="flex lg:hidden items-center bg-[var(--palette-graphite-900)] border border-[var(--line)] rounded-lg p-0.5 gap-0.5 shrink-0"
				data-testid="cbct-tuner-mobile-section-switch"
			>
				<DenteButton
					variant="ghost"
					onClick={() => onSetMobileSection("slices")}
					className={`px-2 py-1.5 rounded-md text-[11px] sm:text-xs font-semibold min-h-[36px] min-w-[44px] gap-1 ${
						mobileSection === "slices"
							? "bg-[var(--teal-soft)] text-[var(--palette-teal-200)] border border-[var(--palette-teal-400)] font-bold shadow-xs hover:bg-[var(--teal-soft)]"
							: "text-[var(--palette-graphite-300)] hover:text-[var(--palette-graphite-100)] hover:bg-[var(--palette-graphite-800)]"
					}`}
					data-testid="cbct-tuner-tab-slices"
					leftIcon={<Eye className="w-3.5 h-3.5 text-current shrink-0" />}
				>
					<span>Срезы</span>
				</DenteButton>
				<DenteButton
					variant="ghost"
					onClick={() => onSetMobileSection("controls")}
					className={`px-2 py-1.5 rounded-md text-[11px] sm:text-xs font-semibold min-h-[36px] min-w-[44px] gap-1 ${
						mobileSection === "controls"
							? "bg-[var(--teal-soft)] text-[var(--palette-teal-200)] border border-[var(--palette-teal-400)] font-bold shadow-xs hover:bg-[var(--teal-soft)]"
							: "text-[var(--palette-graphite-300)] hover:text-[var(--palette-graphite-100)] hover:bg-[var(--palette-graphite-800)]"
					}`}
					data-testid="cbct-tuner-tab-controls"
					leftIcon={<Sliders className="w-3.5 h-3.5 text-current shrink-0" />}
				>
					<span>Настройки</span>
				</DenteButton>
			</div>

			{/* Right: Actions (Mandate 8am — Exactly ONE Primary CTA) */}
			<div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
				{/* Layout Toggle: Desktop only */}
				<DenteButton
					variant="secondary"
					onClick={onToggleViewLayout}
					className="hidden md:flex px-2 py-1.5 rounded-md text-xs font-semibold gap-1.5 bg-[var(--palette-graphite-900)] border-[var(--line-strong)] text-[var(--palette-graphite-200)] hover:text-[var(--palette-graphite-100)] hover:border-[var(--palette-teal-400)] hover:bg-[var(--palette-graphite-800)]"
					data-testid="cbct-tuner-layout-toggle"
					title="Переключить компоновку: ОПТГ снизу во всю ширину или две колонки рядом"
					leftIcon={<Layers className="w-3.5 h-3.5 text-cyan-400 shrink-0" />}
				>
					<span className="hidden lg:inline">
						{viewLayout === "stacked" ? "⊟ ОПТГ снизу" : "⊞ Две колонки"}
					</span>
				</DenteButton>

				{/* Copy calibration text (Secondary Ghost / Outline) */}
				<DenteButton
					variant="secondary"
					onClick={onCopyParams}
					className={`p-1.5 sm:px-2.5 py-1.5 rounded-md text-xs font-semibold gap-1.5 min-w-[36px] max-md:min-w-[44px] max-md:min-h-[44px] ${
						copiedFeedback
							? "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-fg)] shadow-xs hover:bg-[var(--ok-bg)]"
							: "bg-[var(--paper-soft)] text-[var(--ink-2)] border-[var(--line)] hover:text-[var(--ink)] hover:border-[var(--line-strong)] hover:bg-[var(--paper)]"
					}`}
					data-testid="cbct-tuner-copy-params-btn"
					title="Скопировать параметры калибровки"
					leftIcon={copiedFeedback ? <Check className="w-3.5 h-3.5 text-current shrink-0" /> : <Copy className="w-3.5 h-3.5 text-current shrink-0" />}
				>
					<span className="hidden sm:inline">
						{copiedFeedback ? "Скопировано!" : "Калибровка"}
					</span>
				</DenteButton>

				{/* EXACTLY ONE PRIMARY CTA BUTTON: Attach slice to visit / clinical card (Mandate 8e, 8am) */}
				<DenteButton
					variant="primary"
					onClick={onAttachToVisit}
					className={`px-2.5 sm:px-3 py-1.5 rounded-md text-xs font-bold gap-1.5 min-w-[44px] shadow-sm ${
						attachFeedback
							? "bg-emerald-600 text-emerald-50 border-emerald-400 hover:bg-emerald-600"
							: ""
					}`}
					data-testid="cbct-tuner-attach-visit-btn"
					title="Прикрепить текущий срез и параметры к визиту пациента"
					leftIcon={attachFeedback ? <Check className="w-3.5 h-3.5 shrink-0" /> : <Paperclip className="w-3.5 h-3.5 shrink-0" />}
				>
					<span className="hidden sm:inline">
						{attachFeedback ? "Срез прикреплен!" : "Прикрепить к визиту"}
					</span>
				</DenteButton>

				{/* Close Modal Button */}
				{onClose && (
					<DenteButton
						variant="ghost"
						onClick={onClose}
						className="p-1.5 rounded-md hover:bg-[var(--palette-graphite-800)] text-[var(--palette-graphite-300)] hover:text-[var(--palette-graphite-100)] min-w-[36px]"
						data-testid="cbct-tuner-close-btn"
						title="Закрыть окно просмотра"
						aria-label="Закрыть окно просмотра"
					>
						<X className="w-4 h-4 shrink-0" />
					</DenteButton>
				)}
			</div>
		</header>
	);
};
