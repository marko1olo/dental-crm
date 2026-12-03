/**
 * DENTE Dental CRM — Endodontic Studio Quick Protocol Toolbar
 * apps/web/src/components/endo/studioModules/EndoStudioToolbar.tsx
 *
 * Панель быстрого применения клинических протоколов обтурации и анатомической нормы (Мандаты 8e, 8am, 8ap).
 * Строгий профессиональный интерфейс врача: ноль эмодзи, только векторная графика Lucide.
 */

import React from "react";
import { Check, Plus } from "lucide-react";
import type { EndoProtocolPresetId } from "../endodonticsCatalogData";
import { DenteButton } from "../../ui/DenteButton";

export interface EndoStudioToolbarProps {
	readonly activeTooth: number;
	readonly activeProtocolId: EndoProtocolPresetId;
	readonly onApplyOneClickObturationNorm: () => void;
	readonly onApplyCanonicalProtocol: (protoId: EndoProtocolPresetId) => void;
	readonly onApplyAnatomicalNorm: () => void;
	readonly onAddCanal: () => void;
}

export function EndoStudioToolbar(props: EndoStudioToolbarProps) {
	const [showMobileProtocols, setShowMobileProtocols] = React.useState(false);

	return (
		<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2 p-2 sm:p-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]">
			<div className="flex items-center gap-1.5 sm:hidden w-full">
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={props.onApplyOneClickObturationNorm}
					className="flex-1 min-h-[44px] text-xs whitespace-normal [&>span]:whitespace-normal [&>span]:overflow-visible [&>span]:leading-tight"
					leftIcon={<Check className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" strokeWidth={2.5} />}
				>
					Обтурировать (норма)
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => setShowMobileProtocols((prev) => !prev)}
					className="shrink-0 min-h-[44px] text-xs"
				>
					{showMobileProtocols ? "Скрыть" : "Протоколы"}
				</DenteButton>
			</div>
			<div className={`${showMobileProtocols ? "grid grid-cols-1" : "hidden sm:flex"} sm:items-center gap-1 sm:gap-1.5 sm:flex-wrap max-w-full`}>
				<DenteButton
					variant="secondary"
					size="sm"
					data-testid="btn-endo-obturation-norm"
					onClick={props.onApplyOneClickObturationNorm}
					className="btn-endo-obturation-norm hidden sm:inline-flex shrink-0"
					title="Мгновенно обтурировать каналы анатомической нормой: длина по FDI, МАФ 25.04, эпоксидный силер или резорбируемая паста, NaOCl 3%"
					leftIcon={<Check className="w-3.5 h-3.5 text-[var(--primary)]" strokeWidth={2.5} />}
				>
					<span>Каналы запломбированы (физиологическая норма)</span>
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => props.onApplyCanonicalProtocol("pulpitis_1visit")}
					className={`shrink-0 whitespace-normal [&>span]:whitespace-normal [&>span]:overflow-visible ${props.activeProtocolId === "pulpitis_1visit" ? "!bg-[var(--primary-soft)] !text-[var(--primary)] !border-[var(--primary)]" : ""}`}
				>
					Пульпит (1 визит)
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => props.onApplyCanonicalProtocol("periodontitis_temp")}
					className={`shrink-0 whitespace-normal [&>span]:whitespace-normal [&>span]:overflow-visible ${props.activeProtocolId === "periodontitis_temp" ? "!bg-[var(--primary-soft)] !text-[var(--primary)] !border-[var(--primary)]" : ""}`}
				>
					Периодонтит (Ca(OH)2)
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => props.onApplyCanonicalProtocol("periodontitis_permanent_ahplus")}
					className={`shrink-0 whitespace-normal [&>span]:whitespace-normal [&>span]:overflow-visible ${props.activeProtocolId === "periodontitis_permanent_ahplus" ? "!bg-[var(--primary-soft)] !text-[var(--primary)] !border-[var(--primary)]" : ""}`}
				>
					Периодонтит (эпоксидный)
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => props.onApplyCanonicalProtocol("retreatment_unsealing")}
					className={`shrink-0 whitespace-normal [&>span]:whitespace-normal [&>span]:overflow-visible ${props.activeProtocolId === "retreatment_unsealing" ? "!bg-[var(--primary-soft)] !text-[var(--primary)] !border-[var(--primary)]" : ""}`}
				>
					Распломбировка
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					data-testid="btn-endo-anatomical-autofill"
					onClick={props.onApplyAnatomicalNorm}
					className="btn-endo-anatomical-autofill shrink-0"
					title="Восстановить анатомическую норму каналов по FDI"
				>
					Норма (FDI)
				</DenteButton>
			</div>
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={props.onAddCanal}
				className="shrink-0 text-[var(--ink)] border-[var(--primary)]/40"
				leftIcon={<Plus className="w-3.5 h-3.5 text-[var(--primary)]" />}
			>
				Добавить канал
			</DenteButton>
		</div>
	);
}
