/**
 * apps/web/src/components/telephony/TelephonyCallList.tsx
 *
 * DENTE Dental CRM — Telephony Studio: Master Call Log List.
 * Mandate 8b: Healthy modular component (~120-150 lines).
 */

import React, { useMemo, useState } from "react";
import {
	PhoneIncoming,
	PhoneMissed,
	PhoneOutgoing,
	Search,
	Volume2,
} from "lucide-react";
import {
	type CallHistoryItem,
	type PatientRecord,
	isUnhandledMissedCall,
} from "../../store/telephonyStore";
import {
	type TelephonyCatalogCall,
	type TelephonyFilterType,
	TELEPHONY_CALL_TYPES,
	TELEPHONY_FILTER_TABS,
	maskPhoneRu,
	formatCallDuration,
} from "./telephonyCatalogData";
import { TelephonyCallLogEmpty } from "./drawerModules/TelephonyCallLogEmpty";
import { TelephonyCallLogItem } from "./drawerModules/TelephonyCallLogItem";
import { DenteButton } from "../ui/DenteButton";
import type { TelephonyCallLogFilter } from "./drawerModules/telephonyDrawerTypes";

export interface TelephonyCallListProps {
	calls: TelephonyCatalogCall[];
	selectedCallId: string;
	onSelectCall: (id: string) => void;
	searchQuery: string;
	onSearchChange: (query: string) => void;
	activeFilter: TelephonyFilterType;
	onFilterChange: (filter: TelephonyFilterType) => void;
	activeMobileTab: "journal" | "dialer";
}

export const TelephonyCallList: React.FC<TelephonyCallListProps> = ({
	calls,
	selectedCallId,
	onSelectCall,
	searchQuery,
	onSearchChange,
	activeFilter,
	onFilterChange,
	activeMobileTab,
}) => {
	return (
		<div
			className={`dnt-telephony-journal-pane ${
				activeMobileTab === "journal" ? "" : "is-mobile-hidden"
			}`}
		>
			{/* Search & Filters */}
			<div className="p-3 border-b border-[var(--line)] bg-[var(--paper-strong)] space-y-2 shrink-0">
				<div className="relative flex items-center">
					<Search className="absolute left-3 w-4 h-4 text-[var(--ink-muted)] pointer-events-none" />
					<input
						type="text"
						value={searchQuery}
						onChange={(e) => onSearchChange(e.target.value)}
						placeholder="Поиск по номеру или ФИО..."
						data-testid="telephony-search-input"
						style={{ paddingLeft: "2.35rem" }}
						className="w-full pr-3 h-9 max-md:min-h-[44px] max-md:h-11 rounded-xl border border-[var(--line)] bg-[var(--paper)] text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:outline-hidden focus:ring-1 focus:ring-[var(--primary)] transition-all"
					/>
				</div>

				<div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
					{TELEPHONY_FILTER_TABS.map((tab) => (
						<DenteButton
							key={tab.id}
							variant={activeFilter === tab.id ? "secondary" : "ghost"}
							size="sm"
							type="button"
							onClick={() => onFilterChange(tab.id)}
							className={`px-2.5 py-1 h-7 max-md:min-h-[44px] min-h-0 text-xs font-medium rounded-lg border shrink-0 ${
								activeFilter === tab.id
									? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]"
									: "border-[var(--line)] bg-[var(--paper)] text-[var(--ink-secondary)] hover:bg-[var(--paper-secondary)]"
							}`}
						>
							{tab.label}
						</DenteButton>
					))}
				</div>
			</div>

			{/* Call List (iOS Phone Recents Style) */}
			<div className="flex-1 overflow-y-auto space-y-1.5 p-2 bg-[var(--paper)]">
				{calls.length === 0 ? (
					<div className="py-10 px-4 flex flex-col items-center text-center gap-2 text-[var(--ink-muted)]">
						<PhoneIncoming className="w-8 h-8 text-[var(--ink-muted)]/60" />
						<div className="text-sm font-semibold text-[var(--ink)]">Журнал звонков пуст</div>
						<p className="text-xs max-w-xs">
							Входящие и исходящие вызовы регистратуры отобразятся здесь автоматически. Для исходящего звонка переключитесь на вкладку «Набор».
						</p>
					</div>
				) : (
					calls.map((call) => {
						const isSelected = selectedCallId === call.id;
						const typeCfg = TELEPHONY_CALL_TYPES[call.callType];
						return (
							<DenteButton
								key={call.id}
								variant="secondary"
								size="md"
								type="button"
								onClick={() => onSelectCall(call.id)}
								data-testid={`call-item-${call.id}`}
								className={`w-full h-auto justify-start text-left p-3 rounded-xl items-start gap-3 border ${
									isSelected
										? "bg-[var(--paper-secondary)] border-[var(--primary)]/50 ring-1 ring-[var(--primary)]/30 text-[var(--ink)]"
										: "bg-[var(--paper-strong)] border-[var(--line)] hover:bg-[var(--paper-secondary)]/70 text-[var(--ink)]"
								}`}
							>
								<div className="mt-0.5 w-7 h-7 rounded-full flex items-center justify-center shrink-0 bg-[var(--paper-secondary)] border border-[var(--line)]">
									{typeCfg.isMissed ? (
										<PhoneMissed className="w-3.5 h-3.5 text-[var(--danger,#ef4444)]" />
									) : typeCfg.isIncoming ? (
										<PhoneIncoming className="w-3.5 h-3.5 text-[var(--primary)]" />
									) : (
										<PhoneOutgoing className="w-3.5 h-3.5 text-[var(--ink-secondary)]" />
									)}
								</div>

								<div className="flex-1 min-w-0">
									<div className="flex items-center justify-between gap-1 mb-0.5">
										<span className="text-sm font-semibold text-[var(--ink)] truncate">
											{call.callerName}
										</span>
										<span className="text-xs text-[var(--ink-muted)] shrink-0">
											{call.timestampText}
										</span>
									</div>
									<div className="text-xs text-[var(--ink-secondary)] font-mono truncate">
										{maskPhoneRu(call.phone)}
									</div>
									<div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
										<span className={`text-[11px] px-1.5 py-0.5 rounded-md font-medium border ${typeCfg.badgeClass}`}>
											{typeCfg.shortLabel}
										</span>
										{call.durationSeconds > 0 && (
											<span className="text-[11px] text-[var(--ink-muted)]">
												{formatCallDuration(call.durationSeconds)}
											</span>
										)}
										{call.hasRecording && (
											<span className="text-[11px] px-1.5 py-0.5 rounded-md bg-[var(--paper)] text-[var(--ink-secondary)] border border-[var(--line)] flex items-center gap-1">
												<Volume2 className="w-2.5 h-2.5" />
												Аудио
											</span>
										)}
									</div>
								</div>
							</DenteButton>
						);
					})
				)}
			</div>
		</div>
	);
};

