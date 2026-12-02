import { Plus } from "lucide-react";
import type React from "react";
import { VITA_SHADES } from "../../warrantyPresets.js";
import { DenteButton, DenteInput } from "../../../ui";

export interface WarrantyItemFormInputsProps {
	selectedTeeth: string[];
	currentWorkTitle: string;
	onWorkTitleChange: (val: string) => void;
	currentMaterial: string;
	onMaterialChange: (val: string) => void;
	currentManufacturer: string;
	onManufacturerChange: (val: string) => void;
	currentShade: string;
	onShadeChange: (val: string) => void;
	currentLot: string;
	onLotChange: (val: string) => void;
	currentServiceCode804n: string;
	onServiceCode804nChange: (val: string) => void;
	currentLabOrderNumber: string;
	onLabOrderNumberChange: (val: string) => void;
	onAddItem: () => void;
}

export const WarrantyItemFormInputs: React.FC<WarrantyItemFormInputsProps> = ({
	selectedTeeth, currentWorkTitle, onWorkTitleChange, currentMaterial, onMaterialChange,
	currentManufacturer, onManufacturerChange, currentShade, onShadeChange, currentLot, onLotChange,
	currentServiceCode804n, onServiceCode804nChange, currentLabOrderNumber, onLabOrderNumberChange, onAddItem,
}) => {
	return (
		<div className="warranty-card-section space-y-3">
			<div className="warranty-form-row">
				<div className="warranty-form-group full-width">
					<DenteInput
						label="Клиническое описание работы"
						type="text"
						value={currentWorkTitle}
						onChange={(e) => onWorkTitleChange(e.target.value)}
						placeholder="Например: Пломбирование нанокомпозитом Filtek Ultimate"
					/>
				</div>
				<div className="warranty-form-group">
					<DenteInput
						label="Материал и препарат"
						type="text"
						value={currentMaterial}
						onChange={(e) => onMaterialChange(e.target.value)}
						placeholder="IPS e.max Press, Katana Zirconia..."
					/>
				</div>
				<div className="warranty-form-group">
					<DenteInput
						label="Производитель и страна"
						type="text"
						value={currentManufacturer}
						onChange={(e) => onManufacturerChange(e.target.value)}
						placeholder="Ivoclar Vivadent (Лихтенштейн)"
					/>
				</div>
				<div className="warranty-form-group">
					<label className="warranty-label">Оттенок по шкале VITA</label>
					<select className="warranty-select h-9 max-md:h-11" value={currentShade} onChange={(e) => onShadeChange(e.target.value)}>
						{VITA_SHADES.map((s) => <option key={s} value={s}>{s}</option>)}
					</select>
				</div>
				<div className="warranty-form-group">
					<DenteInput
						label="Партия / Серия"
						type="text"
						value={currentLot}
						onChange={(e) => onLotChange(e.target.value)}
						placeholder="LOT #984214 / SN-842"
					/>
				</div>
				<div className="warranty-form-group">
					<DenteInput
						label="Код услуги"
						type="text"
						value={currentServiceCode804n}
						onChange={(e) => onServiceCode804nChange(e.target.value)}
						placeholder="A16.07.002.010"
					/>
				</div>
				<div className="warranty-form-group">
					<DenteInput
						label="Наряд ЗТЛ (лаборатория)"
						type="text"
						value={currentLabOrderNumber}
						onChange={(e) => onLabOrderNumberChange(e.target.value)}
						placeholder="ЗТЛ-2026-0842"
					/>
				</div>
			</div>

			<DenteButton
				variant="secondary"
				size="md"
				onClick={onAddItem}
				leftIcon={<Plus className="w-4 h-4" strokeWidth={1.75} />}
			>
				Добавить в гарантийный паспорт ({selectedTeeth.length > 0 ? `${selectedTeeth.length} поз.` : "общая конструкция"})
			</DenteButton>
		</div>
	);
};
