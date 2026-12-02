import React from "react";
import { CheckCircle2 } from "lucide-react";
import { DenteButton, DenteCard, DenteInput, DenteSelect } from "../../ui/index.js";
import type { ClinicAutoclaveDevice } from "./sterilizationCycleTypes";
import type { SterilizationRegimeOption } from "./sterilizationCycleTypes";
import { STATUTORY_REGIMES_OPTIONS } from "./sterilizationCycleTypes";
import { CyclePresetsSelector } from "./CyclePresetsSelector";

export interface CycleParametersFormProps {
	readonly cycleDate: string;
	readonly onCycleDateChange: (val: string) => void;
	readonly cycleTime: string;
	readonly onCycleTimeChange: (val: string) => void;
	readonly cycleNumber: number;
	readonly onCycleNumberChange: (val: number) => void;
	readonly selectedDeviceId: string;
	readonly onDeviceChange: (devId: string) => void;
	readonly clinicDevices: readonly ClinicAutoclaveDevice[];
	readonly selectedRegimeId: string;
	readonly onRegimeChange: (regimeId: string) => void;
	readonly selectedRegime: SterilizationRegimeOption;
	readonly actualTemp: number;
	readonly onActualTempChange: (val: number) => void;
	readonly actualPressure: number;
	readonly onActualPressureChange: (val: number) => void;
	readonly actualDuration: number;
	readonly onActualDurationChange: (val: number) => void;
	readonly onFillNormIn1Click: () => void;
}

export function CycleParametersForm({
	cycleDate, onCycleDateChange, cycleTime, onCycleTimeChange,
	cycleNumber, onCycleNumberChange, selectedDeviceId, onDeviceChange,
	clinicDevices, selectedRegimeId, onRegimeChange, selectedRegime,
	actualTemp, onActualTempChange, actualPressure, onActualPressureChange,
	actualDuration, onActualDurationChange, onFillNormIn1Click,
}: CycleParametersFormProps) {
	const deviceOptions = clinicDevices.length > 0
		? clinicDevices.map((d) => ({
			value: d.id,
			label: `${d.brandModelRu}${d.serialNumber ? ` (№${d.serialNumber})` : ""}`,
		}))
		: [
			{ value: "melag_vacuklav_23b", label: "Основной автоклав B-класса (22 л)" },
			{ value: "euronda_e9", label: "Автоклав B-класса (24 л)" },
			{ value: "gp20_spu", label: "Сухожаровой шкаф 180°C (20 л)" },
		];

	return (
		<div className="flex flex-col gap-3.5">
			<div className="sanpin-form-row">
				<DenteInput
					label="Дата проведения"
					type="date"
					required
					value={cycleDate}
					onChange={(e) => onCycleDateChange(e.target.value)}
				/>
				<DenteInput
					label="Время цикла"
					type="time"
					required
					value={cycleTime}
					onChange={(e) => onCycleTimeChange(e.target.value)}
				/>
				<DenteInput
					label="№ цикла за смену"
					type="number"
					min={1}
					max={30}
					required
					value={cycleNumber}
					onChange={(e) => onCycleNumberChange(parseInt(e.target.value, 10) || 1)}
					className="font-semibold"
				/>
			</div>

			<CyclePresetsSelector
				selectedRegimeId={selectedRegimeId}
				onSelectPreset={(p) => {
					onRegimeChange(p.regimeOptionId);
					onActualTempChange(p.temperatureC);
					onActualPressureChange(p.pressureBar);
					onActualDurationChange(p.durationMin);
				}}
			/>

			<div className="sanpin-form-group">
				<div className="flex justify-between items-center mb-1.5">
					<label className="sanpin-form-label m-0 font-semibold">Стерилизационный аппарат клиники</label>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onFillNormIn1Click}
						leftIcon={<CheckCircle2 className="w-3.5 h-3.5 text-[var(--success)]" />}
					>
						Заполнить нормой
					</DenteButton>
				</div>
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-1.5">
					<DenteSelect
						value={selectedDeviceId}
						onChange={onDeviceChange}
						options={deviceOptions}
					/>
					<DenteSelect
						value={selectedRegimeId}
						onChange={onRegimeChange}
						options={STATUTORY_REGIMES_OPTIONS.map((reg) => ({ value: reg.id, label: reg.nameRu }))}
					/>
				</div>
				<div className="text-xs text-[var(--ink-muted)]">{selectedRegime.descriptionRu}</div>
			</div>

			<DenteCard padding="sm" className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-[var(--paper-soft)]">
				<DenteInput
					label="Температура (°C)"
					type="number"
					step={0.1}
					required
					value={actualTemp}
					onChange={(e) => onActualTempChange(parseFloat(e.target.value) || 0)}
					hint={`Норма: ${selectedRegime.targetTemperature}°C`}
					className="font-semibold"
				/>
				<DenteInput
					label="Давление (бар)"
					type="number"
					step={0.05}
					required
					value={actualPressure}
					onChange={(e) => onActualPressureChange(parseFloat(e.target.value) || 0)}
					hint={`Норма: ${selectedRegime.targetPressure} бар`}
					className="font-semibold"
				/>
				<DenteInput
					label="Выдержка (мин)"
					type="number"
					step={0.5}
					required
					value={actualDuration}
					onChange={(e) => onActualDurationChange(parseFloat(e.target.value) || 0)}
					hint={`Норма: ${selectedRegime.exposureMinutes} мин`}
					className="font-semibold"
				/>
			</DenteCard>
		</div>
	);
}
