import React, { useCallback, useEffect, useState } from "react";
import { buildCanonicalLanHttpsOrigin, CANONICAL_LAN_PIN_LENGTH, normalizeLanServerOrigin } from "@dental/shared";
import { AlertCircle, CheckCircle2, RefreshCw, Search, Server, ShieldCheck } from "lucide-react";
import { DenteButton, DenteInput, DenteSegmented } from "../../ui";
import type { DeviceRole } from "../lanQrEngine";
import { type DiscoveredServerOption, discoverLanServerOptions, submitAutoJoinPin } from "./lanConnectionHelpers";

export interface LanClientJoinWizardProps {
	readonly initialOrigin?: string | undefined;
	readonly initialRole?: DeviceRole | undefined;
	readonly initialDiscoveredServers?: readonly DiscoveredServerOption[] | undefined;
	readonly onConnected?: ((origin: string) => void) | undefined;
	readonly onOpenDiagnostics?: (() => void) | undefined;
}

const CANONICAL_DEFAULT_LAN_ORIGIN = buildCanonicalLanHttpsOrigin({ preferLocalMdns: true });

export const LanClientJoinWizard: React.FC<LanClientJoinWizardProps> = ({
	initialOrigin,
	initialRole = "doctor",
	initialDiscoveredServers,
	onConnected,
	onOpenDiagnostics,
}) => {
	const defaultOrigin = initialOrigin || CANONICAL_DEFAULT_LAN_ORIGIN;
	const [servers, setServers] = useState<DiscoveredServerOption[]>(() =>
		initialDiscoveredServers ? [...initialDiscoveredServers] : [],
	);
	const [serverAddress, setServerAddress] = useState(defaultOrigin);
	const [pin, setPin] = useState("");
	const [role, setRole] = useState<DeviceRole>(initialRole);
	const [scanning, setScanning] = useState(false);
	const [submitting, setSubmitting] = useState(false);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);
	const [successMsg, setSuccessMsg] = useState<string | null>(null);

	useEffect(() => {
		if (initialDiscoveredServers && initialDiscoveredServers.length > 0) {
			setServers([...initialDiscoveredServers]);
			if (!initialOrigin && initialDiscoveredServers[0]) {
				setServerAddress(initialDiscoveredServers[0].origin);
			}
		}
	}, [initialDiscoveredServers, initialOrigin]);

	useEffect(() => {
		if (initialOrigin) {
			setServerAddress(initialOrigin);
		}
	}, [initialOrigin]);

	const scanServers = useCallback(async (signal?: AbortSignal) => {
		setScanning(true);
		const found = await discoverLanServerOptions({ timeoutMs: 1800, signal });
		if (signal?.aborted) return;
		setServers(found);
		if (found[0]) setServerAddress(found[0].origin);
		setScanning(false);
	}, []);

	useEffect(() => {
		if (initialDiscoveredServers && initialDiscoveredServers.length > 0) return;
		const controller = new AbortController();
		void scanServers(controller.signal);
		return () => controller.abort();
	}, [scanServers, initialDiscoveredServers]);

	const handleJoin = async () => {
		const cleanPin = pin.replace(/\D/g, "");
		if (cleanPin.length !== CANONICAL_LAN_PIN_LENGTH) {
			setErrorMsg("Введите 6-значный код с экрана главного компьютера клиники.");
			return;
		}
		setSubmitting(true);
		setErrorMsg(null);
		const matchedServer = servers.find((s) => s.origin === serverAddress);
		const fallbackOrigins: string[] = [];
		if (matchedServer?.fallbackIpOrigin) {
			fallbackOrigins.push(matchedServer.fallbackIpOrigin);
		}
		for (const srv of servers) {
			if (srv.fallbackIpOrigin && !fallbackOrigins.includes(srv.fallbackIpOrigin)) {
				fallbackOrigins.push(srv.fallbackIpOrigin);
			}
		}
		const res = await submitAutoJoinPin(serverAddress, cleanPin, role, { fallbackOrigins });
		setSubmitting(false);
		if (!res.ok) {
			setErrorMsg(res.message || "Не удалось подключиться к главному компьютеру клиники.");
			return;
		}
		const finalOrigin = res.resolvedOrigin || normalizeLanServerOrigin(serverAddress);
		setServerAddress(finalOrigin);
		setSuccessMsg("Компьютер подключён к серверу клиники");
		onConnected?.(finalOrigin);
	};

	return (
		<div className="space-y-3.5" data-testid="lan-client-join-wizard">
			<div className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2.5">
				<div className="flex items-center justify-between gap-2">
					<span className="text-xs font-medium text-[var(--ink)] inline-flex items-center gap-1.5">
						<Server className="w-4 h-4 text-[var(--primary)] shrink-0" />
						Компьютер клиники в локальной сети
					</span>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => void scanServers()}
						leftIcon={<Search className={`w-3.5 h-3.5 shrink-0 ${scanning ? "animate-spin" : ""}`} />}
					>
						{scanning ? "Идёт поиск" : "Найти в сети"}
					</DenteButton>
				</div>
				{servers.length > 0 ? (
					<div className="flex flex-wrap gap-1.5">
						{servers.map((s) => (
							<DenteButton
								key={s.origin}
								variant={serverAddress === s.origin ? "secondary" : "ghost"}
								size="sm"
								onClick={() => setServerAddress(s.origin)}
								className={serverAddress === s.origin ? "border-[var(--primary)] font-semibold" : ""}
							>
								{s.label}
							</DenteButton>
						))}
					</div>
				) : (
					<p className="m-0 text-xs text-[var(--ink-muted)]">
						Автопоиск не нашёл главный компьютер — оставьте адрес по умолчанию или введите его вручную.
					</p>
				)}
				<DenteInput
					type="text"
					value={serverAddress}
					onChange={(e) => setServerAddress(e.target.value)}
					placeholder={CANONICAL_DEFAULT_LAN_ORIGIN}
					aria-label="Адрес главного компьютера клиники"
					className="font-mono"
					data-testid="lan-client-server-address-input"
				/>
			</div>
			<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
				<DenteInput
					id="lan-join-pin-input"
					label="6-значный PIN с главного ПК"
					type="text"
					inputMode="numeric"
					maxLength={CANONICAL_LAN_PIN_LENGTH}
					value={pin}
					onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, CANONICAL_LAN_PIN_LENGTH))}
					placeholder="000000"
					className="font-mono tracking-widest text-center text-base"
					data-testid="lan-client-pin-input"
				/>
				<div className="space-y-1.5">
					<span className="text-xs font-medium text-[var(--ink)] block">Роль устройства</span>
					<DenteSegmented
						ariaLabel="Роль подключаемого устройства"
						fullWidth
						size="md"
						value={role}
						onChange={setRole}
						options={[
							{ value: "doctor", label: "Врач" },
							{ value: "assistant", label: "Ассистент" },
						]}
					/>
				</div>
			</div>
			{errorMsg && (
				<div className="p-2.5 rounded-lg bg-[var(--danger-soft,rgba(239,68,68,0.1))] border border-[var(--danger-soft,rgba(239,68,68,0.25))] text-xs text-[var(--danger,#ef4444)] flex items-start gap-2">
					<AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
					<span>{errorMsg}</span>
				</div>
			)}
			{successMsg && (
				<div className="p-2.5 rounded-lg bg-[var(--success-soft,rgba(16,185,129,0.12))] text-xs text-[var(--primary)] flex items-center gap-2">
					<CheckCircle2 className="w-4 h-4 shrink-0" />
					<span>{successMsg}</span>
				</div>
			)}
			<div className="flex flex-col sm:flex-row items-center justify-between gap-2 pt-1">
				{onOpenDiagnostics && (
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={onOpenDiagnostics}
						className="w-full sm:w-auto"
					>
						Помощь с подключением
					</DenteButton>
				)}
				<DenteButton
					variant="primary"
					size="md"
					onClick={() => void handleJoin()}
					loading={submitting}
					data-testid="lan-client-join-submit-btn"
					className="w-full sm:w-auto sm:ml-auto"
					leftIcon={
						submitting ? (
							<RefreshCw className="w-4 h-4 animate-spin shrink-0" />
						) : (
							<ShieldCheck className="w-4 h-4 shrink-0" />
						)
					}
				>
					{submitting ? "Подключение" : "Подключить устройство"}
				</DenteButton>
			</div>
		</div>
	);
};
