import React from "react";
import { buildCanonicalLanHttpsOrigin } from "@dental/shared";
import { QrCode, Radio, ShieldCheck, Wifi } from "lucide-react";
import { useClinicShellStore } from "../../store/useClinicShellStore";
import { DenteButton, DenteSegmented, ResponsiveModalSurface } from "../ui";
import type { DeviceRole } from "./lanQrEngine";
import { LanClientJoinWizard } from "./lanQrModal/LanClientJoinWizard";
import { LanConnectionActions } from "./lanQrModal/LanConnectionActions";
import { LanDeviceRoleTabs } from "./lanQrModal/LanDeviceRoleTabs";
import { LanQrCodeSvg } from "./lanQrModal/LanQrCodeSvg";
import { LanTelemetryStatus } from "./lanQrModal/LanTelemetryStatus";
import { LanTroubleshootingGuide } from "./lanQrModal/LanTroubleshootingGuide";
import { LanWizardModeTabs } from "./lanQrModal/LanWizardModeTabs";
import { useLanConnection } from "./lanQrModal/useLanConnection";

const LAN_PIN_ROTATE_ROLES = new Set([
	"owner",
	"system_admin",
	"head_doctor",
	"senior_admin",
	"admin",
	"administrator",
	"manager",
]);

export function canRotateLanAutoJoinPin(
	role?: string | null,
	clinicMode?: string | null,
): boolean {
	if (clinicMode === "solo_doctor") return true;
	if (!role) return false;
	return LAN_PIN_ROTATE_ROLES.has(role);
}

export interface LanQrConnectionModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly initialRole?: DeviceRole;
}

export const LanQrConnectionModal: React.FC<LanQrConnectionModalProps> = ({ isOpen, onClose, initialRole = "doctor" }) => {
	const c = useLanConnection(isOpen, initialRole, onClose);
	const selectedWorkspaceRole = useClinicShellStore((s) => s.selectedWorkspaceRole);
	const clinicMode = useClinicShellStore((s) => s.clinicMode);
	const canRotatePin = canRotateLanAutoJoinPin(selectedWorkspaceRole, clinicMode);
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
				<div className="px-4 pt-2 pb-1.5 border-b border-[var(--line)] bg-[var(--paper)] space-y-1.5 shrink-0">
					<LanWizardModeTabs mode={c.wizardMode} onChange={c.setWizardMode} />
					{c.wizardMode === "host" && (
						<DenteSegmented
							ariaLabel="Раздел настройки сети"
							fullWidth
							mobileLayout="grid2"
							size="sm"
							value={c.activeTab}
							onChange={c.setActiveTab}
							options={[
								{
									value: "qr",
									label: "QR и 6-значный код",
									shortLabel: "QR и код",
									icon: <QrCode className="w-3.5 h-3.5 shrink-0" />,
								},
								{
									value: "diagnostics",
									label: "Диагностика сети",
									shortLabel: "Диагностика",
									icon: <Wifi className="w-3.5 h-3.5 shrink-0" />,
								},
							]}
						/>
					)}
				</div>
				<div className="p-3 sm:px-5 sm:py-3 space-y-2.5">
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
							<LanQrCodeSvg
								qrSvg={c.qrResult.qrSvg}
								role={c.role}
								pairingPin={c.pairingPin}
								autoJoinPin={c.autoJoinPin}
								requiresAuth={c.requiresAuth}
								loading={c.loading}
								isRotatingPin={c.isRotatingPin}
								onRotateAutoJoinPin={canRotatePin ? () => void c.handleRotateAutoJoinPin() : undefined}
							/>
							{c.error && (
								<div
									role="alert"
									data-testid="lan-qr-error-banner"
									className="p-2.5 rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] text-xs text-[var(--bad-fg)] flex items-center justify-between gap-2"
								>
									<span>{c.error}</span>
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										onClick={() =>
											void (c.errorSource === "rotate" && canRotatePin
												? c.handleRotateAutoJoinPin()
												: c.handleRefreshToken())
										}
									>
										Повторить
									</DenteButton>
								</div>
							)}
							<LanTelemetryStatus pingMs={c.pingMs} showPing={false} connectedPeersCount={c.connectedPeersCount} formattedTime={c.formattedTime} isRefreshing={c.isRefreshing} onRefresh={c.handleRefreshToken} />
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
						<LanTroubleshootingGuide interfaces={c.lanInfo?.interfaces} pingMs={c.pingMs} showDetails={c.showHotspotDetails} onToggleDetails={() => c.setShowHotspotDetails(!c.showHotspotDetails)} />
					)}
				</div>
		</ResponsiveModalSurface>
	);
};
