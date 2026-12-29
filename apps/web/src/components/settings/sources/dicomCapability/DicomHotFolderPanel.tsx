import { FolderSync, RefreshCw } from "lucide-react";
import { useState } from "react";
import { DenteButton, DenteInput, DenteSwitch } from "../../../ui";
import { parseStrictFiniteNumber } from "../../../../utils/strictNumberParsing";
import { DEFAULT_HOT_FOLDER_CONFIG } from "./constants";
import type { DicomHotFolderConfig, TextInputChangeEvent } from "./types";

export interface DicomHotFolderPanelProps {
	initialConfig?: Partial<DicomHotFolderConfig>;
	onSaveConfig?: (config: DicomHotFolderConfig) => void;
	onTriggerScan?: () => void;
	isScanning?: boolean;
}

export function DicomHotFolderPanel({
	initialConfig,
	onSaveConfig,
	onTriggerScan,
	isScanning = false,
}: DicomHotFolderPanelProps) {
	const [config, setConfig] = useState<DicomHotFolderConfig>({
		...DEFAULT_HOT_FOLDER_CONFIG,
		...initialConfig,
	});

	const handleSave = () => {
		onSaveConfig?.(config);
	};

	return (
		<section
			className="dicom-hot-folder-panel"
			aria-label="Папка автозагрузки снимков"
		>
			<div className="dicomweb-launch-head">
				<div>
					<strong>Папка автозагрузки снимков с рентген-аппарата</strong>
					<p>
						Опрос локальной папки аппарата и импорт снимков без ручной выгрузки.
					</p>
				</div>
				<span>
					<FolderSync aria-hidden="true" style={{ width: 16, height: 16 }} />{" "}
					{config.enabled ? "Активен" : "Отключён"}
				</span>
			</div>

			<div className="dicomweb-input-grid">
				<DenteInput
					label="Путь к папке снимков"
					value={config.folderPath}
					onChange={(e: TextInputChangeEvent) =>
						setConfig((prev) => ({ ...prev, folderPath: e.target.value }))
					}
					placeholder="C:\DentalImages\Incoming"
				/>
				<DenteInput
					label="Интервал сканирования (сек)"
					type="number"
					value={config.scanIntervalSec}
					onChange={(e: TextInputChangeEvent) => {
						const parsed = parseStrictFiniteNumber(e.target.value);
						if (parsed !== null && Number.isInteger(parsed) && parsed > 0) {
							setConfig((prev) => ({ ...prev, scanIntervalSec: parsed }));
						}
					}}
				/>
			</div>

			<div className="mpr-check-row flex flex-wrap gap-4" style={{ marginTop: "12px" }}>
				<DenteSwitch
					checked={config.enabled}
					onCheckedChange={(checked) =>
						setConfig((prev) => ({ ...prev, enabled: checked }))
					}
					label="Фоновое сканирование папки"
				/>
				<DenteSwitch
					checked={config.autoGroupSeries}
					onCheckedChange={(checked) =>
						setConfig((prev) => ({
							...prev,
							autoGroupSeries: checked,
						}))
					}
					label="Автогруппировка серий КЛКТ"
				/>
			</div>

			<div className="dicomweb-action-row mt-3">
				<DenteButton
					type="button"
					variant="secondary"
					onClick={handleSave}
				>
					Сохранить параметры папки
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					onClick={onTriggerScan}
					disabled={isScanning || !config.enabled}
					leftIcon={<RefreshCw aria-hidden="true" />}
				>
					<span>{isScanning ? "Сканируем папку" : "Сканировать сейчас"}</span>
				</DenteButton>
			</div>
		</section>
	);
}
