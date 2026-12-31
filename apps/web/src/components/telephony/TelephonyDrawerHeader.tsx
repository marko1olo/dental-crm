import { Check, MoreHorizontal, User, X } from "lucide-react";
import React, { useRef, useState } from "react";
import type { IncomingCallPayload, PatientUpcomingAppointmentSummary } from "../../store/telephonyTypes";
import type { CallAttribution } from "./telephonyAttribution";
import { TelephonyDrawerMoreMenu } from "./drawerModules/TelephonyDrawerMoreMenu";
import { DenteButton } from "../ui/DenteButton";

export * from "./drawerModules/TelephonyDrawerMoreMenu";

export interface TelephonyDrawerHeaderProps {
	onClose: () => void;
	isKnownPatient: boolean;
	callAttribution: CallAttribution | null;
	currentCall: IncomingCallPayload | null;
	isCapturingLead: boolean;
	onCaptureLead: () => void;
	upcomingAppointment: PatientUpcomingAppointmentSummary | null;
	onSendWhatsApp: () => void;
	onCopySms: () => void;
	smsCopied: boolean;
	isCallAnswered: boolean;
	onToggleTransferPanel: () => void;
	onToggleOutcomePanel: () => void;
	onOpenFullPatientView: () => void;
}

export function TelephonyDrawerHeader({
	onClose, isKnownPatient, callAttribution, currentCall, isCapturingLead,
	onCaptureLead, upcomingAppointment, onSendWhatsApp, onCopySms, smsCopied,
	isCallAnswered, onToggleTransferPanel, onToggleOutcomePanel, onOpenFullPatientView,
}: TelephonyDrawerHeaderProps) {
	const [showMoreMenu, setShowMoreMenu] = useState(false);
	const moreAnchorRef = useRef<HTMLDivElement | null>(null);

	return (
		<div className="shrink-0 p-4 border-b border-[var(--line)] flex items-center justify-between gap-3 bg-[var(--paper-soft)]">
			<div className="flex items-center gap-2">
				<User className="text-[var(--primary-text)] shrink-0" size={18} />
				<div>
					<h2 className="text-sm font-bold text-[var(--ink)] leading-none">Карточка звонящего</h2>
					{upcomingAppointment ? (
						<div className="flex items-center gap-1.5 mt-1">
							<span className="text-[10px] font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-950/70 border border-emerald-300 dark:border-emerald-800 px-1.5 py-0.5 rounded-full inline-flex items-center gap-1">
								<Check size={10} />
								Запись: {upcomingAppointment.formattedDate ? `${upcomingAppointment.formattedDate} в ${upcomingAppointment.formattedTime}` : "Визит запланирован"}
							</span>
						</div>
					) : (
						<p className="text-[10px] text-[var(--ink-muted)] mt-0.5">
							{isKnownPatient ? "Карта пациента найдена" : "Новый звонящий"}
						</p>
					)}
				</div>
			</div>

			<div className="flex items-center gap-1">
				<div ref={moreAnchorRef} className="relative">
					<DenteButton
						variant="ghost"
						size="md"
						type="button"
						onClick={() => setShowMoreMenu((prev) => !prev)}
						aria-expanded={showMoreMenu}
						aria-haspopup="menu"
						className="min-h-[44px] min-w-[44px] px-0 rounded-xl text-[var(--muted)] hover:text-[var(--ink)]"
						title="Дополнительные действия"
						aria-label="Дополнительные действия"
						leftIcon={<MoreHorizontal className="w-4 h-4 shrink-0 text-current" />}
					/>
					{showMoreMenu && (
						<TelephonyDrawerMoreMenu
							anchorRef={moreAnchorRef}
							isKnownPatient={isKnownPatient}
							callAttribution={callAttribution}
							currentCall={currentCall}
							isCapturingLead={isCapturingLead}
							onCaptureLead={onCaptureLead}
							upcomingAppointment={upcomingAppointment}
							onSendWhatsApp={onSendWhatsApp}
							onCopySms={onCopySms}
							smsCopied={smsCopied}
							isCallAnswered={isCallAnswered}
							onToggleTransferPanel={onToggleTransferPanel}
							onToggleOutcomePanel={onToggleOutcomePanel}
							onOpenFullPatientView={onOpenFullPatientView}
							onClose={() => setShowMoreMenu(false)}
						/>
					)}
				</div>

				<DenteButton
					variant="ghost"
					size="md"
					type="button"
					onClick={onClose}
					className="min-h-[44px] min-w-[44px] px-0 rounded-xl text-[var(--muted)] hover:text-[var(--ink)]"
					title="Закрыть боковую шторку (Esc)"
					aria-label="Закрыть шторку"
					leftIcon={<X className="w-4 h-4 shrink-0 text-current" />}
				/>
			</div>
		</div>
	);
}
