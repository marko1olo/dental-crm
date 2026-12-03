/**
 * apps/web/src/components/perio/PerioProtocolsAndConclusion.tsx
 *
 * Панель клинических комплексов гигиены/пародонтологии и клинического заключения (PSR).
 * Mandate 8b: < 110 строк.
 */

import React, { useState } from "react";
import type { PerioChartSummary, PerioToothRecord } from "@dental/shared";
import { formatKopecksToRub, generateComprehensivePerioProtocolText } from "@dental/shared";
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
			<div className="sm:p-3 sm:rounded-xl sm:bg-[var(--paper-soft)] sm:border sm:border-[var(--line)] flex flex-col gap-1.5 sm:gap-2 perio-protocols-panel">
				<div className="hidden sm:flex items-center justify-between gap-2">
					<span className="text-xs font-bold text-[var(--ink)]">Клинические комплексы:</span>
					<span className="text-[11px] text-[var(--muted)]">Пакетное списание расходников</span>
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
						return (
							<DenteButton
								key={proto.id}
								type="button"
								variant="ghost"
								size="md"
								onClick={() => onSelectProtocol(proto)}
								className={`min-h-[44px] !h-auto p-2.5 rounded-xl text-left text-xs border flex flex-col justify-between gap-1.5 items-stretch w-full whitespace-normal [&>span]:whitespace-normal [&>span]:overflow-visible [&>span]:w-full ${
									isSelected
										? "bg-[var(--primary-soft)] text-[var(--ink)] border-[var(--primary)] ring-1 ring-[var(--primary)]"
										: "bg-[var(--paper)] text-[var(--ink)] border-[var(--line)] hover:border-[var(--line-strong)]"
								}`}
							>
								<div className="w-full text-left">
									<div className="font-bold text-xs leading-tight min-h-[30px] break-words">
										{proto.titleRu}
									</div>
									<div className="text-[11px] text-[var(--muted)] pt-0.5 break-words">
										{proto.descriptionRu}
									</div>
								</div>
								<div className="w-full flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--line)]">
									<span className="text-[11px] font-semibold text-[var(--primary)] shrink-0">
										{formatKopecksToRub(proto.priceKopecks)}
									</span>
									<span className="text-[11px] text-[var(--muted)] font-medium text-right truncate">
										Клинический протокол
									</span>
								</div>
							</DenteButton>
						);
					})}
				</div>
			</div>

			{/* Клиническое заключение */}
			<div className="p-2 sm:p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] grid grid-cols-1 sm:grid-cols-[1fr_auto] items-start sm:items-center gap-1.5 sm:gap-3 perio-conclusion-panel">
				<div className="flex flex-wrap items-center gap-1.5 sm:gap-2 order-1 sm:col-start-1">
					<span className="text-[11px] sm:text-xs font-bold text-[var(--ink)]">Заключение:</span>
					<span className="text-[11px] sm:text-xs px-2 py-0.5 rounded font-bold bg-[var(--primary)]/15 text-[var(--primary)] border border-[var(--primary)]/30">
						{psrSummary.suggestedDiagnosisRu} ({psrSummary.icd10Code})
					</span>
				</div>
				<p className="text-xs text-[var(--muted)] order-3 sm:order-none sm:col-start-1">{psrSummary.hygienePlanRu}</p>
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={handleCopyOrInsert}
					data-testid="perio-insert-protocol-btn"
					leftIcon={<FileText className="w-4 h-4" />}
					className="min-h-[44px] sm:min-h-[36px] px-3.5 rounded-xl font-semibold text-xs hover:border-[var(--primary)] perio-insert-btn order-2 sm:order-none sm:col-start-2 sm:row-start-1 sm:row-span-2"
				>
					Вставить в дневник
				</DenteButton>
			</div>
		</>
	);
});

PerioProtocolsAndConclusion.displayName = "PerioProtocolsAndConclusion";
