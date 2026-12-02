import { AlertCircle, Check, Sparkles, UserCheck, UserPlus } from "lucide-react";
import React from "react";
import type { IncomingCallPayload } from "../../../../store/telephonyStore";
import { DenteButton } from "../../../ui/DenteButton";
import type { CallAttribution } from "../../telephonyAttribution";

export interface TelephonyDrawerLeadAndPatientCreateProps {
	currentCall: IncomingCallPayload;
	isKnownPatient: boolean;
	callAttribution: CallAttribution | null;
	isCapturingLead: boolean;
	onCaptureLead: () => void;
	newPatientNameInput: string;
	onNewPatientNameChange: (val: string) => void;
	isCreatingPatient: boolean;
	onQuickCreatePatient: () => void;
}

export function TelephonyDrawerLeadAndPatientCreate({
	currentCall,
	isKnownPatient,
	callAttribution,
	isCapturingLead,
	onCaptureLead,
	newPatientNameInput,
	onNewPatientNameChange,
	isCreatingPatient,
	onQuickCreatePatient,
}: TelephonyDrawerLeadAndPatientCreateProps): React.JSX.Element | null {
	if (isKnownPatient) return null;

	return (
		<>
			{/* Unknown Caller: 1-Click Lead Capture */}
			{callAttribution && (
				<div
					className="p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--primary)]/25 space-y-2.5 shadow-xs"
					data-testid="telephony-drawer-lead-capture-card"
				>
					<div className="flex items-center justify-between gap-1 flex-wrap">
						<div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ink)]">
							<Sparkles size={14} className="text-amber-500 shrink-0" />
							<span>Захват в CRM-лиды</span>
						</div>
						<span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-[var(--paper-strong)] border border-[var(--line)]">
							{callAttribution.channelLabel}
						</span>
					</div>
					<DenteButton
						variant="primary"
						size="md"
						type="button"
						onClick={onCaptureLead}
						aria-busy={isCapturingLead}
						className="w-full min-h-[44px]"
						data-testid="drawer-action-capture-lead"
					>
						{currentCall.isLeadCaptured ? <Check size={15} /> : <UserPlus size={15} />}
						<span>
							{currentCall.isLeadCaptured
								? `Лид захвачен (${callAttribution.channelLabel})`
								: isCapturingLead
									? "Сохранение лида..."
									: `Захватить в лиды (${callAttribution.channelLabel})`}
						</span>
					</DenteButton>
				</div>
			)}

			{/* Unknown Caller: Quick Patient Creation (Secondary Action) */}
			<div className="p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2.5 shadow-xs">
				<div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ink)]">
					<AlertCircle size={14} className="text-[var(--ink-muted)] shrink-0" />
					<span>Быстрое создание нового пациента</span>
				</div>
				<div className="space-y-1.5">
					<input
						type="text"
						value={newPatientNameInput}
						onChange={(e) => onNewPatientNameChange(e.target.value)}
						placeholder="ФИО пациента (по умолчанию: Пациент + телефон)"
						className="w-full min-h-[40px] px-3 py-1.5 rounded-lg border border-[var(--line)] bg-[var(--paper-strong)] text-xs font-medium text-[var(--ink)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
						data-testid="drawer-new-patient-name-input"
						data-legacy-testid="popup-drawer-new-patient-name-input"
					/>
					<DenteButton
						variant="secondary"
						size="md"
						type="button"
						onClick={onQuickCreatePatient}
						aria-busy={isCreatingPatient}
						className="w-full min-h-[44px]"
						data-testid="drawer-quick-create-patient-btn"
						data-legacy-testid="popup-drawer-quick-create-patient-btn"
					>
						<UserCheck size={15} />
						<span>
							{isCreatingPatient ? "Создание карты..." : "+ Создать карту пациента"}
						</span>
					</DenteButton>
				</div>
			</div>
		</>
	);
}
