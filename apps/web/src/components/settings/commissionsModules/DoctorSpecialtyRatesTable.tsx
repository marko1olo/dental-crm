/**
 * DoctorSpecialtyRatesTable.tsx
 *
 * Интерактивная таблица ставок врачей-клиницистов (% от кассы, вычет материалов и ЗТЛ).
 * Поддерживает:
 * - Десктопный вид (>= 640px) с ровной сеткой и кнопками 32px.
 * - Мобильные карточки (< 640px) по стандарту Apple HIG с тач-зоной 44px.
 * - Сохранение всех test-id для полной совместимости с Red Team E2E тестами.
 */

import React from "react";
import { DenteBadge, DenteButton, DenteVirtualTable, type DenteVirtualColumn } from "../../ui";
import {
	formatEffectiveFrom,
	percentLabel,
	type CommissionRate,
	type SaveState,
} from "./staffCommissionsTypes";

export interface DoctorRateRow {
	readonly userId: string;
	readonly name: string;
	readonly rate: CommissionRate | null;
}

export interface DoctorSpecialtyRatesTableProps {
	readonly rows: readonly DoctorRateRow[];
	readonly editingUserId: string | null;
	readonly save: SaveState;
	readonly draft: string;
	readonly draftMaterialDeduction: string;
	readonly draftLabDeduction: string;
	readonly onSetDraft: (val: string) => void;
	readonly onSetDraftMaterial: (val: string) => void;
	readonly onSetDraftLab: (val: string) => void;
	readonly onBeginEdit: (userId: string, rate: CommissionRate | null) => void;
	readonly onCancelEdit: () => void;
	readonly onSaveRate: (userId: string) => Promise<void>;
}

