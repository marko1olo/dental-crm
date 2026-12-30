import React from "react";
import { RefreshCw, ShieldCheck } from "lucide-react";
import { DenteButton } from "../../ui";
import type { DeviceRole } from "../lanQrEngine";

export interface LanQrCodeSvgProps {
	readonly qrSvg: string;
	readonly role: DeviceRole;
	readonly pairingPin?: string | null | undefined;
	readonly autoJoinPin?: string | null | undefined;
	readonly requiresAuth: boolean;
	readonly loading: boolean;
	readonly isRotatingPin?: boolean | undefined;
	readonly onRotateAutoJoinPin?: (() => void) | undefined;
}

export const LanQrCodeSvg: React.FC<LanQrCodeSvgProps> = ({
	qrSvg,
	role,
	pairingPin,
	autoJoinPin,
	requiresAuth,
	loading,
	isRotatingPin = false,
	onRotateAutoJoinPin,
}) => {
	return (
		<div className="flex flex-col items-center justify-center p-2.5 sm:p-3 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)]">
			<div className="mb-2 flex items-center justify-center">
				<span className="h-6 px-2.5 rounded-full text-xs font-medium inline-flex items-center bg-[var(--paper)] text-[var(--ink)] border border-[var(--line)] shadow-xs">
					{role === "doctor" ? "Врач у кресла" : "Ассистент"}
				</span>
			</div>
			<div data-preserve-white className="p-2 bg-white rounded-2xl shadow-sm border border-[var(--line)] flex items-center justify-center">
				{requiresAuth ? (
					<div className="w-[148px] h-[148px] sm:w-[144px] sm:h-[144px] flex flex-col items-center justify-center text-center p-2 text-[#090d16]">
						<ShieldCheck className="w-8 h-8 text-amber-500 mb-1" />
						<p className="text-xs font-semibold text-[#090d16] mb-1">
							Требуется авторизация
						</p>
						<p className="text-[11px] text-[#475569] leading-snug">
							Для генерации QR-кода сопряжения планшетов выполните вход на сервере клиники.
						</p>
					</div>
				) : loading ? (
					<div className="w-[148px] h-[148px] sm:w-[144px] sm:h-[144px] flex flex-col items-center justify-center text-[#090d16]">
						<RefreshCw className="w-7 h-7 animate-spin text-[#0f766e] mb-2" />
						<p className="text-xs font-medium">Определение LAN IP...</p>
					</div>
				) : (
					<div
						className="w-[148px] h-[148px] sm:w-[144px] sm:h-[144px] flex items-center justify-center [&>svg]:w-full [&>svg]:h-full [&>img]:w-full [&>img]:h-full"
						data-testid="lan-qr-svg-container"
					>
						<img
							src={`data:image/svg+xml;utf8,${encodeURIComponent(qrSvg)}`}
							alt="QR-код подключения LAN"
							className="w-full h-full object-contain"
						/>
					</div>
				)}
			</div>

			{(pairingPin || autoJoinPin) && !requiresAuth && (
				<div className="mt-2.5 flex flex-wrap items-center justify-center gap-2">
					{pairingPin && (
						<div
							data-testid="lan-qr-pin-display"
							className="px-3 py-1 rounded-xl bg-[var(--paper)] border border-[var(--line)] flex items-center gap-2 shadow-xs"
						>
							<span className="text-xs font-medium text-[var(--ink-muted,var(--muted))]">
								ПИН:
							</span>
							<span className="font-mono text-sm sm:text-base font-semibold text-[var(--primary-text)] tracking-widest tabular-nums">
								{pairingPin}
							</span>
						</div>
					)}
					{autoJoinPin && (
						<div
							data-testid="lan-auto-join-pin-display"
							aria-busy={isRotatingPin}
							className={`px-3 py-1 rounded-xl bg-[var(--paper)] border border-[var(--line)] flex items-center gap-2 shadow-xs transition-opacity ${isRotatingPin ? "opacity-60" : ""}`}
						>
							<span className="text-xs font-medium text-[var(--ink-muted,var(--muted))]">
								Код сети:
							</span>
							<span className="font-mono text-sm sm:text-base font-semibold text-[var(--ink)] tracking-widest tabular-nums">
								{isRotatingPin ? "Обновление…" : autoJoinPin}
							</span>
						</div>
					)}
					{onRotateAutoJoinPin && (
						<div className="w-full flex flex-col items-center gap-1 pt-0.5">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={isRotatingPin}
								onClick={onRotateAutoJoinPin}
								data-testid="lan-auto-join-rotate-btn"
								className="min-h-[44px] sm:min-h-[32px]"
								leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
							>
								Обновить код подключения
							</DenteButton>
							<p className="m-0 text-[11px] leading-snug text-center text-[var(--ink-muted,var(--muted))] max-w-[340px]">
								Уже подключённые компьютеры продолжат работать — новый код нужен только для новых устройств.
							</p>
						</div>
					)}
				</div>
			)}
		</div>
	);
};
