import type React from "react";
import { dentalSpecialtySchema, type ProtocolTemplate } from "@dental/shared";
import { Check, ClipboardCheck } from "lucide-react";
import { DenteButton, DenteInput, DenteSelect, DenteTextarea } from "../ui";
import {
	ICD10_CLINICAL_PRESETS,
	PROTOCOL_CLINICAL_SNIPPETS,
	type ProtocolSnippet,
} from "./protocolSnippetHelpers";

export interface SettingsProtocolsEditFormProps {
	readonly editingId: string | null;
	readonly editForm: Partial<ProtocolTemplate>;
	readonly setEditForm: React.Dispatch<
		React.SetStateAction<Partial<ProtocolTemplate>>
	>;
	readonly error: string | null;
	readonly loading: boolean;
	readonly specialtyLabels?: Record<string, string> | undefined;
	readonly onSave: () => void;
	readonly onCancel: () => void;
	readonly onAppendSnippet: (snippet: ProtocolSnippet) => void;
}

export const SettingsProtocolsEditForm: React.FC<
	SettingsProtocolsEditFormProps
> = ({
	editingId,
	editForm,
	setEditForm,
	error,
	loading,
	specialtyLabels,
	onSave,
	onCancel,
	onAppendSnippet,
}) => {
	return (
		<section className="protocol-settings animate-fade-in">
			<div className="import-copy">
				<ClipboardCheck aria-hidden="true" />
				<div>
					<h2>{editingId ? "Редактирование шаблона" : "Новый шаблон"}</h2>
					<p>
						Конструктор клинического протокола: шаблоны жалоб, дневника, МКБ-10
						и манипуляций.
					</p>
				</div>
			</div>

			{error && (
				<div className="dente-alert dente-alert-danger" role="alert">
					{error}
				</div>
			)}

			<div className="settings-form-grid" style={{ marginTop: "1.5rem" }}>
				<DenteInput
					label="Название"
					type="text"
					value={editForm.title || ""}
					onChange={(e) =>
						setEditForm((prev) => ({ ...prev, title: e.target.value }))
					}
				/>
				<DenteSelect
					label="Специальность"
					value={editForm.specialty || "universal"}
					onChange={(val) => {
						const parsed = dentalSpecialtySchema.safeParse(val);
						if (parsed.success) {
							setEditForm((prev) => ({
								...prev,
								specialty: parsed.data,
							}));
						}
					}}
					options={Object.entries(specialtyLabels ?? {}).map(([key, label]) => ({
						value: key,
						label,
					}))}
				/>
				<DenteInput
					label="Причина визита (по умолчанию)"
					type="text"
					value={editForm.visitReason || ""}
					onChange={(e) =>
						setEditForm((prev) => ({
							...prev,
							visitReason: e.target.value,
						}))
					}
				/>
				<div className="dente-label">
					<span>Длительность (мин)</span>
					<div className="space-y-1.5">
						<DenteInput
							type="number"
							value={editForm.defaultDurationMinutes || 30}
							onChange={(e) =>
								setEditForm((prev) => ({
									...prev,
									defaultDurationMinutes: parseInt(e.target.value, 10) || 30,
								}))
							}
						/>
						<div className="flex items-center gap-1 flex-wrap">
							{[15, 30, 45, 60, 90, 120].map((mins) => (
								<DenteButton
									key={mins}
									type="button"
									variant={editForm.defaultDurationMinutes === mins ? "secondary" : "ghost"}
									size="sm"
									onClick={() =>
										setEditForm((prev) => ({
											...prev,
											defaultDurationMinutes: mins,
										}))
									}
									className={`md:!h-7 md:!min-h-0 max-md:min-h-[44px] px-2.5 py-0.5 text-[11px] font-bold ${
										editForm.defaultDurationMinutes === mins
											? "border-[var(--primary)] bg-[var(--teal-soft)] text-[var(--primary-text)]"
											: ""
									}`}
								>
									{mins} мин
								</DenteButton>
							))}
						</div>
					</div>
				</div>
			</div>

			<div style={{ marginTop: "1rem" }} className="space-y-4">
				{/* МКБ-10 автоподстановка */}
				<label className="dente-label">
					<div className="flex items-center justify-between flex-wrap gap-1 mb-1.5">
						<span className="font-bold">
							Коды диагнозов МКБ-10 (автоподстановка в дневник приёма)
						</span>
						<span className="text-[11px] text-[var(--muted)]">
							Нажмите для добавления или снятия диагноза
						</span>
					</div>
					<div className="flex items-center gap-1.5 flex-wrap p-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]">
						{ICD10_CLINICAL_PRESETS.map((icd) => {
							const currentHints = editForm.diagnosisHints || [];
							const isSelected = currentHints.includes(icd.code);
							return (
								<DenteButton
									key={icd.code}
									type="button"
									variant={isSelected ? "secondary" : "ghost"}
									size="sm"
									onClick={() => {
										const next = isSelected
											? currentHints.filter((c) => c !== icd.code)
											: [...currentHints, icd.code];
										setEditForm((prev) => ({ ...prev, diagnosisHints: next }));
									}}
									className={`!h-auto min-h-[30px] px-2.5 py-1 text-xs ${
										isSelected
											? "border-[var(--primary)] bg-[var(--teal-soft)] text-[var(--primary-text)] font-bold"
											: "bg-[var(--paper)] border-[var(--line)]"
									}`}
									title={`${icd.code}: ${icd.title}`}
									rightIcon={isSelected ? <Check size={12} className="stroke-[3]" /> : undefined}
								>
									<span className="font-mono">{icd.code}</span>
									<span className="text-[10px] opacity-90 hidden sm:inline">
										{icd.title}
									</span>
								</DenteButton>
							);
						})}
					</div>
				</label>

				{/* Шаблон жалоб с быстрыми сниппетами */}
				<label className="dente-label">
					<div className="flex items-center justify-between flex-wrap gap-1 mb-1">
						<span>Шаблон жалоб (подсказка врачу)</span>
						<div className="flex items-center gap-1 flex-wrap">
							{PROTOCOL_CLINICAL_SNIPPETS.filter(
								(s) => s.targetField === "complaintPrompt",
							).map((s) => (
								<DenteButton
									key={s.id}
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => onAppendSnippet(s)}
									className="!h-6 !min-h-0 px-2 py-0.5 text-[10px] font-semibold"
									title="Добавить готовый текст жалоб"
								>
									+ {s.label}
								</DenteButton>
							))}
						</div>
					</div>
					<DenteTextarea
						rows={3}
						value={editForm.complaintPrompt || ""}
						onChange={(e) =>
							setEditForm((prev) => ({
								...prev,
								complaintPrompt: e.target.value,
							}))
						}
					/>
				</label>

				{/* Шаблон объективного статуса */}
				<div className="dente-label">
					<DenteTextarea
						label="Шаблон объективного статуса"
						rows={3}
						value={editForm.objectiveTemplate || ""}
						onChange={(e) =>
							setEditForm((prev) => ({
								...prev,
								objectiveTemplate: e.target.value,
							}))
						}
					/>
				</div>

				{/* Шаблон плана лечения с быстрыми блоками */}
				<div className="dente-label">
					<div className="flex items-center justify-between flex-wrap gap-1 mb-1">
						<span>Шаблон плана лечения и манипуляций</span>
						<span className="text-[11px] text-[var(--muted)]">
							Быстрые протоколы:
						</span>
					</div>
					<div className="flex items-center gap-1 flex-wrap p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] mb-2">
						{PROTOCOL_CLINICAL_SNIPPETS.filter(
							(s) => s.targetField === "treatmentPlanTemplate",
						).map((s) => (
							<DenteButton
								key={s.id}
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => onAppendSnippet(s)}
								className="!h-6 !min-h-0 px-2 py-0.5 text-[10px] font-semibold"
								title={`Вставить: ${s.text}`}
							>
								+ {s.label}
							</DenteButton>
						))}
					</div>
					<DenteTextarea
						rows={4}
						value={editForm.treatmentPlanTemplate || ""}
						onChange={(e) =>
							setEditForm((prev) => ({
								...prev,
								treatmentPlanTemplate: e.target.value,
							}))
						}
					/>
				</div>
			</div>

			<div className="mt-8 flex gap-4">
				<DenteButton
					type="button"
					variant="primary"
					clinicalAutonomy={false}
					onClick={onSave}
					disabled={loading}
				>
					{loading ? "Сохранение..." : "Сохранить"}
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					onClick={onCancel}
					disabled={loading}
				>
					Отмена
				</DenteButton>
			</div>
		</section>
	);
};
