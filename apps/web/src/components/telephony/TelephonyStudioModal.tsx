/**
 * apps/web/src/components/telephony/TelephonyStudioModal.tsx
 *
 * DENTE Dental CRM — Telephony Studio & Calls Journal SSOT Modal.
 * Red Team Inquisitor Edition: Exactly 1 Primary CTA (var(--primary)), 0 Disabled Locks, Apple HIG (390x844).
 * Mandates: 8b (Sweet Spot 350-430 lines), 8e (Doctor Autonomy), 8am (Single CTA), 8x (Domain Purity).
 */

import React, { useState, useMemo, useCallback, useEffect, useRef } from "react";
import {
	Phone, PhoneCall, X, Delete, User, MessageCircle, AlertTriangle, Calendar, Check,
} from "lucide-react";
import {
	type TelephonyCatalogCall, type TelephonyCallApiRecord, type TelephonyCallType, type TelephonyFilterType, TELEPHONY_CATALOG_DATA,
	TELEPHONY_CALL_TYPES, DIALPAD_KEYS, formatPhoneRu, getWhatsAppUrl, playSafeWebAudioTone,
	triggerOpenPatientCard, triggerBookAppointment, triggerCreatePatient,
	resolveCanonicalCallType,
} from "./telephonyCatalogData";
export type { TelephonyCallApiRecord } from "./telephonyCatalogData";
import { TelephonyCallList } from "./TelephonyCallList";
import { CallAudioPlayer } from "./CallAudioPlayer";
import { initiateOutboundCall } from "./initiateOutboundCall";
import { showToast } from "../GlobalToast";
import { useAppStore } from "../../store/appStore";
import { useScheduleStore } from "../../store/scheduleStore";
import { useTelephonyStore } from "../../store/telephonyStore";
import { useUiSurfaceStore } from "../../store/uiSurfaceStore";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";
if (typeof document !== "undefined") {
	import("./styles/telephonyStudio.css");
}

export const QUICK_NOTE_PRESETS = [
	"Записан на приём", "Уточнение стоимости", "Острая боль", "Перезвонить после 18:00",
] as const;

export interface TelephonyStudioHeaderProps {
	activeLineId?: string | number | null;
	isWsConnected?: boolean | undefined;
	activeMobileTab: "journal" | "dialer";
	onTabChange: (tab: "journal" | "dialer") => void;
	onClose: () => void;
}

export const TelephonyStudioHeader: React.FC<TelephonyStudioHeaderProps> = ({
	activeLineId, isWsConnected = false, activeMobileTab, onTabChange, onClose,
}) => (
	<>
		<div className="sm:hidden flex justify-center pt-2 pb-1">
			<div className="dnt-telephony-mobile-drag-handle" />
		</div>
		<div className="dnt-telephony-header">
			<div className="flex items-center gap-2.5 min-w-0">
				<div className="w-8 h-8 rounded-lg bg-[var(--teal-soft)] text-[var(--primary-text)] flex items-center justify-center font-bold shrink-0">
					<Phone className="w-4 h-4" />
				</div>
				<div className="min-w-0">
					<h2 className="dnt-telephony-header-title truncate">
						<span className="sm:hidden">Звонки</span>
						<span className="hidden sm:inline">Телефония и журнал звонков</span>
					</h2>
					<div
						className="dnt-telephony-header-status truncate"
						data-testid="telephony-studio-connection-status"
						aria-label={isWsConnected ? `Линия ${activeLineId || "1"}: онлайн (АТС подключена)` : `Линия ${activeLineId || "1"}: нет связи с АТС`}
					>
						<span className={`dnt-telephony-status-dot ${isWsConnected ? "" : "!bg-[var(--muted)]"}`} aria-hidden="true" />
						<span className="sm:hidden" aria-hidden="true">{isWsConnected ? "Онлайн" : "Офлайн"}</span>
						<span className="hidden sm:inline" aria-hidden="true">
							{isWsConnected
								? `Линия ${activeLineId || "1"}: онлайн (АТС подключена)`
								: `Линия ${activeLineId || "1"}: нет связи с АТС`}
						</span>
					</div>
				</div>
			</div>

			<div className="flex items-center gap-2 shrink-0">
				<div className="flex sm:hidden bg-[var(--paper-secondary,#f1f5f9)] p-0.5 rounded-lg border border-[var(--line)]">
					<DenteButton variant={activeMobileTab === "journal" ? "secondary" : "ghost"} size="sm" type="button" onClick={() => onTabChange("journal")} className={`px-3 py-1.5 h-auto min-h-[44px] text-xs font-semibold rounded-md ${activeMobileTab === "journal" ? "bg-[var(--paper-strong)] text-[var(--ink)] shadow-xs border-[var(--line)]" : "bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] border-transparent"}`}>
						Журнал
					</DenteButton>
					<DenteButton variant={activeMobileTab === "dialer" ? "secondary" : "ghost"} size="sm" type="button" onClick={() => onTabChange("dialer")} className={`px-3 py-1.5 h-auto min-h-[44px] text-xs font-semibold rounded-md ${activeMobileTab === "dialer" ? "bg-[var(--paper-strong)] text-[var(--ink)] shadow-xs border-[var(--line)]" : "bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] border-transparent"}`}>
						Набор
					</DenteButton>
				</div>
				<DenteButton
					variant="secondary"
					size="sm"
					type="button"
					onClick={onClose}
					data-testid="telephony-studio-close-btn"
					aria-label="Закрыть студию телефонии"
					leftIcon={<X className="w-4 h-4" />}
					className="w-8 h-8 max-md:min-w-[44px] max-md:min-h-[44px] min-h-0 px-0 rounded-lg text-[var(--ink-muted)] hover:text-[var(--ink)]"
				/>
			</div>
		</div>
	</>
);

