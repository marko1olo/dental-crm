import { ChevronDown, History, PhoneForwarded } from "lucide-react";
import React from "react";
import { isPlainRecord } from "../../lib/apiResponseHandler";
import { buildOrgScopedStorageKey } from "../../lib/orgScope";
import { clientLogger } from "../../services/logging/clientLogger";
import { CallAudioPlayer } from "./CallAudioPlayer";
import { DenteButton } from "../ui/DenteButton";
import type { CallOutcome, SpeechTranscriptUtterance } from "../../store/telephonyStore";

export interface TransferExtension {
	ext: string;
	label: string;
}

export const DEFAULT_TRANSFER_EXTENSIONS: TransferExtension[] = [
	{ ext: "101", label: "Кабинет 1 (Терапия)" },
	{ ext: "102", label: "Кабинет 2 (Хирургия)" },
	{ ext: "103", label: "Кабинет 3 (Ортопедия)" },
	{ ext: "104", label: "Ресепшн / Администратор" },
];

/**
 * Динамический резолвер внутренних линий клиники (Мандат DEF-TEL-05).
 * Привязывает добавочные номера к реальным кабинетам и врачам активной смены.
 */
export function resolveActiveClinicExtensions(custom?: TransferExtension[]): TransferExtension[] {
	if (custom && custom.length > 0) return custom;
	try {
		if (typeof window !== "undefined") {
			const rawShift = localStorage.getItem(buildOrgScopedStorageKey("dente_active_shift"));
			if (rawShift) {
				const shift: unknown = JSON.parse(rawShift);
				const activeDoctors = isPlainRecord(shift) ? Reflect.get(shift, "activeDoctors") : undefined;
				if (Array.isArray(activeDoctors) && activeDoctors.length > 0) {
					return activeDoctors.map((docItem: unknown, idx: number) => {
						const doc = isPlainRecord(docItem) ? docItem : {};
						const ext = typeof doc.ext === "string" ? doc.ext : String(101 + idx);
						const cabinet = typeof doc.cabinet === "string" ? doc.cabinet : "";
						const name = typeof doc.name === "string" ? doc.name : "Врач";
						return {
							ext,
							label: cabinet ? `${ext} Каб. ${cabinet}` : `${ext} ${name}`,
						};
					});
				}
			}
		}
	} catch (err: unknown) {
		clientLogger.warn("[IncomingCallPastHistory] Failed to parse active shift extensions", err);
	}

	return DEFAULT_TRANSFER_EXTENSIONS;
}

export interface OutcomeOption {
	action: CallOutcome;
	label: string;
}

export const DEFAULT_CALL_OUTCOMES: OutcomeOption[] = [
	{ action: "booked", label: "Записан на приём" },
	{ action: "callback_15m", label: "Перезвонить 15м" },
	{ action: "consultation", label: "Консультация" },
	{ action: "spam", label: "Спам / Ошибка" },
];

export interface IncomingCallTransferPanelProps {
	showTransferPanel: boolean;
	onToggleTransferPanel: () => void;
	transferType: "blind" | "attended";
	onSelectTransferType: (t: "blind" | "attended") => void;
	onStartTransfer: (ext: string, type: "blind" | "attended") => void;
	extensions?: TransferExtension[];
}

export function IncomingCallTransferPanel({
	showTransferPanel,
	onToggleTransferPanel,
	transferType,
	onSelectTransferType,
	onStartTransfer,
	extensions,
}: IncomingCallTransferPanelProps) {
	const activeExtensions = resolveActiveClinicExtensions(extensions);

	return (
		<div className="p-3 rounded-xl bg-[var(--paper-subtle,var(--paper-soft,#f8fafc))] border border-[var(--line,#e2e8f0)] space-y-2">
			<DenteButton
				variant="secondary"
				size="md"
				type="button"
				onClick={onToggleTransferPanel}
				leftIcon={<PhoneForwarded size={15} className="text-[var(--primary)]" />}
				rightIcon={<ChevronDown size={16} className={`transition-transform duration-200 ${showTransferPanel ? "rotate-180" : ""}`} />}
				className="w-full min-h-[40px] justify-between text-xs font-bold text-[var(--primary)]"
			>
				{showTransferPanel ? "Скрыть перевод" : "Перевод на врача"}
			</DenteButton>

			{showTransferPanel && (
				<div className="space-y-2 pt-1 animate-fade-in">
					<div className="flex items-center gap-1 bg-[var(--paper-strong,var(--paper,#ffffff))] rounded-lg p-1 border border-[var(--line,#e2e8f0)]">
						<DenteButton
							variant={transferType === "blind" ? "primary" : "ghost"}
							size="sm"
							type="button"
							onClick={() => onSelectTransferType("blind")}
							className="flex-1 min-h-[40px] font-bold text-xs"
						>
							Прямой перевод
						</DenteButton>
						<DenteButton
							variant={transferType === "attended" ? "primary" : "ghost"}
							size="sm"
							type="button"
							onClick={() => onSelectTransferType("attended")}
							className="flex-1 min-h-[40px] font-bold text-xs"
						>
							С консультацией
						</DenteButton>
					</div>

					<div className="grid grid-cols-4 gap-1.5">
						{activeExtensions.map((item) => (
							<DenteButton
								key={item.ext}
								variant="secondary"
								size="sm"
								type="button"
								onClick={() => onStartTransfer(item.ext, transferType)}
								className="min-h-[40px] h-auto p-1.5 flex-col font-bold text-xs truncate"
								title={`Перевести вызов на ${item.label}`}
							>
								<div className="font-mono text-xs font-bold leading-tight">{item.ext}</div>
								<div className="text-[10px] text-[var(--muted,#64748b)] truncate font-normal leading-tight mt-0.5">
									{item.label.replace(/^\d+\s*/, "")}
								</div>
							</DenteButton>
						))}
					</div>
				</div>
			)}
		</div>
	);
}

