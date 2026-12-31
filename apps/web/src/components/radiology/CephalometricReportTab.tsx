/**
 * DENTE CRM — Cephalometric Analysis Report Tab & Categorized Measurements View
 * Standards: Medical Record, Steiner, Tweed, Downs, Jacobson Wits, Ricketts, McNamara
 * Mandate 8b: Monolith extraction (<= 800 lines).
 */

import {
	Activity,
	Check,
	CheckCircle2,
	Clipboard,
	FileText,
	Layers,
	Printer,
	Save,
	Sparkles,
	Trash2,
} from "lucide-react";
import React from "react";
import { DARKROOM_TOKEN_SCOPE } from "../imaging/darkroomTokens";
import { DenteButton, DenteTextarea } from "../ui";
import {
	CEPHALOMETRIC_LANDMARKS,
	CLASS_I_NORMAL_LANDMARKS_PRESET,
	CLASS_II_DISTAL_LANDMARKS_PRESET,
	CLASS_III_MESIAL_LANDMARKS_PRESET,
	type CephalometricAnalysisResult,
	type LandmarkKey,
	type LandmarkMap,
	getRequiredLandmarksForMeasurement,
} from "../orthodontics/cephalometricMath";

function formatCephMeasurementValue(value: number, unit: "deg" | "mm"): string {
	const formatted = value.toFixed(1).replace(/\.0$/, "").replace(".", ",");
	return unit === "mm" ? `${formatted} мм` : `${formatted}°`;
}

function formatCephNormRange(min: number, max: number, unit: "deg" | "mm"): string {
	const minStr = String(min).replace(".", ",");
	const maxStr = String(max).replace(".", ",");
	return unit === "mm" ? `${minStr}–${maxStr} мм` : `${minStr}–${maxStr}°`;
}

export interface CephalometricReportTabProps {
	readonly currentEffectiveProtocolText: string;
	readonly onInsertToChart: () => void;
	readonly onSaveConsultationWithoutCeph: () => void;
	readonly onCopyText: () => void;
	readonly copied: boolean;
}

export function CephalometricReportTab({
	currentEffectiveProtocolText,
	onInsertToChart,
	onSaveConsultationWithoutCeph,
	onCopyText,
	copied,
}: CephalometricReportTabProps) {
	return (
		<div className="flex-1 flex flex-col p-3 sm:p-4 overflow-y-auto bg-[var(--paper)]">
			<div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
				<div className="flex items-center gap-2 min-w-0">
					<FileText size={20} className="text-[var(--primary-text)] shrink-0" />
					<span className="text-sm font-bold text-[var(--ink)] min-w-0 break-words">
						Предпросмотр протокола для карты
					</span>
				</div>
				<div className="flex items-center gap-2">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => {
							if (typeof window !== "undefined") {
								window.print();
							}
						}}
						data-testid="btn-print-ceph-protocol"
						className="px-3 text-[13px] bg-[var(--paper-soft)] hover:bg-[var(--paper-strong)]"
						title="Распечатать протокол ТРГ для медицинской карты"
						leftIcon={<Printer size={14} />}
					>
						<span>Печать заключения</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onCopyText}
						className="px-3 text-[13px] bg-[var(--paper-soft)] hover:bg-[var(--paper-strong)]"
						leftIcon={copied ? <Check size={14} className="text-[var(--ok-fg)] shrink-0" /> : <Clipboard size={14} className="text-current shrink-0" />}
					>
						<span>{copied ? "Скопировано" : "Копировать"}</span>
					</DenteButton>
				</div>
			</div>

			<DenteTextarea
				readOnly
				value={currentEffectiveProtocolText}
				aria-label="Текст протокола ТРГ для медицинской карты"
				rows={14}
				containerClassName="flex-1"
				className="min-h-[320px] font-mono text-xs sm:text-sm resize-none leading-relaxed"
			/>

			<div className="mt-3 pt-3 border-t border-[var(--line)] flex flex-col gap-2">
				<DenteButton
					type="button"
					variant="primary"
					onClick={onInsertToChart}
					className="w-full h-10 py-2 px-4 font-bold text-[13px]"
					leftIcon={<Sparkles size={16} />}
				>
					<span>Вставить в ортодонтическую карту</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					onClick={onSaveConsultationWithoutCeph}
					data-testid="tab3-save-consultation-without-ceph-btn"
					className="w-full py-1.5 px-3 bg-[var(--warning-soft)] hover:brightness-105 text-[var(--warning-ink)] border-[var(--warning-line)] font-semibold text-[13px]"
					leftIcon={<Save size={15} />}
				>
					<span>Сохранить консультацию без полного ТРГ-расчёта</span>
				</DenteButton>
				<p className="text-xs text-[var(--ink-muted)] text-center m-0 min-w-0 break-words">
					Текст и угловые расчёты будут добавлены в дневник приёма и карту пациента
				</p>
			</div>
		</div>
	);
}