export interface TelephonySoftphoneDialpadProps {
	dialedNumber: string;
	onDigitClick: (digit: string) => void;
	onBackspace: () => void;
}

export const TelephonySoftphoneDialpad: React.FC<TelephonySoftphoneDialpadProps> = ({
	dialedNumber, onDigitClick, onBackspace,
}) => {
	const handlePress = useCallback((digit: string) => {
		playSafeWebAudioTone(600, 100);
		onDigitClick(digit);
	}, [onDigitClick]);

	return (
		<div className="bg-[var(--paper-strong)] border border-[var(--line)] rounded-xl p-2.5 sm:p-3 shadow-xs">
			<div className="flex items-center justify-between mb-2 px-1">
				<span className="text-xs font-semibold text-[var(--ink-muted)]">Быстрый набор</span>
				<div className="flex items-center gap-2">
					<DenteInput
						type="text"
						readOnly
						value={dialedNumber ? formatPhoneRu(dialedNumber) : ""}
						placeholder="Номер абонента..."
						data-testid="telephony-dialed-display"
						containerClassName="w-44 shrink-0"
						className="text-right font-mono font-semibold bg-transparent border-transparent shadow-none"
					/>
					{dialedNumber && (
						<DenteButton variant="ghost" size="sm" type="button" onClick={onBackspace} aria-label="Стереть" leftIcon={<Delete className="w-4 h-4" />} className="h-7 w-7 min-w-0 min-h-0 px-0 text-[var(--ink-muted)] hover:text-[var(--ink)]" />
					)}
				</div>
			</div>
			<div className="grid grid-cols-3 gap-1.5 max-w-[280px] mx-auto">
				{DIALPAD_KEYS.map((keyDef) => (
					<DenteButton key={keyDef.digit} variant="secondary" size="md" type="button" onClick={() => handlePress(keyDef.digit)} data-testid={`dialpad-key-${keyDef.digit}`} className="dnt-telephony-dialpad-btn h-auto flex-col">
						<span className="dnt-telephony-dialpad-digit">{keyDef.digit}</span>
						{keyDef.sub && <span className="dnt-telephony-dialpad-sub">{keyDef.sub}</span>}
					</DenteButton>
				))}
			</div>
		</div>
	);
};

export interface TelephonyCallHistoryListProps {
	selectedCall?: TelephonyCatalogCall | undefined;
	callNote: string;
	onCallNoteChange: (note: string) => void;
	onOpenCard: () => void;
	onCallPatient?: (() => void) | undefined;
}

