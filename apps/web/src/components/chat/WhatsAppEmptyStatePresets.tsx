import { Calendar, CalendarCheck, FileText, MessageSquare } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import type { QuickTemplateItem } from "./whatsAppChatTemplates";

export interface WhatsAppEmptyStatePresetsProps {
	effectiveName: string;
	quickTemplates: QuickTemplateItem[];
	onApplyTemplate: (tmpl?: QuickTemplateItem) => void;
}

/**
 * Clean Empty State with Quick Medical Presets (Mandate 8k & 8e)
 */
export function WhatsAppEmptyStatePresets({
	effectiveName,
	quickTemplates,
	onApplyTemplate,
}: WhatsAppEmptyStatePresetsProps) {
	const reminderTemplate =
		quickTemplates.find((t) => t.id === "appt_reminder") || quickTemplates[0];
	const surgeryTemplate =
		quickTemplates.find((t) => t.id === "surgery_memo") ||
		quickTemplates.find((t) => t.id === "treatment_plan");
	const confirmTemplate =
		quickTemplates.find((t) => t.id === "appt_confirm") ||
		quickTemplates.find((t) => t.id === "appt_confirmed") ||
		quickTemplates[0];

	return (
		<div className="my-auto flex flex-col items-center justify-center text-center p-4 sm:p-6 max-w-md mx-auto w-full animate-fade-in">
			<div className="w-14 h-14 rounded-2xl bg-[var(--primary-soft)] border border-[var(--primary)]/20 text-[var(--primary-text)] flex items-center justify-center mb-3 shadow-inner">
				<MessageSquare size={26} />
			</div>
			<h4 className="text-sm sm:text-base font-bold text-[var(--ink)] mb-1">
				История переписки пуста
			</h4>
			<p className="text-xs text-[var(--muted)] leading-relaxed mb-4">
				Здесь будут отображаться реальные сообщения диалога с пациентом {effectiveName}. Выберите быстрый клинический шаблон для начала общения:
			</p>
			<div className="flex flex-col gap-2 w-full">
				{/* Preset 1: Напоминание о приёме */}
				<DenteButton
					variant="secondary"
					size="md"
					type="button"
					onClick={() => onApplyTemplate(reminderTemplate)}
					className="w-full h-auto min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[var(--paper-soft)] hover:bg-[var(--primary-soft)] text-[var(--ink)] hover:text-[var(--primary-text)] border-[var(--line)] hover:border-[var(--primary)]/50 text-xs font-semibold justify-start gap-2.5 text-left group active:scale-[0.99]"
				>
					<span className="p-1.5 rounded-lg bg-[var(--primary-soft)] text-[var(--primary-text)]">
						<Calendar size={16} />
					</span>
					<div className="min-w-0 flex-1">
						<div className="font-bold">Напоминание о приёме</div>
						<div className="text-[11px] text-[var(--muted)] truncate font-normal">
							Напоминание о запланированном визите и времени
						</div>
					</div>
				</DenteButton>

				{/* Preset 2: Рекомендации после удаления */}
				<DenteButton
					variant="secondary"
					size="md"
					type="button"
					onClick={() => onApplyTemplate(surgeryTemplate)}
					className="w-full h-auto min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[var(--paper-soft)] hover:bg-[var(--warn-bg)] text-[var(--ink)] hover:text-[var(--warn-fg)] border-[var(--line)] hover:border-[var(--warn-fg)]/40 text-xs font-semibold justify-start gap-2.5 text-left group active:scale-[0.99]"
				>
					<span className="p-1.5 rounded-lg bg-[var(--warn-bg)] text-[var(--warn-fg)]">
						<FileText size={16} />
					</span>
					<div className="min-w-0 flex-1">
						<div className="font-bold">Рекомендации после удаления</div>
						<div className="text-[11px] text-[var(--muted)] truncate font-normal">
							Послеоперационный режим, гемостаз и уход
						</div>
					</div>
				</DenteButton>

				{/* Preset 3: Подтверждение визита */}
				<DenteButton
					variant="secondary"
					size="md"
					type="button"
					onClick={() => onApplyTemplate(confirmTemplate)}
					className="w-full h-auto min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[var(--paper-soft)] hover:bg-[var(--ok-bg)] text-[var(--ink)] hover:text-[var(--ok-fg)] border-[var(--line)] hover:border-[var(--ok-fg)]/40 text-xs font-semibold justify-start gap-2.5 text-left group active:scale-[0.99]"
				>
					<span className="p-1.5 rounded-lg bg-[var(--ok-bg)] text-[var(--ok-fg)]">
						<CalendarCheck size={16} />
					</span>
					<div className="min-w-0 flex-1">
						<div className="font-bold">Подтверждение визита</div>
						<div className="text-[11px] text-[var(--muted)] truncate font-normal">
							Запрос подтверждения записи ответным сообщением
						</div>
					</div>
				</DenteButton>
			</div>
		</div>
	);
}
