import { Clock, PhoneIncoming, PhoneMissed, PhoneOutgoing } from "lucide-react";
import React from "react";
import { formatDurationTimer, formatPhoneDisplay } from "../../../store/telephonyStore";
import { DenteButton } from "../../ui/DenteButton";

export interface TelephonyCallLogItemHeaderProps {
	kind: "incoming" | "outgoing" | "missed";
	sla: { status: string; formattedCountdown: string };
	displayName: string;
	isKnown: boolean;
	phone: string;
	timeStr: string;
	durationSeconds?: number | undefined;
	onOpenPatient?: (() => void) | undefined;
}

export function TelephonyCallLogItemHeader({
	kind,
	sla,
	displayName,
	isKnown,
	phone,
	timeStr,
	durationSeconds,
	onOpenPatient,
}: TelephonyCallLogItemHeaderProps): React.JSX.Element {
	return (
		<div className="flex items-start justify-between gap-2">
			<div className="flex items-start gap-2.5 min-w-0">
				<div
					className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border mt-0.5 ${
						kind === "missed"
							? "bg-[var(--bad-bg)] border-[var(--bad-line)] text-[var(--bad-fg)]"
							: "bg-[var(--paper-strong)] border-[var(--line)] text-[var(--primary-text)]"
					}`}
				>
					{kind === "missed" ? (
						<PhoneMissed size={14} className="shrink-0 text-current" />
					) : kind === "outgoing" ? (
						<PhoneOutgoing size={14} className="shrink-0 text-current" />
					) : (
						<PhoneIncoming size={14} className="shrink-0 text-current" />
					)}
				</div>
				<div className="min-w-0">
					<div className="flex items-center gap-1.5 flex-wrap">
						<DenteButton
							variant="ghost"
							size="sm"
							type="button"
							onClick={onOpenPatient}
							className="h-auto min-h-0 px-0 py-0 text-xs font-bold text-[var(--ink)] hover:text-[var(--primary-text)] break-words text-left"
						>
							{displayName}
						</DenteButton>
						<span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-[var(--paper-strong)] border border-[var(--line)] text-[var(--muted)] shrink-0">
							{isKnown ? "В базе" : "Новый номер"}
						</span>
					</div>
					<div className="flex items-center gap-2 mt-0.5 text-[11px] text-[var(--muted)] flex-wrap">
						<span className="font-mono font-semibold text-[var(--ink)]">{formatPhoneDisplay(phone)}</span>
						<span>•</span>
						<span>{timeStr}</span>
						{typeof durationSeconds === "number" && durationSeconds > 0 && (
							<>
								<span>•</span>
								<span className="font-mono">{formatDurationTimer(durationSeconds)}</span>
							</>
						)}
					</div>
				</div>
			</div>

			{kind === "missed" && sla.status !== "not_required" ? (
				<span
					className={`shrink-0 px-2 py-0.5 rounded-md text-[10px] font-bold inline-flex items-center gap-1 border ${
						sla.status === "overdue_sla"
							? "bg-[var(--bad-bg)] border-[var(--bad-line)] text-[var(--bad-fg)]"
							: sla.status === "pending_within_sla"
								? "bg-[var(--warn-bg)] border-[var(--warn-border)] text-[var(--warn-fg)]"
								: "bg-[var(--paper-strong)] border-[var(--line)] text-[var(--muted)]"
					}`}
					data-testid="call-log-sla-badge"
				>
					<Clock size={10} className="shrink-0 text-current" />
					<span className="font-mono">
						{sla.status === "pending_within_sla" ? `SLA ${sla.formattedCountdown}` : sla.formattedCountdown}
					</span>
				</span>
			) : (
				<span className="shrink-0 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-[var(--paper-strong)] border border-[var(--line)] text-[var(--muted)]">
					{kind === "outgoing" ? "Исходящий" : "Принят"}
				</span>
			)}
		</div>
	);
}