export const TelephonyCallHistoryList: React.FC<TelephonyCallHistoryListProps> = ({
	selectedCall, callNote, onCallNoteChange, onOpenCard, onCallPatient,
}) => {
	if (!selectedCall) {
		return (
			<div className="p-8 text-center text-sm text-[var(--ink-muted)] bg-[var(--paper-strong)] border border-[var(--line)] rounded-xl">
				Выберите звонок из списка для просмотра деталей
			</div>
		);
	}

	return (
		<div className="bg-[var(--paper-strong)] border border-[var(--line)] rounded-xl p-3 sm:p-3.5 shadow-xs space-y-2.5">
			<div className="flex items-start justify-between gap-3">
				<div>
					<div className="flex items-center gap-2 mb-1">
						<span className="text-xs px-2 py-0.5 rounded-md bg-[var(--teal-soft)] text-[var(--primary-text)] font-semibold border border-[var(--teal-border)]">
							{selectedCall.patientCategory}
						</span>
						{selectedCall.balanceRub !== 0 && (
							<span className={`text-xs px-2 py-0.5 rounded-md font-medium border ${selectedCall.balanceRub < 0 ? "bg-[var(--danger-soft)] text-[var(--danger)] border-[var(--danger)]/20" : "bg-[var(--success-soft)] text-[var(--success-ink)] border-[var(--success-line)]"}`}>
								{selectedCall.balanceRub < 0 ? `Долг: ${Math.abs(selectedCall.balanceRub)} ₽` : `Баланс: +${selectedCall.balanceRub} ₽`}
							</span>
						)}
					</div>
					<h3 className="text-base font-bold text-[var(--ink)] leading-tight">{selectedCall.callerName}</h3>
					<div className="text-sm font-mono text-[var(--ink-muted)]">{formatPhoneRu(selectedCall.phone)}</div>
				</div>
				<div className="flex items-center gap-2 shrink-0">
					{onCallPatient && (
						<DenteButton variant="secondary" size="sm" type="button" onClick={onCallPatient} data-testid="telephony-call-patient-btn" title="Позвонить" aria-label="Позвонить" leftIcon={<Phone className="w-4 h-4" />} className="h-8 w-8 min-w-0 min-h-0 px-0 rounded-lg text-[var(--ink-muted)] hover:text-[var(--primary-text)]" />
					)}
					<a href={getWhatsAppUrl(selectedCall.phone)} target="_blank" rel="noreferrer" className="p-2 rounded-lg bg-[var(--paper-secondary,#f1f5f9)] hover:bg-[var(--line)] text-[var(--ink-muted)] hover:text-emerald-600 transition-colors cursor-pointer" title="Написать в WhatsApp">
						<MessageCircle className="w-4 h-4" />
					</a>
					<DenteButton variant="secondary" size="sm" type="button" onClick={onOpenCard} data-testid="telephony-open-patient-card-btn" leftIcon={<User className="w-3.5 h-3.5" />} className="h-8 px-3 rounded-lg text-xs font-semibold">
						{selectedCall.patientId ? "Карта" : "Создать"}
					</DenteButton>
				</div>
			</div>

			{selectedCall.somaticAlert && (
				<div className="p-2.5 rounded-lg bg-[var(--danger-soft,#ef44441a)] border border-[var(--danger,#ef4444)]/20 flex items-center gap-2 text-xs text-[var(--danger,#ef4444)] font-medium">
					<AlertTriangle className="w-4 h-4 shrink-0" />
					<span>Соматический стоп-фактор: {selectedCall.somaticAlert}</span>
				</div>
			)}
			{selectedCall.clinicalNote && (
				<div className="text-xs text-[var(--ink-secondary,#475569)] bg-[var(--paper-secondary,#f1f5f9)] p-2.5 rounded-lg border border-[var(--line-subtle,#e2e8f0)]">
					<span className="font-semibold text-[var(--ink)]">Анамнез / приём: </span>
					{selectedCall.clinicalNote}
				</div>
			)}
			{selectedCall.aiSummary && (
				<div
					data-testid="telephony-call-ai-summary"
					className="text-xs text-[var(--ink)] bg-[var(--teal-surface)] p-2.5 rounded-lg border border-[var(--teal-border)]"
				>
					<span className="font-semibold text-[var(--primary-text)]">Краткое резюме звонка: </span>
					{selectedCall.aiSummary}
				</div>
			)}
			{((selectedCall.hasRecording && selectedCall.recordingUrl) || (selectedCall.transcript && selectedCall.transcript.length > 0)) && (
				<div className="pt-1">
					<CallAudioPlayer
						recordingUrl={selectedCall.recordingUrl}
						eventId={selectedCall.id}
						durationSeconds={selectedCall.durationSeconds}
						transcript={selectedCall.transcript}
					/>
				</div>
			)}
			<div className="space-y-1.5 pt-1">
				<label className="text-xs font-semibold text-[var(--ink-muted)]">Заметка к звонку:</label>
				<DenteInput
					type="text"
					value={callNote}
					onChange={(e) => onCallNoteChange(e.target.value)}
					placeholder="Зафиксировать итог переговоров..."
					data-testid="telephony-call-note-input"
				/>
				<div className="flex flex-wrap gap-1.5 pt-1">
					{QUICK_NOTE_PRESETS.map((preset) => (
						<DenteButton key={preset} variant="secondary" size="sm" type="button" onClick={() => onCallNoteChange(preset)} className="h-6 min-h-0 px-2 py-0.5 text-[11px] rounded-md text-[var(--ink-muted)] hover:text-[var(--ink)]">
							{preset}
						</DenteButton>
					))}
				</div>
			</div>
		</div>
	);
};