export interface CephalometricMeasurementsCategoriesProps {
	readonly analysis: CephalometricAnalysisResult;
	readonly landmarks: LandmarkMap;
}

export function CephalometricMeasurementsCategories({
	analysis,
	landmarks,
}: CephalometricMeasurementsCategoriesProps) {
	const renderCategorySection = (
		title: string,
		category: "sagittal" | "vertical" | "dental",
	) => {
		const items = analysis.measurements.filter((m) => {
			if (category === "sagittal") return m.category === "skeletal_sagittal";
			if (category === "vertical") return m.category === "skeletal_vertical";
			return (
				m.category === "dental_upper" ||
				m.category === "dental_lower" ||
				m.category === "interincisal"
			);
		});
		return (
			<div>
				<div className="text-xs font-semibold text-[var(--ink-muted)] mb-2.5">
					{title}
				</div>
				<div className="space-y-2">
					{items.map((m) => {
						const isValValid = m.value !== null && Number.isFinite(m.value);
						const missingKeys = getRequiredLandmarksForMeasurement(m.id).filter((k) => !landmarks[k]);
						const normText = formatCephNormRange(m.normMin, m.normMax, m.unit);
						return (
							<div
								key={m.id}
								className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex items-center justify-between gap-3 min-h-[52px]"
							>
								<div className="min-w-0">
									<div className="text-sm font-bold text-[var(--ink)] min-w-0 break-words">
										{m.nameRu}
									</div>
									<div className="text-xs text-[var(--ink-muted)] mt-0.5 min-w-0 break-words">
										{m.clinicalInterpretation} · Норма: <span className="font-bold text-[var(--ink)] font-mono tabular-nums">{normText}</span>
									</div>
								</div>
								<div className="text-right shrink-0 flex flex-col items-end gap-1">
									<div
										className={`text-base font-black font-mono tabular-nums ${
											isValValid
												? m.status === "normal"
													? "text-[var(--success-ink)]"
													: m.status === "deviation_high"
														? "text-[var(--danger-ink)]"
														: m.status === "deviation_low"
															? "text-[var(--primary-text)]"
															: "text-[var(--ink-muted)]"
												: "text-[var(--ink-muted)]"
										}`}
									>
										{isValValid && m.value !== null ? formatCephMeasurementValue(m.value, m.unit) : "—"}
									</div>
									<span
										className={`text-xs font-semibold px-2.5 py-1 rounded-lg border ${
											isValValid
												? m.status === "normal"
													? "bg-[var(--success-soft)] text-[var(--success-ink)] border-[var(--success-line)]"
													: m.status === "deviation_high"
														? "bg-[var(--danger-soft)] text-[var(--danger-ink)] border-[var(--danger-line)]"
														: m.status === "deviation_low"
															? "bg-[var(--teal-surface)] text-[var(--primary-text)] border-[var(--teal-border)]"
															: "bg-[var(--paper)] text-[var(--ink-muted)] border-[var(--line)]"
												: "bg-[var(--warning-soft)] text-[var(--warning-ink)] border-[var(--warning-line)]"
										}`}
									>
										{isValValid
											? m.status === "normal"
												? "Норма"
												: m.status === "deviation_high"
													? "Увеличен"
													: m.status === "deviation_low"
														? "Уменьшен"
														: "Не задано"
											: missingKeys.length > 0
												? `Ожидает: ${missingKeys.join(", ")}`
												: "Нет точек"}
									</span>
								</div>
							</div>
						);
					})}
				</div>
			</div>
		);
	};

	return (
		<div className="space-y-4 flex-1 overflow-y-auto pr-1">
			{renderCategorySection("1. Сагиттальные параметры (Steiner, Downs, Jacobson, McNamara)", "sagittal")}
			{renderCategorySection("2. Вертикальные параметры и тип роста (Tweed, Steiner, Downs, Ricketts)", "vertical")}
			{renderCategorySection("3. Дентальные параметры резцов (Steiner, Tweed)", "dental")}
		</div>
	);
}

