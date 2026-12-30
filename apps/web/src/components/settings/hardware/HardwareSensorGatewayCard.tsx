import React from "react";
import { Activity, AlertCircle, CheckCircle2, Scan } from "lucide-react";
import { DenteButton, DenteSelect } from "../../ui";
import { UNIVERSAL_SENSOR_CATALOG, type DentalSensorModel } from "../../radiology/sensorGateway/index.js";

interface Props {
	activeGatewaySensorId: string;
	isDetectingSensor: boolean;
	gatewayStatusMessage: string;
	selectedGatewaySensor?: DentalSensorModel | undefined;
	onSensorSelect: (id: string) => void;
	onAutoDetect: () => void;
	onTestHealth: () => void;
}

export const HardwareSensorGatewayCard: React.FC<Props> = ({
	activeGatewaySensorId,
	isDetectingSensor,
	gatewayStatusMessage,
	selectedGatewaySensor,
	onSensorSelect,
	onAutoDetect,
	onTestHealth,
}) => {
	return (
		<div className="p-2 sm:p-4 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] mb-4 space-y-3" data-testid="universal-sensor-gateway-card">
			<div className="flex items-center justify-between flex-wrap gap-2">
				<div className="flex items-center gap-2">
					<div className="w-8 h-8 shrink-0 rounded-lg bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center font-bold">
						<Scan size={16} />
					</div>
					<div>
						<h4 className="text-sm font-bold text-[var(--ink)]">Шлюз визиографов</h4>
						<p className="text-xs text-[var(--muted)]">Прямое подключение датчиков рентгена и приём снимков в карту</p>
					</div>
				</div>

				<div className="flex items-center gap-2 flex-wrap">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						multiline={true}
						className="max-w-full"
						onClick={onAutoDetect}
						loading={isDetectingSensor}
						data-testid="hw-btn-auto-detect-sensor"
						title="Автоматическое сканирование подключенных USB-датчиков"
						leftIcon={<Scan size={13} className={isDetectingSensor ? "animate-spin" : ""} />}
					>
						<span>{isDetectingSensor ? "Сканирование..." : "Найти датчик"}</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						multiline={true}
						className="max-w-full"
						onClick={onTestHealth}
						data-testid="hw-btn-test-sensor-connection"
						title="Диагностическая проверка отклика сенсора"
						leftIcon={<Activity size={13} className="text-emerald-500" />}
					>
						<span>Проверить связь</span>
					</DenteButton>
				</div>
			</div>

			<div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)_minmax(0,1fr)] gap-3 pt-1">
				<div className="p-1.5 sm:p-2.5 rounded-lg bg-[var(--paper)] space-y-1">
					<DenteSelect
						label="Активная модель визиографа"
						value={activeGatewaySensorId}
						onChange={onSensorSelect}
						ariaLabel="Активная модель визиографа"
						testId="hw-select-gateway-sensor"
						options={UNIVERSAL_SENSOR_CATALOG.map((sensor) => ({
							value: sensor.id,
							label: sensor.name.toLowerCase().startsWith(sensor.brandName.toLowerCase())
								? sensor.name
								: `${sensor.brandName} — ${sensor.name}`,
						}))}
					/>
				</div>

				<div className="p-2.5 rounded-lg bg-[var(--paper)] space-y-1">
					<span className="text-xs font-bold text-[var(--muted)] block">Калибровка и параметры захвата</span>
					<div className="text-xs text-[var(--ink)] flex flex-wrap items-center justify-between gap-2">
						<span className="font-mono text-teal-600 dark:text-teal-400">
							{selectedGatewaySensor?.pixelSpacing ?? 0.035} мм/пикс · {selectedGatewaySensor?.bitDepth ?? 14}-bit
						</span>
						<span className="text-xs px-2 py-0.5 rounded-full bg-teal-100 dark:bg-teal-950 text-teal-700 dark:text-teal-300 font-semibold">
							{selectedGatewaySensor?.technology ?? "CMOS"}
						</span>
					</div>
				</div>

				<div className="p-2.5 rounded-lg bg-[var(--paper)] space-y-1">
					<span className="text-xs font-bold text-[var(--muted)] block">Статус готовности к снимкам</span>
					{gatewayStatusMessage.toLowerCase().includes("не обнаружен") || gatewayStatusMessage.toLowerCase().includes("не подключен") ? (
						<div className="text-xs font-semibold text-[var(--muted,#64748b)] flex items-start gap-1.5" data-testid="hw-sensor-gateway-status">
							<AlertCircle size={13} className="shrink-0 text-amber-500 mt-0.5" />
							<span className="leading-snug break-words">{gatewayStatusMessage}</span>
						</div>
					) : (
						<div className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-start gap-1.5" data-testid="hw-sensor-gateway-status">
							<CheckCircle2 size={13} className="shrink-0 mt-0.5" />
							<span className="leading-snug break-words">{gatewayStatusMessage}</span>
						</div>
					)}
				</div>
			</div>
		</div>
	);
};
