/**
 * @file CopilotMemoryTab.tsx
 * @description Long-term AI clinical memory manager: Doctor habits, materials,
 * anesthesia defaults, diagnostic wording and inline editing (Mandate 8b <= 220 lines).
 */

import React, { useState } from "react";
import { Brain, Check, Edit3, Plus, Sparkles, Trash2, X } from "lucide-react";
import { useCopilotStore, type AiMemoryFact } from "../../store/copilotStore";
import { isoDateLabel } from "../../utils/dateTimeUtils";
import { showToast } from "../GlobalToast";
import { useShallow } from "zustand/react/shallow";
import { DenteButton, DenteInput, DenteSelect } from "../ui/index.js";

const CATEGORY_LABELS: Record<AiMemoryFact["category"], { label: string; badgeClass: string }> = {
	materials: { label: "Материалы", badgeClass: "bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--primary)]/25" },
	anesthesia: { label: "Анестезия", badgeClass: "bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--primary)]/25" },
	protocols: { label: "Протоколы", badgeClass: "bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--primary)]/25" },
	diagnosis: { label: "Диагнозы", badgeClass: "bg-[var(--paper-soft)] text-[var(--ink)] border-[var(--line)]" },
	equipment: { label: "Оборудование", badgeClass: "bg-[var(--paper-soft)] text-[var(--ink)] border-[var(--line)]" },
	custom: { label: "Общее", badgeClass: "bg-[var(--paper-soft)] text-[var(--ink)] border-[var(--line)]" },
};

export const MEMORY_QUICK_PRESETS: Array<{ category: AiMemoryFact["category"]; cat: AiMemoryFact["category"]; text: string; label: string }> = [
	{ category: "materials", cat: "materials", label: "Нанокомпозит", text: "Любимый композит: светоотверждаемый нанокомпозит A2/A3, адгезив 4-го поколения" },
	{ category: "anesthesia", cat: "anesthesia", label: "Артикаин 1:200к", text: "Анестетик выбора: Артикаин 4% с эпинефрином 1:200 000" },
	{ category: "protocols", cat: "protocols", label: "Коффердам + NaOCl", text: "Эндодонтия: обязательный коффердам, машинная обработка каналов, обтурация эпоксидным силером и гуттаперчей" },
	{ category: "diagnosis", cat: "diagnosis", label: "K02.1 Кариес дентина", text: "Диагноз: K02.1 Кариес дентина (хронический средний кариес I/II класс по Блэку)" },
];