export interface CephalometricMobileAccordionProps {
	readonly analysis: CephalometricAnalysisResult;
	readonly landmarks: LandmarkMap;
	readonly activeTargetKey: LandmarkKey | null;
	readonly onSelectTargetKey: (key: LandmarkKey) => void;
}

export function CephalometricMobileAccordion({
	analysis,
	landmarks,
	activeTargetKey,
	onSelectTargetKey,
}: CephalometricMobileAccordionProps) {
	return (
		<details
			data-radiology-darkroom="true"
			style={{ ...DARKROOM_TOKEN_SCOPE, colorScheme: "dark" }}
			className="lg:hidden mt-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] overflow-hidden group shrink-0"
		>
			<summary className="px-3.5 py-2.5 bg-[var(--paper-soft)] font-bold text-xs flex items-center justify-between cursor-pointer select-none text-[var(--ink-2)] hover:text-[var(--ink)] transition-colors min-h-[44px]">
				<div className="flex items-center gap-2">
					<span className="text-[var(--palette-teal-300)] inline-flex shrink-0">
						<Activity size={14} className="text-current shrink-0" />
					</span>
					<span>Таблица расчётов углов (Steiner, Tweed, Downs, McNamara) и 16 точек</span>
				</div>
				<span className="text-[11px] font-mono font-bold text-[var(--palette-teal-300)] group-open:rotate-180 transition-transform duration-200">
					▼
				</span>
			</summary>
			<div className="p-3 space-y-3 max-h-[320px] overflow-y-auto">
				<div className="p-2.5 rounded-lg bg-[rgba(94,234,212,0.12)] border border-[rgba(94,234,212,0.35)] text-xs">
					<div className="font-bold text-[var(--palette-teal-200)]">{analysis.diagnosis.skeletalClassRu}</div>
					<div className="text-[11px] text-[var(--ink-2)] mt-0.5">{analysis.diagnosis.summaryRu}</div>
				</div>

				<div className="space-y-1.5">
					<div className="text-[11px] font-bold text-[var(--ink-muted)]">
						Основные углы и параметры
					</div>
					<div className="grid grid-cols-1 gap-1.5">
						{analysis.measurements.map((m) => {
							const isValValid = m.value !== null && Number.isFinite(m.value);
							const missingKeys = getRequiredLandmarksForMeasurement(m.id).filter((k) => !landmarks[k]);
							const normText = formatCephNormRange(m.normMin, m.normMax, m.unit);
							return (
								<div
									key={m.id}
									className="p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] flex items-center justify-between text-xs"
								>
									<div className="min-w-0 pr-2">
										<div className="font-bold text-[var(--ink)] truncate">{m.nameRu}</div>
										<div className="text-[10px] text-[var(--ink-muted)] truncate">
											{m.clinicalInterpretation} · Норма: {normText}
										</div>
									</div>
									<div className="text-right shrink-0 flex items-center gap-1.5">
										<span className="font-mono tabular-nums font-black text-xs text-[var(--ink)]">
											{isValValid && m.value !== null ? formatCephMeasurementValue(m.value, m.unit) : "—"}
										</span>
										<span
											className={`text-[9px] font-black px-1.5 py-0.5 rounded ${
												isValValid
													? m.status === "normal"
														? "bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[rgba(74,222,128,0.4)]"
														: m.status === "deviation_high"
															? "bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[rgba(248,113,113,0.4)]"
															: m.status === "deviation_low"
																? "bg-[var(--teal-surface)] text-[var(--palette-teal-200)] border border-[rgba(94,234,212,0.45)]"
																: "bg-[var(--paper)] text-[var(--ink-muted)] border border-[var(--line)]"
													: "bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[rgba(251,191,36,0.4)]"
											}`}
										>
											{isValValid
												? m.status === "normal"
													? "Норма"
													: m.status === "deviation_high"
														? "Увелич."
														: m.status === "deviation_low"
															? "Уменьш."
															: "—"
												: missingKeys.length > 0
													? `Ждёт: ${missingKeys.join(",")}`
													: "—"}
										</span>
									</div>
								</div>
							);
						})}
					</div>
				</div>

				<div className="space-y-1.5 pt-1 border-t border-[var(--line)]">
					<div className="text-[11px] font-bold text-[var(--ink-muted)] flex items-center justify-between">
						<span>16 анатомических ориентиров</span>
						<span className="text-[var(--palette-teal-300)] font-mono font-black">
							{analysis.placedCount}/16
						</span>
					</div>
					<div className="grid grid-cols-2 gap-1">
						{CEPHALOMETRIC_LANDMARKS.map((lm) => {
							const isPlaced = landmarks[lm.key] !== undefined;
							const isTarget = activeTargetKey === lm.key;
							return (
								<DenteButton
									key={lm.key}
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => onSelectTargetKey(lm.key)}
									className={`h-auto p-1.5 rounded-lg border justify-start text-left gap-1.5 text-[11px] min-h-[36px] ${
										isTarget
											? "bg-[rgba(94,234,212,0.16)] border-[var(--palette-teal-300)] text-[var(--palette-teal-200)] ring-1 ring-[rgba(94,234,212,0.5)] hover:bg-[rgba(94,234,212,0.22)]"
											: isPlaced
												? "bg-[var(--paper-soft)] border-[var(--line-strong)] text-[var(--ink-2)] hover:bg-[var(--palette-graphite-750)]"
												: "bg-[var(--paper)] border-dashed border-[var(--line)] text-[var(--ink-muted)] hover:bg-[var(--paper-soft)]"
									}`}
									rightIcon={
										isPlaced ? (
											<span className="text-[var(--ok-fg)] inline-flex shrink-0">
												<Check size={11} className="text-current shrink-0" />
											</span>
										) : undefined
									}
								>
									<span
										className="w-5 h-5 rounded flex items-center justify-center font-black text-[10px] shrink-0 text-white"
										style={{ backgroundColor: lm.color }}
									>
										{lm.code}
									</span>
									<span className="truncate flex-1 font-semibold">{lm.nameRu}</span>
								</DenteButton>
							);
						})}
					</div>
				</div>
			</div>
		</details>
	);
}

