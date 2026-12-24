import React from "react";
import { Camera, ChevronDown, ChevronRight, Folder, RefreshCw } from "lucide-react";
import { DenteButton } from "../../ui";
import {
	HARDWARE_CATEGORY_LABELS,
	HARDWARE_PROTOCOL_LABELS,
	type HardwareDeviceConfig,
} from "../../../services/hardware/hardwarePresets.js";
import { isDemoShowcaseMode } from "../../../lib/demoMode.js";

interface Props {
	dev: HardwareDeviceConfig;
	isExpanded: boolean;
	isTesting: boolean;
	onToggleExpand: () => void;
	onTestConnection: (e: React.MouseEvent) => void;
	onSimulateScan: (e: React.MouseEvent) => void;
}

export const HardwareDeviceRow: React.FC<Props> = ({
	dev,
	isExpanded,
	isTesting,
	onToggleExpand,
	onTestConnection,
	onSimulateScan,
}) => {
	const statusLabel = isTesting
		? "Проверяем"
		: dev.status === "ready"
			? "Готов к снимкам"
			: dev.status === "not_found"
				? "Каталог не найден"
				: "Проверить связь";

	const protocolLabel =
		dev.protocol === "cli_launch"
			? "Запуск программы просмотра"
			: dev.protocol === "smb_scan"
				? "Сетевое сканирование"
				: dev.protocol === "twain"
					? "Прямое подключение"
					: dev.protocol === "hot_folder"
						? "Папка автозахвата"
						: HARDWARE_PROTOCOL_LABELS[dev.protocol];

	return (
		<div className="hw-device-header cursor-pointer select-none" onClick={onToggleExpand}>
			<div className="hw-device-header-left">
				<span className={`hw-device-status-dot ${isTesting ? "testing" : dev.status}`} title={dev.statusMessage} />
				<div className="hw-device-info">
					<div className="hw-device-name-line">
						<span className="hw-device-title">{dev.name}</span>
						<span className="hw-device-vendor-badge">{dev.vendor}</span>
						<span className="text-xs text-[var(--muted)]">({HARDWARE_CATEGORY_LABELS[dev.category]})</span>
					</div>
					<div className="hw-device-path-line flex flex-wrap items-center gap-x-2.5 gap-y-1">
						<span className="inline-flex items-center gap-1 min-w-0 break-all">
							<Folder size={11} className="text-[var(--muted)] shrink-0" />
							<span>{dev.hotFolderPath}</span>
						</span>
						<span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[var(--paper-soft)] border border-[var(--line)] text-[11px] text-[var(--ink-2)]">
							{protocolLabel}
						</span>
						{dev.latencyMs !== null && (
							<span className="text-emerald-600 font-semibold tabular-nums">{dev.latencyMs} мс</span>
						)}
					</div>
				</div>
			</div>

			<div className="hw-device-header-right">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					multiline={true}
					className={`hw-btn-test-connection ${dev.status}`}
					onClick={onTestConnection}
					title="Проверить связь с аппаратом"
					leftIcon={<RefreshCw size={13} className={isTesting ? "animate-spin" : ""} />}
				>
					{statusLabel}
				</DenteButton>

				{isDemoShowcaseMode() && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className="hw-btn-compact"
						onClick={onSimulateScan}
						title="Сгенерировать тестовый снимок в карту пациента (только в демонстрационном режиме)"
						leftIcon={<Camera size={13} />}
					>
						Тест снимка
					
					</DenteButton>
				)}

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					className="hw-btn-compact"
					aria-label={isExpanded ? "Свернуть настройки" : "Развернуть настройки"}
					onClick={(e) => {
						e.stopPropagation();
						onToggleExpand();
					}}
				>
					{isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
				</DenteButton>
			</div>
		</div>
	);
};
