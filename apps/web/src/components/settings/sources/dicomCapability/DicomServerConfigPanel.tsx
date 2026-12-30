import { Activity, AlertCircle, CheckCircle2, Clock, Database, Server } from "lucide-react";
import { useCallback, useState } from "react";
import { isPlainRecord } from "../../../../lib/apiResponseHandler";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { settingsRequestRawResult } from "../../../../services/settingsApi";
import { showToast } from "../../../GlobalToast";
import { DenteButton, DenteInput } from "../../../ui";
import { DEFAULT_DICOM_PORTS, DICOM_DEVICE_PRESETS } from "./constants";
import type { DicomServerConfigPreset } from "./types";

export type PacsConnectionStatus = "idle" | "checking" | "connected" | "error";

export interface PacsPingStatusView {
	readonly status: PacsConnectionStatus;
	readonly message: string;
	readonly latencyMs?: number | undefined;
}

export function resolveInitialPacsStatus(endpointUrl: string, host: string): PacsPingStatusView {
	const hasTarget = endpointUrl.trim().length > 0 || host.trim().length > 0;
	if (!hasTarget) {
		return {
			status: "idle",
			message: "Не настроен — укажите адрес архива или IP-адрес сервера.",
		};
	}
	return {
		status: "idle",
		message: "Не проверен — нажмите «Проверить связь», чтобы убедиться в доступности архива.",
	};
}

export function evaluatePacsPingOutcome(
	res: { readonly ok: boolean; readonly data: unknown },
	aeTitle: string,
	targetLabel: string,
): PacsPingStatusView {
	const dataObj = isPlainRecord(res.data) ? res.data : null;
	const customMessage =
		dataObj && typeof dataObj.message === "string" && dataObj.message.trim().length > 0
			? dataObj.message.trim()
			: undefined;
	const latencyMs =
		dataObj && typeof dataObj.latencyMs === "number" && Number.isFinite(dataObj.latencyMs) && dataObj.latencyMs >= 0
			? Math.round(dataObj.latencyMs)
			: undefined;

	if (!res.ok) {
		return {
			status: "error",
			message: customMessage ?? "Не удалось проверить связь с архивом PACS. Повторите попытку.",
		};
	}

	const reportedOk = dataObj ? dataObj.ok === true && dataObj.status === "ready" : false;
	if (reportedOk) {
		const latencySuffix = latencyMs !== undefined ? ` (${latencyMs} мс)` : "";
		return {
			status: "connected",
			...(latencyMs !== undefined ? { latencyMs } : {}),
			message:
				customMessage ??
				`Связь с узлом PACS (${aeTitle.trim() || "узел"} @ ${targetLabel}) подтверждена${latencySuffix}`,
		};
	}

	return {
		status: "error",
		...(latencyMs !== undefined ? { latencyMs } : {}),
		message:
			customMessage ??
			"Архив PACS не ответил. Проверьте адрес, порт и доступность сервера.",
	};
}

export function parseDicomPortInput(raw: string): number | undefined {
	const trimmed = raw.trim();
	if (!trimmed || !/^\d+$/.test(trimmed)) return undefined;
	const parsed = Number(trimmed);
	if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) return undefined;
	return parsed;
}

export function formatInitialDicomPort(port: number | null | undefined): string {
	return typeof port === "number" && Number.isInteger(port) && port >= 1 && port <= 65535
		? String(port)
		: "";
}

export interface DicomServerConfigSaveArgs {
	host: string;
	port?: number | undefined;
	aeTitle: string;
	endpointUrl?: string | undefined;
	presetId?: string | undefined;
}

export function buildDicomServerSavePayload(input: {
	readonly host: string;
	readonly portText: string;
	readonly aeTitle: string;
	readonly endpointUrl: string;
	readonly presetId?: string | undefined;
}):
	| { readonly ok: true; readonly payload: DicomServerConfigSaveArgs }
	| { readonly ok: false; readonly errorMessage: string } {
	const trimmedPort = input.portText.trim();
	const parsedPort = parseDicomPortInput(trimmedPort);
	if (trimmedPort.length > 0 && parsedPort === undefined) {
		return {
			ok: false,
			errorMessage: "Укажите корректный порт PACS (число от 1 до 65535) или оставьте поле пустым.",
		};
	}
	const trimmedHost = input.host.trim();
	const trimmedAeTitle = input.aeTitle.trim();
	const trimmedEndpoint = input.endpointUrl.trim();
	return {
		ok: true,
		payload: {
			host: trimmedHost,
			...(parsedPort !== undefined ? { port: parsedPort } : {}),
			aeTitle: trimmedAeTitle,
			...(trimmedEndpoint ? { endpointUrl: trimmedEndpoint } : {}),
			...(input.presetId ? { presetId: input.presetId } : {}),
		},
	};
}

