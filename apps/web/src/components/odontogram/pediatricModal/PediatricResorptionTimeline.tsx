import React from "react";
import {
	AlertCircle,
	Clock,
	Sparkles,
} from "lucide-react";
import {
	RESORPTION_STAGE_DEFINITIONS,
	calculateEruptionTimelineByAge,
	type EruptionTimelineAnalysis,
} from "@dental/shared";
import { showToast } from "../../GlobalToast";
import { DenteBadge, DenteButton, DenteVirtualTable, type DenteVirtualColumn } from "../../ui";
import { PEDIATRIC_AGE_PRESETS } from "./types";
import { PediatricArchVisualizer } from "./PediatricArchVisualizer";

export interface PediatricResorptionTimelineProps {
	selectedAge: number;
	onSelectAge: (age: number) => void;
	timelineAnalysis: EruptionTimelineAnalysis;
	hasFirstPermanentMolars: boolean;
	upperRow: number[];
	lowerRow: number[];
	onApplyAgeArch?: ((teethNumbers: number[]) => void) | undefined;
}

export const PediatricResorptionTimeline: React.FC<PediatricResorptionTimelineProps> = ({
	selectedAge,
	onSelectAge,
	timelineAnalysis,
	hasFirstPermanentMolars,
	upperRow,
	lowerRow,
	onApplyAgeArch,
}) => {
	return (
		<div className="space-y-6 animate-in fade-in duration-200">
			{/* Age Slider & Preset Bar */}
			<div className="p-4 sm:p-6 rounded-2xl bg-[var(--odontogram-surface,var(--paper-soft,#f8fafc))] dark:bg-slate-950/70 border border-[var(--odontogram-border-subtle,var(--line,#e2e8f0))] dark:border-slate-800 space-y-4">
				<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
					<div>
						<span className="text-xs sm:text-sm font-bold tracking-wider text-[var(--primary,#0d9488)]">
							Калькулятор смены зубов
						</span>
						<h3 className="text-base sm:text-lg font-black text-[var(--odontogram-ink,var(--ink,#0f172a))] dark:text-slate-100">
							Возраст ребенка:{" "}
							<span className="text-[var(--primary,#0d9488)] font-bold">
								{selectedAge.toFixed(1)} лет ({Math.round(selectedAge * 12)} мес.)
							</span>
						</h3>
					</div>

					{/* Stage Badge */}
					<div className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[38px] rounded-xl bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--primary)]/20 text-xs sm:text-sm font-bold">
						<Clock className="w-4 h-4 shrink-0" />
						<span>{timelineAnalysis.stageNameRu}</span>
					</div>
				</div>

				{/* Clinical Age Presets Bar (3-5 years, 6-7 years, 8-10 years, 11-13 years) */}
				<div className="space-y-2">
					<div className="text-xs sm:text-sm font-bold text-[var(--odontogram-ink-muted,var(--muted,#64748b))] dark:text-slate-400">
						Клинические возрастные пресеты:
					</div>
					<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
						{PEDIATRIC_AGE_PRESETS.map((preset) => {
							const isSelected =
								(preset.id === "primary" && selectedAge < 5.5) ||
								(preset.id === "early_mixed" && selectedAge >= 5.5 && selectedAge < 7.5) ||
								(preset.id === "late_mixed" && selectedAge >= 7.5 && selectedAge < 11.0) ||
								(preset.id === "permanent_12y" && selectedAge >= 11.0);
							return (
								<div
									key={preset.id}
									onClick={() => onSelectAge(preset.targetAge)}
									className={`p-3.5 rounded-2xl border-2 transition-all cursor-pointer select-none flex flex-col justify-between ${
										isSelected
											? "border-[var(--primary)] bg-[var(--primary-soft)] shadow-2xs ring-2 ring-[var(--primary)]/20"
											: "border-[var(--odontogram-border-subtle,var(--line,#e2e8f0))] dark:border-slate-800 bg-[var(--odontogram-paper,var(--paper,#ffffff))] dark:bg-slate-900 hover:border-[var(--primary)]/50 hover:bg-[var(--odontogram-surface-hover,var(--paper-strong,#f1f5f9))] dark:hover:bg-slate-800"
									}`}
									data-testid={`pediatric-timeline-card-${preset.id}`}
								>
									<div>
										<div className="flex items-center justify-between gap-1 mb-1">
											<span className="text-xs sm:text-sm font-black text-[var(--odontogram-ink,var(--ink,#0f172a))] dark:text-slate-100">
												{preset.labelRu}
											</span>
											<span className="text-[11px] font-bold px-2 py-0.5 rounded-lg bg-[var(--primary-soft)] text-[var(--primary)]">
												{preset.ageRangeRu}
											</span>
										</div>
										<p className="text-xs text-[var(--odontogram-ink-muted,var(--muted,#64748b))] dark:text-slate-400 font-medium">
											{preset.descriptionRu}
										</p>
									</div>

									<div className="mt-2.5 pt-2 border-t border-[var(--odontogram-border-subtle,var(--line,#e2e8f0))]/60 dark:border-slate-800 flex items-center justify-between gap-2">
										<span className="text-[11px] font-mono font-bold text-[var(--primary)]">
											{preset.targetAge.toFixed(1)} лет
										</span>
										{onApplyAgeArch && (
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												onClick={(e) => {
													e.stopPropagation();
													onSelectAge(preset.targetAge);
													if (preset.teethNumbers) {
														onApplyAgeArch([...preset.teethNumbers]);
													} else {
														const analysis = calculateEruptionTimelineByAge(preset.targetAge);
														onApplyAgeArch([
															...analysis.expectedUpperArchTeeth,
															...analysis.expectedLowerArchTeeth,
														]);
													}
													showToast(
														`Пресет «${preset.labelRu}» (${preset.ageRangeRu}) успешно применен к одонтограмме!`,
														"success",
														3000,
													);
												}}
												className="min-h-[44px] sm:min-h-[32px] px-3.5 text-xs font-bold gap-1.5 shadow-2xs touch-manipulation"
												title={`Применить формулу «${preset.labelRu}»`}
												data-testid={`pediatric-timeline-apply-${preset.id}`}
												leftIcon={<Sparkles className="w-4 h-4 shrink-0 text-[var(--primary,#0d9488)]" />}
											>
												<span>Применить</span>
											</DenteButton>
										)}
									</div>
								</div>
							);
						})}
					</div>
				</div>

				{/* Range Slider (Expanded from 3.0 to 13.5 years) */}
				<div className="space-y-2 pt-2">
					<input
						type="range"
						min="3.0"
						max="13.5"
						step="0.1"
						value={selectedAge}
						onChange={(e) => onSelectAge(Number.parseFloat(e.target.value))}
						className="pediatric-age-slider w-full h-3 bg-[var(--odontogram-border-subtle,var(--line,#e2e8f0))] rounded-lg appearance-none cursor-pointer accent-[var(--primary,#0d9488)] touch-none select-none"
						aria-label="Возраст ребенка для расчета смены прикуса"
					/>
					<div className="flex justify-between text-[11px] sm:text-xs md:text-sm text-[var(--odontogram-ink-muted,var(--muted,#64748b))] font-mono font-bold select-none">
						<span>3.0<span className="hidden sm:inline font-normal"> (Временный)</span></span>
						<span>6.0<span className="hidden sm:inline font-normal"> (1-е мол.)</span></span>
						<span>7.5<span className="hidden sm:inline font-normal"> (Резцы)</span></span>
						<span>9.5<span className="hidden sm:inline font-normal"> (Премол.)</span></span>
						<span>12.0<span className="hidden sm:inline font-normal"> (2-е мол.)</span></span>
						<span>13.5<span className="hidden sm:inline font-normal"> лет</span></span>
					</div>
				</div>

				<p className="text-xs sm:text-sm text-[var(--odontogram-ink-muted,var(--muted,#64748b))] italic leading-relaxed">
					{timelineAnalysis.stageDescriptionRu}
				</p>
			</div>

			{/* Dental Arch Visual Preview */}
			<PediatricArchVisualizer
				selectedAge={selectedAge}
				hasFirstPermanentMolars={hasFirstPermanentMolars}
				upperRow={upperRow}
				lowerRow={lowerRow}
				timelineAnalysis={timelineAnalysis}
				onApplyAgeArch={onApplyAgeArch}
			/>

			{/* Clinical Alerts / Space Maintenance Cards */}
			{timelineAnalysis.clinicalAlerts.length > 0 && (
				<div className="space-y-3">
					<h4 className="text-xs sm:text-sm font-black tracking-wider text-[var(--odontogram-ink-muted,var(--muted,#64748b))]">
						Клинические рекомендации и профилактика
					</h4>
					<div className="grid grid-cols-1 md:grid-cols-2 gap-3">
						{timelineAnalysis.clinicalAlerts.map((alert, idx) => (
							<div
								key={idx}
								className="p-4 rounded-2xl bg-[var(--warning-soft)] border border-[var(--warning)]/30 flex items-start gap-3"
							>
								<AlertCircle className="w-5 h-5 text-[var(--warning)] shrink-0 mt-0.5" />
								<div className="space-y-1">
									<div className="text-sm font-bold text-[var(--warning)]">
										{alert.titleRu}
									</div>
									<div className="text-xs sm:text-sm text-[var(--odontogram-ink,var(--ink,#0f172a))]/85 leading-relaxed font-medium">
										{alert.textRu}
									</div>
								</div>
							</div>
						))}
					</div>
				</div>
			)}

			{/* Detailed Tooth Exchange Matrix */}
			<div className="space-y-3">
				<h4 className="text-xs sm:text-sm font-black tracking-wider text-[var(--odontogram-ink-muted,var(--muted,#64748b))]">
					Матрица смены зубов ({timelineAnalysis.toothStatuses.length} пар)
				</h4>
				<DenteVirtualTable
					rows={timelineAnalysis.toothStatuses}
					getRowKey={(st) => String(st.fdiNumber)}
					rowHeightPx={52}
					containerHeightPx={420}
					ariaLabel="Матрица смены зубов"
					columns={[
						{
							key: "primary",
							header: "Молочный зуб",
							render: (st) => (
								<span className="font-mono font-bold text-[var(--primary-text,var(--accent-text))]">
									Зуб {st.predecessorPrimaryFdi}
								</span>
							),
						},
						{
							key: "permanent",
							header: "Постоянный наследник",
							render: (st) => (
								<span className="font-mono font-bold text-[var(--ink)]">
									Зуб {st.successorPermanentFdi}
								</span>
							),
						},
						{
							key: "norm",
							header: "Норма смены",
							render: (st) => (
								<span className="font-mono font-semibold text-[var(--ink-muted)]">
									{st.normalEruptionAgeRangeYears[0].toFixed(1)}–{st.normalEruptionAgeRangeYears[1].toFixed(1)} лет
								</span>
							),
						},
						{
							key: "status",
							header: "Текущий статус",
							render: (st) => (
								<DenteBadge
									tone={
										st.status === "exfoliating" || st.status === "erupting"
											? "warning"
											: "accent"
									}
								>
									{st.labelRu}
								</DenteBadge>
							),
						},
						{
							key: "resorption",
							header: "Резорбция корня",
							render: (st) => {
								const resDef = RESORPTION_STAGE_DEFINITIONS[st.expectedResorptionPercent];
								return (
									<span
										className="px-2.5 py-1 rounded-lg font-bold text-xs inline-block"
										style={{
											backgroundColor: resDef.badgeBg,
											color: resDef.badgeColor,
										}}
									>
										{st.expectedResorptionPercent}%
									</span>
								);
							},
						},
					]}
					renderMobileCard={(st) => {
						const resDef = RESORPTION_STAGE_DEFINITIONS[st.expectedResorptionPercent];
						return (
							<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-1.5 text-xs">
								<div className="flex items-center justify-between gap-2">
									<span className="font-mono font-bold text-[var(--ink)]">
										Зуб {st.predecessorPrimaryFdi} → {st.successorPermanentFdi}
									</span>
									<span
										className="px-2 py-0.5 rounded-md font-bold text-xs"
										style={{ backgroundColor: resDef.badgeBg, color: resDef.badgeColor }}
									>
										{st.expectedResorptionPercent}%
									</span>
								</div>
								<div className="flex items-center justify-between gap-2 text-[var(--ink-muted)]">
									<span>Норма: {st.normalEruptionAgeRangeYears[0].toFixed(1)}–{st.normalEruptionAgeRangeYears[1].toFixed(1)} лет</span>
									<DenteBadge tone={st.status === "exfoliating" || st.status === "erupting" ? "warning" : "accent"}>
										{st.labelRu}
									</DenteBadge>
								</div>
							</div>
						);
					}}
				/>
			</div>
		</div>
	);
};
