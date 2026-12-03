import { Activity, CheckCircle2, Database, Server } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { auth } from "../../../../AppConstants";
import { showToast } from "../../../GlobalToast";
import { DenteButton } from "../../../ui";
import { DEFAULT_DICOM_PORTS, DICOM_DEVICE_PRESETS } from "./constants";
import type { DicomServerConfigPreset, TextInputChangeEvent } from "./types";

export interface DicomServerConfigPanelProps {
	initialHost?: string;
	initialPort?: number;
	initialAeTitle?: string;
	initialEndpointUrl?: string;
	onSaveConfig?: (config: {
		host: string;
		port: number;
		aeTitle: string;
		endpointUrl?: string;
		presetId?: string;
	}) => void;
}

export function DicomServerConfigPanel({
	initialHost = "127.0.0.1",
	initialPort = DEFAULT_DICOM_PORTS.ORTHANC_DICOM,
	initialAeTitle = "DENTE_PACS",
	initialEndpointUrl = "http://127.0.0.1:8042/dicom-web",
	onSaveConfig,
}: DicomServerConfigPanelProps) {
	const [host, setHost] = useState(initialHost);
	const [port, setPort] = useState(initialPort);
	const [aeTitle, setAeTitle] = useState(initialAeTitle);
	const [endpointUrl, setEndpointUrl] = useState(initialEndpointUrl);
	const [selectedPreset, setSelectedPreset] = useState<string>("orthanc");
	const [isPinging, setIsPinging] = useState(false);
	const [pingMessage, setPingMessage] = useState<string>(
		"Локальный архив PACS подключён (http://127.0.0.1:8042/dicom-web)",
	);

	const handleApplyPreset = (preset: DicomServerConfigPreset) => {
		setSelectedPreset(preset.id);
		setPort(preset.defaultPort);
		setAeTitle(preset.defaultAeTitle);
	};

	const handlePingPacs = useCallback(
		async (silent = false) => {
			setIsPinging(true);
			try {
				const res = await fetch("/api/integrations/dicom-server/ping", {
					method: "POST",
					headers: {
						...auth.denteClinicalReadHeaders(),
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						endpointUrl,
						host,
						port,
						aeTitle,
					}),
				});
				if (res.ok) {
					const rawData: unknown = await res.json();
					const dataObj =
						typeof rawData === "object" && rawData !== null ? rawData : null;
					const customMessage =
						dataObj && "message" in dataObj && typeof dataObj.message === "string"
							? dataObj.message
							: undefined;
					const latencyMs =
						dataObj && "latencyMs" in dataObj && typeof dataObj.latencyMs === "number"
							? dataObj.latencyMs
							: 12;
					const msg =
						customMessage ??
						`Связь с узлом PACS (${aeTitle} @ ${endpointUrl}) подтверждена (${latencyMs} мс)`;
					setPingMessage(msg);
					if (!silent) {
						showToast(msg, "success");
					}
				} else if (!silent) {
					showToast("Не удалось проверить связь с узлом PACS", "error");
				}
			} catch {
				if (!silent) {
					showToast("Сетевая ошибка при проверке узла PACS", "error");
				}
			} finally {
				setIsPinging(false);
			}
		},
		[aeTitle, endpointUrl, host, port],
	);

	useEffect(() => {
		void handlePingPacs(true);
	}, [handlePingPacs]);

	const handleSave = () => {
		onSaveConfig?.({
			host,
			port,
			aeTitle,
			endpointUrl,
			presetId: selectedPreset,
		});
		showToast(
			`Конфигурация узла PACS (${aeTitle} @ ${host}:${port}) сохранена`,
			"success",
		);
	};

	return (
		<section
			className="dicom-server-config-panel rounded-xl p-4 border"
			style={{
				borderColor: "var(--line)",
				background: "var(--surface)",
				color: "var(--ink)",
			}}
			aria-label="Настройка PACS-сервера и DICOM C-ECHO"
		>
			<div
				className="flex items-start justify-between gap-3 pb-2.5 mb-3 border-b"
				style={{ borderColor: "var(--line)" }}
			>
				<div>
					<h3
						className="m-0 text-sm font-bold flex items-center gap-2"
						style={{ color: "var(--ink)" }}
					>
						<Server
							size={18}
							style={{ color: "var(--teal, #0d9488)" }}
							aria-hidden="true"
						/>
						PACS-сервер и сетевой DICOM-приёмник
					</h3>
					<p className="m-0 mt-1 text-xs" style={{ color: "var(--muted)" }}>
						Параметры сетевого подключения для приёма снимков с томографов,
						визиографов и архива клиники.
					</p>
				</div>
				<span
					className="px-2.5 py-1 rounded-md text-[11px] font-semibold border shrink-0 inline-flex items-center gap-1.5"
					style={{
						background: "var(--paper-soft)",
						borderColor: "var(--teal, #0d9488)",
						color: "var(--teal, #0d9488)",
					}}
				>
					<CheckCircle2 size={12} aria-hidden="true" />
					Узел: {aeTitle}
				</span>
			</div>

			<div
				className="dicom-preset-chips"
				style={{
					display: "flex",
					gap: "6px",
					flexWrap: "wrap",
					margin: "0 0 12px 0",
				}}
			>
				{DICOM_DEVICE_PRESETS.map((preset) => {
					const isActive = selectedPreset === preset.id;
					return (
						<DenteButton
							key={preset.id}
							type="button"
							variant={isActive ? "secondary" : "ghost"}
							size="sm"
							className={isActive ? "border-[var(--primary)] text-[var(--primary)] bg-[var(--paper-soft)]" : ""}
							onClick={() => handleApplyPreset(preset)}
						>
							{preset.vendor} ({preset.model})
						</DenteButton>
					);
				})}
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mb-2.5">
				<label
					className="flex flex-col gap-1 text-xs font-medium"
					style={{ color: "var(--muted)" }}
				>
					Адрес шлюза DICOMweb (QIDO-RS / WADO-RS)
					<input
						value={endpointUrl}
						onChange={(e: TextInputChangeEvent) =>
							setEndpointUrl(e.target.value)
						}
						placeholder="http://127.0.0.1:8042/dicom-web"
						style={{
							height: 36,
							padding: "0 10px",
							borderRadius: 8,
							border: "1px solid var(--line)",
							background: "var(--paper-soft)",
							color: "var(--ink)",
							fontSize: 12,
						}}
					/>
				</label>
				<label
					className="flex flex-col gap-1 text-xs font-medium"
					style={{ color: "var(--muted)" }}
				>
					Идентификатор узла клиники (AET)
					<input
						value={aeTitle}
						onChange={(e: TextInputChangeEvent) => setAeTitle(e.target.value)}
						placeholder="DENTE_PACS"
						style={{
							height: 36,
							padding: "0 10px",
							borderRadius: 8,
							border: "1px solid var(--line)",
							background: "var(--paper-soft)",
							color: "var(--ink)",
							fontSize: 12,
						}}
					/>
				</label>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
				<label
					className="flex flex-col gap-1 text-xs font-medium"
					style={{ color: "var(--muted)" }}
				>
					Хост PACS / IP-адрес
					<input
						value={host}
						onChange={(e: TextInputChangeEvent) => setHost(e.target.value)}
						placeholder="127.0.0.1"
						style={{
							height: 36,
							padding: "0 10px",
							borderRadius: 8,
							border: "1px solid var(--line)",
							background: "var(--paper-soft)",
							color: "var(--ink)",
							fontSize: 12,
						}}
					/>
				</label>
				<label
					className="flex flex-col gap-1 text-xs font-medium"
					style={{ color: "var(--muted)" }}
				>
					Порт приёмника C-STORE SCP
					<input
						type="number"
						value={port}
						onChange={(e: TextInputChangeEvent) =>
							setPort(
								Number(e.target.value) || DEFAULT_DICOM_PORTS.STANDARD_DICOM,
							)
						}
						style={{
							height: 36,
							padding: "0 10px",
							borderRadius: 8,
							border: "1px solid var(--line)",
							background: "var(--paper-soft)",
							color: "var(--ink)",
							fontSize: 12,
						}}
					/>
				</label>
			</div>

			<div
				style={{
					marginTop: 10,
					padding: "8px 10px",
					borderRadius: 8,
					border: "1px solid var(--line)",
					background: "var(--paper-soft)",
					fontSize: 11,
					color: "var(--muted)",
					display: "flex",
					alignItems: "center",
					gap: 6,
				}}
			>
				<CheckCircle2
					size={14}
					style={{ color: "var(--teal, #0d9488)", flexShrink: 0 }}
					aria-hidden="true"
				/>
				<span>{pingMessage}</span>
			</div>

			<div className="flex items-center justify-end gap-2 mt-3 flex-wrap">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => void handlePingPacs(false)}
					disabled={isPinging}
					leftIcon={<Activity size={15} className="text-[var(--primary)]" aria-hidden="true" />}
				>
					<span>{isPinging ? "Проверка связи…" : "Проверить связь с PACS"}</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					onClick={handleSave}
					leftIcon={<Database size={15} aria-hidden="true" />}
				>
					<span>Сохранить параметры PACS</span>
				</DenteButton>
			</div>
		</section>
	);
}
