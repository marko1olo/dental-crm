import {
	DYNAMIC_MESSAGE_MACROS,
	type MessageTemplate,
	type MessageTemplateChannel,
	type MessageTemplateScenario,
} from "@dental/shared";
import { Sparkles, Save, X } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";
import { CHANNEL_BADGES, CLINICAL_QUICK_PRESETS, SCENARIO_LABELS } from "./templateConstants";
import { useMessageTemplateEditor } from "./useMessageTemplateEditor";

interface Props {
	template?: MessageTemplate | null | undefined;
	isOpen: boolean;
	onClose: () => void;
	onSaved: () => void;
}

export const MessageTemplateEditorModal: React.FC<Props> = ({ template, isOpen, onClose, onSaved }) => {
	const {
		title,
		setTitle,
		channel,
		setChannel,
		scenario,
		setScenario,
		text,
		setText,
		isSaving,
		handleInsertMacro,
		handleApplyPreset,
		handleSave,
	} = useMessageTemplateEditor(template, onSaved, onClose);

	if (!isOpen) return null;

	return (
		<div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
			<div className="bg-[var(--paper-card)] border border-[var(--line)] rounded-2xl shadow-2xl w-full max-w-lg p-5 space-y-4 max-h-[90vh] overflow-y-auto">
				<div className="flex items-center justify-between border-b border-[var(--line)] pb-3">
					<h3 className="m-0 text-base font-bold text-[var(--ink)]">
						{template ? "Редактировать шаблон" : "Новый шаблон сообщения"}
					</h3>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onClose}
						aria-label="Закрыть модальное окно"
						className="min-w-[44px] min-h-[44px] sm:min-w-[32px] sm:min-h-[32px]"
					>
						<X size={18} />
					</DenteButton>
				</div>
				<form onSubmit={handleSave} className="space-y-3">
					{/* Быстрые клинические пресеты для связи с пациентом */}
					<div className="p-2.5 rounded-xl border border-[var(--teal)]/30 bg-[var(--teal-soft)]/20 space-y-1.5">
						<div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--teal)]">
							<Sparkles size={14} />
							<span>Клинические пресеты:</span>
						</div>
						<div className="flex flex-wrap gap-1.5">
							{CLINICAL_QUICK_PRESETS.map((preset) => (
								<DenteButton
									key={preset.id}
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => handleApplyPreset(preset)}
								>
									{preset.label}
								</DenteButton>
							))}
						</div>
					</div>

					<input
						type="text"
						placeholder="Название шаблона (напр.: Напоминание за сутки)"
						value={title}
						onChange={(e) => setTitle(e.target.value)}
						required
						className="w-full h-10 min-h-[44px] px-3 text-xs rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"
					/>
					<div className="grid grid-cols-2 gap-2">
						<select
							value={channel}
							onChange={(e) => setChannel(e.target.value as MessageTemplateChannel)}
							className="h-10 min-h-[44px] px-3 text-xs rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"
						>
							{Object.entries(CHANNEL_BADGES).map(([k, v]) => (
								<option key={k} value={k}>{v.label}</option>
							))}
						</select>
						<select
							value={scenario}
							onChange={(e) => setScenario(e.target.value as MessageTemplateScenario)}
							className="h-10 min-h-[44px] px-3 text-xs rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"
						>
							{Object.entries(SCENARIO_LABELS).map(([k, v]) => (
								<option key={k} value={k}>{v}</option>
							))}
						</select>
					</div>
					<div>
						<span className="block text-[11px] text-[var(--muted)] mb-1">Макросы (клик для вставки):</span>
						<div className="flex flex-wrap gap-1">
							{DYNAMIC_MESSAGE_MACROS.slice(0, 6).map((m) => (
								<DenteButton
									key={m.key}
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => handleInsertMacro(m.key)}
									className="!h-7 !min-h-0 font-mono text-[11px] border border-[var(--line)] bg-[var(--paper-soft)]"
								>
									{`{${m.key}}`}
								</DenteButton>
							))}
						</div>
					</div>
					<textarea
						rows={4}
						placeholder="Здравствуйте, {patient_name}! Напоминаем о визите..."
						value={text}
						onChange={(e) => setText(e.target.value)}
						required
						className="w-full p-2.5 text-xs rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] resize-none"
					/>
					<div className="flex justify-end gap-2 pt-2">
						<DenteButton
							type="button"
							variant="secondary"
							onClick={onClose}
							className="min-h-[44px] sm:min-h-[36px]"
						>
							Отмена
						</DenteButton>
						{/* Мандат 8e: кнопка никогда не блокируется (disabled), состояние индицируется текстом */}
						<DenteButton
							type="submit"
							variant="primary"
							className="min-h-[44px] sm:min-h-[36px]"
							leftIcon={<Save size={14} />}
						>
							<span>{isSaving ? "Сохранение..." : "Сохранить"}</span>
						</DenteButton>
					</div>
				</form>
			</div>
		</div>
	);
};