export interface CephalometricPresetsBarProps {
	readonly onApplyPreset: (preset: LandmarkMap, label: string) => void;
	readonly onResetLandmarks: () => void;
	readonly variant: "header" | "tab1" | "tab2";
}

export function CephalometricPresetsBar({
	onApplyPreset,
	onResetLandmarks,
	variant,
}: CephalometricPresetsBarProps) {
	if (variant === "header") {
		return (
			<div
				className="hidden md:flex items-center gap-1 bg-[var(--paper-soft)] p-1 rounded-xl border border-[var(--line)] shrink-0 mr-1"
				data-testid="header-ceph-presets-bar"
			>
				<span className="text-[11px] font-bold text-[var(--ink-muted)] px-1.5 whitespace-nowrap">
					Пресеты:
				</span>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => onApplyPreset(CLASS_I_NORMAL_LANDMARKS_PRESET, "★ I Класс (Норма)")}
					data-testid="header-preset-class-1"
					className="bg-[var(--success-soft)] hover:bg-[var(--success-soft)]/80 text-[var(--success)] border-[var(--success-line)] text-[12.5px] font-semibold gap-1 shadow-2xs"
					title="★ I Класс (Норма) — выставляет все 16 ориентиров по анатомической норме I класса"
					leftIcon={<Sparkles size={13} className="text-[var(--success)] shrink-0" />}
				>
					<span>★ I Класс (Норма)</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => onApplyPreset(CLASS_II_DISTAL_LANDMARKS_PRESET, "II Класс (Дистальный)")}
					data-testid="header-preset-class-2"
					className="bg-[var(--warning-soft)] hover:bg-[var(--warning-soft)]/80 text-[var(--warning)] border-[var(--warning-line)] text-[12.5px] font-semibold gap-1 shadow-2xs"
					title="II Класс (Дистальный) — выставляет ориентиры дистального прикуса"
				>
					<span>II Класс (Дистальный)</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => onApplyPreset(CLASS_III_MESIAL_LANDMARKS_PRESET, "III Класс (Мезиальный)")}
					data-testid="header-preset-class-3"
					className="bg-[var(--teal-surface)] hover:bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)] text-[12.5px] font-semibold gap-1 shadow-2xs"
					title="III Класс (Мезиальный) — выставляет ориентиры мезиального прикуса"
				>
					<span>III Класс (Мезиальный)</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onResetLandmarks}
					data-testid="header-preset-clear"
					className="hover:bg-[var(--danger-soft)] text-[var(--ink-muted)] hover:text-[var(--danger)] hover:border-[var(--danger-soft)] text-[12.5px] gap-1 shadow-2xs"
					title="Очистить разметку ориентиров для ручной укладки"
					leftIcon={<Trash2 size={12} className="text-[var(--ink-muted)] shrink-0" />}
				>
					<span>Очистить разметку</span>
				</DenteButton>
			</div>
		);
	}

	if (variant === "tab1") {
		return (
			<div
				className="mb-3.5 p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] shrink-0 flex flex-col gap-2"
				data-testid="tab1-ceph-presets-toolbar"
			>
				<div className="flex items-center justify-between gap-2">
					<div className="flex items-center gap-1.5 min-w-0">
						<Sparkles size={14} className="text-[var(--primary-text)] shrink-0" />
						<span className="text-xs font-semibold text-[var(--primary-text)] truncate">
							Клинические пресеты:
						</span>
					</div>
					<span className="text-[11.5px] text-[var(--ink-muted)] shrink-0 hidden sm:inline">
						Норма и патология
					</span>
				</div>

				<div className="grid grid-cols-2 gap-2">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onApplyPreset(CLASS_I_NORMAL_LANDMARKS_PRESET, "I Класс (Норма)")}
						data-testid="tab1-preset-class-1"
						className="bg-[var(--success-soft)] hover:brightness-105 text-[var(--success-ink)] border-[var(--success-line)] text-[12.5px] font-semibold"
						title="I Класс (Норма) — выставляет все 16 ориентиров по анатомической норме I класса"
						leftIcon={<Sparkles size={13} className="text-[var(--success-ink)] shrink-0" />}
					>
						<span>I Класс (Норма)</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onApplyPreset(CLASS_II_DISTAL_LANDMARKS_PRESET, "II Класс (Дистальный)")}
						data-testid="tab1-preset-class-2"
						className="bg-[var(--warning-soft)] hover:brightness-105 text-[var(--warning-ink)] border-[var(--warning-line)] text-[12.5px] font-semibold"
						title="II Класс (Дистальный) — выставляет ориентиры дистального прикуса"
					>
						<span>II Класс (Дистальный)</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onApplyPreset(CLASS_III_MESIAL_LANDMARKS_PRESET, "III Класс (Мезиальный)")}
						data-testid="tab1-preset-class-3"
						className="bg-[var(--teal-surface)] hover:bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)] text-[12.5px] font-semibold"
						title="III Класс (Мезиальный) — выставляет ориентиры мезиального прикуса"
					>
						<span>III Класс (Мезиальный)</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onResetLandmarks}
						data-testid="tab1-preset-clear"
						className="bg-[var(--paper-soft)] hover:bg-[var(--bad-bg)] hover:border-[var(--bad-line)] text-[var(--ink-muted)] hover:text-[var(--bad-fg)] text-[12.5px] shadow-none"
						title="Очистить разметку ориентиров для ручной укладки"
						leftIcon={<Trash2 size={13} className="text-current shrink-0" />}
					>
						<span>Очистить разметку</span>
					</DenteButton>
				</div>
			</div>
		);
	}

	return (
		<div className="mb-3 p-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] flex flex-col gap-2 shrink-0">
			<div className="text-xs font-bold text-[var(--ink)] flex items-center justify-between">
				<span>Ввод по протоколу лаборатории:</span>
				<span className="text-[11.5px] text-[var(--ink-muted)]">Пикассо / Золотое Сечение / КЛКТ</span>
			</div>
			<div className="grid grid-cols-2 gap-2">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => onApplyPreset(CLASS_I_NORMAL_LANDMARKS_PRESET, "I Класс (Норма)")}
					className="bg-[var(--ok-bg)] hover:brightness-105 text-[var(--ok-fg)] border-[var(--ok-border)] text-[12.5px] font-semibold"
					data-testid="btn-ceph-preset-class-1"
					title="I Класс (Норма) — выставляет все 16 ориентиров по анатомической норме I класса"
					leftIcon={<Sparkles size={12} className="text-current shrink-0" />}
				>
					<span>I Класс (Норма)</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => onApplyPreset(CLASS_II_DISTAL_LANDMARKS_PRESET, "II Класс (Дистальный)")}
					className="bg-[var(--warn-bg)] hover:brightness-105 text-[var(--warn-fg)] border-[var(--warn-border)] text-[12.5px] font-semibold"
					data-testid="btn-ceph-preset-class-2"
					title="II Класс (Дистальный) — выставляет ориентиры дистального прикуса"
				>
					<span>II Класс (Дистальный)</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => onApplyPreset(CLASS_III_MESIAL_LANDMARKS_PRESET, "III Класс (Мезиальный)")}
					className="bg-[var(--teal-surface)] hover:bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)] text-[12.5px] font-semibold"
					data-testid="btn-ceph-preset-class-3"
					title="III Класс (Мезиальный) — выставляет ориентиры мезиального прикуса"
				>
					<span>III Класс (Мезиальный)</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onResetLandmarks}
					className="bg-[var(--paper-soft)] hover:bg-[var(--bad-bg)] hover:border-[var(--bad-line)] text-[var(--ink-muted)] hover:text-[var(--bad-fg)] text-[12.5px] shadow-none"
					data-testid="btn-ceph-preset-clear"
					title="Очистить разметку ориентиров для ручной укладки"
					leftIcon={<Trash2 size={12} className="text-current shrink-0" />}
				>
					<span>Очистить разметку</span>
				</DenteButton>
			</div>
		</div>
	);
}

