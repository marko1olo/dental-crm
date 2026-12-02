/**
 * @file CopilotSettingsMemoryTab.tsx
 * @description Long-term clinical memory management tab for DENTE AI Copilot:
 * Doctor clinical preferences, anesthesia protocols, material choices (Mandate 8b <= 200 lines).
 */

import React, { useState } from "react";
import { Brain, Plus, Trash2 } from "lucide-react";
import { useCopilotStore, type AiMemoryFact } from "../../../store/copilotStore";
import { DenteButton } from "../../ui/index.js";

export interface CopilotSettingsMemoryTabProps {
	onOpenFullMemory?: () => void;
}

const MEMORY_CATEGORY_LABELS: Record<AiMemoryFact["category"], string> = {
	materials: "Материалы",
	anesthesia: "Анестезия",
	protocols: "Протоколы",
	diagnosis: "Диагнозы",
	equipment: "Оборудование",
	custom: "Общее",
};

function isMemoryCategory(value: string): value is AiMemoryFact["category"] {
	return Object.prototype.hasOwnProperty.call(MEMORY_CATEGORY_LABELS, value);
}

export function CopilotSettingsMemoryTab({ onOpenFullMemory }: CopilotSettingsMemoryTabProps) {
	const memoryFacts = useCopilotStore((s) => s.memoryFacts);
	const addMemoryFact = useCopilotStore((s) => s.addMemoryFact);
	const removeMemoryFact = useCopilotStore((s) => s.removeMemoryFact);

	const [newFactText, setNewFactText] = useState("");
	const [category, setCategory] = useState<AiMemoryFact["category"]>("materials");

	const handleAdd = () => {
		if (!newFactText.trim()) return;
		addMemoryFact(category, newFactText);
		setNewFactText("");
	};

	return (
		<div className="space-y-4 text-xs" data-testid="copilot-settings-memory-tab">
			<div className="p-3 rounded-xl border border-[var(--teal,#0d9488)]/30 bg-[var(--teal-soft,rgba(13,148,136,0.06))] flex items-start justify-between gap-2.5">
				<div className="flex items-start gap-2.5">
					<Brain size={18} className="text-[var(--teal,#0d9488)] shrink-0 mt-0.5" />
					<div>
						<div className="font-bold text-[var(--ink)]">Долгосрочная клиническая память врача</div>
						<p className="text-[11px] text-[var(--muted)] leading-relaxed">
							ИИ запоминает ваши клинические протоколы, используемые бонды и анестетики, формируя дневники по вашему персональному стилю.
						</p>
					</div>
				</div>
				{onOpenFullMemory && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onOpenFullMemory}
						className="shrink-0"
					>
						Открыть в студии
					</DenteButton>
				)}
			</div>

			<section className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft,#f8fafc)] space-y-2">
				<div className="font-bold text-[var(--ink)]">Добавить клиническое предпочтение:</div>
				<div className="flex flex-col sm:flex-row gap-2">
					<select
						value={category}
						onChange={(e) => {
							if (isMemoryCategory(e.target.value)) setCategory(e.target.value);
						}}
						className="h-9 px-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] text-xs cursor-pointer focus:ring-1 focus:ring-[var(--primary)] shrink-0"
					>
						<option value="materials">Материалы</option>
						<option value="anesthesia">Анестезия</option>
						<option value="protocols">Протоколы</option>
						<option value="equipment">Оборудование</option>
						<option value="custom">Другое</option>
					</select>
					<input
						type="text"
						value={newFactText}
						onChange={(e) => setNewFactText(e.target.value)}
						onKeyDown={(e) => { if (e.key === "Enter") handleAdd(); }}
						placeholder="Например: Любимый композит светового отверждения Harmonize A2..."
						className="flex-1 h-9 px-3 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] text-xs focus:ring-1 focus:ring-[var(--primary)]"
					/>
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						onClick={handleAdd}
						className="shrink-0"
						leftIcon={<Plus size={14} />}
					>
						Добавить
					</DenteButton>
				</div>
			</section>

			<section className="space-y-2">
				<div className="flex items-center justify-between">
					<span className="font-bold text-[var(--ink)]">Сохраненные правила и привычки ({memoryFacts.length}):</span>
				</div>
				<div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
					{memoryFacts.length === 0 ? (
						<div className="p-4 text-center text-[var(--muted)] text-xs border border-dashed border-[var(--line)] rounded-xl">
							Клиническая память пока пуста. Добавьте любимые материалы или анестетики.
						</div>
					) : (
						memoryFacts.map((fact) => (
							<div
								key={fact.id}
								className="p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] flex items-start justify-between gap-2"
							>
								<div className="min-w-0">
									<div className="flex items-center gap-2">
										<span className="text-xs font-medium px-2 py-0.5 rounded-full bg-[var(--primary)]/12 text-[var(--primary)]">
											{MEMORY_CATEGORY_LABELS[fact.category] ?? fact.category}
										</span>
										<span className="text-xs text-[var(--muted)]">{fact.createdAt}</span>
									</div>
									<p className="mt-1 text-xs text-[var(--ink)] leading-relaxed">{fact.fact}</p>
								</div>
								<DenteButton
									type="button"
									variant="destructive-ghost"
									size="sm"
									onClick={() => removeMemoryFact(fact.id)}
									className="text-[var(--muted)] shrink-0"
									title="Удалить правило"
									aria-label="Удалить правило"
									leftIcon={<Trash2 size={13} />}
								/>
							</div>
						))
					)}
				</div>
			</section>
		</div>
	);
}
