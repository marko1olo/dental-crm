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
import { DenteInput } from "../ui/DenteInput";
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
	isAtsConnected?: boolean | undefined;
	onOpenAtsSettings?: (() => void) | undefined;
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
	isAtsConnected = true,
	onOpenAtsSettings,
}) => {
	return (
		<div
			className={`dnt-telephony-journal-pane ${
				activeMobileTab === "journal" ? "" : "is-mobile-hidden"
			}`}
		>
			{/* Search & Filters */}
			<div className="p-3 border-b border-[var(--line)] bg-[var(--paper-strong)] space-y-2 shrink-0">
				<DenteInput
					type="text"
					value={searchQuery}
					onChange={(e) => onSearchChange(e.target.value)}
					onClear={searchQuery ? () => onSearchChange("") : undefined}
					placeholder="Поиск по номеру или имени"
					data-testid="telephony-search-input"
					leftIcon={<Search className="w-4 h-4 shrink-0" />}
				/>

				<div
					role="tablist"
					aria-label="Фильтр звонков"
					className="p-1 bg-[var(--paper-soft)] border border-[var(--line-strong)]/70 rounded-xl flex items-center gap-1 overflow-x-auto no-scrollbar"
				>
					{TELEPHONY_FILTER_TABS.map((tab) => {
						const isActive = activeFilter === tab.id;
						return (
							<DenteButton
								key={tab.id}
								variant={isActive ? "secondary" : "ghost"}
								size="sm"
								role="tab"
								aria-selected={isActive}
								type="button"
								onClick={() => onFilterChange(tab.id)}
								className={`flex-1 min-w-max justify-center px-2.5 max-md:px-3 py-1 md:h-7 md:min-h-[28px] max-md:min-h-[44px] max-md:h-11 text-xs font-medium rounded-lg whitespace-nowrap ${
									isActive
										? "bg-[var(--paper)] border-[var(--line)] text-[var(--ink)] font-semibold shadow-xs"
										: "border-transparent bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
								}`}
							>
								{tab.label}
							</DenteButton>
						);
					})}
				</div>
			</div>

			{/* Call List (iOS Phone Recents Style) */}
			<div className="flex-1 overflow-y-auto flex flex-col space-y-1.5 p-2 bg-[var(--paper)]">
				{calls.length === 0 ? (
					<div className="flex-1 py-8 px-4 flex flex-col items-center justify-center text-center gap-2 text-[var(--ink-muted)]">
						<PhoneIncoming className="w-8 h-8 text-[var(--ink-muted)]/60" />
						<div className="text-sm font-semibold text-[var(--ink)]">Пока нет звонков</div>
						<p className="text-xs max-w-xs">
							{isAtsConnected
								? "Входящие и исходящие звонки появятся здесь автоматически."
								: "Подключите АТС, чтобы принимать звонки и звонить из карты пациента."}
						</p>
						{!isAtsConnected && onOpenAtsSettings && (
							<DenteButton
								type="button"
								variant="primary"
								size="md"
								onClick={onOpenAtsSettings}
								data-testid="telephony-empty-connect-ats-btn"
								className="mt-1 min-h-[44px] md:min-h-[36px] px-4 rounded-xl md:rounded-lg text-sm font-semibold"
							>
								Подключить АТС
							</DenteButton>
						)}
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
										<PhoneIncoming className="w-3.5 h-3.5 text-[var(--primary-text)]" />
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
