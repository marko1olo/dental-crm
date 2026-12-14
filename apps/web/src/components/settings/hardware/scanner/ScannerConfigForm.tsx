import React from "react";
import { DenteCheckbox, DenteInput, DenteSegmented, DenteSelect } from "../../../ui";

interface Props {
	scannerMode: "usb_hid_keyboard" | "usb_com_serial";
	comPort: string;
	gs1Separator: "ascii29" | "tilde" | "auto";
	autoDispenseCarpules: boolean;
	onScannerModeChange: (mode: "usb_hid_keyboard" | "usb_com_serial") => void;
	onComPortChange: (port: string) => void;
	onGs1SeparatorChange: (sep: "ascii29" | "tilde" | "auto") => void;
	onAutoDispenseChange: (enabled: boolean) => void;
}

export const ScannerConfigForm: React.FC<Props> = ({
	scannerMode,
	comPort,
	gs1Separator,
	autoDispenseCarpules,
	onScannerModeChange,
	onComPortChange,
	onGs1SeparatorChange,
	onAutoDispenseChange,
}) => {
	return (
		<div className="grid grid-cols-1 md:grid-cols-2 gap-3">
			<div className="hw-field-group md:col-span-2 flex flex-col gap-1.5">
				<span className="text-xs font-medium text-[var(--ink-2)]">
					Режим подключения сканера
				</span>
				<DenteSegmented
					ariaLabel="Режим подключения сканера"
					value={scannerMode}
					onChange={(val) => {
						if (val === "usb_hid_keyboard" || val === "usb_com_serial") {
							onScannerModeChange(val);
						}
					}}
					fullWidth
					options={[
						{
							value: "usb_hid_keyboard",
							label: "USB HID (Эмуляция клавиатуры / Fast Burst)",
							shortLabel: "USB HID",
						},
						{
							value: "usb_com_serial",
							label: "Virtual COM-порт (CDC ACM / Прямой порт)",
							shortLabel: "Virtual COM-порт",
						},
					]}
				/>
			</div>

			{scannerMode === "usb_com_serial" ? (
				<div className="hw-field-group">
					<DenteInput
						label="COM-порт сканера"
						type="text"
						value={comPort}
						onChange={(e) => onComPortChange(e.target.value)}
						placeholder="COM5"
					/>
				</div>
			) : (
				<div className="hw-field-group">
					<DenteSelect
						label="Разделитель GS1 (FNC1)"
						value={gs1Separator}
						onChange={(val) => {
							if (val === "ascii29" || val === "tilde" || val === "auto") {
								onGs1SeparatorChange(val);
							}
						}}
						options={[
							{ value: "ascii29", label: "ASCII 29 (GS / 0x1D Стандарт GS1)" },
							{ value: "tilde", label: "Тильда (~) в потоке данных" },
							{ value: "auto", label: "Авто-определение формата" },
						]}
					/>
				</div>
			)}

			<div className="hw-field-group flex flex-col justify-end pb-1">
				<DenteCheckbox
					checked={autoDispenseCarpules}
					onCheckedChange={onAutoDispenseChange}
					label="Мгновенное списание карпул у кресла при сканировании"
				/>
			</div>
		</div>
	);
};
