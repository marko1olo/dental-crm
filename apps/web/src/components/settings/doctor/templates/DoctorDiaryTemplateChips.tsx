import React from "react";
import { DenteButton } from "../../../ui";
import type { DiaryTemplateDefinition } from "../diaryTemplateTags";

interface DoctorDiaryTemplateChipsProps {
	templates: readonly DiaryTemplateDefinition[];
	selectedTemplateId: string;
	onSelectTemplate: (id: string) => void;
}

export function DoctorDiaryTemplateChips({
	templates,
	selectedTemplateId,
	onSelectTemplate,
}: DoctorDiaryTemplateChipsProps) {
	return (
		<div className="flex gap-2 flex-wrap">
			{templates.map((tpl) => {
				const isSelected = selectedTemplateId === tpl.id;
				return (
					<DenteButton
						key={tpl.id}
						type="button"
						size="sm"
						variant="secondary"
						multiline
						aria-pressed={isSelected}
						onClick={() => onSelectTemplate(tpl.id)}
						className={`h-auto min-h-[36px] max-sm:min-h-[44px] py-2 px-3 max-w-full text-left justify-start items-center gap-2 ${
							isSelected
								? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] ring-1 ring-[var(--primary)]/30 font-semibold"
								: "font-medium"
						}`}
					>
						<span className="min-w-0 break-words leading-snug">{tpl.title}</span>
						<span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--paper)] border border-[var(--line)] text-[var(--muted)] shrink-0">
							{tpl.defaultIcd10}
						</span>
					</DenteButton>
				);
			})}
		</div>
	);
}
