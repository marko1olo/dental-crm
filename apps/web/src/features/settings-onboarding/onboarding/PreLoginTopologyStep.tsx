import React, { useEffect, useState } from "react";
import {
	buildCanonicalLanHttpsOrigin,
	CLINIC_TOPOLOGY_MODE_CATALOG,
	type ClinicTopologyMode,
	type PreLoginTopologyProfile,
} from "@dental/shared";
import {
	ArrowLeft,
	ArrowRight,
	CheckCircle2,
	Cloud,
	HardDriveDownload,
	Laptop,
	Monitor,
	Server,
	ShieldCheck,
} from "lucide-react";
import { LanClientJoinWizard } from "../../../components/network/lanQrModal/LanClientJoinWizard";
import {
	detectDualLanMasterConflict,
	type DiscoveredServerOption,
	discoverLanServerOptions,
} from "../../../components/network/lanQrModal/lanConnectionHelpers";
import { DenteBadge, DenteButton, DenteInput, DenteStatusBanner } from "../../../components/ui";
import { logger } from "../../../utils/logger";
import {
	readSavedBranchCachePreference,
	readSavedTopologyProfile,
	saveTopologyProfile,
} from "./preLoginTopologyStorage";

const DEFAULT_CLOUD_SERVER_ORIGIN = "https://app.dentecrm.ru";

function normalizeCloudServerOrigin(raw: string): string {
	const trimmed = raw.trim().replace(/\/+$/, "");
	if (!trimmed) return DEFAULT_CLOUD_SERVER_ORIGIN;
	const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
	try {
		const parsed = new URL(candidate);
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
			return DEFAULT_CLOUD_SERVER_ORIGIN;
		}
		return parsed.origin;
	} catch (err: unknown) {
		logger.warn("[PreLoginTopologyStep] Invalid cloud server origin, using default:", {
			raw,
			error: err instanceof Error ? err.message : String(err),
		});
		return DEFAULT_CLOUD_SERVER_ORIGIN;
	}
}

export interface PreLoginTopologyStepProps {
	readonly initialMode?: ClinicTopologyMode | undefined;
	readonly initialStandbyEnabled?: boolean | undefined;
	readonly initialBranchCacheEnabled?: boolean | undefined;
	readonly initialDetectedLanServers?: readonly DiscoveredServerOption[] | undefined;
	readonly onComplete: (profile: PreLoginTopologyProfile) => void;
	readonly onBack?: (() => void) | undefined;
	readonly compact?: boolean | undefined;
}

function renderModeIcon(mode: ClinicTopologyMode): React.ReactNode {
	if (mode === "solo_local") return <Laptop className="w-5 h-5 shrink-0" />;
	if (mode === "lan_server") return <Server className="w-5 h-5 shrink-0" />;
	if (mode === "lan_client") return <Monitor className="w-5 h-5 shrink-0" />;
	return <Cloud className="w-5 h-5 shrink-0" />;
}

