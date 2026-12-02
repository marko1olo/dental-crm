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
		<div className="flex gap-1.5 flex-wrap">
			{templates.map((tpl) => {
				const isSelected = selectedTemplateId === tpl.id;
				return (
					<DenteButton
						key={tpl.id}
						type="button"
						size="sm"
						variant={isSelected ? "primary" : "secondary"}
						onClick={() => onSelectTemplate(tpl.id)}
						className={isSelected ? "font-bold" : ""}
					>
						<span>{tpl.title}</span>
						<span
							className={`text-[10px] font-mono px-1 rounded ${
								isSelected ? "bg-white/20 text-white" : "bg-[var(--paper-soft)] text-[var(--muted)]"
							}`}
						>
							{tpl.defaultIcd10}
						</span>
					</DenteButton>
				);
			})}
		</div>
	);
}