export const TelephonyCallHistoryCard = TelephonyCallHistoryList;

export interface TelephonyStudioFooterProps {
	hasDialed: boolean;
	dialedNumber: string;
	isNoteSaved: boolean;
	onBookAction: () => void;
	onPrimaryAction: () => void;
}

export const TelephonyStudioFooter: React.FC<TelephonyStudioFooterProps> = ({
	hasDialed, dialedNumber, isNoteSaved, onBookAction, onPrimaryAction,
}) => {
	const primaryCtaLabel = hasDialed
		? `Позвонить на ${formatPhoneRu(dialedNumber)}`
		: isNoteSaved ? "Заметка сохранена" : "Сохранить заметку звонка";

	return (
		<div className="p-3 sm:p-4 border-t border-[var(--line)] bg-[var(--paper-strong)] shrink-0 flex flex-col sm:flex-row items-center justify-between gap-2.5 sm:gap-3">
			<DenteButton
				variant="primary"
				size="md"
				type="button"
				onClick={onPrimaryAction}
				data-testid="telephony-primary-cta-btn"
				leftIcon={hasDialed ? <PhoneCall className="w-4 h-4" /> : isNoteSaved ? <Check className="w-4 h-4" /> : <Phone className="w-4 h-4" />}
				className="dnt-telephony-primary-cta w-full sm:w-auto order-1 sm:order-2 font-bold"
			>
				{primaryCtaLabel}
			</DenteButton>
			<div className="flex items-center gap-2 w-full sm:w-auto order-2 sm:order-1">
				<DenteButton
					variant="secondary"
					size="md"
					type="button"
					onClick={onBookAction}
					data-testid="telephony-secondary-book-btn"
					leftIcon={<Calendar className="w-3.5 h-3.5" />}
					className="dnt-telephony-secondary-btn w-full sm:w-auto"
				>
					Записать на приём
				</DenteButton>
			</div>
		</div>
	);
};

export interface TelephonyStudioModalProps {
	isOpen: boolean;
	onClose: () => void;
	initialSelectedCallId?: string;
	onBookAppointment?: (patientId: string, phone: string, name: string) => void;
	onOpenPatientCard?: (patientId: string) => void;
}

