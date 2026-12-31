import React, { useState } from "react";
import { Activity, Network, RotateCcw, Trash2 } from "lucide-react";
import {
	DEFAULT_CLINIC_TIMEZONE,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { DenteButton, DenteCheckbox, DenteInput, DenteSelect } from "../../ui";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext.js";
import type { HardwareDeviceConfig, HardwareProtocolType } from "../../../services/hardware/hardwarePresets.js";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing.js";

interface Props {
	dev: HardwareDeviceConfig;
	isTesting?: boolean | undefined;
	clinicTimezone?: string | null | undefined;
	onUpdate: (id: string, patch: Partial<HardwareDeviceConfig>) => void;
	onProbeTcpDevice?: ((id: string, ip: string, port?: number) => Promise<{ readonly ok: boolean; readonly message: string }>) | undefined;
	onResetDefaults: (id: string, name: string) => void;
	onRemove: (id: string, name: string, e?: React.MouseEvent) => void;
}

export const HardwareDeviceEditor: React.FC<Props> = ({
	dev,
	isTesting = false,
	clinicTimezone,
	onUpdate,
	onProbeTcpDevice,
	onResetDefaults,
	onRemove,
}) => {
	const [tcpIp, setTcpIp] = useState("");
	const [tcpPort, setTcpPort] = useState("");
	const [tcpNotice, setTcpNotice] = useState<string | null>(null);
	const [confirmRemove, setConfirmRemove] = useState(false);
	const { formatTime } = useClinicLocale();

	const candidateTz = clinicTimezone?.trim();
	const resolvedTz =
		candidateTz && isValidIanaTimeZone(candidateTz)
			? candidateTz
			: DEFAULT_CLINIC_TIMEZONE;

	const handleRunTcpProbe = async () => {
		if (!onProbeTcpDevice) return;
		const trimmedIp = tcpIp.trim();
		if (!trimmedIp) {
			setTcpNotice("Укажите IP-адрес или имя устройства в сети клиники.");
			return;
		}
		const trimmedPort = tcpPort.trim();
		const parsedPort = trimmedPort ? parseStrictFiniteNumber(trimmedPort) : null;
		if (trimmedPort && (parsedPort === null || !Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535)) {
			setTcpNotice("Укажите порт от 1 до 65535 или оставьте поле пустым.");
			return;
		}
		const res = await onProbeTcpDevice(
			dev.id,
			trimmedIp,
			parsedPort !== null ? parsedPort : undefined,
		);
		setTcpNotice(res.message);
	};
	return (
		<div className="hw-device-editor" data-testid={`hardware-device-editor-${dev.id}`}>
			<div className={`hw-status-message-banner ${dev.status}`}>
				<Activity size={14} />
				<span>{dev.statusMessage}</span>
				{dev.lastCheckedAt && (
					<span className="text-[11px] text-[var(--muted)] ml-auto">
						Проверено: {formatTime(dev.lastCheckedAt, { timeZone: resolvedTz })}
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
							{ value: "hot_folder", label: "Папка автозахвата снимков" },
							{ value: "slida", label: "SLIDA (Sirona)" },
							{ value: "vdds", label: "VDDS-Media" },
							{ value: "cli_launch", label: "Запуск программы просмотра" },
							{ value: "twain", label: "Драйвер TWAIN" },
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

			{onProbeTcpDevice && (
				<div
					className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-2"
					data-testid={`hardware-tcp-probe-${dev.id}`}
				>
					<div className="text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5">
						<Network size={14} className="text-[var(--teal-text)] shrink-0" />
						<span>Проверка сетевой доступности устройства</span>
					</div>
					<div className="flex flex-wrap items-end gap-2">
						<DenteInput
							label="Сетевой адрес (IP или хост)"
							type="text"
							value={tcpIp}
							onChange={(e) => setTcpIp(e.target.value)}
							placeholder="192.168.1.50"
							containerClassName="flex-1 min-w-[160px]"
							className="h-8 text-xs"
						/>
						<DenteInput
							label="Порт"
							type="text"
							inputMode="numeric"
							value={tcpPort}
							onChange={(e) => setTcpPort(e.target.value.replace(/[^\d]/g, ""))}
							placeholder="104"
							containerClassName="w-24"
							className="h-8 text-xs"
						/>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							disabled={isTesting}
							onClick={() => {
								void handleRunTcpProbe();
							}}
							data-testid={`btn-hardware-probe-tcp-${dev.id}`}
							leftIcon={<Network size={13} />}
						>
							<span>{isTesting ? "Проверяем" : "Проверить связь"}</span>
						</DenteButton>
					</div>
					{tcpNotice && (
						<div className="text-xs text-[var(--muted)]" data-testid={`hardware-tcp-notice-${dev.id}`}>
							{tcpNotice}
						</div>
					)}
				</div>
			)}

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

					{confirmRemove ? (
						<div className="inline-flex items-center gap-1.5" data-testid={`hardware-delete-confirm-${dev.id}`}>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								className="hw-btn-compact"
								onClick={() => setConfirmRemove(false)}
							>
								Отмена
							</DenteButton>
							<DenteButton
								type="button"
								variant="destructive"
								size="sm"
								className="hw-btn-compact"
								data-testid={`btn-confirm-remove-hardware-${dev.id}`}
								onClick={(e) => {
									setConfirmRemove(false);
									onRemove(dev.id, dev.name, e);
								}}
								leftIcon={<Trash2 size={13} />}
							>
								Удалить аппарат
							</DenteButton>
						</div>
					) : (
						<DenteButton
							type="button"
							variant="destructive"
							size="sm"
							className="hw-btn-compact"
							data-testid={`btn-remove-hardware-${dev.id}`}
							onClick={() => setConfirmRemove(true)}
							title="Удалить аппарат"
							leftIcon={<Trash2 size={13} />}
						>
							Удалить аппарат
						</DenteButton>
					)}
				</div>
			</div>
		</div>
	);
};
