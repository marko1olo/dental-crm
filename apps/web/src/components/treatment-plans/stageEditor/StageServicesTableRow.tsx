import React from "react";
import { Trash2 } from "lucide-react";
import { getItemUnitPrice } from "../stageRow/stageRowHelpers";
import type { StageServicesTableRowProps } from "./StageServicesTableRowTypes";
import { DenteButton } from "../../ui/DenteButton";
import { DenteSelect } from "../../ui/DenteSelect";

export type { StageServicesTableRowProps };

export const StageServicesTableRow: React.FC<StageServicesTableRowProps> = ({
	item,
	doctors,
	onUpdateItemQuantity,
	onRemoveItem,
	onAssignDoctorToItem,
}) => {
	const unitPrice = getItemUnitPrice(item);
	const qty = item.quantity || 1;

	return (
		<div className="stage-table-row" data-testid={`stage-row-${item.id}`}>
			<div className="stage-col-service">
				<div className="stage-row-service-meta">
					<span className="stage-row-code font-mono">{item.serviceCode || item.code804n || "A16"}</span>
					<span className="stage-row-category">{item.category || "Общее"}</span>
				</div>
				<div className="stage-row-title">{item.name}</div>
			</div>

			<div className="stage-col-tooth">
				{item.toothNumber ? (
					<span className="stage-tooth-badge font-mono" title={`Зуб ${item.toothNumber}`}>
						{`№${item.toothNumber}`}
					</span>
				) : (
					<span className="stage-tooth-none">—</span>
				)}
			</div>

			<div className="stage-col-doctor">
				{doctors && doctors.length > 0 && onAssignDoctorToItem ? (
					<DenteSelect
						ariaLabel="Назначить врача на услугу"
						value={item.doctorId || ""}
						options={[
							{ value: "", label: "Не назначен" },
							...doctors.map((d) => ({ value: d.id, label: d.fullName })),
						]}
						onChange={(val) => {
							const doc = doctors.find((d) => d.id === val);
							onAssignDoctorToItem(item.id, doc?.id ?? null, doc?.fullName ?? null, doc?.specialty ?? null);
						}}
						className="stage-doctor-select min-w-[140px]"
					/>
				) : (
					<span className="stage-doctor-label">{item.doctorName || "—"}</span>
				)}
			</div>

			<div className="stage-col-qty">
				{onUpdateItemQuantity ? (
					<div className="stage-qty-stepper">
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => onUpdateItemQuantity(item.id, Math.max(1, qty - 1))}
							className="stage-qty-btn !h-6 !w-6 !px-0"
							data-testid={`dec-qty-${item.id}`}
							title="Уменьшить количество"
						>
							-
						</DenteButton>
						<span className="stage-qty-value font-mono">{qty}</span>
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => onUpdateItemQuantity(item.id, qty + 1)}
							className="stage-qty-btn !h-6 !w-6 !px-0"
							data-testid={`inc-qty-${item.id}`}
							title="Увеличить количество"
						>
							+
						</DenteButton>
					</div>
				) : (
					<span className="font-mono font-bold text-xs">×{qty}</span>
				)}
			</div>

			<div className="stage-col-price dente-money font-sans tabular-nums">
				{unitPrice.toLocaleString("ru-RU")} ₽
			</div>

			<div className="stage-col-disc dente-money font-sans tabular-nums">
				{(item.discountRub || 0) > 0 ? `−${(item.discountRub || 0).toLocaleString("ru-RU")} ₽` : "—"}
			</div>

			<div className="stage-col-total dente-money font-sans tabular-nums font-bold">
				{(item.priceRub || 0).toLocaleString("ru-RU")} ₽
			</div>

			<div className="stage-col-actions">
				{onRemoveItem && (
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => onRemoveItem(item.id)}
						className="stage-remove-item-btn !h-7 !w-7 !px-0"
						title={`Удалить «${item.name}»`}
						aria-label={`Удалить «${item.name}»`}
						data-testid={`stage-remove-${item.id}`}
						leftIcon={<Trash2 className="w-3.5 h-3.5" />}
					/>
				)}
			</div>
		</div>
	);
};