export function CopilotMemoryTab() {
	const { memoryFacts, addMemoryFact, updateMemoryFact, removeMemoryFact, clearMemory } = useCopilotStore(useShallow((s) => ({ memoryFacts: s.memoryFacts, addMemoryFact: s.addMemoryFact, updateMemoryFact: s.updateMemoryFact, removeMemoryFact: s.removeMemoryFact, clearMemory: s.clearMemory })));
	const [activeCategory, setActiveCategory] = useState<string>("all");
	const [newFactText, setNewFactText] = useState<string>("");
	const [newFactCategory, setNewFactCategory] = useState<AiMemoryFact["category"]>("materials");
	const [editingId, setEditingId] = useState<string | null>(null);
	const [editingText, setEditingText] = useState<string>("");
	const [isConfirmingClear, setIsConfirmingClear] = useState<boolean>(false);

	const handleAddFact = (e: React.FormEvent) => {
		e.preventDefault();
		const trimmed = newFactText.trim();
		if (!trimmed) return;
		addMemoryFact(newFactCategory, trimmed);
		setNewFactText("");
		showToast("Клиническое предпочтение сохранено", "success");
	};

	const handleSaveEdit = (id: string) => {
		if (editingText.trim()) {
			updateMemoryFact(id, editingText.trim());
			showToast("Клиническое предпочтение обновлено", "success");
		}
		setEditingId(null);
		setEditingText("");
	};

	const filteredFacts = activeCategory === "all" ? memoryFacts : memoryFacts.filter((f) => f.category === activeCategory);

	return (
		<div className="copilot-memory-tab flex-1 overflow-y-auto px-5 py-3.5 space-y-4 text-xs" data-testid="copilot-memory-tab-root">
			<div className="p-3 rounded-xl border border-[var(--primary)]/30 bg-[var(--primary-soft)] flex items-start gap-3">
				<div className="w-8 h-8 rounded-lg bg-[var(--teal-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0 mt-0.5"><Brain size={16} /></div>
				<div className="min-w-0 flex-1">
					<h4 className="font-bold text-[var(--ink)] m-0">Клинические заметки и правила</h4>
					<p className="text-xs text-[var(--muted)] m-0 mt-0.5 leading-relaxed">
						Ассистент учитывает ваши клинические привычки при формировании дневников приёма, выборе материалов и формулировках диагнозов.
					</p>
				</div>
			</div>
			<form onSubmit={handleAddFact} className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-2.5">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<span className="font-bold text-[var(--ink)] flex items-center gap-1.5">
						<Plus size={14} className="text-[var(--primary-text)]" /><span>Добавить клиническое предпочтение</span>
					</span>
					<DenteSelect
						ariaLabel="Категория предпочтения"
						value={newFactCategory}
						onChange={(val) => setNewFactCategory(val as AiMemoryFact["category"])}
						className="w-40 shrink-0"
						options={[
							{ value: "materials", label: "Материалы" },
							{ value: "anesthesia", label: "Анестезия" },
							{ value: "protocols", label: "Протоколы" },
							{ value: "diagnosis", label: "Диагнозы" },
							{ value: "equipment", label: "Оборудование" },
							{ value: "custom", label: "Общее" },
						]}
					/>
				</div>
				<div className="flex gap-2">
					<DenteInput
						type="text"
						value={newFactText}
						onChange={(e) => setNewFactText(e.target.value)}
						placeholder="Например: Пломбирование каналов методом латеральной компакции..."
						aria-label="Текст клинического предпочтения"
						containerClassName="flex-1"
						className="text-sm sm:text-xs"
					/>
					<DenteButton
						type="submit"
						variant="primary"
						size="md"
						className="primary-button shrink-0"
					>
						Сохранить
					</DenteButton>
				</div>
				<div className="flex flex-wrap items-center gap-1 pt-1">
					<span className="text-xs text-[var(--muted)] flex items-center gap-1"><Sparkles size={11} className="text-[var(--primary-text)]" /><span>Быстрые пресеты:</span></span>
					{MEMORY_QUICK_PRESETS.map((p) => (
						<DenteButton
							key={p.label}
							variant="secondary"
							size="sm"
							onClick={() => { setNewFactCategory(p.cat); setNewFactText(p.text); }}
							className="text-xs"
						>
							{p.label}
						</DenteButton>
					))}
				</div>
			</form>
			<div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={() => setActiveCategory("all")}
					className={`border whitespace-nowrap ${
						activeCategory === "all" ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold" : "border-[var(--line)] bg-[var(--paper)] text-[var(--muted)]"
					}`}
				>
					Все ({memoryFacts.length})
				</DenteButton>
				{(Object.keys(CATEGORY_LABELS) as Array<AiMemoryFact["category"]>).map((cat) => (
					<DenteButton
						key={cat}
						variant="ghost"
						size="sm"
						onClick={() => setActiveCategory(cat)}
						className={`border whitespace-nowrap ${
							activeCategory === cat ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold" : "border-[var(--line)] bg-[var(--paper)] text-[var(--muted)]"
						}`}
					>
						{CATEGORY_LABELS[cat].label}
					</DenteButton>
				))}
			</div>
			<div className="space-y-2">
				{filteredFacts.length === 0 ? (
					<div className="p-6 text-center text-[var(--muted)] border border-dashed border-[var(--line)] rounded-xl">
						<Brain size={24} className="mx-auto mb-2 opacity-40" /><p className="m-0">В этой категории пока пусто. Добавьте правило или материал выше.</p>
					</div>
				) : filteredFacts.map((item) => {
					const meta = CATEGORY_LABELS[item.category] || CATEGORY_LABELS.custom;
					const isEditing = editingId === item.id;
					return (
						<div key={item.id} className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] flex items-start justify-between gap-3">
							<div className="min-w-0 flex-1 space-y-1">
								<div className="flex items-center gap-2">
									<span className={`px-1.5 py-0.5 rounded text-xs font-bold border ${meta.badgeClass}`}>
										{meta.label}
									</span>
									<span className="text-xs text-[var(--muted)]">{isoDateLabel(item.createdAt)}</span>
								</div>
								{isEditing ? (
									<div className="flex items-center gap-1.5 pt-1">
										<DenteInput
											type="text"
											value={editingText}
											onChange={(e) => setEditingText(e.target.value)}
											onKeyDown={(e) => { if (e.key === "Enter") handleSaveEdit(item.id); if (e.key === "Escape") setEditingId(null); }}
											aria-label="Редактировать правило"
											containerClassName="flex-1"
											className="text-xs"
											autoFocus
										/>
										<DenteButton variant="primary" size="sm" onClick={() => handleSaveEdit(item.id)} className="px-2" title="Сохранить" aria-label="Сохранить"><Check size={14} /></DenteButton>
										<DenteButton variant="secondary" size="sm" onClick={() => setEditingId(null)} className="px-2" title="Отмена" aria-label="Отмена"><X size={14} /></DenteButton>
									</div>
								) : <p className="text-xs text-[var(--ink)] leading-relaxed m-0 font-medium">{item.fact}</p>}
							</div>
							{!isEditing && (
								<div className="flex items-center gap-1 shrink-0">
									<DenteButton
										variant="ghost"
										size="sm"
										onClick={() => { setEditingId(item.id); setEditingText(item.fact); }}
										className="px-2 text-[var(--muted)]"
										title="Редактировать предпочтение"
										aria-label="Редактировать предпочтение"
									>
										<Edit3 size={14} />
									</DenteButton>
									<DenteButton
										variant="destructive-ghost"
										size="sm"
										onClick={() => { removeMemoryFact(item.id); showToast("Предпочтение удалено из памяти", "info"); }}
										className="px-2"
										title="Удалить из памяти"
										aria-label="Удалить из памяти"
									>
										<Trash2 size={14} />
									</DenteButton>
								</div>
							)}
						</div>
					);
				})}
			</div>
			{memoryFacts.length > 0 && (
				<div className="pt-2 flex justify-end">
					{isConfirmingClear ? (
						<div className="flex items-center gap-2">
							<span className="text-[var(--danger)] font-semibold text-xs">Очистить всю клиническую память?</span>
							<DenteButton variant="secondary" size="sm" onClick={() => setIsConfirmingClear(false)}>Отмена</DenteButton>
							<DenteButton
								variant="destructive"
								size="sm"
								onClick={() => { clearMemory(); setIsConfirmingClear(false); showToast("Память ассистента очищена", "info"); }}
							>
								Очистить память
							</DenteButton>
						</div>
					) : (
						<DenteButton variant="destructive-ghost" size="sm" onClick={() => setIsConfirmingClear(true)} className="hover:underline">
							Очистить всю память
						</DenteButton>
					)}
				</div>
			)}
		</div>
	);
}