export interface CephalometricLandmarksListProps {
	readonly landmarks: LandmarkMap;
	readonly isImageLoaded: boolean;
	readonly activeTargetKey: LandmarkKey | null;
	readonly onSelectLandmark: (key: LandmarkKey) => void;
}

export function CephalometricLandmarksList({
	landmarks,
	isImageLoaded,
	activeTargetKey,
	onSelectLandmark,
}: CephalometricLandmarksListProps) {
	return (
		<div className="space-y-2 flex-1 overflow-y-auto pr-1 pb-4">
			{CEPHALOMETRIC_LANDMARKS.map((lm) => {
				const isPlaced = isImageLoaded && landmarks[lm.key] !== undefined;
				const isTarget = isImageLoaded && activeTargetKey === lm.key;

				return (
					<DenteButton
						key={lm.key}
						type="button"
						variant="secondary"
						onClick={() => onSelectLandmark(lm.key)}
						className={`w-full h-auto text-left p-3 rounded-xl justify-between gap-3 min-h-[52px] whitespace-normal ${
							isTarget
								? "bg-[var(--teal-surface)] border-[var(--primary)] shadow-md ring-1 ring-[var(--primary)]/30 hover:bg-[var(--teal-surface)]"
								: isPlaced
									? "hover:border-[var(--primary)]"
									: "opacity-90 hover:opacity-100"
						}`}
					>
						<div className="flex items-center gap-3 min-w-0">
							<div
								className="w-9 h-9 rounded-xl flex items-center justify-center font-black text-xs shrink-0 text-[var(--primary-fg)] shadow-sm"
								style={{ backgroundColor: isImageLoaded ? lm.color : "var(--muted)" }}
							>
								{lm.code}
							</div>
							<div className="min-w-0">
								<div className="text-sm font-bold text-[var(--ink)] min-w-0 break-words">
									{lm.nameRu}
								</div>
								<div className="text-xs font-medium text-[var(--ink-muted)] min-w-0 break-words leading-snug">
									{lm.anatomicalDescription}
								</div>
							</div>
						</div>

						<div className="shrink-0 flex items-center gap-1.5">
							{isPlaced ? (
								<span className="text-xs font-bold text-[var(--primary-text)] bg-[var(--teal-surface)] px-2.5 py-1 rounded-lg border border-[var(--teal-border)] flex items-center gap-1">
									<Check size={13} /> Задана
								</span>
							) : (
								<span className="text-xs font-semibold text-[var(--ink-muted)] bg-[var(--paper-soft)] px-2.5 py-1 rounded-lg border border-[var(--line)]">
									Не задана
								</span>
							)}
						</div>
					</DenteButton>
				);
			})}
		</div>
	);
}

