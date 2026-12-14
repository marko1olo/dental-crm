/**
 * apps/web/src/components/emr/record/tabs/RecordNewDiaryInlineForm.tsx
 *
 * Быстрая форма добавления записи приёма (SOAP) в медицинскую карту.
 * Автономия врача, Чистый живой доменный язык.
 */

import React from "react";
import { Sparkles, Plus, RotateCcw } from "lucide-react";
import { DenteButton, DenteInput, DenteTextarea } from "../../../ui";

export interface RecordNewDiaryInlineFormProps {
	readonly selectedTooth: string;
	readonly setSelectedTooth: (tooth: string) => void;
	readonly commonTeeth: readonly number[];
	readonly subjective: string;
	readonly setSubjective: (val: string) => void;
	readonly objective: string;
	readonly setObjective: (val: string) => void;
	readonly diagnosisText: string;
	readonly setDiagnosisText: (val: string) => void;
	readonly icd10Code: string;
	readonly setIcd10Code: (val: string) => void;
	readonly protocol: string;
	readonly setProtocol: (val: string) => void;
	readonly onApplyNorm: () => void;
	readonly onClear: () => void;
	readonly onSave: () => void;
}

export const RecordNewDiaryInlineForm: React.FC<RecordNewDiaryInlineFormProps> = React.memo(
	function RecordNewDiaryInlineForm({
		selectedTooth,
		setSelectedTooth,
		commonTeeth,
		subjective,
		setSubjective,
		objective,
		setObjective,
		diagnosisText,
		setDiagnosisText,
		icd10Code,
		setIcd10Code,
		protocol,
		setProtocol,
		onApplyNorm,
		onClear,
		onSave,
	}) {
		return (
			<div className="p-3.5 mb-4 rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] flex flex-col gap-3 shadow-xs">
				<div className="flex items-center justify-between flex-wrap gap-2 pb-2 border-b border-[var(--line-subtle)]">
					<div className="flex items-center gap-2 flex-wrap">
						<span className="text-xs font-bold text-[var(--ink)]">
							Зуб FDI:
						</span>
						<DenteInput
							type="number"
							min={11}
							max={85}
							value={selectedTooth}
							onChange={(e) => setSelectedTooth(e.target.value)}
							containerClassName="w-16"
							className="text-center font-bold text-sm"
							data-testid="input-inline-diary-tooth"
						/>
						<div className="flex gap-1 flex-wrap">
							{commonTeeth.map((tooth) => (
								<DenteButton
									key={tooth}
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => setSelectedTooth(String(tooth))}
									className={`dente-btn-pill ${
										selectedTooth === String(tooth) ? "active border-[var(--primary)] bg-[var(--teal-surface)]" : ""
									}`}
								>
									{tooth}
								</DenteButton>
							))}
						</div>
					</div>

					<div className="flex items-center gap-2">
						<span className="text-[11px] text-[var(--muted)] hidden sm:inline" data-testid="inline-diary-autosave-indicator">
							Автосохранение активно
						</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onApplyNorm}
							className="dente-btn dente-btn-secondary text-xs"
							data-testid="btn-inline-diary-norm"
							title="Физиологическая норма: интактный ряд"
							leftIcon={<Sparkles className="w-3.5 h-3.5 text-[var(--primary)]" />}
						>
							<span>Интактный ряд</span>
						</DenteButton>
					</div>
				</div>

				<div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
					<div>
						<div className="flex items-center justify-between mb-1">
							<label className="text-[11px] font-bold text-[var(--muted)]">
								S (Жалобы):
							</label>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setSubjective("Жалоб на момент осмотра активно не предъявляет (плановый осмотр).")}
								className="dente-btn-pill h-auto min-h-0 text-[11px] py-0.5 px-2"
								data-testid="btn-inline-diary-complaint-norm"
							>
								Жалоб нет (плановый осмотр)
							</DenteButton>
						</div>
						<DenteInput
							type="text"
							value={subjective}
							onChange={(e) => setSubjective(e.target.value)}
							placeholder="Жалобы пациента..."
							className="text-xs"
						/>
					</div>
					<div>
						<DenteInput
							label="O (Status localis):"
							type="text"
							value={objective}
							onChange={(e) => setObjective(e.target.value)}
							placeholder="Данные осмотра..."
							className="text-xs"
						/>
					</div>
				</div>

				<div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
					<div className="md:col-span-2">
						<DenteInput
							label="A (Диагноз):"
							type="text"
							value={diagnosisText}
							onChange={(e) => setDiagnosisText(e.target.value)}
							placeholder="К02.1 Кариес дентина..."
							className="text-xs"
						/>
					</div>
					<div>
						<DenteInput
							label="МКБ-10:"
							type="text"
							value={icd10Code}
							onChange={(e) => setIcd10Code(e.target.value)}
							placeholder="K02.1"
							className="text-xs font-mono font-bold"
						/>
					</div>
				</div>

				<div>
					<DenteTextarea
						label="P (Протокол лечения):"
						rows={3}
						value={protocol}
						onChange={(e) => setProtocol(e.target.value)}
						placeholder="Препарирование, антисептическая обработка, пломбирование..."
						className="text-xs"
					/>
				</div>

				{/* Вторичные действия формы добавления записи */}
				<div className="flex items-center justify-between flex-wrap gap-2 pt-2 border-t border-[var(--line-subtle)]">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onClear}
						className="dente-btn dente-btn-secondary text-xs"
						leftIcon={<RotateCcw className="w-3.5 h-3.5 text-[var(--muted)]" />}
					>
						<span>Очистить черновик</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onSave}
						className="dente-btn dente-btn-secondary text-xs font-semibold"
						data-testid="btn-save-inline-diary"
						title="Добавить запись в медицинскую карту"
						leftIcon={<Plus className="w-4 h-4" />}
					>
						<span>Добавить запись в карту</span>
					</DenteButton>
				</div>
			</div>
		);
	},
);
