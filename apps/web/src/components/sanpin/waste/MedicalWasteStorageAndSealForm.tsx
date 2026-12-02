import { CheckCircle2 } from "lucide-react";
import type React from "react";
import { DenteButton, DenteCard, DenteInput, DenteSelect } from "../../ui/index.js";
import {
	SANPIN_DECONTAMINATION_METHODS,
	SANPIN_STORAGE_LOCATIONS,
	type DecontaminationMethodType,
	type WasteStorageLocationId,
} from "./medicalWastePresets.js";

export interface MedicalWasteStorageAndSealFormProps {
	readonly decontamMethod: DecontaminationMethodType;
	readonly setDecontamMethod: (m: DecontaminationMethodType) => void;
	readonly storageLocation: WasteStorageLocationId;
	readonly setStorageLocation: (loc: WasteStorageLocationId) => void;
	readonly sealNumber: string;
	readonly setSealNumber: (s: string) => void;
	readonly barcode: string;
	readonly onAddRecord: () => void;
}

export const MedicalWasteStorageAndSealForm: React.FC<MedicalWasteStorageAndSealFormProps> = ({
	decontamMethod, setDecontamMethod, storageLocation, setStorageLocation,
	sealNumber, setSealNumber, onAddRecord,
}) => {
	return (
		<div className="flex flex-col gap-3">
			<div className="text-xs text-[var(--ink-muted)] px-1">
				• Срок хранения: <strong>не более 24 часов</strong> при комнатной температуре, <strong>до 72 часов</strong> в холодильнике.
			</div>

			<div className="grid grid-cols-1 md:grid-cols-3 gap-3">
				<DenteSelect
					id="waste-decontam-select"
					label="Метод обеззараживания"
					value={decontamMethod}
					onChange={(val) => {
						if (SANPIN_DECONTAMINATION_METHODS.some((m) => m.id === val)) {
							setDecontamMethod(val as DecontaminationMethodType);
						}
					}}
					options={SANPIN_DECONTAMINATION_METHODS.map((m) => ({ value: m.id, label: m.nameRu }))}
				/>

				<DenteSelect
					id="waste-storage-select"
					label="Режим накопления и хранилище"
					value={storageLocation}
					onChange={(val) => {
						if (SANPIN_STORAGE_LOCATIONS.some((loc) => loc.id === val)) {
							setStorageLocation(val as WasteStorageLocationId);
						}
					}}
					options={SANPIN_STORAGE_LOCATIONS.map((loc) => ({
						value: loc.id,
						label: `${loc.nameRu} (${loc.temperatureRangeRu})`,
					}))}
				/>

				<DenteInput
					id="waste-seal-number"
					type="text"
					label="Маркировка и бирка пакета (опция)"
					value={sealNumber}
					onChange={(e) => setSealNumber(e.target.value)}
					placeholder="Смена или номер бирки"
				/>
			</div>

			<DenteCard padding="sm" className="bg-[var(--paper-soft)] flex items-center justify-between flex-wrap gap-3">
				<div className="text-xs text-[var(--ink-muted)]">
					Журнал отходов формируется без обязательного штрихкодирования мешков
				</div>

				<DenteButton
					type="button"
					variant="primary"
					size="md"
					onClick={onAddRecord}
					leftIcon={<CheckCircle2 className="w-4 h-4" />}
					data-testid="waste-save-record-primary-btn"
				>
					Зафиксировать в журнале
				</DenteButton>
			</DenteCard>
		</div>
	);
};
