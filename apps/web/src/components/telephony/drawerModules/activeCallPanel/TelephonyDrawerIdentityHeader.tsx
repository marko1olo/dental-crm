import { CalendarCheck, ChevronDown, Copy, UserCheck } from "lucide-react";
import React from "react";
import { showToast } from "../../../GlobalToast";
import { copyToClinicClipboard } from "../../../ui/CopyableValue.js";
import { DenteButton } from "../../../ui/DenteButton";
import { CHANNEL_BADGE_COLORS, type CallAttribution } from "../../telephonyAttribution";
import { IncomingCallerStatusBadge } from "../../incomingCallerCard/IncomingCallerStatusBadge";
import type { TelephonyPatientCategory } from "../../../../store/telephonyTypes";

export interface TelephonyDrawerIdentityHeaderProps {
	avatarColors: { bg: string; text: string };
	initials: string;
	callerName: string;
	isKnownPatient: boolean;
	patientCategory?: TelephonyPatientCategory;
	callAttribution: CallAttribution | null;
	formattedPhone: string;
	phone: string;
	showQuickBooking: boolean;
	onToggleQuickBooking: () => void;
	onOpenFullPatientView: () => void;
}

export function TelephonyDrawerIdentityHeader({
	avatarColors,
	initials,
	callerName,
	isKnownPatient,
	patientCategory = "Постоянный",
	callAttribution,
	formattedPhone,
	phone,
	showQuickBooking,
	onToggleQuickBooking,
	onOpenFullPatientView,
}: TelephonyDrawerIdentityHeaderProps): React.JSX.Element {
	return (
		<>
			{/* Patient Identity Block (Unified with IncomingCallerCard SSOT) */}
			<div className="p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex items-center gap-3">
				<div
					className="w-12 h-12 rounded-2xl flex items-center justify-center text-base font-black shrink-0 shadow-xs border border-[var(--line)]"
					style={{ backgroundColor: avatarColors.bg, color: avatarColors.text }}
				>
					{initials}
				</div>
				<div className="min-w-0 flex-1">
					<div className="flex items-center gap-1.5 flex-wrap">
						<h3 className="text-base font-bold text-[var(--ink)] truncate">{callerName}</h3>
						{isKnownPatient ? (
							<IncomingCallerStatusBadge
								isKnownPatient={true}
								resolvedCategory={patientCategory}
							/>
						) : (
							<span
								className="text-[10px] font-bold px-1.5 py-0.5 rounded-md shrink-0 inline-flex items-center gap-1"
								style={{
									backgroundColor: callAttribution ? CHANNEL_BADGE_COLORS[callAttribution.channelKey].bg : undefined,
									color: callAttribution ? CHANNEL_BADGE_COLORS[callAttribution.channelKey].text : undefined,
									border: callAttribution ? `1px solid ${CHANNEL_BADGE_COLORS[callAttribution.channelKey].border}` : undefined,
								}}
								data-testid="telephony-drawer-marketing-channel-badge"
								title={`Канал рекламы: ${callAttribution?.channelLabel || "ВАТС"}`}
							>
								{callAttribution ? callAttribution.channelLabel : "Новый лид"}
							</span>
						)}
					</div>
					<div className="flex items-center gap-2 mt-0.5 flex-wrap">
						<span className="font-mono font-bold text-xs text-[var(--primary-text)]">{formattedPhone}</span>
						<DenteButton
							variant="ghost"
							size="sm"
							type="button"
							onClick={() => {
								void copyToClinicClipboard(phone).then((copied) => {
									if (copied) {
										showToast("Номер телефона скопирован", "info");
									} else {
										showToast("Не удалось скопировать номер телефона", "warning");
									}
								});
							}}
							className="h-auto min-h-0 px-1 py-0 text-[10px] text-[var(--muted)] hover:text-[var(--ink)] underline"
							title="Скопировать номер"
						>
							<Copy size={11} />
							копировать
						</DenteButton>
					</div>
				</div>
			</div>

			{/* 2 Primary Direct Action Buttons (Miller's Law) */}
			<div className="flex items-center gap-2">
				<DenteButton
					variant="primary"
					size="md"
					type="button"
					onClick={onToggleQuickBooking}
					className="primary-button dnt-telephony-primary-btn flex-1 min-h-[44px] text-xs font-bold"
					title="Создать запись на приём (быстрые слоты)"
					data-testid="drawer-action-book"
				>
					<CalendarCheck size={15} />
					<span>Создать запись</span>
					<ChevronDown size={14} className={`transition-transform duration-200 ${showQuickBooking ? "rotate-180" : ""}`} />
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="md"
					type="button"
					onClick={onOpenFullPatientView}
					className="secondary-button flex-1 min-h-[44px] text-xs font-bold"
					title={isKnownPatient ? "Открыть карту пациента" : "Создать нового пациента"}
					data-testid="drawer-action-open-card"
				>
					<UserCheck size={15} className="text-[var(--primary-text)]" />
					<span>{isKnownPatient ? "Открыть карту" : "+ Новый пациент"}</span>
				</DenteButton>
			</div>
		</>
	);
}
