import { CalendarCheck, MoreHorizontal, PhoneCall, PhoneForwarded, UserCheck } from "lucide-react";
import React, { useRef } from "react";
import { IncomingCallBadgeMoreMenu } from "../IncomingCallBadgeMoreMenu";
import { initiateOutboundCall } from "../initiateOutboundCall";
import { DenteButton } from "../../ui/DenteButton";
import type { IncomingCallActionFooterProps } from "./types";

export function IncomingCallActionFooter({
	ctrl,
}: IncomingCallActionFooterProps): React.JSX.Element | null {
	const {
		currentCall,
		isKnownPatient,
		callAttribution,
		isCapturingLead,
		quickSlots,
		upcomingAppointment,
		smsCopied,
		isCallAnswered,
		isMuted,
		isDndActive,
		showBadgeMoreMenu,
		setShowBadgeMoreMenu,
		setShowTransferPanel,
		setShowOutcomePanel,
		handleQuickBook,
		handleToggleCardDrawer,
		handleCaptureLead,
		handleSendWhatsAppConfirmation,
		handleCopySmsConfirmation,
		handleCopyPhone,
		handleStartQuickCreateFromMenu,
		toggleMute,
		handleToggleDnd,
		handleOpenFullPatientView,
		handleRecordOutcome,
		handleAnswerCall,
	} = ctrl;

	const moreAnchorRef = useRef<HTMLDivElement | null>(null);
	if (!currentCall) return null;

	const handleCallback = () => {
		void initiateOutboundCall({
			phone: currentCall.phone,
			patientId: currentCall.patientId,
			patientName: currentCall.patientName,
		});
	};

	return (
		<div className="flex flex-col gap-2 pt-1.5 border-t border-[var(--line)]" data-testid="incoming-call-action-footer">
			{/* Action Buttons Row: Strictly 1 Primary CTA button (var(--primary)) + neutral secondary actions */}
			<div className="flex items-center gap-1.5 sm:gap-2">
				{/* 1. Primary CTA: Single teal button for instant booking */}
				<DenteButton
					variant="primary"
					size="md"
					type="button"
					onClick={() => handleQuickBook("today_standard")}
					className="primary-button flex-1 min-h-[44px] md:min-h-[38px] text-xs md:text-sm font-bold"
					title={
						isKnownPatient
							? "Записать пациента на приём"
							: "Создать пациента и записать"
					}
					data-testid="badge-action-book"
				>
					<CalendarCheck size={16} className="shrink-0 text-white" />
					<span>{isKnownPatient ? "Записать на приём" : "Создать и записать"}</span>
				</DenteButton>

				{/* 2. Secondary: 1-click callback */}
				<DenteButton
					variant="secondary"
					size="md"
					type="button"
					onClick={handleCallback}
					className="secondary-button min-h-[44px] min-w-[44px] md:min-h-[38px] text-xs font-bold shrink-0"
					title="Перезвонить пациенту"
					data-testid="badge-action-callback"
				>
					<PhoneForwarded
						size={15}
						className="shrink-0 text-current"
					/>
					<span className="hidden sm:inline">Перезвонить</span>
				</DenteButton>

				{/* 3. Secondary: Open / Create Patient Card */}
				<DenteButton
					variant="secondary"
					size="md"
					type="button"
					onClick={handleToggleCardDrawer}
					className="secondary-button min-h-[44px] min-w-[44px] md:min-h-[38px] text-xs font-bold shrink-0"
					title={isKnownPatient ? "Открыть карту пациента" : "Создать карту пациента"}
					aria-label={isKnownPatient ? "Открыть карту пациента" : "Создать карту пациента"}
					data-testid="badge-action-card"
				>
					<UserCheck size={15} className="shrink-0 text-current" />
					<span className="hidden sm:inline">{isKnownPatient ? "Карта" : "+ Карта"}</span>
				</DenteButton>

				{/* 4. More Actions Button */}
				<div ref={moreAnchorRef} className="relative shrink-0" data-badge-more-container="true">
					<DenteButton
						variant="secondary"
						size="md"
						type="button"
						onClick={() => setShowBadgeMoreMenu((prev) => !prev)}
						aria-expanded={showBadgeMoreMenu}
						aria-haspopup="menu"
						className="icon-button min-h-[44px] min-w-[44px] md:min-h-[38px] md:min-w-[38px] md:h-9 md:w-9 px-0 rounded-xl"
						title="Дополнительные действия"
						aria-label="Дополнительные действия"
						data-testid="badge-more-menu-btn"
					>
						<MoreHorizontal size={18} />
					</DenteButton>

					{showBadgeMoreMenu && (
						<IncomingCallBadgeMoreMenu
							anchorRef={moreAnchorRef}
							isKnownPatient={isKnownPatient}
							callAttribution={callAttribution}
							currentCall={currentCall}
							isCapturingLead={isCapturingLead}
							onCaptureLead={handleCaptureLead}
							onQuickBook={handleQuickBook}
							quickSlots={quickSlots}
							upcomingAppointment={upcomingAppointment}
							onSendWhatsApp={handleSendWhatsAppConfirmation}
							onCopySms={handleCopySmsConfirmation}
							smsCopied={smsCopied}
							onCopyPhone={handleCopyPhone}
							isCallAnswered={isCallAnswered}
							onToggleTransferPanel={() => {
								setShowTransferPanel((p) => !p);
								handleToggleCardDrawer();
							}}
							onQuickCreatePatient={handleStartQuickCreateFromMenu}
							isMuted={isMuted}
							onToggleMute={toggleMute}
							isDndActive={isDndActive}
							onToggleDnd={handleToggleDnd}
							onToggleOutcomePanel={() => {
								setShowOutcomePanel((p) => !p);
								handleToggleCardDrawer();
							}}
							onOpenFullPatientView={handleOpenFullPatientView}
							onClose={() => setShowBadgeMoreMenu(false)}
							onRecordOutcome={handleRecordOutcome}
						/>
					)}
				</div>
			</div>
		</div>
	);
}

export default IncomingCallActionFooter;
