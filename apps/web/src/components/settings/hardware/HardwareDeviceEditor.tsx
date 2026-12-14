import React from "react";
import { Activity, RotateCcw, Trash2 } from "lucide-react";
import { DenteButton, DenteCheckbox, DenteInput, DenteSelect } from "../../ui";
import type { HardwareDeviceConfig, HardwareProtocolType } from "../../../services/hardware/hardwarePresets.js";

interface Props {
	dev: HardwareDeviceConfig;
	onUpdate: (id: string, patch: Partial<HardwareDeviceConfig>) => void;
	onResetDefaults: (id: string, name: string) => void;
	onRemove: (id: string, name: string, e?: React.MouseEvent) => void;
}

export const HardwareDeviceEditor: React.FC<Props> = ({
	dev,
	onUpdate,
	onResetDefaults,
	onRemove,
}) => {
	return (
		<div className="hw-device-editor" data-testid={`hardware-device-editor-${dev.id}`}>
			<div className={`hw-status-message-banner ${dev.status}`}>
				<Activity size={14} />
				<span>{dev.statusMessage}</span>
				{dev.lastCheckedAt && (
					<span className="text-[11px] text-[var(--muted)] ml-auto">
						Проверено: {new Date(dev.lastCheckedAt).toLocaleTimeString("ru-RU")}
					</span>
				)}
			</div>

			<div className="hw-editor-grid">
				<div className="hw-field-group">
					<DenteInput
						label="Папка автозахвата снимков (Windows)"
						type="text"
						value={dev.hotFolderPath}
						onChange={(e) => onUpdate(dev.id, { hotFolderPath: e.target.value })}
						placeholder="C:\DentalImages\Incoming"
					/>
				</div>

				<div className="hw-field-group">
					<DenteInput
						label="Исполняемый файл ПО аппарата (.exe)"
						type="text"
						value={dev.executablePath}
						onChange={(e) => onUpdate(dev.id, { executablePath: e.target.value })}
						placeholder="C:\Program Files\..."
					/>
				</div>

				<div className="hw-field-group">
					<DenteSelect
						label="Протокол сопряжения"
						value={dev.protocol}
						onChange={(val) => {
							const protocolMap: Readonly<Record<string, HardwareProtocolType>> = {
								hot_folder: "hot_folder",
								slida: "slida",
								vdds: "vdds",
								cli_launch: "cli_launch",
								twain: "twain",
								smb_scan: "smb_scan",
							};
							const parsed = protocolMap[val];
							if (parsed) {
								onUpdate(dev.id, { protocol: parsed });
							}
						}}
						options={[
							{ value: "hot_folder", label: "Папка автозахвата снимков (автоимпорт снимков)" },
							{ value: "slida", label: "SLIDA (Sirona Command Link)" },
							{ value: "vdds", label: "VDDS-Media (стандарт аппаратов)" },
							{ value: "cli_launch", label: "Запуск программы просмотра с параметрами пациента" },
							{ value: "twain", label: "Прямой драйвер TWAIN" },
							{ value: "smb_scan", label: "Сетевое сканирование МФУ" },
						]}
					/>
				</div>

				<div className="hw-field-group">
					<DenteInput
						label="Шаблон параметров подключения"
						type="text"
						value={dev.protocolTemplate}
						onChange={(e) => onUpdate(dev.id, { protocolTemplate: e.target.value })}
						placeholder='"{exe}" -p "{patientId}"'
					/>
				</div>
			</div>

			<div className="hw-device-editor-footer">
				<div className="flex items-center gap-4 flex-wrap">
					<DenteCheckbox
						checked={dev.autoAttachToVisit}
						onCheckedChange={(checked) => onUpdate(dev.id, { autoAttachToVisit: checked })}
						label="Авто-привязка входящих снимков к активному пациенту у кресла"
					/>

					<DenteCheckbox
						checked={dev.isActive}
						onCheckedChange={(checked) => onUpdate(dev.id, { isActive: checked })}
						label="Аппарат активен"
					/>
				</div>

				<div className="hw-editor-footer-actions">
					<DenteButton type="button" variant="secondary" size="sm" className="hw-btn-compact" onClick={() => onResetDefaults(dev.id, dev.name)} title="Восстановить стандартные пути Windows" leftIcon={<RotateCcw size={13} />}>
						Сбросить пути к стандарту Windows
					
					</DenteButton>

					<DenteButton type="button" variant="destructive" size="sm" className="hw-btn-compact" onClick={(e) => onRemove(dev.id, dev.name, e)} title="Удалить аппарат" leftIcon={<Trash2 size={13} />}>
						Удалить
					
					</DenteButton>
				</div>
			</div>
		</div>
	);
};