export interface IncomingCallOutcomePanelProps {
	showOutcomePanel: boolean;
	onToggleOutcomePanel: () => void;
	onRecordOutcome: (outcome: CallOutcome) => void;
	outcomes?: OutcomeOption[];
}

export function IncomingCallOutcomePanel({
	showOutcomePanel,
	onToggleOutcomePanel,
	onRecordOutcome,
	outcomes = DEFAULT_CALL_OUTCOMES,
}: IncomingCallOutcomePanelProps) {
	return (
		<div className="rounded-xl border border-[var(--line,#e2e8f0)] bg-[var(--paper-subtle,var(--paper-soft,#f8fafc))] overflow-hidden">
			<DenteButton
				variant="ghost"
				size="sm"
				type="button"
				onClick={onToggleOutcomePanel}
				leftIcon={<History size={13} className="text-[var(--primary)]" />}
				rightIcon={<ChevronDown size={14} className={`transition-transform duration-200 ${showOutcomePanel ? "rotate-180" : ""}`} />}
				className="w-full min-h-[40px] px-3 py-2 justify-between text-[11px] font-bold text-[var(--muted,#64748b)] hover:text-[var(--ink,#0f172a)]"
			>
				Фиксация исхода звонка
			</DenteButton>
			{showOutcomePanel && (
				<div className="p-2.5 pt-0 grid grid-cols-2 gap-1.5 animate-in fade-in">
					{outcomes.map((item) => (
						<DenteButton
							key={item.action}
							variant="secondary"
							size="sm"
							type="button"
							onClick={() => onRecordOutcome(item.action)}
							className="min-h-[40px] px-2 py-1.5 text-xs font-semibold"
						>
							{item.label}
						</DenteButton>
					))}
				</div>
			)}
		</div>
	);
}

export interface IncomingCallPastHistoryProps {
	isCallAnswered: boolean;
	showTransferPanel: boolean;
	onToggleTransferPanel: () => void;
	transferType: "blind" | "attended";
	onSelectTransferType: (t: "blind" | "attended") => void;
	onStartTransfer: (ext: string, type: "blind" | "attended") => void;
	showOutcomePanel: boolean;
	onToggleOutcomePanel: () => void;
	onRecordOutcome: (outcome: CallOutcome) => void;
	recordingUrl?: string | undefined;
	durationSeconds?: number | undefined;
	seed?: string | undefined;
	transcript?: SpeechTranscriptUtterance[] | undefined;
	className?: string | undefined;
}

export function IncomingCallPastHistory({
	isCallAnswered,
	showTransferPanel,
	onToggleTransferPanel,
	transferType,
	onSelectTransferType,
	onStartTransfer,
	showOutcomePanel,
	onToggleOutcomePanel,
	onRecordOutcome,
	recordingUrl,
	durationSeconds,
	seed,
	transcript,
	className = "",
}: IncomingCallPastHistoryProps) {
	return (
		<div className={`space-y-3.5 text-xs ${className}`}>
			{isCallAnswered && (
				<IncomingCallTransferPanel
					showTransferPanel={showTransferPanel}
					onToggleTransferPanel={onToggleTransferPanel}
					transferType={transferType}
					onSelectTransferType={onSelectTransferType}
					onStartTransfer={onStartTransfer}
				/>
			)}

			{recordingUrl && (
				<CallAudioPlayer
					recordingUrl={recordingUrl}
					durationSeconds={durationSeconds || 0}
					seed={seed}
					transcript={transcript}
				/>
			)}

			<IncomingCallOutcomePanel
				showOutcomePanel={showOutcomePanel}
				onToggleOutcomePanel={onToggleOutcomePanel}
				onRecordOutcome={onRecordOutcome}
			/>
		</div>
	);
}

export default IncomingCallPastHistory;
