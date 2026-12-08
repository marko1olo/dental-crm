import { Activity, ChevronDown, ChevronUp } from "lucide-react";
import React, { useState } from "react";
import { formatShortDate, type WarrantyCalculationResult, type WarrantyRiskFactors } from "../../warrantyEngine.js";
import { DenteButton } from "../../../ui";

export interface WarrantyRiskFactorsPanelProps {
	riskFactors: WarrantyRiskFactors;
	onRiskFactorsChange: React.Dispatch<React.SetStateAction<WarrantyRiskFactors>>;
	calculation: WarrantyCalculationResult;
}

const parseSmoking = (v: string): WarrantyRiskFactors["smoking"] =>
	v === "light" || v === "heavy" ? v : "none";

const parseDiabetes = (v: string): WarrantyRiskFactors["diabetes"] =>
	v === "compensated" || v === "decompensated" ? v : "none";

const parsePeriodontitis = (v: string): WarrantyRiskFactors["periodontitis"] =>
	v === "mild" || v === "moderate" || v === "severe" ? v : "none";

export const WarrantyRiskFactorsPanel: React.FC<WarrantyRiskFactorsPanelProps> = ({
	riskFactors,
	onRiskFactorsChange,
	calculation,
}) => {
	const [isExpanded, setIsExpanded] = useState(false);

	const riskBadgeText =
		calculation.riskLevel === "low"
			? "Низкий риск"
			: calculation.riskLevel === "moderate"
				? "Умеренный риск"
				: calculation.riskLevel === "high"
					? "Высокий риск"
					: "Критический риск";

	const hasNonStandardFactors =
		riskFactors.hygieneScore > 1.2 ||
		riskFactors.bruxism ||
		riskFactors.smoking !== "none" ||
		riskFactors.diabetes !== "none" ||
		riskFactors.malocclusion ||
		riskFactors.periodontitis !== "none";

	return (
		<div className="warranty-card-section warranty-risk-accordion-card">
			<div
				className="warranty-risk-accordion-header"
				onClick={() => setIsExpanded(!isExpanded)}
				role="button"
				tabIndex={0}
				aria-expanded={isExpanded}
				onKeyDown={(e) => {
					if (e.key === "Enter" || e.key === " ") {
						e.preventDefault();
						setIsExpanded(!isExpanded);
					}
				}}
			>
				<div className="warranty-risk-header-left">
					<Activity className="w-4 h-4 text-[var(--primary)] shrink-0" strokeWidth={1.75} />
					<span className="font-semibold text-sm text-[var(--ink)] truncate">
						<span className="md:hidden">Факторы риска</span>
						<span className="hidden md:inline">Клинические условия и факторы риска:</span>
					</span>
					<span className={`warranty-risk-score-badge whitespace-nowrap ${calculation.riskLevel}`}>
						<span className="md:hidden">{Math.round(calculation.totalRiskMultiplier * 100)}%</span>
						<span className="hidden md:inline">{riskBadgeText} ({Math.round(calculation.totalRiskMultiplier * 100)}%)</span>
					</span>
					{hasNonStandardFactors && (
						<span className="text-xs px-2 py-0.5 rounded-full bg-[var(--warn-bg,rgba(245,158,11,0.15))] text-[var(--warn-fg,#d97706)] font-medium">
							Особые условия
						</span>
					)}
				</div>

				<div className="warranty-risk-header-right">
					<span className="text-xs text-[var(--ink-muted)] hidden md:inline">
						Гарантия: {calculation.adjustedWarrantyMonths} мес. • Срок службы: {Math.round(calculation.adjustedServiceLifeMonths / 12)} лет
					</span>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={(e) => {
							e.stopPropagation();
							setIsExpanded(!isExpanded);
						}}
						rightIcon={
							isExpanded ? (
								<ChevronUp className="w-3.5 h-3.5" strokeWidth={1.75} />
							) : (
								<ChevronDown className="w-3.5 h-3.5" strokeWidth={1.75} />
							)
						}
					>
						{isExpanded ? "Свернуть" : <><span className="md:hidden">Настроить</span><span className="hidden md:inline">Настроить риски</span></>}
					</DenteButton>
				</div>
			</div>

			{isExpanded && (
				<div className="warranty-risk-expanded-body">
					<div className="warranty-risk-factors-grid">
						{/* 1. OHI-S Индекс гигиены */}
						<div className="warranty-slider-wrap">
							<div className="flex justify-between text-xs">
								<span className="warranty-label">Индекс гигиены OHI-S:</span>
								<strong className="text-[var(--primary)]">{riskFactors.hygieneScore.toFixed(1)}</strong>
							</div>
							<input
								type="range"
								min="0.0"
								max="3.0"
								step="0.1"
								value={riskFactors.hygieneScore}
								onChange={(e) =>
									onRiskFactorsChange((prev) => ({
										...prev,
										hygieneScore: Number.parseFloat(e.target.value),
									}))
								}
								className="w-full accent-[var(--primary)]"
							/>
							<div className="warranty-slider-labels">
								<span>0.0 (Отл.)</span>
								<span>1.2 (Норма)</span>
								<span>1.8 (Удовл.)</span>
								<span>3.0 (Плохо)</span>
							</div>
						</div>

						{/* 2. Бруксизм & Защитная каппа */}
						<div className="flex flex-col gap-2">
							<div className="warranty-toggle-row">
								<span>Бруксизм и гипертонус</span>
								<DenteButton
									variant={riskFactors.bruxism ? "secondary" : "ghost"}
									size="sm"
									role="switch"
									aria-checked={riskFactors.bruxism}
									aria-label="Бруксизм"
									onClick={() => onRiskFactorsChange((prev) => ({ ...prev, bruxism: !prev.bruxism }))}
									className={riskFactors.bruxism ? "border-[var(--primary)] bg-[var(--paper-soft)]" : ""}
								>
									{riskFactors.bruxism ? "Да" : "Нет"}
								</DenteButton>
							</div>
							{riskFactors.bruxism && (
								<div className="warranty-toggle-row pl-3.5 bg-[var(--paper-soft)]">
									<span>Ношение защитной каппы</span>
									<DenteButton
										variant={riskFactors.nightGuardUsed ? "secondary" : "ghost"}
										size="sm"
										role="switch"
										aria-checked={Boolean(riskFactors.nightGuardUsed)}
										aria-label="Ночная каппа"
										onClick={() =>
											onRiskFactorsChange((prev) => ({
												...prev,
												nightGuardUsed: !prev.nightGuardUsed,
												nightGuardPrescribed: true,
											}))
										}
										className={riskFactors.nightGuardUsed ? "border-[var(--primary)] bg-[var(--paper)]" : ""}
									>
										{riskFactors.nightGuardUsed ? "Да" : "Нет"}
									</DenteButton>
								</div>
							)}
							<div className="warranty-toggle-row">
								<span>Травматический прикус</span>
								<DenteButton
									variant={riskFactors.malocclusion ? "secondary" : "ghost"}
									size="sm"
									role="switch"
									aria-checked={riskFactors.malocclusion}
									aria-label="Малокклюзия"
									onClick={() => onRiskFactorsChange((prev) => ({ ...prev, malocclusion: !prev.malocclusion }))}
									className={riskFactors.malocclusion ? "border-[var(--primary)] bg-[var(--paper-soft)]" : ""}
								>
									{riskFactors.malocclusion ? "Да" : "Нет"}
								</DenteButton>
							</div>
						</div>

						{/* 3. Курение, Диабет, Пародонтит */}
						<div className="flex flex-col gap-2">
							<div className="warranty-form-group">
								<label className="warranty-label">Статус курения табака</label>
								<select
									className="warranty-select"
									value={riskFactors.smoking}
									onChange={(e) =>
										onRiskFactorsChange((prev) => ({
											...prev,
											smoking: parseSmoking(e.target.value),
										}))
									}
								>
									<option value="none">Не курит (0 сигарет)</option>
									<option value="light">Умеренно (до 10 сиг./сутки)</option>
									<option value="heavy">Интенсивно (&gt; 10 сиг./сутки)</option>
								</select>
							</div>

							<div className="warranty-form-group">
								<label className="warranty-label">Сахарный диабет</label>
								<select
									className="warranty-select"
									value={riskFactors.diabetes}
									onChange={(e) =>
										onRiskFactorsChange((prev) => ({
											...prev,
											diabetes: parseDiabetes(e.target.value),
										}))
									}
								>
									<option value="none">Отсутствует</option>
									<option value="compensated">Компенсированный (HbA1c &lt; 7%)</option>
									<option value="decompensated">Декомпенсированный (HbA1c &ge; 7%)</option>
								</select>
							</div>

							<div className="warranty-form-group">
								<label className="warranty-label">Заболевания пародонта</label>
								<select
									className="warranty-select"
									value={riskFactors.periodontitis}
									onChange={(e) =>
										onRiskFactorsChange((prev) => ({
											...prev,
											periodontitis: parsePeriodontitis(e.target.value),
										}))
									}
								>
									<option value="none">Пародонт здоров (интактен)</option>
									<option value="mild">Пародонтит легкой степени</option>
									<option value="moderate">Пародонтит средней степени</option>
									<option value="severe">Тяжелый генерализованный</option>
								</select>
							</div>
						</div>
					</div>

					{/* Итоговый расчет внизу раскрытого аккордеона */}
					<div className="warranty-hud-summary" style={{ marginTop: "10px" }}>
						<div className="warranty-hud-row">
							<span className="lbl">Базовая гарантия:</span>
							<span className="val">{calculation.baseWarrantyMonths} мес.</span>
						</div>
						<div className="warranty-hud-row">
							<span className="lbl">Коэффициент надежности:</span>
							<span className="val">{Math.round(calculation.totalRiskMultiplier * 100)}%</span>
						</div>
						<div className="warranty-hud-row">
							<span className="lbl">Адаптированная гарантия:</span>
							<span className="val highlight">{calculation.adjustedWarrantyMonths} мес.</span>
						</div>
						<div className="warranty-hud-row">
							<span className="lbl">Срок службы:</span>
							<span className="val">
								{calculation.adjustedServiceLifeMonths} мес. ({(calculation.adjustedServiceLifeMonths / 12).toFixed(1)} лет)
							</span>
						</div>
						<div className="warranty-hud-row">
							<span className="lbl">Следующий осмотр:</span>
							<span className="val" style={{ color: "var(--teal)" }}>
								{formatShortDate(calculation.nextCheckupDueDate)}
							</span>
						</div>
					</div>
				</div>
			)}
		</div>
	);
};