export const TelephonyStudioModal: React.FC<TelephonyStudioModalProps> = ({
	isOpen, onClose, initialSelectedCallId, onBookAppointment, onOpenPatientCard,
}) => {
	const [searchQuery, setSearchQuery] = useState("");
	const [activeFilter, setActiveFilter] = useState<TelephonyFilterType>("all");
	const [selectedCallId, setSelectedCallId] = useState<string>(initialSelectedCallId || "");
	const [dialedNumber, setDialedNumber] = useState("");
	const [activeMobileTab, setActiveMobileTab] = useState<"journal" | "dialer">("journal");
	const [callNote, setCallNote] = useState("");
	const [isNoteSaved, setIsNoteSaved] = useState(false);
	const noteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	const activeLineId = useTelephonyStore((s) => s.activeLineId);
	const isWsConnected = useTelephonyStore((s) => s.isWsConnected);
	const callHistory = useTelephonyStore((s) => s.callHistory);
	const fetchCallHistory = useTelephonyStore((s) => s.fetchCallHistory);

	useEffect(() => {
		return () => {
			if (noteTimerRef.current) {
				clearTimeout(noteTimerRef.current);
			}
		};
	}, []);

	const storeCatalogCalls = useMemo<TelephonyCatalogCall[]>(() => {
		if (!callHistory || callHistory.length === 0) return [];
		return callHistory.map((c) => {
			const callType = resolveCanonicalCallType(c.direction, c.status, c.durationSeconds);
			const phone = c.phone || "";
			const callerName = c.patientName || (phone ? `Абонент ${formatPhoneRu(phone)}` : "Неизвестный абонент");
			const dateObj = c.timestamp ? new Date(c.timestamp) : (c.callStartedAt ? new Date(c.callStartedAt) : new Date());
			const timestampText = dateObj.toLocaleDateString("ru-RU", {
				day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
			});
			return {
				id: String(c.id || c.callId || phone),
				callType,
				phone,
				callerName,
				patientId: c.patientId ? String(c.patientId) : null,
				patientCategory: c.patientId ? "Постоянный" : "Первичный",
				balanceRub: 0,
				lastVisitDate: null,
				attendingDoctor: null,
				clinicalNote: c.outcomeNote || undefined,
				somaticAlert: null,
				durationSeconds: c.durationSeconds || 0,
				timestampText,
				hasRecording: Boolean(c.recordingUrl),
				recordingUrl: c.recordingUrl || undefined,
				transcript: c.transcript,
				transcriptSnippet: c.transcript?.[0]?.text,
				aiSummary: c.aiSummary,
			};
		});
	}, [callHistory]);

	const isDemo = isDemoShowcaseMode();

	const baseCalls = useMemo(() => {
		if (storeCatalogCalls.length > 0) return storeCatalogCalls;
		return isDemo ? TELEPHONY_CATALOG_DATA : [];
	}, [storeCatalogCalls, isDemo]);

	useEffect(() => {
		if (!isOpen) return;
		if (isDemoShowcaseMode()) {
			if (!selectedCallId && TELEPHONY_CATALOG_DATA[0]) {
				setSelectedCallId(TELEPHONY_CATALOG_DATA[0].id);
			}
			return;
		}

		void fetchCallHistory();
	}, [isOpen, selectedCallId, fetchCallHistory]);

	useEffect(() => {
		if (!selectedCallId && baseCalls[0]) {
			setSelectedCallId(baseCalls[0].id);
		}
	}, [baseCalls, selectedCallId]);

	const filteredCalls = useMemo(() => {
		return baseCalls.filter((call) => {
			if (activeFilter === "missed" && !TELEPHONY_CALL_TYPES[call.callType].isMissed) return false;
			if (activeFilter === "recorded" && !call.hasRecording) return false;
			if (!searchQuery.trim()) return true;
			const q = searchQuery.toLowerCase();
			return (
				call.callerName.toLowerCase().includes(q) || call.phone.replace(/\D/g, "").includes(q.replace(/\D/g, "")) ||
				Boolean(call.attendingDoctor && call.attendingDoctor.toLowerCase().includes(q))
			);
		});
	}, [baseCalls, activeFilter, searchQuery]);

	const selectedCall: TelephonyCatalogCall | undefined = useMemo(() => {
		return baseCalls.find((c) => c.id === selectedCallId) || filteredCalls[0];
	}, [baseCalls, selectedCallId, filteredCalls]);

	useEffect(() => {
		setIsNoteSaved(false);
		setCallNote("");
	}, [selectedCallId]);

	const handleDigitClick = useCallback((digit: string) => setDialedNumber((prev) => prev + digit), []);
	const handleBackspace = useCallback(() => setDialedNumber((prev) => prev.slice(0, -1)), []);

	const handleOpenCard = useCallback(() => {
		if (!selectedCall) return;
		if (onOpenPatientCard && selectedCall.patientId) onOpenPatientCard(selectedCall.patientId);
		else if (selectedCall.patientId) triggerOpenPatientCard(selectedCall.patientId);
		else triggerCreatePatient(selectedCall.phone);
		onClose();
	}, [selectedCall, onOpenPatientCard, onClose]);

	const handleBookAction = useCallback(() => {
		if (!selectedCall) return;
		useScheduleStore.getState().setPendingStageBooking({
			patientId: selectedCall.patientId || null,
			patientName: selectedCall.callerName || "",
			patientPhone: selectedCall.phone || "",
			startsAt: new Date().toISOString(),
			reason: "Запись по звонку из студии телефонии",
		});
		if (useAppStore.getState().currentView !== "schedule") {
			useAppStore.getState().setCurrentView("schedule");
		}
		useUiSurfaceStore.getState().openDrawer("quick_booking");
		if (onBookAppointment && selectedCall.patientId) {
			onBookAppointment(selectedCall.patientId, selectedCall.phone, selectedCall.callerName);
		}
		onClose();
	}, [selectedCall, onBookAppointment, onClose]);

	const handleCallPatient = useCallback(() => {
		if (!selectedCall) return;
		void initiateOutboundCall({
			phone: selectedCall.phone,
			patientName: selectedCall.callerName,
			patientId: selectedCall.patientId,
		});
		onClose();
	}, [selectedCall, onClose]);

	const handlePrimaryAction = useCallback(() => {
		playSafeWebAudioTone(880, 200);
		if (dialedNumber.length >= 3) {
			void initiateOutboundCall({
				phone: dialedNumber,
				patientName: selectedCall?.callerName,
				patientId: selectedCall?.patientId,
			});
			onClose();
			return;
		}

		const noteToSave = callNote.trim() || "Заметка звонка зафиксирована без комментариев";

		if (!selectedCall?.id) {
			showToast("Выберите звонок из списка для сохранения заметки", "warning");
			return;
		}

		const targetCallId = selectedCall.id;
		const targetPatientId = selectedCall.patientId;
		setIsNoteSaved(false);
		fetch(`/api/telephony/calls/${encodeURIComponent(targetCallId)}`, {
			method: "PATCH",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": crypto.randomUUID(),
			}),
			body: JSON.stringify({ note: noteToSave, clinicalNote: noteToSave, patientId: targetPatientId }),
		})
			.then((res) => {
				if (!res.ok) {
					setIsNoteSaved(false);
					showToast("Не удалось сохранить заметку к звонку", "error");
					return;
				}
				useTelephonyStore.getState().updateCallNote(targetCallId, noteToSave);
				setIsNoteSaved(true);
				showToast("Заметка к звонку сохранена", "info");
				if (noteTimerRef.current) {
					clearTimeout(noteTimerRef.current);
				}
				noteTimerRef.current = setTimeout(() => setIsNoteSaved(false), 2500);
			})
			.catch((err: unknown) => {
				clientLogger.warn("[TelephonyStudioModal] Failed to save call note", err, {
					module: "TelephonyStudioModal",
					callId: targetCallId,
				});
				setIsNoteSaved(false);
				showToast("Ошибка сети при сохранении заметки", "error");
			});
	}, [dialedNumber, selectedCall, callNote, onClose]);

	if (!isOpen) return null;

	const hasDialed = dialedNumber.trim().length > 0;

	return (
		<div data-testid="telephony-studio-modal-root" className="dnt-telephony-studio-overlay">
			<div className="dnt-telephony-studio-window animate-in fade-in zoom-in-95 duration-150" role="dialog" aria-modal="true" aria-label="Телефония и журнал звонков">
				<TelephonyStudioHeader activeLineId={activeLineId} isWsConnected={isWsConnected} activeMobileTab={activeMobileTab} onTabChange={setActiveMobileTab} onClose={onClose} />
				<div className="dnt-telephony-split">
					<TelephonyCallList
						calls={filteredCalls} selectedCallId={selectedCall?.id || ""}
						onSelectCall={(id) => { setSelectedCallId(id); setActiveMobileTab("dialer"); }}
						searchQuery={searchQuery} onSearchChange={setSearchQuery}
						activeFilter={activeFilter} onFilterChange={setActiveFilter} activeMobileTab={activeMobileTab}
					/>
					<div className={`dnt-telephony-details-pane ${activeMobileTab === "dialer" ? "" : "is-mobile-hidden"}`}>
						<div className="flex-1 overflow-y-auto p-3 sm:p-4 pb-2.5 space-y-2">
							<TelephonyCallHistoryList selectedCall={selectedCall} callNote={callNote} onCallNoteChange={setCallNote} onOpenCard={handleOpenCard} onCallPatient={handleCallPatient} />
							<TelephonySoftphoneDialpad dialedNumber={dialedNumber} onDigitClick={handleDigitClick} onBackspace={handleBackspace} />
						</div>
						<TelephonyStudioFooter hasDialed={hasDialed} dialedNumber={dialedNumber} isNoteSaved={isNoteSaved} onBookAction={handleBookAction} onPrimaryAction={handlePrimaryAction} />
					</div>
				</div>
			</div>
		</div>
	);
};

export default TelephonyStudioModal;