export const PreLoginTopologyStep: React.FC<PreLoginTopologyStepProps> = ({
	initialMode,
	initialStandbyEnabled,
	initialBranchCacheEnabled,
	initialDetectedLanServers,
	onComplete,
	onBack,
	compact = false,
}) => {
	const isBrowserOnly =
		typeof window !== "undefined" && !window.denteDesktopNative;
	const [selectedMode, setSelectedMode] = useState<ClinicTopologyMode>(() => {
		if (initialMode) return initialMode;
		const saved = readSavedTopologyProfile();
		if (saved?.mode) return saved.mode;
		return isBrowserOnly ? "cloud_hybrid" : "solo_local";
	});
	const [standbyEnabled, setStandbyEnabled] = useState<boolean>(() => {
		if (typeof initialStandbyEnabled === "boolean") return initialStandbyEnabled;
		const saved = readSavedTopologyProfile();
		return Boolean(saved?.standbyEnabled);
	});
	const [branchCacheEnabled, setBranchCacheEnabled] = useState<boolean>(() => {
		if (typeof initialBranchCacheEnabled === "boolean") return initialBranchCacheEnabled;
		return readSavedBranchCachePreference();
	});
	const [cloudServerUrl, setCloudServerUrl] = useState<string>(() => {
		const saved = readSavedTopologyProfile();
		if (saved?.mode === "cloud_hybrid" && saved.serverOrigin) {
			return saved.serverOrigin;
		}
		return DEFAULT_CLOUD_SERVER_ORIGIN;
	});
	const [detectedLanServers, setDetectedLanServers] = useState<DiscoveredServerOption[]>(() =>
		initialDetectedLanServers ? [...initialDetectedLanServers] : [],
	);
	const [saving, setSaving] = useState(false);
	const [saveError, setSaveError] = useState<string | null>(null);

	// 08V §1.1: Silent LAN auto-discovery (<= 1.5s) to protect the user from creating a second DB on a 2nd PC.
	useEffect(() => {
		if (initialDetectedLanServers && initialDetectedLanServers.length > 0) return;
		const controller = new AbortController();
		void discoverLanServerOptions({
			timeoutMs: 1500,
			signal: controller.signal,
			excludeLoopback: true,
		})
			.then((found) => {
				if (controller.signal.aborted || found.length === 0) return;
				setDetectedLanServers(found);
			})
			.catch((err: unknown) => {
				logger.debug("[PreLoginTopologyStep] Silent LAN discovery skipped:", err);
			});
		return () => controller.abort();
	}, [initialDetectedLanServers]);

	const primaryDetectedLan = detectedLanServers[0] ?? null;
	const dualMasterConflict = detectDualLanMasterConflict(detectedLanServers);

	const handleConfirmSelection = async (overrideOrigin?: string | null) => {
		setSaving(true);
		setSaveError(null);
		try {
			const resolvedOrigin =
				overrideOrigin !== undefined
					? overrideOrigin
					: selectedMode === "lan_server" || selectedMode === "lan_client"
						? primaryDetectedLan?.origin || buildCanonicalLanHttpsOrigin({ preferLocalMdns: true })
						: selectedMode === "cloud_hybrid"
							? normalizeCloudServerOrigin(cloudServerUrl)
							: null;
			const saved = await saveTopologyProfile({
				mode: selectedMode,
				standbyEnabled: selectedMode === "lan_client" ? standbyEnabled : false,
				branchCacheEnabled: selectedMode === "cloud_hybrid" ? branchCacheEnabled : false,
				serverOrigin: resolvedOrigin,
			});
			onComplete(saved);
		} catch (err: unknown) {
			setSaveError(
				err instanceof Error
					? err.message
					: "Не удалось сохранить режим работы — данные клиники не затронуты. Нажмите «Повторить».",
			);
		} finally {
			setSaving(false);
		}
	};

	const isLanClientSelected = selectedMode === "lan_client";
	const isCloudHybridSelected = selectedMode === "cloud_hybrid";

	return (
		<div
			className={`flex flex-col min-h-0 flex-1 min-w-0 gap-3 sm:gap-4 ${compact ? "" : "p-0.5 sm:p-1"}`}
			data-testid="prelogin-topology-step"
		>
			<div className="space-y-1 shrink-0">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<h2 className="m-0 text-base sm:text-lg font-semibold tracking-tight text-[var(--ink)]">
						Как будет работать этот компьютер?
					</h2>
					<DenteBadge tone="neutral">Настройка места</DenteBadge>
				</div>
				<p className="m-0 text-xs sm:text-sm text-[var(--ink-muted)] leading-snug sm:leading-relaxed">
					Выберите подходящий вариант — его можно изменить позже в настройках клиники без потери данных.
				</p>
			</div>

			<div className="flex-1 min-h-0 overflow-y-auto space-y-2.5 sm:space-y-3 pr-0.5">
				{dualMasterConflict.hasConflict ? (
					<div data-testid="prelogin-dual-master-conflict-banner">
						<DenteStatusBanner
							tone="warning"
							message={`В сети клиники найдены два разных главных компьютера (${dualMasterConflict.distinctServers.map((s) => s.label).join(" и ")}). Не создавайте ещё одну базу — выберите нужный главный ПК и подключите кабинет по 6-значному коду.`}
							actionLabel="Выбрать главный ПК"
							onAction={() => setSelectedMode("lan_client")}
						/>
					</div>
				) : primaryDetectedLan && !isLanClientSelected ? (
					<div data-testid="prelogin-topology-lan-detected-banner">
						<DenteStatusBanner
							tone="info"
							message={`В сети клиники уже работает главный компьютер: ${primaryDetectedLan.label} — подключить этот кабинет по 6-значному коду?`}
							actionLabel="Подключить этот кабинет"
							onAction={() => setSelectedMode("lan_client")}
						/>
					</div>
				) : null}

				{saveError ? (
					<DenteStatusBanner
						tone="warning"
						message={saveError}
						actionLabel="Повторить"
						onAction={() => void handleConfirmSelection()}
					/>
				) : null}

				<div
					className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3"
					role="radiogroup"
					aria-label="Режим работы компьютера"
				>
					{CLINIC_TOPOLOGY_MODE_CATALOG.map((item) => {
						const isSelected = selectedMode === item.mode;
						return (
							<div
								key={item.mode}
								role="radio"
								aria-checked={isSelected}
								tabIndex={0}
								data-testid={`topology-mode-card-${item.mode}`}
								onClick={() => setSelectedMode(item.mode)}
								onKeyDown={(e) => {
									if (e.key === "Enter" || e.key === " ") {
										e.preventDefault();
										setSelectedMode(item.mode);
									}
								}}
								className={`min-h-[44px] rounded-xl border p-3 sm:p-4 text-left transition-colors cursor-pointer flex flex-col justify-between gap-2 outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] ${
									isSelected
										? "border-[var(--primary)] bg-[var(--paper)] shadow-xs"
										: "border-[var(--line)] bg-[var(--paper-soft)] hover:bg-[var(--paper)]"
								}`}
							>
								<div className="flex items-start justify-between gap-2.5">
									<div
										className={`w-9 h-9 rounded-lg inline-flex items-center justify-center shrink-0 ${
											isSelected
												? "bg-[var(--primary-soft,rgba(13,148,136,0.12))] text-[var(--primary)]"
												: "bg-[var(--paper)] border border-[var(--line)] text-[var(--ink-muted)]"
										}`}
									>
										{renderModeIcon(item.mode)}
									</div>
									<div className="flex items-center gap-1.5 shrink-0">
										<DenteBadge tone={isSelected ? "accent" : "neutral"}>
											{item.badge}
										</DenteBadge>
										{isSelected ? (
											<CheckCircle2
												className="w-4 h-4 text-[var(--primary)] shrink-0"
												aria-hidden="true"
											/>
										) : null}
									</div>
								</div>

								<div className="space-y-1 min-w-0">
									<div className="text-sm font-semibold text-[var(--ink)] leading-snug">
										{item.title}
									</div>
									<p className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed">
										{item.description}
									</p>
								</div>
							</div>
						);
					})}
				</div>

				{isLanClientSelected ? (
					<div
						className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3.5 sm:p-4 space-y-3"
						data-testid="prelogin-topology-lan-join-box"
					>
						<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-[var(--line)]">
							<div className="space-y-0.5 min-w-0">
								<div className="text-xs font-semibold text-[var(--ink)] inline-flex items-center gap-1.5">
									<HardDriveDownload className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />
									<span>Резервная копия на этом компьютере</span>
								</div>
								<p className="m-0 text-xs text-[var(--ink-muted)] leading-snug">
									Хранит свежую копию базы — при поломке главного компьютера клиника перейдёт на этот ПК за минуту.
								</p>
							</div>
							<DenteButton
								type="button"
								variant={standbyEnabled ? "secondary" : "ghost"}
								size="sm"
								aria-pressed={standbyEnabled}
								onClick={() => setStandbyEnabled((prev) => !prev)}
								data-testid="prelogin-topology-standby-toggle"
								className={`shrink-0 max-md:w-full ${
									standbyEnabled ? "border-[var(--primary)] font-semibold" : ""
								}`}
							>
								{standbyEnabled ? "Резервный ПК: включён" : "Сделать резервным ПК"}
							</DenteButton>
						</div>

						<div className="text-xs font-semibold text-[var(--ink)]">
							Подключение кабинета к главному компьютеру клиники
						</div>
						<LanClientJoinWizard
							initialOrigin={primaryDetectedLan?.origin || buildCanonicalLanHttpsOrigin({ preferLocalMdns: true })}
							initialDiscoveredServers={detectedLanServers}
							onConnected={(connectedOrigin) => {
								void handleConfirmSelection(connectedOrigin);
							}}
						/>
					</div>
				) : null}

				{isCloudHybridSelected ? (
					<div
						className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3.5 sm:p-4 space-y-3"
						data-testid="prelogin-topology-branch-cache-box"
					>
						<DenteInput
							id="prelogin-cloud-server-url"
							label="Адрес облачного сервера"
							type="url"
							value={cloudServerUrl}
							onChange={(e) => setCloudServerUrl(e.target.value)}
							placeholder={DEFAULT_CLOUD_SERVER_ORIGIN}
							className="font-mono"
							data-testid="prelogin-cloud-server-url-input"
						/>
						<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-2 border-t border-[var(--line)]">
							<div className="space-y-0.5 min-w-0">
								<div className="text-xs font-semibold text-[var(--ink)] inline-flex items-center gap-1.5">
									<ShieldCheck className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />
									<span>Локальный резерв филиала на случай отключения интернета</span>
								</div>
								<p className="m-0 text-xs text-[var(--ink-muted)] leading-snug">
									Сохраняет разрешённую квоту депозитов и очередь приёма на этом компьютере при обрыве связи.
								</p>
							</div>
							<DenteButton
								type="button"
								variant={branchCacheEnabled ? "secondary" : "ghost"}
								size="sm"
								aria-pressed={branchCacheEnabled}
								onClick={() => setBranchCacheEnabled((prev) => !prev)}
								data-testid="prelogin-topology-branch-cache-toggle"
								className={`shrink-0 max-md:w-full ${
									branchCacheEnabled ? "border-[var(--primary)] font-semibold" : ""
								}`}
							>
								{branchCacheEnabled ? "Локальный резерв: включён" : "Только облачный доступ"}
							</DenteButton>
						</div>
					</div>
				) : null}
			</div>

			<div className="shrink-0 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 pt-2.5 border-t border-[var(--line)]">
				{onBack ? (
					<DenteButton
						variant="ghost"
						size="md"
						onClick={onBack}
						leftIcon={<ArrowLeft className="w-4 h-4 shrink-0" />}
						className="max-sm:w-full"
						data-testid="prelogin-topology-back-btn"
					>
						Назад ко входу
					</DenteButton>
				) : (
					<span className="text-xs text-[var(--ink-muted)] hidden sm:inline">
						Выбор сохраняется для этого рабочего места.
					</span>
				)}

				{!isLanClientSelected ? (
					<DenteButton
						variant="primary"
						size="md"
						loading={saving}
						onClick={() => void handleConfirmSelection()}
						rightIcon={<ArrowRight className="w-4 h-4 shrink-0" />}
						className="max-sm:w-full max-sm:min-h-[48px] sm:ml-auto"
						data-testid="prelogin-topology-continue-btn"
					>
						Продолжить
					</DenteButton>
				) : (
					<DenteButton
						variant="secondary"
						size="md"
						loading={saving}
						onClick={() => void handleConfirmSelection()}
						className="max-sm:w-full max-sm:min-h-[48px] sm:ml-auto"
						data-testid="prelogin-topology-skip-join-btn"
					>
						Сохранить режим и перейти ко входу
					</DenteButton>
				)}
			</div>
		</div>
	);
};
