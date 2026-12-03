import type { MessageTemplate, MessageTemplateChannel } from "@dental/shared";
import { Edit3, Plus, Trash2 } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";
import { CHANNEL_BADGES, SCENARIO_LABELS } from "./templateConstants";

interface Props {
	templates: MessageTemplate[];
	selectedId: string | null;
	onSelect: (id: string) => void;
	onEdit: (template: MessageTemplate) => void;
	onDelete: (id: string) => void;
	onAddNew: () => void;
	channelFilter: MessageTemplateChannel | "all";
	onChannelFilterChange: (c: MessageTemplateChannel | "all") => void;
}

export const MessageTemplateListCard: React.FC<Props> = ({
	templates,
	selectedId,
	onSelect,
	onEdit,
	onDelete,
	onAddNew,
	channelFilter,
	onChannelFilterChange,
}) => {
	const filtered = templates.filter((t) => channelFilter === "all" || t.channel === channelFilter);

	return (
		<div className="space-y-3">
			<div className="flex items-center justify-between flex-wrap gap-2">
				<div className="flex items-center gap-1 overflow-x-auto pb-1 max-w-full">
					{(["all", "telegram", "whatsapp", "sms"] as const).map((ch) => (
						<DenteButton
							key={ch}
							type="button"
							variant={channelFilter === ch ? "secondary" : "ghost"}
							size="sm"
							onClick={() => onChannelFilterChange(ch)}
							className={`min-h-[44px] sm:min-h-[36px] shrink-0 ${
								channelFilter === ch
									? "bg-[var(--teal-soft)] border-[var(--teal)] text-[var(--teal)] font-semibold shadow-xs"
									: "bg-[var(--paper)] border-[var(--line)] text-[var(--muted)]"
							}`}
						>
							{ch === "all" ? "Все каналы" : CHANNEL_BADGES[ch]?.label || ch}
						</DenteButton>
					))}
				</div>
				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					onClick={onAddNew}
					className="min-h-[44px] sm:min-h-[36px]"
					leftIcon={<Plus size={14} />}
				>
					<span>Шаблон</span>
				</DenteButton>
			</div>

			<div className="space-y-2 max-h-[500px] overflow-y-auto pr-1">
				{filtered.length === 0 ? (
					<div className="p-6 text-center text-xs text-[var(--muted)] border border-[var(--line)] rounded-xl">
						Нет шаблонов в выбранной категории
					</div>
				) : (
					filtered.map((tpl) => {
						const isSelected = tpl.id === selectedId;
						const badge = CHANNEL_BADGES[tpl.channel];
						return (
							<div
								key={tpl.id}
								onClick={() => onSelect(tpl.id)}
								className={`p-3 rounded-xl border transition-all cursor-pointer flex items-center justify-between gap-2 ${
									isSelected
										? "border-[var(--teal)] bg-[var(--teal-soft)]/20 shadow-xs"
										: "border-[var(--line)] bg-[var(--paper)] hover:border-[var(--line-strong)]"
								}`}
							>
								<div className="min-w-0 flex-1">
									<div className="flex items-center gap-2 mb-1 flex-wrap">
										<span className="text-xs font-semibold text-[var(--ink)] break-words leading-snug">{tpl.title}</span>
										<span className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${badge.badgeClass}`}>
											{badge.label}
										</span>
									</div>
									<span className="text-[11px] text-[var(--muted)] block break-words">
										{SCENARIO_LABELS[(tpl as { scenario?: string }).scenario || tpl.intent] || (tpl as { scenario?: string }).scenario || tpl.intent}
									</span>
								</div>
								<div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
									<DenteButton
										type="button"
										variant="ghost"
										size="sm"
										onClick={() => onEdit(tpl)}
										title="Редактировать"
										aria-label={`Редактировать шаблон ${tpl.title}`}
										className="min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px]"
									>
										<Edit3 size={16} />
									</DenteButton>
									<DenteButton
										type="button"
										variant="destructive-ghost"
										size="sm"
										onClick={() => onDelete(tpl.id)}
										title="Удалить"
										aria-label={`Удалить шаблон ${tpl.title}`}
										className="min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px]"
									>
										<Trash2 size={16} />
									</DenteButton>
								</div>
							</div>
						);
					})
				)}
			</div>
		</div>
	);
};
