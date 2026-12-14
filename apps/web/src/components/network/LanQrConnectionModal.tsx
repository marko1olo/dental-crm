import React from "react";
import { createPortal } from "react-dom";
import { buildCanonicalLanHttpsOrigin } from "@dental/shared";
import { QrCode, Radio, ShieldCheck, Wifi, X } from "lucide-react";
import { DenteButton, DenteSegmented } from "../ui";
import type { DeviceRole } from "./lanQrEngine";
import { LanClientJoinWizard } from "./lanQrModal/LanClientJoinWizard";
import { LanConnectionActions } from "./lanQrModal/LanConnectionActions";
import { LanDeviceRoleTabs } from "./lanQrModal/LanDeviceRoleTabs";
import { LanQrCodeSvg } from "./lanQrModal/LanQrCodeSvg";
import { LanTelemetryStatus } from "./lanQrModal/LanTelemetryStatus";
import { LanTroubleshootingGuide } from "./lanQrModal/LanTroubleshootingGuide";
import { LanWizardModeTabs } from "./lanQrModal/LanWizardModeTabs";
import { useLanConnection } from "./lanQrModal/useLanConnection";

export interface LanQrConnectionModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly initialRole?: DeviceRole;
}

export const LanQrConnectionModal: React.FC<LanQrConnectionModalProps> = ({ isOpen, onClose, initialRole = "doctor" }) => {
	const c = useLanConnection(isOpen, initialRole, onClose);
	if (!isOpen || typeof document === "undefined") return null;

	const canonicalClientOrigin =
		c.lanInfo?.lanHttpsOrigin ||
		c.lanInfo?.lanMdnsOrigin ||
		buildCanonicalLanHttpsOrigin({
			ip: c.selectedIp || c.lanInfo?.primaryIp,
			clinicHexId: c.lanInfo?.clinicHexId,
			port: c.lanInfo?.httpsPort,
			preferLocalMdns: !c.lanInfo?.clinicHexId,
		});

	return createPortal(
		<div className="lan-qr-modal-overlay fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-[var(--backdrop,rgba(15,23,42,0.65))] backdrop-blur-xs" role="dialog" aria-modal="true" aria-labelledby="lan-qr-modal-title" data-testid="lan-qr-connection-modal" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
			<div className="relative w-full max-w-xl max-h-[90vh] sm:max-h-[92vh] flex flex-col rounded-t-[24px] rounded-b-none sm:rounded-2xl shadow-2xl border border-[var(--line)] overflow-hidden overflow-x-clip bg-[var(--paper)] text-[var(--ink)]">
				<div className="sm:hidden flex justify-center pt-2.5 pb-0.5 shrink-0"><div className="w-9 h-1 rounded-full bg-[var(--line)] pointer-events-none" /></div>
				<div className="min-h-[56px] px-4 sm:px-5 py-2.5 border-b border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-between gap-2 shrink-0">
					<div className="flex items-center gap-3 min-w-0">
						<div className="flex items-center justify-center w-9 h-9 rounded-xl bg-[var(--primary-soft,rgba(13,148,136,0.12))] text-[var(--primary)] shrink-0"><QrCode className="w-5 h-5" /></div>
						<div className="min-w-0 space-y-0.5">
							<h2 id="lan-qr-modal-title" className="text-sm sm:text-base font-semibold tracking-tight text-[var(--ink)] flex items-center gap-2 truncate">
								Сеть клиники и подключение
								{c.hasActiveHotspot && <span className="h-5 px-2 rounded-full text-xs font-medium bg-[var(--success-soft,rgba(16,185,129,0.12))] text-[var(--primary)] inline-flex items-center gap-1"><Radio className="w-3 h-3 animate-pulse" />Точка доступа</span>}
							</h2>
							<p className="text-xs text-[var(--ink-muted,var(--muted))] truncate">Защищённое локальное подключение кабинетов без интернета</p>
						</div>
					</div>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={onClose}
						data-testid="lan-qr-modal-close-btn"
						aria-label="Закрыть окно"
					>
						<X className="w-4 h-4 shrink-0" />
					</DenteButton>
				</div>
				<div className="px-5 pt-2.5 pb-2 border-b border-[var(--line)] bg-[var(--paper)] space-y-2 shrink-0">
					<LanWizardModeTabs mode={c.wizardMode} onChange={c.setWizardMode} />
					{c.wizardMode === "host" && (
						<DenteSegmented
							ariaLabel="Раздел настройки сети"
							size="sm"
							value={c.activeTab}
							onChange={c.setActiveTab}
							options={[
								{
									value: "qr",
									label: "QR и 6-значный код",
									icon: <QrCode className="w-3.5 h-3.5 shrink-0" />,
								},
								{
									value: "diagnostics",
									label: "Диагностика сети",
									icon: <Wifi className="w-3.5 h-3.5 shrink-0" />,
								},
							]}
						/>
					)}
				</div>
				<div className="p-4 overflow-y-auto space-y-3">
					{c.wizardMode === "client" ? (
						<LanClientJoinWizard
							initialOrigin={canonicalClientOrigin}
							initialRole={initialRole}
							onConnected={() => onClose()}
							onOpenDiagnostics={() => {
								c.setWizardMode("host");
								c.setActiveTab("diagnostics");
							}}
						/>
					) : c.activeTab === "qr" ? (
						<>
							<LanDeviceRoleTabs role={c.role} onRoleChange={c.handleRoleChange} />
							<LanQrCodeSvg qrSvg={c.qrResult.qrSvg} role={c.role} pairingPin={c.pairingPin} autoJoinPin={c.autoJoinPin} requiresAuth={c.requiresAuth} loading={c.loading} />
							<LanTelemetryStatus pingMs={c.pingMs} connectedPeersCount={c.connectedPeersCount} formattedTime={c.formattedTime} isRefreshing={c.isRefreshing} onRefresh={c.handleRefreshToken} />
							<LanConnectionActions
								connectionUrl={c.qrResult.connectionUrl}
								selectedIp={c.selectedIp}
								requiresAuth={c.requiresAuth}
								copied={c.copied}
								onCopyUrl={c.handleCopyUrl}
								physicalInterfaces={c.physicalInterfaces}
								primaryIp={c.lanInfo?.primaryIp}
								caDownloadUrl={c.caDownloadUrl}
								mobileConfigDownloadUrl={c.mobileConfigDownloadUrl}
								onSelectAdapter={c.handleSelectAdapter}
								onOpenDiagnostics={() => c.setActiveTab("diagnostics")}
							/>
						</>
					) : (
						<LanTroubleshootingGuide interfaces={c.lanInfo?.interfaces} showDetails={c.showHotspotDetails} onToggleDetails={() => c.setShowHotspotDetails(!c.showHotspotDetails)} />
					)}
				</div>
				<div className="h-14 px-5 border-t border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-between shrink-0">
					<div className="flex items-center gap-2 text-xs text-[var(--ink-muted,var(--muted))]"><ShieldCheck className="w-4 h-4 text-[var(--primary)] shrink-0" /><span>Защищённое подключение по локальной сети клиники</span></div>
				</div>
			</div>
		</div>,
		document.body,
	);
};
