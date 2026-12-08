import { FileText, Trash2 } from "lucide-react";
import type React from "react";
import type { WarrantyCalculationResult, WarrantyItem } from "../../warrantyEngine.js";
import { DenteBadge, DenteButton, DenteEmptyState, DenteVirtualTable, type DenteVirtualColumn } from "../../../ui";

export interface WarrantyItemsTableProps {
	items: WarrantyItem[];
	calculation: WarrantyCalculationResult;
	onRemoveItem: (id: string) => void;
}

export const WarrantyItemsTable: React.FC<WarrantyItemsTableProps> = ({
	items,
	calculation,
	onRemoveItem,
}) => {
	const columns: readonly DenteVirtualColumn<WarrantyItem>[] = [
		{
			key: "tooth",
			header: "Зуб",
			widthClass: "w-[72px]",
			render: (it) => <strong className="font-mono">{it.toothNumber}</strong>,
		},
		{
			key: "work",
			header: "Вид работы и код",
			render: (it) => (
				<div className="min-w-0 max-w-[200px]">
					<div className="truncate font-medium text-[var(--ink)]" title={it.clinicalWorkTitle}>
						{it.clinicalWorkTitle}
					</div>
					{it.serviceCode804n ? (
						<DenteBadge tone="neutral" className="mt-0.5">
							Код: {it.serviceCode804n}
						</DenteBadge>
					) : null}
				</div>
			),
		},
		{
			key: "material",
			header: "Материал и ЗТЛ",
			render: (it) => (
				<div className="min-w-0 max-w-[220px]">
					<div className="truncate text-[var(--ink)]" title={it.materialName}>
						{it.materialName}
					</div>
					{it.labOrderNumber ? (
						<DenteBadge tone="info" className="mt-0.5">
							ЗТЛ: {it.labOrderNumber}
						</DenteBadge>
					) : null}
				</div>
			),
		},
		{
			key: "shade",
			header: "Оттенок и партия",
			render: (it) => (
				<div>
					{it.vitaShade ? <span>Шейд: <strong>{it.vitaShade}</strong></span> : "—"}
					{it.lotNumber ? (
						<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
							Партия: {it.lotNumber}
						</div>
					) : null}
				</div>
			),
		},
		{
			key: "warranty",
			header: "Гарантия",
			widthClass: "w-[96px]",
			render: (it) => (
				<span className="font-mono tabular-nums">
					{it.customWarrantyMonths ?? calculation.adjustedWarrantyMonths} мес.
				</span>
			),
		},
		{
			key: "actions",
			header: "Действия",
			align: "right",
			widthClass: "w-[72px]",
			render: (it) => (
				<DenteButton
					variant="destructive-ghost"
					size="sm"
					onClick={() => onRemoveItem(it.id)}
					title="Удалить позицию"
					aria-label="Удалить позицию"
					leftIcon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
				/>
			),
		},
	];

	if (items.length === 0) {
		return null;
	}

	return (
		<div className="warranty-card-section space-y-3">
			<div className="warranty-section-header">
				<h4>
					<FileText className="w-4 h-4 shrink-0" strokeWidth={1.75} />
					Позиции гарантийного паспорта ({items.length}):
				</h4>
			</div>

			<DenteVirtualTable<WarrantyItem>
				rows={items}
				columns={columns}
				getRowKey={(it) => it.id}
				rowHeightPx={64}
				containerHeightPx={340}
				emptyState={
					<DenteEmptyState
						icon={<FileText className="w-10 h-10 text-[var(--ink-muted)]" strokeWidth={1.5} />}
						title="Позиции не добавлены"
						description="Выберите зубы и нажмите «Добавить в паспорт»."
					/>
				}
				renderMobileCard={(it) => (
					<div className="space-y-2">
						<div className="flex items-start justify-between gap-2">
							<div className="min-w-0">
								<div className="text-sm font-semibold text-[var(--ink)]">
									Зуб {it.toothNumber} • {it.clinicalWorkTitle}
								</div>
								<div className="text-xs text-[var(--ink-muted)] mt-0.5 truncate">
									{it.materialName}
								</div>
							</div>
							<DenteButton
								variant="destructive-ghost"
								size="sm"
								onClick={() => onRemoveItem(it.id)}
								aria-label="Удалить позицию"
								leftIcon={<Trash2 className="w-4 h-4" strokeWidth={1.75} />}
							/>
						</div>
						<div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)]">
							<DenteBadge tone="success">
								{it.customWarrantyMonths ?? calculation.adjustedWarrantyMonths} мес.
							</DenteBadge>
							{it.vitaShade ? <span>Шейд: {it.vitaShade}</span> : null}
							{it.labOrderNumber ? <span>ЗТЛ: {it.labOrderNumber}</span> : null}
						</div>
					</div>
				)}
			/>
		</div>
	);
};