export interface TelephonyCallLogListProps {
	callHistory: CallHistoryItem[];
	activeFilter: TelephonyCallLogFilter;
	patients?: PatientRecord[] | undefined;
	onQuickBookFromLog: (item: CallHistoryItem, matchedPatient: PatientRecord | null) => void;
	onCallbackFromLog: (item: CallHistoryItem, matchedPatient: PatientRecord | null) => void;
	onOpenPatientFromLog?: (item: CallHistoryItem, matchedPatient: PatientRecord | null) => void;
}

export function TelephonyCallLogList({
	callHistory,
	activeFilter,
	patients,
	onQuickBookFromLog,
	onCallbackFromLog,
	onOpenPatientFromLog,
}: TelephonyCallLogListProps): React.JSX.Element {
	const [expandedAudioId, setExpandedAudioId] = useState<string | null>(null);

	const filteredItems = useMemo(() => {
		if (activeFilter === "missed_unhandled") {
			return callHistory.filter(isUnhandledMissedCall);
		}
		if (activeFilter === "recorded") {
			return callHistory.filter((c) => Boolean(c.recordingUrl));
		}
		return callHistory;
	}, [callHistory, activeFilter]);

	if (filteredItems.length === 0) {
		return <TelephonyCallLogEmpty activeFilter={activeFilter} />;
	}

	return (
		<div className="space-y-2.5" data-testid="telephony-call-log-list">
			{filteredItems.map((item, idx) => (
				<TelephonyCallLogItem
					key={item.id || item.callId || `${item.phone}-${idx}`}
					item={item}
					idx={idx}
					patients={patients}
					isAudioOpen={expandedAudioId === (item.id || item.callId || `${item.phone}-${idx}`) || idx === 0}
					onToggleAudio={setExpandedAudioId}
					onQuickBook={onQuickBookFromLog}
					onCallback={onCallbackFromLog}
					onOpenPatient={onOpenPatientFromLog}
				/>
			))}
		</div>
	);
}
