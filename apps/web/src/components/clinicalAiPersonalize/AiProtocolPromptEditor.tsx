import React, { useMemo, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInput,
	DenteSelect,
	DenteTextarea,
	type DenteSelectOption,
} from "../ui";
import type { AiProtocolPromptSettings } from "./types";
import { STANDARD_PROTOCOL_TEMPLATES } from "./utils";

export interface AiProtocolPromptEditorProps {
	promptSettings: AiProtocolPromptSettings;
	onChange: (next: AiProtocolPromptSettings) => void;
	disabled?: boolean;
	defaultExpanded?: boolean;
}

export const AiProtocolPromptEditor: React.FC<AiProtocolPromptEditorProps> = ({
	promptSettings,
	onChange,
	disabled = false,
	defaultExpanded = false,
}) => {
	const [isFineTuningOpen, setIsFineTuningOpen] = useState(defaultExpanded);

	const templateOptions = useMemo<readonly DenteSelectOption[]>(
		() =>
			STANDARD_PROTOCOL_TEMPLATES.map((tmpl) => ({
				value: tmpl.id,
				label: tmpl.title,
			})),
		[],
	);

	const handleTemplateSelect = (templateId: string) => {
		const found = STANDARD_PROTOCOL_TEMPLATES.find((t) => t.id === templateId);
		if (found) {
			onChange({
				...promptSettings,
				activeTemplateId: templateId,
				systemInstructions: found.promptText,
				clinicalTriggers: found.triggers.join(", "),
			});
		} else {
			onChange({ ...promptSettings, activeTemplateId: templateId });
		}
	};

	return (
		<DenteCard
			title="Шаблон и правила протокола"
			subtitle="Клинический профиль и акценты приёма"
			headerActions={<DenteBadge tone="neutral">Клинические стандарты</DenteBadge>}
			padding="sm"
			className="border-0 shadow-none bg-[var(--paper-soft)]"
			data-testid="ai-protocol-prompt-editor"
		>
			<div className="space-y-2">
				<div className="flex flex-col sm:flex-row sm:items-end gap-3">
					<div className="flex-1 min-w-0">
						<DenteSelect
							id="protocol-template-select"
							testId="protocol-template-select"
							label="Клинический профиль"
							value={promptSettings.activeTemplateId}
							options={templateOptions}
							disabled={disabled}
							onChange={handleTemplateSelect}
						/>
					</div>

					<DenteButton
						variant="secondary"
						size="md"
						onClick={() => setIsFineTuningOpen((prev) => !prev)}
						data-testid="toggle-protocol-fine-tuning-btn"
						aria-expanded={isFineTuningOpen}
						className="sm:shrink-0 max-md:w-full"
						rightIcon={
							isFineTuningOpen ? (
								<ChevronUp className="w-4 h-4" />
							) : (
								<ChevronDown className="w-4 h-4" />
							)
						}
					>
						{isFineTuningOpen ? "Скрыть детали" : "Точная настройка"}
					</DenteButton>
				</div>

				{isFineTuningOpen ? (
					<div className="pt-3 border-t border-[var(--line)] space-y-3">
						<DenteTextarea
							id="system-instructions-textarea"
							data-testid="system-instructions-textarea"
							label="Правила оформления протокола"
							rows={3}
							value={promptSettings.systemInstructions}
							onChange={(e) =>
								onChange({
									...promptSettings,
									systemInstructions: e.target.value,
								})
							}
							disabled={disabled}
							placeholder="Укажите приоритеты описания симптомов, анатомических деталей и методов..."
						/>

						<DenteInput
							type="text"
							id="clinical-triggers-input"
							data-testid="clinical-triggers-input"
							label="Ключевые клинические ориентиры (через запятую)"
							value={promptSettings.clinicalTriggers}
							onChange={(e) =>
								onChange({
									...promptSettings,
									clinicalTriggers: e.target.value,
								})
							}
							disabled={disabled}
							placeholder="перкуссия, термопроба, кариес, зондирование..."
						/>

						<DenteInput
							type="text"
							id="custom-vocabulary-input"
							data-testid="custom-vocabulary-input"
							label="Частые термины и материалы"
							value={promptSettings.customVocabulary}
							onChange={(e) =>
								onChange({
									...promptSettings,
									customVocabulary: e.target.value,
								})
							}
							disabled={disabled}
							placeholder="коффердам, композит, оптрагейт, апекслокатор..."
						/>
					</div>
				) : null}
			</div>
		</DenteCard>
	);
};
