import { ChevronDown, ChevronUp, Zap } from "lucide-react";
import type { ClinicalChunk1142, GroupedClinicalProcedure } from "../clinicalProtocolsCatalog";
import { DenteButton } from "../../../ui";

export interface ClinicalProcedureCardProps {
	proc: GroupedClinicalProcedure;
	isExpanded: boolean;
	onToggleExpand: (id: string) => void;
	onApplyFull: (proc: GroupedClinicalProcedure) => void;
	onApplyChunk: (chunk: ClinicalChunk1142) => void;
}

export function ClinicalProcedureCard({
	proc,
	isExpanded,
	onToggleExpand,
	onApplyFull,
	onApplyChunk,
}: ClinicalProcedureCardProps) {
	return (
		<div
			className={`p-3 sm:p-3.5 rounded-xl border border-[var(--glass-border)] bg-[var(--paper)] hover:border-[var(--teal-border)] transition-all shadow-2xs flex flex-col justify-between space-y-2.5 ${
				isExpanded ? "ring-1 ring-[var(--teal-ring)] bg-[var(--paper-strong)]" : ""
			}`}
			data-testid={`card-procedure-${proc.id}`}
		>
			<div className="space-y-1.5">
				<div className="flex items-center gap-1.5 flex-wrap">
					<span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-[var(--teal-surface)] text-[var(--primary-text)] border border-[var(--teal-soft)]">
						{proc.categoryName}
					</span>
					{proc.matchedIcd10 && (
						<span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]">
							{proc.matchedIcd10.split(" ")[0]}
						</span>
					)}
					<span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-[var(--paper-soft)] text-[var(--ink)] border border-[var(--glass-border)]">
						{proc.totalChunks} этапов
					</span>
				</div>
				<h4 className="text-xs sm:text-sm font-bold text-[var(--ink)] leading-snug line-clamp-2" title={proc.procedureName}>
					{proc.procedureName}
				</h4>
			</div>

			<div className="flex items-center gap-1 flex-wrap pt-2 border-t border-[var(--glass-border)] text-xs">
				<span className="text-[10px] font-bold text-[var(--ink-muted)] mr-0.5">Этапы:</span>
				{proc.complaints && (
					<DenteButton type="button" variant="secondary" size="sm" onClick={() => proc.complaints && onApplyChunk(proc.complaints)} className="h-6 min-h-[24px] px-1.5 text-[10px] font-semibold border-[var(--glass-border)] bg-[var(--paper-soft)] hover:bg-[var(--teal-soft)] hover:text-[var(--primary-text)]" title="Вставить только жалобы">+ Жалобы</DenteButton>
				)}
				{proc.anamnesis && (
					<DenteButton type="button" variant="secondary" size="sm" onClick={() => proc.anamnesis && onApplyChunk(proc.anamnesis)} className="h-6 min-h-[24px] px-1.5 text-[10px] font-semibold border-[var(--glass-border)] bg-[var(--paper-soft)] hover:bg-[var(--teal-soft)] hover:text-[var(--primary-text)]" title="Вставить только анамнез">+ Анамнез</DenteButton>
				)}
				{proc.objective && (
					<DenteButton type="button" variant="secondary" size="sm" onClick={() => proc.objective && onApplyChunk(proc.objective)} className="h-6 min-h-[24px] px-1.5 text-[10px] font-semibold border-[var(--glass-border)] bg-[var(--paper-soft)] hover:bg-[var(--teal-soft)] hover:text-[var(--primary-text)]" title="Вставить только объективный статус">+ Статус</DenteButton>
				)}
				{proc.treatment && (
					<DenteButton type="button" variant="secondary" size="sm" onClick={() => proc.treatment && onApplyChunk(proc.treatment)} className="h-6 min-h-[24px] px-1.5 text-[10px] font-semibold border-[var(--glass-border)] bg-[var(--paper-soft)] hover:bg-[var(--teal-soft)] hover:text-[var(--primary-text)]" title="Вставить только протокол лечения">+ Лечение</DenteButton>
				)}
				{proc.recommendations && (
					<DenteButton type="button" variant="secondary" size="sm" onClick={() => proc.recommendations && onApplyChunk(proc.recommendations)} className="h-6 min-h-[24px] px-1.5 text-[10px] font-semibold border-[var(--glass-border)] bg-[var(--paper-soft)] hover:bg-[var(--teal-soft)] hover:text-[var(--primary-text)]" title="Вставить только рекомендации">+ Рекомендации</DenteButton>
				)}
			</div>

			<div className="flex items-center gap-1.5 pt-2 border-t border-[var(--glass-border)] mt-auto">
				<DenteButton type="button" variant="secondary" size="sm" onClick={() => onApplyFull(proc)} className="flex-1" title="Вставка всех этапов" data-testid={`btn-apply-full-proc-${proc.id}`} leftIcon={<Zap className="w-3.5 h-3.5 text-current shrink-0" />}>
					<span>Применить</span>
				</DenteButton>
				<DenteButton type="button" variant="secondary" size="sm" onClick={() => onToggleExpand(proc.id)} className={`font-semibold gap-1 shrink-0 ${isExpanded ? "border-[var(--teal-border)] bg-[var(--teal-soft)] text-[var(--primary-text)]" : "border-[var(--glass-border)] bg-[var(--paper-soft)] hover:bg-[var(--paper)]"}`} title="Посмотреть текст разделов" aria-label={isExpanded ? "Свернуть" : "Развернуть детали"} rightIcon={isExpanded ? <ChevronUp className="w-3.5 h-3.5 text-current shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 text-current shrink-0" />}>
					<span>{isExpanded ? "Свернуть" : "Детали"}</span>
				</DenteButton>
			</div>

			{isExpanded && (
				<div className="pt-2 border-t border-[var(--glass-border)] space-y-2 text-xs animate-in fade-in duration-100 max-h-64 overflow-y-auto pr-1">
					{[
						{ label: "Жалобы", chunk: proc.complaints },
						{ label: "Анамнез", chunk: proc.anamnesis },
						{ label: "Объективный статус", chunk: proc.objective },
						{ label: "Проведенное лечение", chunk: proc.treatment },
						{ label: "Рекомендации", chunk: proc.recommendations },
					].map((item) => {
						const chunk = item.chunk;
						if (!chunk) return null;
						return (
							<div key={item.label} className="p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--glass-border)]">
								<div className="flex items-center justify-between mb-1">
									<span className="font-bold text-[11px] text-[var(--primary-text)]">{item.label}</span>
									<DenteButton type="button" variant="ghost" size="sm" onClick={() => onApplyChunk(chunk)} className="h-6 min-h-[24px] px-1.5 text-[10px] font-bold text-[var(--primary-text)] hover:underline">+ Вставить</DenteButton>
								</div>
								<p className="text-[11px] text-[var(--ink)] leading-relaxed whitespace-pre-wrap">{chunk.text}</p>
							</div>
						);
					})}
				</div>
			)}
		</div>
	);
}
