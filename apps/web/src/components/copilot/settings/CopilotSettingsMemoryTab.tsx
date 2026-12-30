/**
 * @file CopilotSettingsMemoryTab.tsx
 * @description Long-term clinical memory management tab for DENTE AI Copilot:
 * Doctor clinical preferences, anesthesia protocols, material choices (Mandate 8b <= 200 lines).
 */

import React, { useState } from "react";
import { Brain, Plus, Trash2 } from "lucide-react";
import { useCopilotStore, type AiMemoryFact } from "../../../store/copilotStore";
import { isoDateLabel } from "../../../utils/dateTimeUtils";
import { DenteButton, DenteInput, DenteSelect } from "../../ui/index.js";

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
			<div className="p-3 rounded-xl border border-[var(--primary)]/30 bg-[var(--primary-soft)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
				<div className="flex items-start gap-2.5 min-w-0 flex-1">
					<Brain size={18} className="text-[var(--primary-text)] shrink-0 mt-0.5" aria-hidden="true" />
					<div className="min-w-0">
						<div className="font-bold text-[var(--ink)]">Персональные правила врача</div>
						<p className="text-xs text-[var(--muted)] leading-relaxed m-0 mt-0.5">
							Ассистент запоминает ваши материалы и формулировки, чтобы писать дневник в вашем стиле.
						</p>
					</div>
				</div>
				{onOpenFullMemory && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onOpenFullMemory}
						className="w-full sm:w-auto max-[769px]:min-h-[44px] max-[769px]:h-11 shrink-0"
					>
						Открыть в студии
					</DenteButton>
				)}
			</div>

			<section className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft,#f8fafc)] space-y-2">
				<div className="font-bold text-[var(--ink)]">Новое правило для ассистента</div>
				<div className="flex flex-col sm:flex-row gap-2">
					<DenteSelect
						ariaLabel="Категория правила"
						value={category}
						onChange={(val) => {
							if (isMemoryCategory(val)) setCategory(val);
						}}
						className="sm:w-44 shrink-0"
						options={[
							{ value: "materials", label: "Материалы" },
							{ value: "anesthesia", label: "Анестезия" },
							{ value: "protocols", label: "Протоколы" },
							{ value: "equipment", label: "Оборудование" },
							{ value: "custom", label: "Другое" },
						]}
					/>
					<DenteInput
						type="text"
						value={newFactText}
						onChange={(e) => setNewFactText(e.target.value)}
						onKeyDown={(e) => { if (e.key === "Enter") handleAdd(); }}
						placeholder="Например: композит и адгезив"
						aria-label="Новое правило для ассистента"
						containerClassName="flex-1"
						className="text-xs"
					/>
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						onClick={handleAdd}
						className="w-full sm:w-auto max-[769px]:min-h-[44px] max-[769px]:h-11 shrink-0"
						leftIcon={<Plus size={14} />}
					>
						Добавить
					</DenteButton>
				</div>
			</section>

			<section className="space-y-2">
				<div className="flex items-center justify-between">
					<span className="font-bold text-[var(--ink)]">Сохранённые правила ({memoryFacts.length})</span>
				</div>
				<div className={memoryFacts.length > 6 ? "space-y-1.5 max-h-[34rem] overflow-y-auto pr-1" : "space-y-1.5"}>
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
										<span className="text-xs font-medium px-2 py-0.5 rounded-full bg-[var(--teal-soft)] text-[var(--primary-text)]">
											{MEMORY_CATEGORY_LABELS[fact.category] ?? fact.category}
										</span>
										<span className="text-xs text-[var(--muted)]">{isoDateLabel(fact.createdAt)}</span>
									</div>
									<p className="mt-1 text-xs text-[var(--ink)] leading-relaxed">{fact.fact}</p>
								</div>
								<DenteButton
									type="button"
									variant="destructive-ghost"
									size="md"
									onClick={() => removeMemoryFact(fact.id)}
									className="text-[var(--muted)] max-[769px]:min-h-[44px] max-[769px]:min-w-[44px] max-[769px]:h-11 max-[769px]:w-11 shrink-0"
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