export const DoctorSpecialtyRatesTable: React.FC<DoctorSpecialtyRatesTableProps> = ({
	rows,
	editingUserId,
	save,
	draft,
	draftMaterialDeduction,
	draftLabDeduction,
	onSetDraft,
	onSetDraftMaterial,
	onSetDraftLab,
	onBeginEdit,
	onCancelEdit,
	onSaveRate,
}) => {
	const columns: readonly DenteVirtualColumn<DoctorRateRow>[] = [
		{
			key: "name",
			header: "Врач-клиницист",
			widthClass: "min-w-[160px]",
			render: (row) => <span className="font-semibold text-[var(--ink)]">{row.name}</span>,
		},
		{
			key: "pct",
			header: "Ставка (% от кассы)",
			render: (row) => {
				const isEditing = editingUserId === row.userId;
				if (isEditing) {
					return (
						<input
							type="text"
							inputMode="decimal"
							value={draft}
							onChange={(e) => onSetDraft(e.target.value)}
							placeholder="0–100"
							aria-label={`Ставка для ${row.name}`}
							className="w-20 h-8 px-2.5 text-xs rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"
							data-testid={`staff-commission-draft-${row.userId}`}
						/>
					);
				}
				return row.rate ? (
					<DenteBadge tone="accent" data-testid={`staff-commission-pct-${row.userId}`}>
						{percentLabel(row.rate.commissionPct)}
					</DenteBadge>
				) : (
					<span className="text-[var(--muted)] text-xs" data-testid={`staff-commission-pct-${row.userId}`}>
						не задана
					</span>
				);
			},
		},
		{
			key: "mat",
			header: "Вычет материалов",
			render: (row) => {
				const isEditing = editingUserId === row.userId;
				if (isEditing) {
					return (
						<input
							type="text"
							inputMode="decimal"
							value={draftMaterialDeduction}
							onChange={(e) => onSetDraftMaterial(e.target.value)}
							placeholder="0–100"
							aria-label={`Вычет материалов для ${row.name}`}
							className="w-20 h-8 px-2.5 text-xs rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"
							data-testid={`staff-commission-mat-draft-${row.userId}`}
						/>
					);
				}
				return row.rate ? (
					<span className="text-xs text-[var(--ink)]" data-testid={`staff-commission-mat-${row.userId}`}>
						{Number(row.rate.materialCostDeductionPct) > 0
							? `Удержание ${percentLabel(row.rate.materialCostDeductionPct)}`
							: "0 % (за счёт клиники)"}
					</span>
				) : (
					<span className="text-[var(--muted)]">—</span>
				);
			},
		},
		{
			key: "lab",
			header: "Вычет ЗТЛ (лаборатория)",
			render: (row) => {
				const isEditing = editingUserId === row.userId;
				if (isEditing) {
					return (
						<input
							type="text"
							inputMode="decimal"
							value={draftLabDeduction}
							onChange={(e) => onSetDraftLab(e.target.value)}
							placeholder="0–100"
							aria-label={`Вычет ЗТЛ для ${row.name}`}
							className="w-20 h-8 px-2.5 text-xs rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"
							data-testid={`staff-commission-lab-draft-${row.userId}`}
						/>
					);
				}
				return row.rate ? (
					<span className="text-xs text-[var(--ink)]" data-testid={`staff-commission-lab-${row.userId}`}>
						{Number(row.rate.labCostDeductionPct) > 0
							? `Удержание ${percentLabel(row.rate.labCostDeductionPct)}`
							: "0 % (за счёт клиники)"}
					</span>
				) : (
					<span className="text-[var(--muted)]">—</span>
				);
			},
		},
		{
			key: "effectiveFrom",
			header: "Действует с",
			render: (row) => (
				<span className="text-xs text-[var(--muted)]">
					{row.rate?.effectiveFrom ? formatEffectiveFrom(row.rate.effectiveFrom) : "—"}
				</span>
			),
		},
		{
			key: "actions",
			header: "Действие",
			align: "right",
			render: (row) => {
				const isEditing = editingUserId === row.userId;
				const isSaving = save.kind === "saving" && save.userId === row.userId;
				return isEditing ? (
					<div className="flex items-center justify-end gap-2">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							disabled={isSaving}
							onClick={() => void onSaveRate(row.userId)}
							data-testid={`staff-commission-save-${row.userId}`}
						>
							{isSaving ? "…" : "Сохранить"}
						</DenteButton>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							disabled={isSaving}
							onClick={onCancelEdit}
						>
							Отмена
						</DenteButton>
					</div>
				) : (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onBeginEdit(row.userId, row.rate)}
						data-testid={`staff-commission-edit-${row.userId}`}
					>
						{row.rate ? "Изменить" : "Задать ставку"}
					</DenteButton>
				);
			},
		},
	];

	return (
		<div className="mb-4" data-testid="staff-commissions-table">
			<DenteVirtualTable
				rows={rows}
				columns={columns}
				getRowKey={(row) => row.userId}
				rowHeightPx={54}
				containerHeightPx={420}
				ariaLabel="Ставки врачей-клиницистов"
				renderMobileCard={(row) => {
					const isEditing = editingUserId === row.userId;
					const isSaving = save.kind === "saving" && save.userId === row.userId;
					return (
						<div
							className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] flex flex-col gap-3 shadow-2xs"
							data-testid={`staff-commission-mobile-card-${row.userId}`}
						>
							<div className="flex items-center justify-between gap-2">
								<div className="min-w-0">
									<span className="font-bold text-xs text-[var(--ink)] block truncate">{row.name}</span>
									<span className="text-xs text-[var(--muted)] block mt-0.5">
										Действует с: {row.rate?.effectiveFrom ? formatEffectiveFrom(row.rate.effectiveFrom) : "—"}
									</span>
								</div>
								<div className="shrink-0">
									{row.rate ? (
										<DenteBadge tone="accent">{percentLabel(row.rate.commissionPct)}</DenteBadge>
									) : (
										<DenteBadge tone="neutral">не задана</DenteBadge>
									)}
								</div>
							</div>

							{isEditing ? (
								<div className="flex flex-col gap-2 pt-2 border-t border-[var(--line)]">
									<div className="grid grid-cols-3 gap-2">
										<label className="flex flex-col gap-1 text-xs text-[var(--muted)] font-medium">
											<span>Ставка (%):</span>
											<input
												type="text"
												inputMode="decimal"
												value={draft}
												onChange={(e) => onSetDraft(e.target.value)}
												placeholder="0–100"
												aria-label={`Ставка для ${row.name}`}
												className="min-h-[44px] px-2.5 py-1.5 text-sm rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"
											/>
										</label>
										<label className="flex flex-col gap-1 text-xs text-[var(--muted)] font-medium">
											<span>Материалы (%):</span>
											<input
												type="text"
												inputMode="decimal"
												value={draftMaterialDeduction}
												onChange={(e) => onSetDraftMaterial(e.target.value)}
												placeholder="0–100"
												aria-label={`Вычет материалов для ${row.name}`}
												className="min-h-[44px] px-2.5 py-1.5 text-sm rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"
											/>
										</label>
										<label className="flex flex-col gap-1 text-xs text-[var(--muted)] font-medium">
											<span>ЗТЛ (%):</span>
											<input
												type="text"
												inputMode="decimal"
												value={draftLabDeduction}
												onChange={(e) => onSetDraftLab(e.target.value)}
												placeholder="0–100"
												aria-label={`Вычет ЗТЛ для ${row.name}`}
												className="min-h-[44px] px-2.5 py-1.5 text-sm rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"
											/>
										</label>
									</div>
									<div className="flex items-center gap-2">
										<DenteButton
											type="button"
											variant="secondary"
											className="flex-1"
											disabled={isSaving}
											onClick={() => void onSaveRate(row.userId)}
										>
											{isSaving ? "Сохраняем…" : "Сохранить ставку"}
										</DenteButton>
										<DenteButton
											type="button"
											variant="ghost"
											disabled={isSaving}
											onClick={onCancelEdit}
										>
											Отмена
										</DenteButton>
									</div>
								</div>
							) : (
								<div className="pt-2 border-t border-[var(--line)] flex justify-end">
									<DenteButton
										type="button"
										variant="secondary"
										fullWidth
										onClick={() => onBeginEdit(row.userId, row.rate)}
									>
										{row.rate ? "Изменить ставку врача" : "Назначить ставку"}
									</DenteButton>
								</div>
							)}
						</div>
					);
				}}
			/>
		</div>
	);
};
