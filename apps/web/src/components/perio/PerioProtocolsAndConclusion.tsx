/**
 * apps/web/src/components/perio/PerioProtocolsAndConclusion.tsx
 *
 * Панель клинических комплексов гигиены/пародонтологии и клинического заключения (PSR).
 * Mandate 8b: < 110 строк.
 */

import React, { useState } from "react";
import type { PerioChartSummary, PerioToothRecord } from "@dental/shared";
import { generateComprehensivePerioProtocolText, kopecksToRubles } from "@dental/shared";
import { ChevronDown, ChevronUp, FileText } from "lucide-react";
import { showToast } from "../GlobalToast";
import { DenteButton } from "../ui/DenteButton";
import {
	PERIO_TREATMENT_PROTOCOLS,
	type PerioScreeningSummary,
	type PerioTreatmentProtocol,
} from "./perioCatalogData";

export interface PerioProtocolsAndConclusionProps {
	readonly selectedProtocolId: string | null;
	readonly onSelectProtocol: (proto: PerioTreatmentProtocol) => void;
	readonly psrSummary: PerioScreeningSummary;
	readonly teeth: readonly PerioToothRecord[];
	readonly summary: PerioChartSummary;
	readonly doctorName: string;
	readonly onInsertToProtocol?: ((text: string) => void) | undefined;
}

export const PerioProtocolsAndConclusion: React.FC<PerioProtocolsAndConclusionProps> = React.memo(({
	selectedProtocolId,
	onSelectProtocol,
	psrSummary,
	teeth,
	summary,
	doctorName,
	onInsertToProtocol,
}) => {
	const [showMobileProtocols, setShowMobileProtocols] = useState(false);

	const handleCopyOrInsert = () => {
		const text = generateComprehensivePerioProtocolText(teeth, summary, {
			doctorName,
			customNotes: `PSR: ${psrSummary.psrFormula} (${psrSummary.suggestedDiagnosisRu})\nРекомендации: ${psrSummary.hygienePlanRu}`,
		});
		if (onInsertToProtocol) {
			onInsertToProtocol(text);
			showToast("✓ Протокол осмотра скопирован в дневник приёма", "success");
		} else if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
			void navigator.clipboard
				.writeText(text)
				.then(() => showToast("✓ Протокол осмотра скопирован в буфер обмена", "success"))
				.catch(() => showToast("Не удалось скопировать в буфер обмена", "error"));
		} else {
			showToast("✓ Протокол осмотра сформирован", "info");
		}
	};

	return (
		<>
			{/* 4 канонических протокола гигиены */}
			<div className="flex flex-col gap-2 perio-protocols-panel">
				<div className="hidden sm:flex items-center justify-between gap-2">
					<span className="text-xs font-semibold text-[var(--ink-muted)]">Клинические комплексы</span>
				</div>
				<div className="sm:hidden">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						fullWidth
						className="justify-between max-md:min-h-[44px]"
						onClick={() => setShowMobileProtocols((prev) => !prev)}
						rightIcon={showMobileProtocols ? <ChevronUp className="w-4 h-4 shrink-0" /> : <ChevronDown className="w-4 h-4 shrink-0" />}
					>
						{showMobileProtocols ? "Скрыть комплексы" : `Клинические комплексы (${PERIO_TREATMENT_PROTOCOLS.length})`}
					</DenteButton>
				</div>
				<div className={`${showMobileProtocols ? "grid" : "hidden sm:grid"} grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2`}>
					{PERIO_TREATMENT_PROTOCOLS.map((proto) => {
						const isSelected = selectedProtocolId === proto.id;
						const wholeRub = Math.round(kopecksToRubles(proto.priceKopecks)).toLocaleString("ru-RU");
						return (
							<DenteButton
								key={proto.id}
								type="button"
								variant="secondary"
								size="md"
								multiline
								fullWidth
								title={proto.descriptionRu}
								onClick={() => onSelectProtocol(proto)}
								className={`min-h-[44px] !h-auto p-3 rounded-xl text-left text-xs border flex flex-col justify-between gap-1.5 items-stretch ${
									isSelected
										? "bg-[var(--primary-soft)] text-[var(--ink)] border-[var(--primary)]"
										: "bg-[var(--paper)] text-[var(--ink)] border-[var(--line)] hover:border-[var(--line-strong)]"
								}`}
							>
								<div className="w-full text-left font-semibold text-xs leading-snug break-words">
									{proto.titleRu}
								</div>
								<div className="w-full flex items-center justify-between gap-2 pt-1 text-[11px]">
									<span className="font-semibold text-[var(--primary)] tabular-nums">
										{wholeRub} ₽
									</span>
									{isSelected ? (
										<span className="text-[var(--primary)] font-medium">Выбран</span>
									) : null}
								</div>
							</DenteButton>
						);
					})}
				</div>
			</div>

			{/* Клиническое заключение */}
			<div className="px-3 py-2.5 rounded-xl bg-[var(--paper-soft)]/70 flex flex-wrap items-center justify-between gap-2 perio-conclusion-panel">
				<div className="flex flex-wrap items-center gap-2 min-w-0">
					<span className="text-xs font-semibold text-[var(--ink)]">Заключение:</span>
					<span className="text-xs text-[var(--ink)]">
						{psrSummary.suggestedDiagnosisRu} ({psrSummary.icd10Code})
					</span>
					<span className="text-xs text-[var(--muted)]">· {psrSummary.hygienePlanRu}</span>
				</div>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={handleCopyOrInsert}
					data-testid="perio-insert-protocol-btn"
					leftIcon={<FileText className="w-3.5 h-3.5" />}
					className="max-md:min-h-[44px] font-medium text-xs perio-insert-btn shrink-0"
				>
					В дневник приёма
				</DenteButton>
			</div>
		</>
	);
});

PerioProtocolsAndConclusion.displayName = "PerioProtocolsAndConclusion";