export interface CephalometricMobileNavProps {
	readonly mobileView: "canvas" | "landmarks" | "metrics" | "report";
	readonly onSelectView: (view: "canvas" | "landmarks" | "metrics" | "report") => void;
	readonly placedCount: number;
	readonly isImageLoaded: boolean;
	readonly isComplete: boolean;
}

export function CephalometricMobileNav({
	mobileView,
	onSelectView,
	placedCount,
	isImageLoaded,
	isComplete,
}: CephalometricMobileNavProps) {
	return (
		<div className="lg:hidden flex items-center gap-1 bg-[var(--paper)] border-b border-[var(--line)] p-1.5 shrink-0 overflow-x-auto flex-nowrap whitespace-nowrap scrollbar-none">
			<DenteButton
				type="button"
				variant={mobileView === "canvas" ? "primary" : "secondary"}
				size="sm"
				onClick={() => onSelectView("canvas")}
				className={`min-h-[44px] min-w-max px-3 py-1.5 text-xs font-bold shrink-0 ${
					mobileView === "canvas"
						? "shadow-md font-extrabold"
						: "bg-[var(--paper-soft)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
				}`}
				data-testid="ceph-mobile-tab-canvas"
				leftIcon={<Layers size={14} />}
			>
				<span>Снимок / Разметка</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant={mobileView === "landmarks" ? "primary" : "secondary"}
				size="sm"
				onClick={() => onSelectView("landmarks")}
				className={`min-h-[44px] min-w-max px-3 py-1.5 text-xs font-bold shrink-0 ${
					mobileView === "landmarks"
						? "shadow-md font-extrabold"
						: "bg-[var(--paper-soft)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
				}`}
				data-testid="ceph-mobile-tab-landmarks"
			>
				<span>16 ориентиров (Точки: {isImageLoaded ? placedCount : 0}/16)</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant={mobileView === "metrics" ? "primary" : "secondary"}
				size="sm"
				onClick={() => onSelectView("metrics")}
				className={`min-h-[44px] min-w-max px-3 py-1.5 text-xs font-bold shrink-0 ${
					mobileView === "metrics"
						? "shadow-md font-extrabold"
						: "bg-[var(--paper-soft)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
				} ${!isImageLoaded ? "opacity-60 cursor-not-allowed" : ""}`}
				data-testid="ceph-mobile-tab-metrics"
				rightIcon={isImageLoaded && isComplete ? <CheckCircle2 size={13} className="text-[var(--success-ink)] shrink-0" /> : undefined}
			>
				<span>Расчёт углов (Анализ)</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant={mobileView === "report" ? "primary" : "secondary"}
				size="sm"
				onClick={() => onSelectView("report")}
				className={`min-h-[44px] min-w-max px-3 py-1.5 text-xs font-bold shrink-0 ${
					mobileView === "report"
						? "shadow-md font-extrabold"
						: "bg-[var(--paper-soft)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
				}`}
				data-testid="ceph-mobile-tab-report"
				leftIcon={<FileText size={14} />}
			>
				<span>Медицинская карта</span>
			</DenteButton>
		</div>
	);
}
