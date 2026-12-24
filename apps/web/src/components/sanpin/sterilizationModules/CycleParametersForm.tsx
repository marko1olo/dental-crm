import React, { useRef, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing";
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
	const [cycleNumDraft, setCycleNumDraft] = useState<string>(String(cycleNumber));
	const [cycleNumError, setCycleNumError] = useState<string | undefined>(undefined);
	const [lastCycleNumProp, setLastCycleNumProp] = useState<number>(cycleNumber);
	const committedCycleNumRef = useRef<number>(cycleNumber);

	const [tempDraft, setTempDraft] = useState<string>(String(actualTemp));
	const [tempError, setTempError] = useState<string | undefined>(undefined);
	const [lastTempProp, setLastTempProp] = useState<number>(actualTemp);
	const committedTempRef = useRef<number>(actualTemp);

	const [pressDraft, setPressDraft] = useState<string>(String(actualPressure));
	const [pressError, setPressError] = useState<string | undefined>(undefined);
	const [lastPressProp, setLastPressProp] = useState<number>(actualPressure);
	const committedPressRef = useRef<number>(actualPressure);

	const [durDraft, setDurDraft] = useState<string>(String(actualDuration));
	const [durError, setDurError] = useState<string | undefined>(undefined);
	const [lastDurProp, setLastDurProp] = useState<number>(actualDuration);
	const committedDurRef = useRef<number>(actualDuration);

	if (cycleNumber !== lastCycleNumProp) {
		setLastCycleNumProp(cycleNumber);
		if (cycleNumber !== committedCycleNumRef.current) {
			committedCycleNumRef.current = cycleNumber;
			setCycleNumDraft(String(cycleNumber));
			setCycleNumError(undefined);
		}
	}
	if (actualTemp !== lastTempProp) {
		setLastTempProp(actualTemp);
		if (actualTemp !== committedTempRef.current) {
			committedTempRef.current = actualTemp;
			setTempDraft(String(actualTemp));
			setTempError(undefined);
		}
	}
	if (actualPressure !== lastPressProp) {
		setLastPressProp(actualPressure);
		if (actualPressure !== committedPressRef.current) {
			committedPressRef.current = actualPressure;
			setPressDraft(String(actualPressure));
			setPressError(undefined);
		}
	}
	if (actualDuration !== lastDurProp) {
		setLastDurProp(actualDuration);
		if (actualDuration !== committedDurRef.current) {
			committedDurRef.current = actualDuration;
			setDurDraft(String(actualDuration));
			setDurError(undefined);
		}
	}

	const handlePositiveMetricChange = (
		raw: string,
		minVal: number,
		maxVal: number,
		integerOnly: boolean,
		errorMsg: string,
		setDraft: (v: string) => void,
		setErr: (v: string | undefined) => void,
		committedRef: React.MutableRefObject<number>,
		commit: (v: number) => void,
	) => {
		setDraft(raw);
		const parsed = parseStrictFiniteNumber(raw);
		if (
			parsed === null ||
			parsed < minVal ||
			parsed > maxVal ||
			(integerOnly && !Number.isInteger(parsed))
		) {
			setErr(errorMsg);
			return;
		}
		setErr(undefined);
		committedRef.current = parsed;
		commit(parsed);
	};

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
					type="text"
					inputMode="numeric"
					required
					value={cycleNumDraft}
					error={cycleNumError}
					onChange={(e) =>
						handlePositiveMetricChange(
							e.target.value,
							1,
							30,
							true,
							"Укажите номер цикла от 1 до 30.",
							setCycleNumDraft,
							setCycleNumError,
							committedCycleNumRef,
							onCycleNumberChange,
						)
					}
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
					type="text"
					inputMode="decimal"
					required
					value={tempDraft}
					error={tempError}
					onChange={(e) =>
						handlePositiveMetricChange(
							e.target.value,
							50,
							250,
							false,
							"Укажите температуру от 50 до 250 °C.",
							setTempDraft,
							setTempError,
							committedTempRef,
							onActualTempChange,
						)
					}
					hint={`Норма: ${selectedRegime.targetTemperature}°C`}
					className="font-semibold"
				/>
				<DenteInput
					label="Давление (бар)"
					type="text"
					inputMode="decimal"
					required
					value={pressDraft}
					error={pressError}
					onChange={(e) =>
						handlePositiveMetricChange(
							e.target.value,
							0,
							5,
							false,
							"Укажите давление от 0 до 5 бар.",
							setPressDraft,
							setPressError,
							committedPressRef,
							onActualPressureChange,
						)
					}
					hint={`Норма: ${selectedRegime.targetPressure} бар`}
					className="font-semibold"
				/>
				<DenteInput
					label="Выдержка (мин)"
					type="text"
					inputMode="decimal"
					required
					value={durDraft}
					error={durError}
					onChange={(e) =>
						handlePositiveMetricChange(
							e.target.value,
							1,
							240,
							false,
							"Укажите выдержку от 1 до 240 мин.",
							setDurDraft,
							setDurError,
							committedDurRef,
							onActualDurationChange,
						)
					}
					hint={`Норма: ${selectedRegime.exposureMinutes} мин`}
					className="font-semibold"
				/>
			</DenteCard>
		</div>
	);
}
