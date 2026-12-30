import React from "react";
import { Bold, BookOpen, Eraser, FileCheck, Italic, List, Pill, Tag } from "lucide-react";
import { DebouncedEmkTextarea } from "./DebouncedEmkTextarea";
import type { EmkSectionProps } from "./EmkTypes";
import { DenteButton } from "../../ui";
import {
	formatClinicalCatalogButtonLabel,
	formatClinicalProtocolsLabel,
	getClinicalProtocolsCount,
} from "../clinicalCatalog/clinicalProtocolsCatalog";

export interface EmkDiaryProtocolSectionProps extends EmkSectionProps {
	onOpenTemplatesModal?: (() => void) | undefined;
	focusedField?: "diagnosis" | "treatmentPlan" | "recommendations" | undefined;
}

export function EmkDiaryProtocolSection({
	visitNoteForm,
	updateVisitNoteField,
	isLocked,
	activeTooth,
	onOpenTemplatesModal,
	focusedField,
}: EmkDiaryProtocolSectionProps) {
	// 26px compact formatting tools (DEF-VIS-05, Mandates 8c, 8d)
	const applyFormatting = (prefix: string, suffix: string = "") => {
		const curr = visitNoteForm?.treatmentPlan || "";
		if (!curr) return;
		updateVisitNoteField?.("treatmentPlan", `${prefix}${curr}${suffix}`);
	};
	const catalogCount = getClinicalProtocolsCount();
	const catalogButtonLabel = formatClinicalCatalogButtonLabel("Каталог протоколов", catalogCount);
	const catalogButtonTitle =
		catalogCount > 0
			? `Открыть полный каталог клинических протоколов (${formatClinicalProtocolsLabel(catalogCount)})`
			: "Открыть полный каталог клинических протоколов";

	return (
		<div className="flex flex-col gap-2.5">
			{/* Диагноз */}
			<div className="p-3 sm:p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] shadow-2xs flex flex-col gap-2.5">
				<div className="flex items-center justify-between gap-2 flex-wrap pb-1.5 border-b border-[var(--line-subtle)]">
					<label className="text-xs sm:text-sm font-bold text-[var(--ink)] flex items-center gap-1.5">
						<Tag size={15} className="text-[var(--teal-text)]" />
						<span>Основной диагноз по МКБ-10</span>
					</label>
					<span className="text-[11px] text-[var(--muted)] hidden sm:inline">
						Код и расшифровка диагноза
					</span>
				</div>

				<DebouncedEmkTextarea
					fieldKey="diagnosis"
					label="Диагноз МКБ-10"
					value={String(visitNoteForm?.diagnosis || "")}
					onCommit={(key, val) => updateVisitNoteField?.(key, val)}
					placeholder="Например: K02.1 Кариес дентина или K04.0 Пульпит"
					className="w-full min-h-[60px] p-3 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] text-sm text-[var(--ink)] focus:outline-none focus:border-[var(--teal)] transition-all resize-y leading-relaxed shadow-2xs"
				/>

				<div className="flex flex-wrap gap-1.5 text-[11px] pt-1">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => updateVisitNoteField?.("diagnosis", "K02.1 Кариес дентина")}
						className="dente-btn-pill h-6 min-h-[24px] text-[10px] py-0.5 px-2"
					>
						K02.1 Кариес дентина
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => updateVisitNoteField?.("diagnosis", "K04.0 Пульпит")}
						className="dente-btn-pill h-6 min-h-[24px] text-[10px] py-0.5 px-2"
					>
						K04.0 Пульпит
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => updateVisitNoteField?.("diagnosis", "K04.5 Хронический периодонтит")}
						className="dente-btn-pill h-6 min-h-[24px] text-[10px] py-0.5 px-2"
					>
						K04.5 Хронический периодонтит
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => updateVisitNoteField?.("diagnosis", "K05.1 Хронический катаральный гингивит")}
						className="dente-btn-pill h-6 min-h-[24px] text-[10px] py-0.5 px-2"
					>
						K05.1 Хронический катаральный гингивит
					</DenteButton>
				</div>
			</div>

			{/* Протокол лечения / Дневник */}
			<div className="p-3 sm:p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] shadow-2xs flex flex-col gap-2.5">
				<div className="flex items-center justify-between gap-2 flex-wrap pb-1.5 border-b border-[var(--line-subtle)]">
					<div className="flex items-center gap-2">
						<label className="text-xs sm:text-sm font-bold text-[var(--ink)] flex items-center gap-1.5">
							<FileCheck size={15} className="text-[var(--teal-text)]" />
							<span>Протокол лечения и манипуляций</span>
						</label>
						{onOpenTemplatesModal && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={onOpenTemplatesModal}
								className="emk-toolbar-btn"
								data-testid="btn-open-protocols-catalog-diary"
								title={catalogButtonTitle}
								leftIcon={<BookOpen className="w-3.5 h-3.5 shrink-0 text-[var(--teal-text)]" />}
							>
								<span>{catalogButtonLabel}</span>
							</DenteButton>
						)}
					</div>

					{/* 28px compact formatting toolbar */}
					<div className="flex items-center gap-1 bg-[var(--paper-soft)] border border-[var(--line)] rounded-lg px-1.5 py-0.5 h-[28px]">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => applyFormatting("**", "**")}
							className="w-6 h-6 min-h-0 px-0 text-[var(--ink-muted)] hover:text-[var(--ink)]"
							title="Жирный"
							aria-label="Жирный"
							leftIcon={<Bold className="w-3 h-3 shrink-0 text-current" />}
						/>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => applyFormatting("_", "_")}
							className="w-6 h-6 min-h-0 px-0 text-[var(--ink-muted)] hover:text-[var(--ink)]"
							title="Курсив"
							aria-label="Курсив"
							leftIcon={<Italic className="w-3 h-3 shrink-0 text-current" />}
						/>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => applyFormatting("\n• ")}
							className="w-6 h-6 min-h-0 px-0 text-[var(--ink-muted)] hover:text-[var(--ink)]"
							title="Список"
							aria-label="Список"
							leftIcon={<List className="w-3 h-3 shrink-0 text-current" />}
						/>
						<DenteButton
							type="button"
							variant="destructive-ghost"
							size="sm"
							onClick={() => updateVisitNoteField?.("treatmentPlan", "")}
							className="w-6 h-6 min-h-0 px-0 text-[var(--ink-muted)] hover:text-red-500"
							title="Очистить"
							aria-label="Очистить"
							leftIcon={<Eraser className="w-3 h-3 shrink-0 text-current" />}
						/>
					</div>
				</div>

				<DebouncedEmkTextarea
					fieldKey="treatmentPlan"
					label="Протокол лечения"
					value={String(visitNoteForm?.treatmentPlan || "")}
					onCommit={(key, val) => updateVisitNoteField?.(key, val)}
					placeholder="Препарирование, обработка, материал, полировка и рекомендации"
					className="w-full min-h-[130px] p-3 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] text-sm text-[var(--ink)] focus:outline-none focus:border-[var(--teal)] transition-all resize-y leading-relaxed shadow-2xs"
				/>
			</div>

			{/* Рекомендации и назначения */}
			<div className="p-3 sm:p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] shadow-2xs flex flex-col gap-2.5">
				<div className="flex items-center justify-between gap-2 flex-wrap pb-1.5 border-b border-[var(--line-subtle)]">
					<label className="text-xs sm:text-sm font-bold text-[var(--ink)] flex items-center gap-1.5">
						<Pill size={15} className="text-[var(--teal-text)]" />
						<span>Клинические рекомендации и назначения пациенту</span>
					</label>
					<span className="text-[11px] text-[var(--muted)] hidden sm:inline">
						Режим, гигиена, лекарственные средства
					</span>
				</div>

				<DebouncedEmkTextarea
					fieldKey="recommendations"
					label="Рекомендации"
					value={String(visitNoteForm?.recommendations || "")}
					onCommit={(key, val) => updateVisitNoteField?.(key, val)}
					placeholder="Назначения, режим питания, препараты и дата контрольного визита"
					className="w-full min-h-[75px] p-3 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] text-sm text-[var(--ink)] focus:outline-none focus:border-[var(--teal)] transition-all resize-y leading-relaxed shadow-2xs"
				/>
			</div>
		</div>
	);
}
