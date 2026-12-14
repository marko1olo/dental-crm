import React from "react";
import { Check, Copy, ExternalLink, HelpCircle, Radio, ShieldCheck } from "lucide-react";
import { DenteButton, DenteInput } from "../../ui";
import { formatAdapterDisplayName, type LanServerInterfaceItem } from "../lanQrEngine";

export interface LanConnectionActionsProps {
	readonly connectionUrl: string;
	readonly selectedIp: string;
	readonly requiresAuth: boolean;
	readonly copied: boolean;
	readonly onCopyUrl: () => void;
	readonly physicalInterfaces: readonly LanServerInterfaceItem[];
	readonly primaryIp?: string | undefined;
	readonly caDownloadUrl?: string | undefined;
	readonly mobileConfigDownloadUrl?: string | undefined;
	readonly onSelectAdapter: (ip: string) => void;
	readonly onOpenDiagnostics?: (() => void) | undefined;
}

export const LanConnectionActions: React.FC<LanConnectionActionsProps> = ({
	connectionUrl,
	selectedIp,
	requiresAuth,
	copied,
	onCopyUrl,
	physicalInterfaces,
	primaryIp,
	caDownloadUrl,
	mobileConfigDownloadUrl,
	onSelectAdapter,
	onOpenDiagnostics,
}) => {
	const displayUrl = requiresAuth ? "Требуется авторизация на сервере клиники" : connectionUrl;

	return (
		<div className="space-y-3">
			<div className="space-y-1.5">
				<div className="text-xs font-medium text-[var(--ink,#0f172a)] flex items-center justify-between">
					<label htmlFor="lan-connection-url-input">Прямая ссылка для браузера:</label>
					<span className="text-[11px] text-[var(--ink-muted,var(--muted,#64748b))]">
						IP: <span className="text-[var(--ink,#0f172a)] font-mono font-semibold">{selectedIp}</span>
					</span>
				</div>
				<div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
					<div className="flex-1 min-w-[200px]">
						<DenteInput
							id="lan-connection-url-input"
							type="text"
							readOnly
							value={displayUrl}
							className="font-mono text-xs"
							aria-label="Прямая ссылка для браузера"
						/>
					</div>
					<DenteButton
						variant="primary"
						size="md"
						onClick={onCopyUrl}
						data-testid="lan-qr-copy-url-btn"
						leftIcon={copied ? <Check className="w-4 h-4 shrink-0" /> : <Copy className="w-4 h-4 shrink-0" />}
					>
						{copied ? "Скопировано" : "Скопировать"}
					</DenteButton>
					{!requiresAuth && (
						<a
							href={connectionUrl}
							target="_blank"
							rel="noreferrer"
							data-testid="lan-qr-open-browser-btn"
							className="min-h-[44px] sm:h-9 px-3 rounded-lg text-xs font-medium bg-[var(--paper,#ffffff)] border border-[var(--line,#e2e8f0)] hover:bg-[var(--paper-soft,#f1f5f9)] text-[var(--ink,#0f172a)] inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors"
						>
							<ExternalLink className="w-4 h-4 text-[var(--teal,#0d9488)] shrink-0" />
							<span className="hidden sm:inline">Открыть</span>
						</a>
					)}
				</div>
			</div>

			{!requiresAuth && (caDownloadUrl || mobileConfigDownloadUrl) && (
				<div className="p-3 rounded-xl bg-[var(--paper-soft,#f8fafc)] border border-[var(--line,#e2e8f0)] space-y-2">
					<div className="flex items-center gap-1.5 text-xs font-medium text-[var(--ink,#0f172a)]">
						<ShieldCheck className="w-4 h-4 text-[var(--primary)] shrink-0" />
						<span>Сертификат доверия для планшета и ноутбука</span>
					</div>
					<p className="text-[11px] text-[var(--ink-muted,var(--muted,#64748b))] leading-relaxed m-0">
						Установите локальный корневой сертификат клиники, чтобы браузер и микрофон диктовки работали без предупреждений.
					</p>
					<div className="flex flex-wrap gap-2">
						{mobileConfigDownloadUrl && (
							<a
								href={mobileConfigDownloadUrl}
								target="_blank"
								rel="noreferrer"
								className="min-h-[44px] sm:h-8 px-3 rounded-lg text-xs font-medium bg-[var(--paper)] border border-[var(--line)] hover:bg-[var(--paper-card,var(--paper-soft))] text-[var(--ink)] inline-flex items-center gap-1.5 transition-colors"
							>
								<ExternalLink className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />
								<span>Профиль для iPad / iPhone</span>
							</a>
						)}
						{caDownloadUrl && (
							<a
								href={caDownloadUrl}
								target="_blank"
								rel="noreferrer"
								className="min-h-[44px] sm:h-8 px-3 rounded-lg text-xs font-medium bg-[var(--paper)] border border-[var(--line)] hover:bg-[var(--paper-card,var(--paper-soft))] text-[var(--ink)] inline-flex items-center gap-1.5 transition-colors"
							>
								<ExternalLink className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />
								<span>Сертификат для Windows / Android</span>
							</a>
						)}
					</div>
				</div>
			)}

			{physicalInterfaces.length > 1 && (
				<div className="p-3 rounded-xl bg-[var(--paper-soft,#f8fafc)] border border-[var(--line,#e2e8f0)] space-y-2">
					<div className="text-xs font-medium text-[var(--ink,#0f172a)] flex items-center gap-1.5">
						<Radio className="w-3.5 h-3.5 text-[var(--teal,#0d9488)]" />
						<span>Активный сетевой адаптер:</span>
					</div>
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
						{physicalInterfaces.map((iface) => {
							const isSelected = selectedIp === iface.address;
							const formatted = formatAdapterDisplayName(iface, iface.address === primaryIp);
							return (
								<DenteButton
									key={`${iface.name}-${iface.address}`}
									variant={isSelected ? "secondary" : "ghost"}
									size="md"
									onClick={() => onSelectAdapter(iface.address)}
									className={`h-auto min-h-[44px] p-2.5 text-left flex-col items-stretch justify-between ${
										isSelected ? "border-[var(--primary)] shadow-xs" : "border border-[var(--line)] bg-[var(--paper)]"
									}`}
								>
									<div className="flex items-center justify-between w-full">
										<span className="font-mono font-medium text-[var(--teal,#0d9488)]">{iface.address}</span>
										<span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--paper-soft,#f1f5f9)] text-[var(--muted,#64748b)] border border-[var(--line,#e2e8f0)]">{formatted.tag}</span>
									</div>
									<span className="text-[11px] text-[var(--muted,#64748b)] truncate mt-1 w-full text-left">{iface.name}</span>
								</DenteButton>
							);
						})}
					</div>
				</div>
			)}

			{onOpenDiagnostics && (
				<div className="p-3 rounded-xl bg-[var(--paper-soft,#f8fafc)] border border-[var(--line,#e2e8f0)] flex items-center justify-between gap-3">
					<div className="flex items-center gap-2.5">
						<HelpCircle className="w-4 h-4 text-[var(--teal,#0d9488)] shrink-0" />
						<span className="text-xs text-[var(--ink,#0f172a)]">Планшет не открывает адрес сервера?</span>
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onOpenDiagnostics}
					>
						Решение проблемы
					</DenteButton>
				</div>
			)}
		</div>
	);
};
