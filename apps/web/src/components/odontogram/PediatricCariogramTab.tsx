import React from "react";
import { Activity, Check, Info, ShieldCheck, Sparkles } from "lucide-react";
import { DenteButton } from "../ui";
import {
	type CariogramInput,
	type CariogramResult,
	type CariogramRiskLevel,
} from "@dental/shared";

import type { PediatricIndicesResponseDto } from "../../services/pediatric/pediatricApi";

export type { CariogramRiskLevel };

export interface PediatricCariogramTabProps {
	cariogramInput: CariogramInput;
	onCariogramInputChange: (input: CariogramInput) => void;
	cariogramResult: CariogramResult;
	pediatricIndices?: PediatricIndicesResponseDto | null | undefined;
	pediatricIndicesError?: string | null | undefined;
	onRetryPediatricIndices?: (() => void) | undefined;
	onInsertCariogramToMedicalCard?: (() => void) | undefined;
}

export const PediatricCariogramTab: React.FC<PediatricCariogramTabProps> = ({
	cariogramInput,
	onCariogramInputChange,
	cariogramResult,
	pediatricIndices,
	pediatricIndicesError,
	onRetryPediatricIndices,
	onInsertCariogramToMedicalCard,
}) => {
	const handleInsert = onInsertCariogramToMedicalCard;
	const rawRisk = cariogramInput.cariesRiskLevel;
	const currentLevel: CariogramRiskLevel =
		rawRisk === "low" || rawRisk === "moderate" || rawRisk === "high" ? rawRisk : "low";

	const handleSelectRiskLevel = (level: CariogramRiskLevel) => {
		onCariogramInputChange({
			...cariogramInput,
			cariesRiskLevel: level,
		});
	};

	return (
		<div className="space-y-6 animate-in fade-in duration-200">
			{pediatricIndicesError ? (
				<div
					data-testid="pediatric-indices-error"
					className="p-3.5 rounded-2xl border border-[var(--danger-line,var(--line))] bg-[var(--danger-soft,var(--paper-soft))] flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--danger-ink,var(--ink))]"
				>
					<span>{pediatricIndicesError}</span>
					{onRetryPediatricIndices ? (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onRetryPediatricIndices}
						>
							Повторить
						</DenteButton>
					) : null}
				</div>
			) : null}

			{pediatricIndices ? (
				<div
					data-testid="pediatric-indices-summary-card"
					className="p-4 rounded-2xl bg-[var(--odontogram-surface,var(--paper-soft))] border border-[var(--odontogram-border-subtle,var(--line))] space-y-2.5"
				>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<span className="text-sm font-bold text-[var(--odontogram-ink,var(--ink))]">
							Индексы кариеса и гигиены из карты
						</span>
						<span className="text-xs text-[var(--odontogram-ink-muted,var(--ink-muted))]">
							Активность:{" "}
							{pediatricIndices.indices.cariesActivity === "high"
								? "высокая"
								: pediatricIndices.indices.cariesActivity === "medium"
									? "средняя"
									: "низкая"}
						</span>
					</div>
					<div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
						<div className="p-2.5 rounded-xl bg-[var(--odontogram-paper,var(--paper))] border border-[var(--odontogram-border-subtle,var(--line))]">
							<div className="text-[var(--odontogram-ink-muted,var(--ink-muted))]">кп (молочные)</div>
							<div className="text-base font-mono font-bold text-[var(--odontogram-ink,var(--ink))]">
								{pediatricIndices.indices.primary.kp}
							</div>
						</div>
						<div className="p-2.5 rounded-xl bg-[var(--odontogram-paper,var(--paper))] border border-[var(--odontogram-border-subtle,var(--line))]">
							<div className="text-[var(--odontogram-ink-muted,var(--ink-muted))]">КПУ(з)</div>
							<div className="text-base font-mono font-bold text-[var(--odontogram-ink,var(--ink))]">
								{pediatricIndices.indices.permanent.kpuZ}
							</div>
						</div>
						<div className="p-2.5 rounded-xl bg-[var(--odontogram-paper,var(--paper))] border border-[var(--odontogram-border-subtle,var(--line))]">
							<div className="text-[var(--odontogram-ink-muted,var(--ink-muted))]">Суммарный</div>
							<div className="text-base font-mono font-bold text-[var(--odontogram-ink,var(--ink))]">
								{pediatricIndices.indices.totalMixedIndex}
							</div>
						</div>
						<div className="p-2.5 rounded-xl bg-[var(--odontogram-paper,var(--paper))] border border-[var(--odontogram-border-subtle,var(--line))]">
							<div className="text-[var(--odontogram-ink-muted,var(--ink-muted))]">Фёдоров–Володкина</div>
							<div className="text-base font-mono font-bold text-[var(--odontogram-ink,var(--ink))]">
								{pediatricIndices.indices.fedorovVolodkina.score} ({pediatricIndices.indices.fedorovVolodkina.ratingText})
							</div>
						</div>
					</div>
				</div>
			) : null}

			{/* 1-Click 3-State Risk Selector */}
			<div className="p-6 rounded-3xl bg-[var(--odontogram-surface,var(--paper-soft,#f8fafc))] border border-[var(--odontogram-border-subtle,var(--line,#e2e8f0))] space-y-4">
				<div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
					<div>
						<h3 className="text-base sm:text-lg font-black text-[var(--odontogram-ink,var(--ink,#0f172a))]">
							Клиническая оценка риска кариеса
						</h3>
						<p className="text-xs sm:text-sm text-[var(--odontogram-ink-muted,var(--muted,#64748b))] font-medium">
							Выберите статус кариесогенного риска для автоматического формирования протокола профилактики
						</p>
					</div>
					<span
						className="px-3.5 py-1.5 rounded-xl text-xs sm:text-sm font-black tracking-wider"
						style={{
							backgroundColor: cariogramResult.badgeBg,
							color: cariogramResult.badgeColor,
						}}
					>
						{cariogramResult.riskCategoryNameRu}
					</span>
				</div>

				{/* 3 Radio Chips */}
				<div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-2">
					{/* 1. Low Risk */}
					<DenteButton
						type="button"
						variant="ghost"
						onClick={() => handleSelectRiskLevel("low")}
						data-testid="cariogram-risk-low-btn"
						className={`relative p-4 rounded-2xl border text-left transition-all min-h-[56px] h-auto cursor-pointer flex items-center justify-between gap-3 ${
							currentLevel === "low"
								? "bg-[var(--success-soft)] border-[var(--success)] ring-2 ring-[var(--success)]/30 text-[var(--success)] font-bold"
								: "bg-[var(--odontogram-paper,var(--paper,#ffffff))] border-[var(--odontogram-border-subtle,var(--line,#e2e8f0))] hover:border-[var(--success)]/50 text-[var(--odontogram-ink,var(--ink,#0f172a))]"
						}`}
						rightIcon={currentLevel === "low" ? <Check className="w-5 h-5 text-[var(--success)] shrink-0" /> : undefined}
					>
						<div className="flex items-center gap-3">
							<span className="w-4 h-4 rounded-full bg-[var(--success)] shrink-0" />
							<div>
								<div className="text-sm font-black text-[var(--success)]">
									Низкий риск
								</div>
								<div className="text-xs text-[var(--odontogram-ink-muted,var(--muted,#64748b))]">
									Шанс избежать: 85%
								</div>
							</div>
						</div>
					</DenteButton>

					{/* 2. Moderate Risk */}
					<DenteButton
						type="button"
						variant="ghost"
						onClick={() => handleSelectRiskLevel("moderate")}
						data-testid="cariogram-risk-moderate-btn"
						className={`relative p-4 rounded-2xl border text-left transition-all min-h-[56px] h-auto cursor-pointer flex items-center justify-between gap-3 ${
							currentLevel === "moderate"
								? "bg-[var(--warning-soft)] border-[var(--warning)] ring-2 ring-[var(--warning)]/30 text-[var(--warning)] font-bold"
								: "bg-[var(--odontogram-paper,var(--paper,#ffffff))] border-[var(--odontogram-border-subtle,var(--line,#e2e8f0))] hover:border-[var(--warning)]/50 text-[var(--odontogram-ink,var(--ink,#0f172a))]"
						}`}
						rightIcon={currentLevel === "moderate" ? <Check className="w-5 h-5 text-[var(--warning)] shrink-0" /> : undefined}
					>
						<div className="flex items-center gap-3">
							<span className="w-4 h-4 rounded-full bg-[var(--warning)] shrink-0" />
							<div>
								<div className="text-sm font-black text-[var(--warning)]">
									Умеренный риск
								</div>
								<div className="text-xs text-[var(--odontogram-ink-muted,var(--muted,#64748b))]">
									Шанс избежать: 55%
								</div>
							</div>
						</div>
					</DenteButton>

					{/* 3. High Risk */}
					<DenteButton
						type="button"
						variant="ghost"
						onClick={() => handleSelectRiskLevel("high")}
						data-testid="cariogram-risk-high-btn"
						className={`relative p-4 rounded-2xl border text-left transition-all min-h-[56px] h-auto cursor-pointer flex items-center justify-between gap-3 ${
							currentLevel === "high"
								? "bg-[var(--danger-soft)] border-[var(--danger)] ring-2 ring-[var(--danger)]/30 text-[var(--danger)] font-bold"
								: "bg-[var(--odontogram-paper,var(--paper,#ffffff))] border-[var(--odontogram-border-subtle,var(--line,#e2e8f0))] hover:border-[var(--danger)]/50 text-[var(--odontogram-ink,var(--ink,#0f172a))]"
						}`}
						rightIcon={currentLevel === "high" ? <Check className="w-5 h-5 text-[var(--danger)] shrink-0" /> : undefined}
					>
						<div className="flex items-center gap-3">
							<span className="w-4 h-4 rounded-full bg-[var(--danger)] shrink-0" />
							<div>
								<div className="text-sm font-black text-[var(--danger)]">
									Высокий риск
								</div>
								<div className="text-xs text-[var(--odontogram-ink-muted,var(--muted,#64748b))]">
									Шанс избежать: 20%
								</div>
							</div>
						</div>
					</DenteButton>
				</div>
			</div>

			{/* Preventive Program Summary */}
			<div className="p-6 rounded-3xl bg-[var(--odontogram-surface,var(--paper-soft,#f8fafc))] border border-[var(--odontogram-border-subtle,var(--line,#e2e8f0))] space-y-4">
				<div className="flex items-center justify-between">
					<h4 className="text-sm font-black tracking-wider text-[var(--odontogram-ink-muted,var(--muted,#64748b))]">
						Индивидуальный план детской профилактики
					</h4>
					<span className="text-xs sm:text-sm font-bold text-[var(--odontogram-ink-muted,var(--muted,#64748b))]">
						Контрольный осмотр: 1 раз в {cariogramResult.preventiveProgram.hygieneRecallIntervalMonths} мес.
					</span>
				</div>

				<div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 text-xs sm:text-sm text-[var(--odontogram-ink,var(--ink,#0f172a))] font-medium">
					<div className="p-3.5 rounded-xl bg-[var(--odontogram-paper,var(--paper,#ffffff))] border border-[var(--odontogram-border-subtle,var(--line,#e2e8f0))] flex items-start gap-3 shadow-xs">
						<ShieldCheck className="w-5 h-5 text-[var(--success)] shrink-0 mt-0.5" />
						<div>
							<div className="font-bold text-[var(--odontogram-ink,var(--ink,#0f172a))]">Профессиональная гигиена</div>
							<div className="text-[var(--odontogram-ink-muted,var(--muted,#64748b))]">{cariogramResult.preventiveProgram.professionalHygieneRu}</div>
						</div>
					</div>

					<div className="p-3.5 rounded-xl bg-[var(--odontogram-paper,var(--paper,#ffffff))] border border-[var(--odontogram-border-subtle,var(--line,#e2e8f0))] flex items-start gap-3 shadow-xs">
						<Sparkles className="w-5 h-5 text-[var(--primary)] shrink-0 mt-0.5" />
						<div>
							<div className="font-bold text-[var(--odontogram-ink,var(--ink,#0f172a))]">Фторирование и реминерализация</div>
							<div className="text-[var(--odontogram-ink-muted,var(--muted,#64748b))]">{cariogramResult.preventiveProgram.fluorideVarnishProtocolRu}</div>
						</div>
					</div>

					<div className="p-3.5 rounded-xl bg-[var(--odontogram-paper,var(--paper,#ffffff))] border border-[var(--odontogram-border-subtle,var(--line,#e2e8f0))] flex items-start gap-3 shadow-xs">
						<Activity className="w-5 h-5 text-[var(--primary)] shrink-0 mt-0.5" />
						<div>
							<div className="font-bold text-[var(--odontogram-ink,var(--ink,#0f172a))]">Домашний уход</div>
							<div className="text-[var(--odontogram-ink-muted,var(--muted,#64748b))]">{cariogramResult.preventiveProgram.homeCareProtocolRu}</div>
						</div>
					</div>

					<div className="p-3.5 rounded-xl bg-[var(--odontogram-paper,var(--paper,#ffffff))] border border-[var(--odontogram-border-subtle,var(--line,#e2e8f0))] flex items-start gap-3 shadow-xs">
						<Info className="w-5 h-5 text-[var(--warning)] shrink-0 mt-0.5" />
						<div>
							<div className="font-bold text-[var(--odontogram-ink,var(--ink,#0f172a))]">Диета и питание</div>
							<div className="text-[var(--odontogram-ink-muted,var(--muted,#64748b))]">{cariogramResult.preventiveProgram.dietaryGuidanceRu}</div>
						</div>
					</div>
				</div>

				{handleInsert && (
					<div className="flex items-center justify-end pt-3">
						<DenteButton
							type="button"
							variant="secondary"
							onClick={handleInsert}
							className="min-h-[44px] px-5 rounded-xl font-semibold text-sm shadow-2xs"
							leftIcon={<Check className="w-4 h-4 shrink-0 text-[var(--primary,#0d9488)]" />}
						>
							<span>Вставить протокол Cariogram в карту</span>
						</DenteButton>
					</div>
				)}
			</div>
		</div>
	);
};