export interface DicomServerConfigPanelProps {
	initialHost?: string | undefined;
	initialPort?: number | null | undefined;
	initialAeTitle?: string | undefined;
	initialEndpointUrl?: string | undefined;
	onSaveConfig?: ((config: DicomServerConfigSaveArgs) => void) | undefined;
}

export function DicomServerConfigPanel({
	initialHost = "",
	initialPort,
	initialAeTitle = "",
	initialEndpointUrl = "",
	onSaveConfig,
}: DicomServerConfigPanelProps) {
	const [host, setHost] = useState(initialHost);
	const [portText, setPortText] = useState<string>(() => formatInitialDicomPort(initialPort));
	const [aeTitle, setAeTitle] = useState(initialAeTitle);
	const [endpointUrl, setEndpointUrl] = useState(initialEndpointUrl);
	const [selectedPreset, setSelectedPreset] = useState<string>("");
	const [isPinging, setIsPinging] = useState(false);
	const [pingState, setPingState] = useState<PacsPingStatusView>(() =>
		resolveInitialPacsStatus(initialEndpointUrl, initialHost),
	);

	const markUnverified = useCallback((nextEndpoint: string, nextHost: string) => {
		setPingState(resolveInitialPacsStatus(nextEndpoint, nextHost));
	}, []);

	const handleApplyPreset = (preset: DicomServerConfigPreset) => {
		setSelectedPreset(preset.id);
		setPortText(String(preset.defaultPort));
		setAeTitle(preset.defaultAeTitle);
		markUnverified(endpointUrl, host);
	};

	const handlePingPacs = useCallback(async () => {
		const trimmedEndpoint = endpointUrl.trim();
		const trimmedHost = host.trim();
		const trimmedAeTitle = aeTitle.trim();
		const trimmedPort = portText.trim();
		const parsedPort = parseDicomPortInput(trimmedPort);
		if (!trimmedEndpoint && !trimmedHost) {
			const emptyState = resolveInitialPacsStatus("", "");
			setPingState(emptyState);
			showToast("Укажите адрес архива или IP-адрес PACS-сервера", "error");
			return;
		}
		if (trimmedPort.length > 0 && parsedPort === undefined) {
			const invalidPortMsg = "Укажите корректный порт PACS (число от 1 до 65535) или оставьте поле пустым.";
			setPingState({ status: "error", message: invalidPortMsg });
			showToast(invalidPortMsg, "error");
			return;
		}
		if (!trimmedEndpoint && parsedPort === undefined) {
			const missingPortMsg = "Укажите порт PACS-сервера или полный адрес архива DICOMweb.";
			setPingState({ status: "error", message: missingPortMsg });
			showToast(missingPortMsg, "error");
			return;
		}

		setIsPinging(true);
		setPingState({
			status: "checking",
			message: "Проверяем доступность архива PACS…",
		});
		try {
			const res = await settingsRequestRawResult("POST", "/api/integrations/dicom-server/ping", {
				...(trimmedEndpoint ? { endpointUrl: trimmedEndpoint } : {}),
				...(trimmedHost ? { host: trimmedHost } : {}),
				...(parsedPort !== undefined ? { port: parsedPort } : {}),
				...(trimmedAeTitle ? { aeTitle: trimmedAeTitle } : {}),
			});
			const targetLabel =
				trimmedEndpoint ||
				(parsedPort !== undefined ? `${trimmedHost}:${parsedPort}` : trimmedHost);
			const outcome = evaluatePacsPingOutcome(res, trimmedAeTitle, targetLabel);
			setPingState(outcome);
			showToast(outcome.message, outcome.status === "connected" ? "success" : "error");
		} catch (err: unknown) {
			clientLogger.warn("[DicomServerConfigPanel] PACS ping failed", err);
			const networkMsg = "Нет связи с сервером — не удалось проверить архив PACS. Повторите попытку.";
			setPingState({ status: "error", message: networkMsg });
			showToast(networkMsg, "error");
		} finally {
			setIsPinging(false);
		}
	}, [aeTitle, endpointUrl, host, portText]);

	const handleSave = () => {
		const result = buildDicomServerSavePayload({
			host,
			portText,
			aeTitle,
			endpointUrl,
			...(selectedPreset ? { presetId: selectedPreset } : {}),
		});
		if (!result.ok) {
			showToast(result.errorMessage, "error");
			return;
		}
		onSaveConfig?.(result.payload);
		showToast(
			result.payload.aeTitle
				? `Параметры узла PACS (${result.payload.aeTitle}) сохранены`
				: "Параметры PACS сохранены",
			"success",
		);
	};

	const statusIsConnected = pingState.status === "connected";
	const statusIsError = pingState.status === "error";
	const badgeBorderColor = statusIsConnected
		? "var(--primary)"
		: statusIsError
			? "var(--bad-fg, var(--danger))"
			: "var(--line)";
	const badgeTextColor = statusIsConnected
		? "var(--primary)"
		: statusIsError
			? "var(--bad-fg, var(--danger))"
			: "var(--muted)";
	const statusBoxClass = statusIsConnected
		? "border-[var(--primary)] bg-[var(--paper-soft)] text-[var(--ink)]"
		: statusIsError
			? "border-[var(--bad-fg,var(--danger))] bg-[var(--bad-bg,var(--paper-soft))] text-[var(--bad-fg,var(--danger))]"
			: "border-[var(--line)] bg-[var(--paper-soft)] text-[var(--muted)]";
	const StatusIcon = statusIsConnected
		? CheckCircle2
		: statusIsError
			? AlertCircle
			: Clock;
	const statusIconClass = statusIsConnected
		? "text-[var(--primary-text)] shrink-0"
		: statusIsError
			? "text-[var(--bad-fg,var(--danger))] shrink-0"
			: "text-[var(--muted)] shrink-0";
	const trimmedAeDisplay = aeTitle.trim();
	const badgeLabel = trimmedAeDisplay
		? statusIsConnected
			? `Подключён: ${trimmedAeDisplay}`
			: statusIsError
				? `Нет связи: ${trimmedAeDisplay}`
				: `Не проверен: ${trimmedAeDisplay}`
		: "Не настроен";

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
							style={{ color: "var(--teal-text)" }}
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
					data-testid="dicom-pacs-status-badge"
					data-pacs-status={pingState.status}
					className="px-2.5 py-1 rounded-md text-[11px] font-semibold border shrink-0 inline-flex items-center gap-1.5"
					style={{
						background: "var(--paper-soft)",
						borderColor: badgeBorderColor,
						color: badgeTextColor,
					}}
				>
					<StatusIcon size={12} aria-hidden="true" />
					{badgeLabel}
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
							className={isActive ? "border-[var(--primary)] text-[var(--primary-text)] bg-[var(--paper-soft)]" : ""}
							onClick={() => handleApplyPreset(preset)}
						>
							{preset.vendor} ({preset.model})
						</DenteButton>
					);
				})}
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mb-2.5">
				<DenteInput
					label="Адрес шлюза DICOMweb (QIDO-RS / WADO-RS)"
					value={endpointUrl}
					onChange={(e) => {
						const next = e.target.value;
						setEndpointUrl(next);
						markUnverified(next, host);
					}}
					placeholder="http://pacs.clinic.local:8042/dicom-web"
				/>
				<DenteInput
					label="Идентификатор узла клиники (AET)"
					value={aeTitle}
					onChange={(e) => {
						setAeTitle(e.target.value);
						markUnverified(endpointUrl, host);
					}}
					placeholder="DENTE_PACS"
				/>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
				<DenteInput
					label="Хост PACS / IP-адрес"
					value={host}
					onChange={(e) => {
						const next = e.target.value;
						setHost(next);
						markUnverified(endpointUrl, next);
					}}
					placeholder="192.168.1.50"
				/>
				<DenteInput
					label="Порт приёмника C-STORE SCP"
					type="number"
					value={portText}
					placeholder={String(DEFAULT_DICOM_PORTS.ORTHANC_DICOM)}
					onChange={(e) => {
						setPortText(e.target.value);
						markUnverified(endpointUrl, host);
					}}
				/>
			</div>

			<div
				data-testid="dicom-pacs-ping-message"
				data-pacs-status={pingState.status}
				className={`mt-2.5 px-2.5 py-2 rounded-lg border text-[11px] flex items-center gap-1.5 ${statusBoxClass}`}
			>
				<StatusIcon
					size={14}
					className={statusIconClass}
					aria-hidden="true"
				/>
				<span>{pingState.message}</span>
			</div>

			<div className="flex items-center justify-end gap-2 mt-3 flex-wrap">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => void handlePingPacs()}
					disabled={isPinging}
					leftIcon={<Activity size={15} className="text-[var(--primary-text)]" aria-hidden="true" />}
				>
					<span>{isPinging ? "Проверка связи…" : "Проверить связь"}</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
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
