import { FolderSync, RefreshCw } from "lucide-react";
import { useState } from "react";
import { DenteButton, DenteInput, DenteSwitch } from "../../../ui";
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
			aria-label="Локальный демон Hot Folder"
		>
			<div className="dicomweb-launch-head">
				<div>
					<strong>Локальный демон Hot Folder (Рентген-сканер)</strong>
					<p>
						Автоматический опрос локальной папки аппарата и импорт снимков без
						ручной выгрузки.
					</p>
				</div>
				<span>
					<FolderSync aria-hidden="true" style={{ width: 16, height: 16 }} />{" "}
					{config.enabled ? "Активен" : "Отключен"}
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
					onChange={(e: TextInputChangeEvent) =>
						setConfig((prev) => ({
							...prev,
							scanIntervalSec: Number(e.target.value) || 15,
						}))
					}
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
					variant="primary"
					onClick={handleSave}
				>
					Сохранить параметры Hot Folder
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					onClick={onTriggerScan}
					disabled={isScanning || !config.enabled}
					leftIcon={<RefreshCw aria-hidden="true" />}
				>
					<span>{isScanning ? "Сканирую папку..." : "Сканировать сейчас"}</span>
				</DenteButton>
			</div>
		</section>
	);
}
