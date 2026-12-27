import { HeartPulse, ShieldAlert, ShieldCheck, Zap } from "lucide-react";
import React, { useCallback } from "react";
import type { PatientCoreDraft } from "../../../AppConstants";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";

export interface SomaticRiskFlagItem {
	id: string;
	title?: string | undefined;
	titleRu?: string | undefined;
	desc?: string | undefined;
	description?: string | undefined;
}

export interface MobilePatientSafetyAlertsSectionProps {
	readonly allergyText: string;
	readonly somaticRiskFlags: Array<SomaticRiskFlagItem>;
	readonly updatePatientCoreDraft?: ((field: keyof PatientCoreDraft, value: string) => void) | undefined;
	readonly onOpenCardTab?: (() => void) | undefined;
	readonly onApplyNorm?: (() => void) | undefined;
}

export function stripRedundantAllergyPrefix(raw: string): string {
	return raw
		.split(/\s*,\s*/)
		.map((part) => part.replace(/^аллергия(?:\s+на)?\s*:?\s*/i, "").trim())
		.filter(Boolean)
		.join(", ");
}

export function formatCompactSomaticLabel(raw: string): string {
	const trimmed = raw.trim();
	if (!trimmed) return "";
	const lower = trimmed.toLowerCase();
	if (
		lower.includes("особый санитарно-эпидемиологический режим") ||
		lower.includes("особый санрежим") ||
		lower.includes("особая обработка")
	) {
		return "Особая обработка";
	}
	if (lower.includes("острая боль / экстренное состояние") || lower === "острая боль / экстренное") {
		return "Острая боль";
	}
	return trimmed
		.replace(/\s*\(запрет ультразвуковых скейлеров\)/i, "")
		.replace(/\s*\(риск замедленного заживления\)/i, "")
		.replace(/\s*\(ограничения по рентгену и адреналину\)/i, "")
		.replace(/\s*\(риск кровотечения\)/i, "")
		.trim();
}

function renderSomaticChipIcon(label: string) {
	const lower = label.toLowerCase();
	if (lower.includes("боль") || lower.includes("экстрен")) {
		return <Zap size={12} className="shrink-0 text-[var(--danger-ink)]" aria-hidden="true" />;
	}
	if (lower.includes("обработка") || lower.includes("изоляц") || lower.includes("санитар")) {
		return <ShieldAlert size={12} className="shrink-0 text-[var(--warning)]" aria-hidden="true" />;
	}
	return <HeartPulse size={12} className="shrink-0 text-[var(--warning)]" aria-hidden="true" />;
}

export function MobilePatientSafetyAlertsSection({
	allergyText,
	somaticRiskFlags,
	updatePatientCoreDraft: _updatePatientCoreDraft,
	onOpenCardTab,
	onApplyNorm,
}: MobilePatientSafetyAlertsSectionProps) {
	const handleApplySomaticNorm = useCallback(() => {
		if (onApplyNorm) {
			onApplyNorm();
			return;
		}
		showToast("Применена физиологическая норма: соматически здоров", "success");
	}, [onApplyNorm]);

	const cleanAllergyText = allergyText ? stripRedundantAllergyPrefix(allergyText) : "";
	const hasRisks = Boolean(cleanAllergyText) || somaticRiskFlags.length > 0;

	return (
		<div className="px-3 pt-1.5" data-testid="mobile-safety-alerts-section">
			{hasRisks ? (
				<div className="flex items-center gap-1.5 flex-wrap">
					{cleanAllergyText ? (
						<span
							className="inline-flex max-w-full items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--paper-soft)] border border-[var(--line)] text-xs text-[var(--ink-secondary)]"
							data-testid="mobile-allergy-alert"
							title={`Аллергия: ${cleanAllergyText}`}
						>
							<ShieldAlert size={12} className="shrink-0 text-rose-500/80 dark:text-rose-400/80" aria-hidden="true" />
							<span className="font-medium break-words leading-snug">
								Аллергия: {cleanAllergyText}
							</span>
						</span>
					) : null}

					{somaticRiskFlags.length > 0 ? (
						<div className="inline-flex items-center gap-1.5 flex-wrap" data-testid="mobile-somatic-alert">
							{somaticRiskFlags.map((flag) => {
								const fullTitle = flag.title || flag.titleRu || "";
								const compactLabel = formatCompactSomaticLabel(fullTitle);
								return (
									<span
										key={flag.id}
										className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--warning-soft)] text-[var(--ink)] border border-[var(--warning)]/30 text-xs font-medium leading-snug"
										title={flag.desc || flag.description || fullTitle}
									>
										{renderSomaticChipIcon(compactLabel || fullTitle)}
										<span>{compactLabel || fullTitle}</span>
									</span>
								);
							})}
						</div>
					) : null}
				</div>
			) : (
				<div
					className="px-2.5 py-0.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] text-xs text-[var(--ink-muted)] flex items-center justify-between gap-2"
					data-testid="mobile-healthy-norm-banner"
				>
					<div className="flex items-center gap-1.5">
						<ShieldCheck size={14} className="text-[var(--success)] shrink-0" aria-hidden="true" />
						<span className="font-medium text-[var(--ink)]">
							Соматически здоров
						</span>
					</div>
					<DenteButton
						type="button"
						variant="ghost"
						onClick={onOpenCardTab || handleApplySomaticNorm}
						className="min-h-[44px] h-11 px-2.5 text-xs font-semibold text-[var(--primary-text)] hover:underline shrink-0"
					>
						Изменить
					</DenteButton>
				</div>
			)}
		</div>
	);
}
