import React from "react";
import { buildCanonicalLanHttpsOrigin } from "@dental/shared";
import { QrCode, Radio, ShieldCheck, Wifi } from "lucide-react";
import { DenteSegmented, ResponsiveModalSurface } from "../ui";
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
	if (typeof document === "undefined") return null;

	const canonicalClientOrigin =
		c.lanInfo?.lanHttpsOrigin ||
		c.lanInfo?.lanMdnsOrigin ||
		buildCanonicalLanHttpsOrigin({
			ip: c.selectedIp || c.lanInfo?.primaryIp,
			clinicHexId: c.lanInfo?.clinicHexId,
			port: c.lanInfo?.httpsPort,
			preferLocalMdns: !c.lanInfo?.clinicHexId,
		});

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Сеть клиники и подключение"
			subtitle="Защищённое локальное подключение кабинетов без интернета"
			size="md"
			testId="lan-qr-connection-modal"
			headerActions={
				c.hasActiveHotspot ? (
					<span className="h-5 px-2 rounded-full text-xs font-medium bg-[var(--success-soft,rgba(16,185,129,0.12))] text-[var(--primary)] inline-flex items-center gap-1"><Radio className="w-3 h-3 animate-pulse" />Точка доступа</span>
				) : undefined
			}
			footer={
				<div className="flex items-center gap-2 text-xs text-[var(--ink-muted,var(--muted))]"><ShieldCheck className="w-4 h-4 text-[var(--primary)] shrink-0" /><span>Защищённое подключение по локальной сети клиники</span></div>
			}
		>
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
				<div className="p-4 space-y-3">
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
		</ResponsiveModalSurface>
	);
};
