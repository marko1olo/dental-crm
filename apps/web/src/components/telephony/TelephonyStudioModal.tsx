/**
 * apps/web/src/components/telephony/TelephonyStudioModal.tsx
 *
 * DENTE Dental CRM — Telephony Studio & Calls Journal SSOT Modal.
 * Red Team Inquisitor Edition: Exactly 1 Primary CTA (var(--primary)), 0 Disabled Locks, Apple HIG (390x844).
 * Mandates: 8b (Sweet Spot 350-430 lines), 8e (Doctor Autonomy), 8am (Single CTA), 8x (Domain Purity).
 */

import React, { useState, useMemo, useCallback, useEffect, useId, useRef } from "react";
import {
	Phone, PhoneCall, PhoneOff, X, Delete, User, MessageCircle, AlertTriangle, Calendar, Check, Settings,
} from "lucide-react";
import { generateUuidV7 } from "@dental/shared";
import { resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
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
import { navigateClinicHash } from "../../router/hashRouteBus";
import { getSamplePhoneForCountry, useClinicLocale } from "../../i18n";
import { formatMajorDisplayMoney } from "../../i18n/formatDisplayMoney";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import {
	fetchTelephonySipStatusApi,
	type TelephonyGatewayStatusDto,
} from "../../services/communicationsApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";
import { DenteSegmented } from "../ui/DenteSegmented";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";
if (typeof document !== "undefined") {
	import("./styles/telephonyStudio.css");
}

export const QUICK_NOTE_PRESETS = [
	"Записан на приём", "Уточнение стоимости", "Острая боль", "Перезвонить после 18:00",
] as const;

export interface CallNoteIdempotencyRef {
	current: { signature: string; key: string } | null;
}

/**
 * Formats a call timestamp in the clinic's IANA timezone without relying on OS/browser local TZ.
 */
export function formatTelephonyCallTimestamp(
	rawDate: string | Date | number | null | undefined,
	clinicTimezone?: string | null,
): string {
	if (rawDate == null || rawDate === "") return "";
	const dateObj = rawDate instanceof Date ? rawDate : new Date(rawDate);
	if (Number.isNaN(dateObj.getTime())) return "";
	const tz = resolveClinicTimeZone(clinicTimezone);
	return new Intl.DateTimeFormat("ru-RU", {
		timeZone: tz,
		day: "numeric",
		month: "short",
		hour: "2-digit",
		minute: "2-digit",
	}).format(dateObj);
}

/**
 * Reuses a stable Idempotency-Key for repeated submissions of the same (callId, noteText) pair.
 */
export function resolveCallNoteIdempotencyKey(
	ref: CallNoteIdempotencyRef,
	callId: string,
	noteText: string,
	createKey: () => string = generateUuidV7,
): string {
	const signature = `${callId}::${noteText}`;
	if (ref.current?.signature === signature) {
		return ref.current.key;
	}
	const key = createKey();
	ref.current = { signature, key };
	return key;
}

export type SaveCallNoteResult =
	| { readonly status: "empty_note" }
	| { readonly status: "missing_call" }
	| { readonly status: "saved"; readonly note: string; readonly idempotencyKey: string }
	| { readonly status: "aborted" }
	| { readonly status: "error"; readonly httpStatus?: number | undefined };

export interface SubmitCallNoteParams {
	readonly callId?: string | null | undefined;
	readonly patientId?: string | null | undefined;
	readonly rawNote: string;
	readonly idempotencyRef: CallNoteIdempotencyRef;
	readonly signal?: AbortSignal | undefined;
	readonly fetchFn?: typeof fetch | undefined;
	readonly buildHeaders?: ((extra?: Record<string, string>) => Record<string, string>) | undefined;
	readonly createKey?: (() => string) | undefined;
	readonly onSaved?: ((callId: string, note: string) => void) | undefined;
	readonly onToast?: ((message: string, level: "warning" | "error" | "info") => void) | undefined;
	readonly onFocusNoteInput?: (() => void) | undefined;
}

export async function submitCallNoteRequest({
	callId,
	patientId,
	rawNote,
	idempotencyRef,
	signal,
	fetchFn = fetch,
	buildHeaders = denteClinicalMutationHeaders,
	createKey = generateUuidV7,
	onSaved,
	onToast = showToast,
	onFocusNoteInput,
}: SubmitCallNoteParams): Promise<SaveCallNoteResult> {
	const noteToSave = rawNote.trim();
	if (!noteToSave) {
		onToast("Введите текст заметки к звонку", "warning");
		onFocusNoteInput?.();
		return { status: "empty_note" };
	}

	const targetCallId = callId?.trim() ?? "";
	if (!targetCallId) {
		onToast("Выберите звонок из списка для сохранения заметки", "warning");
		return { status: "missing_call" };
	}

	const trimmedPatientId = patientId?.trim() ?? "";
	const validPatientId =
		/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmedPatientId)
			? trimmedPatientId
			: undefined;
	const idempotencyKey = resolveCallNoteIdempotencyKey(idempotencyRef, targetCallId, noteToSave, createKey);
	try {
		const res = await fetchFn(`/api/telephony/calls/${encodeURIComponent(targetCallId)}`, {
			method: "PATCH",
			headers: buildHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": idempotencyKey,
			}),
			body: JSON.stringify({
				note: noteToSave,
				clinicalNote: noteToSave,
				...(validPatientId ? { patientId: validPatientId } : {}),
			}),
			...(signal ? { signal } : {}),
		});
		if (signal?.aborted) return { status: "aborted" };
		if (!res.ok) {
			onToast(
				res.status === 404
					? "Звонок не найден на сервере — обновите журнал"
					: "Не удалось сохранить заметку к звонку",
				"error",
			);
			return { status: "error", httpStatus: res.status };
		}
		idempotencyRef.current = null;
		onSaved?.(targetCallId, noteToSave);
		onToast("Заметка к звонку сохранена", "info");
		return { status: "saved", note: noteToSave, idempotencyKey };
	} catch (err: unknown) {
		if (signal?.aborted || (err instanceof Error && err.name === "AbortError")) {
			return { status: "aborted" };
		}
		clientLogger.warn("[TelephonyStudioModal] Failed to save call note", err, {
			module: "TelephonyStudioModal",
			callId: targetCallId,
		});
		onToast("Ошибка сети при сохранении заметки", "error");
		return { status: "error" };
	}
}

export interface TelephonyStudioHeaderProps {
	activeLineId?: string | number | null;
	isAtsConnected?: boolean | undefined;
	/** @deprecated WS transport does not prove PBX connection; pass isAtsConnected instead. */
	isWsConnected?: boolean | undefined;
	activeMobileTab: "journal" | "dialer";
	onTabChange: (tab: "journal" | "dialer") => void;
	onClose: () => void;
}

export const TelephonyStudioHeader: React.FC<TelephonyStudioHeaderProps> = ({
	activeLineId, isAtsConnected, isWsConnected: _legacyWsConnected = false, activeMobileTab, onTabChange, onClose,
}) => {
	const atsOnline = isAtsConnected === true;
	const statusText = atsOnline
		? `Линия ${activeLineId || "1"}: АТС подключена`
		: `Линия ${activeLineId || "1"}: АТС не подключена`;
	return (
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
						aria-label={statusText}
					>
						<span className={`dnt-telephony-status-dot ${atsOnline ? "" : "!bg-[var(--muted)]"}`} aria-hidden="true" />
						<span className="sm:hidden" aria-hidden="true">{atsOnline ? "Онлайн" : "Офлайн"}</span>
						<span className="hidden sm:inline" aria-hidden="true">
							{statusText}
						</span>
					</div>
				</div>
			</div>

			<div className="flex items-center gap-2 shrink-0">
				<div className="sm:hidden">
					<DenteSegmented
						ariaLabel="Разделы телефонии"
						size="sm"
						value={activeMobileTab}
						onChange={onTabChange}
						options={[
							{ value: "journal", label: "Журнал" },
							{ value: "dialer", label: "Набор" },
						]}
					/>
				</div>
				<DenteButton
					variant="secondary"
					size="sm"
					type="button"
					onClick={onClose}
					data-testid="telephony-studio-close-btn"
					aria-label="Закрыть студию телефонии"
					leftIcon={<X className="w-4 h-4" />}
					className="w-8 h-8 max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] px-0 rounded-lg text-[var(--ink-muted)] hover:text-[var(--ink)]"
				/>
			</div>
		</div>
	</>
	);
};

export interface TelephonySoftphoneDialpadProps {
	dialedNumber: string;
	onDigitClick: (digit: string) => void;
	onBackspace: () => void;
	onDialCall?: (() => void) | undefined;
	isPrimaryAction?: boolean | undefined;
	hideMobileCallButton?: boolean | undefined;
	isAtsConnected?: boolean | undefined;
	hasCalls?: boolean | undefined;
	onOpenAtsSettings?: (() => void) | undefined;
}

export const TelephonySoftphoneDialpad: React.FC<TelephonySoftphoneDialpadProps> = ({
	dialedNumber,
	onDigitClick,
	onBackspace,
	onDialCall,
	isPrimaryAction = false,
	hideMobileCallButton = false,
	isAtsConnected = true,
	hasCalls = true,
	onOpenAtsSettings,
}) => {
	const dialInputId = useId();
	const { countryCode } = useClinicLocale();
	const phonePlaceholder = getSamplePhoneForCountry(countryCode);
	const handlePress = useCallback((digit: string) => {
		playSafeWebAudioTone(600, 100);
		onDigitClick(digit);
	}, [onDigitClick]);

	if (!isAtsConnected && !dialedNumber.trim() && !hasCalls) {
		return (
			<div
				data-testid="telephony-dialpad-ats-notice"
				className="w-full max-w-sm bg-[var(--paper-soft)] rounded-xl p-6 flex flex-col items-center justify-center text-center gap-2"
			>
				<PhoneOff className="w-7 h-7 text-[var(--ink-muted)]/70" aria-hidden="true" />
				<div className="text-sm font-semibold text-[var(--ink)]">Набор номера недоступен</div>
				<p className="text-xs text-[var(--ink-muted)] leading-5 max-w-[280px]">
					Чтобы звонить из журнала и карты, подключите АТС. Набор номера появится здесь автоматически.
				</p>
				{onOpenAtsSettings && (
					<DenteButton
						variant="primary"
						size="md"
						type="button"
						onClick={onOpenAtsSettings}
						data-testid="telephony-dialpad-connect-ats-btn"
						leftIcon={<Settings className="w-4 h-4 shrink-0" />}
						className="sm:hidden mt-1 min-h-[44px] px-4 rounded-xl text-sm font-semibold"
					>
						Подключить АТС
					</DenteButton>
				)}
			</div>
		);
	}

	return (
		<div className="bg-[var(--paper-strong)] rounded-xl p-3 sm:p-4">
			<div className="max-w-[320px] mx-auto space-y-3">
				<div className="w-full max-w-[320px] mx-auto space-y-2">
					<div className="flex items-center justify-between gap-2">
						<label htmlFor={dialInputId} className="text-xs font-semibold text-[var(--ink-muted)]">Телефон</label>
						{dialedNumber && (
							<DenteButton
								variant="ghost"
								size="sm"
								type="button"
								onClick={onBackspace}
								aria-label="Стереть последнюю цифру"
								leftIcon={<Delete className="w-4 h-4" />}
								className="h-7 w-7 px-0 max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] text-[var(--ink-muted)] hover:text-[var(--ink)]"
							/>
						)}
					</div>
					<DenteInput
						id={dialInputId}
						type="text"
						readOnly
						value={dialedNumber ? formatPhoneRu(dialedNumber) : ""}
						placeholder={phonePlaceholder}
						data-testid="telephony-dialed-display"
						containerClassName="w-full"
						className="text-center font-sans text-base font-semibold tabular-nums bg-[var(--paper)] border-[var(--line)] placeholder:font-normal placeholder:tracking-normal"
					/>
				</div>
				<div className="grid grid-cols-3 gap-1.5">
					{DIALPAD_KEYS.map((keyDef) => (
						<DenteButton
							key={keyDef.digit}
							variant="secondary"
							size="md"
							multiline
							type="button"
							onClick={() => handlePress(keyDef.digit)}
							data-testid={`dialpad-key-${keyDef.digit}`}
							className="dnt-telephony-dialpad-btn flex-col [&>span]:w-full [&>span]:flex [&>span]:flex-col [&>span]:items-center [&>span]:justify-center [&>span]:text-center"
						>
							<span className="dnt-telephony-dialpad-digit">{keyDef.digit}</span>
							{keyDef.sub && <span className="dnt-telephony-dialpad-sub">{keyDef.sub}</span>}
						</DenteButton>
					))}
				</div>
				{!isAtsConnected && !dialedNumber.trim() && onOpenAtsSettings ? (
					<DenteButton
						variant={isPrimaryAction ? "primary" : "secondary"}
						size="md"
						type="button"
						fullWidth
						onClick={onOpenAtsSettings}
						data-testid="telephony-dialpad-connect-ats-btn"
						leftIcon={<Settings className="w-4 h-4 shrink-0" />}
						className={isPrimaryAction ? "dnt-telephony-primary-cta font-semibold" : "font-semibold max-md:min-h-[44px]"}
					>
						Подключить АТС
					</DenteButton>
				) : onDialCall ? (
					<DenteButton
						variant={isPrimaryAction ? "primary" : "secondary"}
						size="md"
						type="button"
						fullWidth
						onClick={onDialCall}
						data-testid="telephony-dialpad-call-btn"
						leftIcon={<PhoneCall className="w-4 h-4 shrink-0" />}
						className={[
							hideMobileCallButton ? "hidden sm:inline-flex" : "",
							isPrimaryAction ? "dnt-telephony-primary-cta font-semibold" : "font-semibold max-md:min-h-[44px]",
						].filter(Boolean).join(" ")}
					>
						{dialedNumber.trim() ? `Позвонить на ${formatPhoneRu(dialedNumber)}` : "Позвонить"}
					</DenteButton>
				) : null}
			</div>
		</div>
	);
};

export interface TelephonyCallHistoryListProps {
	selectedCall?: TelephonyCatalogCall | undefined;
	hasCalls?: boolean | undefined;
	callNote: string;
	onCallNoteChange: (note: string) => void;
	onOpenCard: () => void;
	onCallPatient?: (() => void) | undefined;
}

export const TelephonyCallHistoryList: React.FC<TelephonyCallHistoryListProps> = ({
	selectedCall, hasCalls = true, callNote, onCallNoteChange, onOpenCard, onCallPatient,
}) => {
	const callNoteInputId = useId();
	const { currencyCode, staffUiLocale } = useClinicLocale();
	if (!selectedCall) {
		if (!hasCalls) {
			return null;
		}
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
						{typeof selectedCall.balanceRub === "number" &&
							Number.isFinite(selectedCall.balanceRub) &&
							selectedCall.balanceRub !== 0 && (
							<span className={`text-xs px-2 py-0.5 rounded-md font-medium border ${selectedCall.balanceRub < 0 ? "bg-[var(--danger-soft)] text-[var(--danger)] border-[var(--danger)]/20" : "bg-[var(--success-soft)] text-[var(--success-ink)] border-[var(--success-line)]"}`}>
								{selectedCall.balanceRub < 0
									? `Долг: ${formatMajorDisplayMoney(Math.abs(selectedCall.balanceRub), { currencyCode, locale: staffUiLocale, trimWholeFraction: true })}`
									: `Баланс: +${formatMajorDisplayMoney(selectedCall.balanceRub, { currencyCode, locale: staffUiLocale, trimWholeFraction: true })}`}
							</span>
						)}
					</div>
					<h3 className="text-base font-bold text-[var(--ink)] leading-tight">{selectedCall.callerName}</h3>
					<div className="text-sm font-mono text-[var(--ink-muted)]">{formatPhoneRu(selectedCall.phone)}</div>
				</div>
				<div className="flex items-center gap-2 shrink-0">
					{onCallPatient && (
						<DenteButton variant="secondary" size="sm" type="button" onClick={onCallPatient} data-testid="telephony-call-patient-btn" title="Позвонить" aria-label="Позвонить" leftIcon={<Phone className="w-4 h-4" />} className="h-8 w-8 px-0 max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] rounded-lg text-[var(--ink-muted)] hover:text-[var(--primary-text)]" />
					)}
					<a href={getWhatsAppUrl(selectedCall.phone)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center justify-center p-2 max-md:min-w-[44px] max-md:min-h-[44px] rounded-lg bg-[var(--paper-secondary)] hover:bg-[var(--line)] text-[var(--ink-muted)] hover:text-[var(--ok-fg)] transition-colors cursor-pointer" title="Написать в WhatsApp" aria-label="Написать в WhatsApp">
						<MessageCircle className="w-4 h-4" />
					</a>
					<DenteButton variant="secondary" size="sm" type="button" onClick={onOpenCard} data-testid="telephony-open-patient-card-btn" leftIcon={<User className="w-3.5 h-3.5" />} className="h-8 px-3 rounded-lg text-xs font-semibold">
						{selectedCall.patientId ? "Карта" : "Создать"}
					</DenteButton>
				</div>
			</div>

			{selectedCall.somaticAlert && (
				<div className="p-2.5 rounded-lg bg-[var(--danger-soft)] border border-[var(--danger)]/20 flex items-center gap-2 text-xs text-[var(--danger)] font-medium">
					<AlertTriangle className="w-4 h-4 shrink-0" />
					<span>Соматический стоп-фактор: {selectedCall.somaticAlert}</span>
				</div>
			)}
			{selectedCall.clinicalNote && (
				<div className="text-xs text-[var(--ink-secondary)] bg-[var(--paper-secondary)] p-2.5 rounded-lg border border-[var(--line-subtle)]">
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
				<label htmlFor={callNoteInputId} className="text-xs font-semibold text-[var(--ink-muted)]">Заметка к звонку</label>
				<DenteInput
					id={callNoteInputId}
					type="text"
					value={callNote}
					onChange={(e) => onCallNoteChange(e.target.value)}
					placeholder="Например: перезвонит в пятницу, уточнил цену"
					data-testid="telephony-call-note-input"
				/>
				<div className="flex flex-wrap gap-1.5 pt-1">
					{QUICK_NOTE_PRESETS.map((preset) => (
						<DenteButton key={preset} variant="secondary" size="sm" type="button" onClick={() => onCallNoteChange(preset)} className="h-6 px-2 py-0.5 text-[11px] max-md:h-11 max-md:min-h-[44px] max-md:px-3 max-md:text-xs rounded-md text-[var(--ink-muted)] hover:text-[var(--ink)]">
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
	hasSelectedCall?: boolean | undefined;
	inModalFooter?: boolean | undefined;
	activeMobileTab?: "journal" | "dialer" | undefined;
	isAtsConnected?: boolean | undefined;
	onOpenDialer?: (() => void) | undefined;
	onOpenAtsSettings?: (() => void) | undefined;
	onDialCall?: (() => void) | undefined;
	onBookAction: () => void;
	onPrimaryAction: () => void;
}

export const TelephonyStudioFooter: React.FC<TelephonyStudioFooterProps> = ({
	hasDialed,
	dialedNumber,
	isNoteSaved,
	hasSelectedCall = true,
	inModalFooter = false,
	activeMobileTab = "journal",
	isAtsConnected = true,
	onOpenDialer,
	onOpenAtsSettings,
	onDialCall,
	onBookAction,
	onPrimaryAction,
}) => {
	const showPrimaryAction = hasDialed || hasSelectedCall;
	const showBookAction = hasDialed || hasSelectedCall;
	const showMobileConnectAtsCta = false;
	const showMobileFallbackCallCta =
		!showPrimaryAction &&
		Boolean(onOpenDialer || onDialCall) &&
		(isAtsConnected || hasDialed);
	const primaryCtaLabel = hasDialed
		? `Позвонить на ${formatPhoneRu(dialedNumber)}`
		: isNoteSaved ? "Заметка сохранена" : "Сохранить заметку звонка";

	const handleMobileFallbackCall = () => {
		if (activeMobileTab === "journal" && onOpenDialer) {
			onOpenDialer();
			return;
		}
		if (onDialCall) {
			onDialCall();
			return;
		}
		onPrimaryAction();
	};

	const buttons = (
		<>
			{showBookAction && (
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
			)}
			{showPrimaryAction && (
				<DenteButton
					variant="primary"
					size="md"
					type="button"
					onClick={onPrimaryAction}
					data-testid="telephony-primary-cta-btn"
					leftIcon={hasDialed ? <PhoneCall className="w-4 h-4" /> : isNoteSaved ? <Check className="w-4 h-4" /> : <Phone className="w-4 h-4" />}
					className="dnt-telephony-primary-cta w-full sm:w-auto font-bold"
				>
					{primaryCtaLabel}
				</DenteButton>
			)}
			{showMobileConnectAtsCta && onOpenAtsSettings && (
				<DenteButton
					variant="primary"
					size="md"
					type="button"
					onClick={onOpenAtsSettings}
					data-testid="telephony-mobile-connect-ats-btn"
					leftIcon={<Settings className="w-4 h-4" />}
					className="dnt-telephony-primary-cta sm:hidden w-full font-bold"
				>
					Подключить АТС
				</DenteButton>
			)}
			{showMobileFallbackCallCta && (
				<DenteButton
					variant="primary"
					size="md"
					type="button"
					onClick={handleMobileFallbackCall}
					data-testid="telephony-mobile-primary-call-btn"
					leftIcon={<PhoneCall className="w-4 h-4" />}
					className="dnt-telephony-primary-cta sm:hidden w-full font-bold"
				>
					Позвонить
				</DenteButton>
			)}
		</>
	);

	if (inModalFooter) {
		return (
			<div className="w-full flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2.5 sm:gap-3">
				{buttons}
			</div>
		);
	}

	return (
		<div className="p-3 sm:p-4 border-t border-[var(--line)] bg-[var(--paper-strong)] shrink-0 flex flex-col sm:flex-row items-center justify-between gap-2.5 sm:gap-3">
			{buttons}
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
	const noteAbortRef = useRef<AbortController | null>(null);
	const noteIdempotencyRef = useRef<{ signature: string; key: string } | null>(null);

	const activeLineId = useTelephonyStore((s) => s.activeLineId);
	const callHistory = useTelephonyStore((s) => s.callHistory);
	const fetchCallHistory = useTelephonyStore((s) => s.fetchCallHistory);
	const clinicTimezone = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.timezone);
	const [sipStatus, setSipStatus] = useState<TelephonyGatewayStatusDto | null>(null);

	useEffect(() => {
		return () => {
			if (noteTimerRef.current) {
				clearTimeout(noteTimerRef.current);
			}
			noteAbortRef.current?.abort();
			noteAbortRef.current = null;
		};
	}, []);

	const storeCatalogCalls = useMemo<TelephonyCatalogCall[]>(() => {
		if (!callHistory || callHistory.length === 0) return [];
		return callHistory.map((c) => {
			const callType = resolveCanonicalCallType(c.direction, c.status, c.durationSeconds);
			const phone = c.phone || "";
			const callerName = c.patientName || (phone ? `Абонент ${formatPhoneRu(phone)}` : "Неизвестный абонент");
			const timestampText = formatTelephonyCallTimestamp(c.timestamp || c.callStartedAt, clinicTimezone);
			return {
				id: String(c.id || c.callId || phone),
				callType,
				phone,
				callerName,
				patientId: c.patientId ? String(c.patientId) : null,
				patientCategory: c.patientId ? "Постоянный" : "Первичный",
				balanceRub: null,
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
	}, [callHistory, clinicTimezone]);

	const isDemo = isDemoShowcaseMode();

	const baseCalls = useMemo(() => {
		if (storeCatalogCalls.length > 0) return storeCatalogCalls;
		return isDemo ? TELEPHONY_CATALOG_DATA : [];
	}, [storeCatalogCalls, isDemo]);

	useEffect(() => {
		if (!isOpen) return;
		if (isDemoShowcaseMode()) {
			setSipStatus(null);
			return;
		}
		void fetchCallHistory();
		const controller = new AbortController();
		void fetchTelephonySipStatusApi({ signal: controller.signal })
			.then((status) => {
				if (!controller.signal.aborted) {
					setSipStatus(status);
				}
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
					return;
				}
				clientLogger.warn("[TelephonyStudioModal] Failed to load SIP/ATS status", err, {
					module: "TelephonyStudioModal",
				});
				setSipStatus(null);
			});
		return () => {
			controller.abort();
		};
	}, [isOpen, fetchCallHistory]);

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
		noteAbortRef.current?.abort();
		noteAbortRef.current = null;
		noteIdempotencyRef.current = null;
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
		useScheduleStore.getState().setPendingStageBooking({
			patientId: selectedCall?.patientId || null,
			patientName: selectedCall?.callerName || "",
			patientPhone: selectedCall?.phone || dialedNumber.trim() || "",
			startsAt: new Date().toISOString(),
			reason: "Запись по звонку из студии телефонии",
		});
		if (useAppStore.getState().currentView !== "schedule") {
			useAppStore.getState().setCurrentView("schedule");
		}
		useUiSurfaceStore.getState().openDrawer("quick_booking");
		if (onBookAppointment && selectedCall?.patientId) {
			onBookAppointment(selectedCall.patientId, selectedCall.phone, selectedCall.callerName);
		}
		onClose();
	}, [selectedCall, dialedNumber, onBookAppointment, onClose]);

	const handleDialNumber = useCallback(() => {
		playSafeWebAudioTone(880, 160);
		void initiateOutboundCall({
			phone: dialedNumber,
			patientName: selectedCall?.callerName,
			patientId: selectedCall?.patientId,
		}).then((started) => {
			if (started) onClose();
		});
	}, [dialedNumber, selectedCall, onClose]);

	const handleOpenAtsSettings = useCallback(() => {
		navigateClinicHash({ view: "settings", subTab: "hardware" });
		onClose();
	}, [onClose]);

	const handleCallPatient = useCallback(() => {
		if (!selectedCall) return;
		void initiateOutboundCall({
			phone: selectedCall.phone,
			patientName: selectedCall.callerName,
			patientId: selectedCall.patientId,
		}).then((started) => {
			if (started) onClose();
		});
	}, [selectedCall, onClose]);

	const handlePrimaryAction = useCallback(() => {
		playSafeWebAudioTone(880, 200);
		if (dialedNumber.length >= 3) {
			void initiateOutboundCall({
				phone: dialedNumber,
				patientName: selectedCall?.callerName,
				patientId: selectedCall?.patientId,
			}).then((started) => {
				if (started) onClose();
			});
			return;
		}

		noteAbortRef.current?.abort();
		const controller = new AbortController();
		noteAbortRef.current = controller;
		setIsNoteSaved(false);
		void submitCallNoteRequest({
			callId: selectedCall?.id,
			patientId: selectedCall?.patientId,
			rawNote: callNote,
			idempotencyRef: noteIdempotencyRef,
			signal: controller.signal,
			onFocusNoteInput: () => {
				if (typeof document === "undefined") return;
				const input = document.querySelector('[data-testid="telephony-call-note-input"]');
				if (input instanceof HTMLInputElement) input.focus();
			},
			onSaved: (savedCallId, savedNote) => {
				useTelephonyStore.getState().updateCallNote(savedCallId, savedNote);
				setIsNoteSaved(true);
				if (noteTimerRef.current) {
					clearTimeout(noteTimerRef.current);
				}
				noteTimerRef.current = setTimeout(() => setIsNoteSaved(false), 2500);
			},
		}).then((result) => {
			if (noteAbortRef.current === controller) {
				noteAbortRef.current = null;
			}
			if (result.status === "error") {
				setIsNoteSaved(false);
			}
		});
	}, [dialedNumber, selectedCall, callNote, onClose]);

	if (!isOpen) return null;

	const hasDialed = dialedNumber.trim().length > 0;
	const hasCalls = baseCalls.length > 0;
	const isAtsConnected = Boolean(sipStatus?.localPbxOnline || sipStatus?.cloudWebhookActive === true);
	const isEmptyDisconnected = !isAtsConnected && !hasCalls && !hasDialed;
	const showFooter = hasDialed || Boolean(selectedCall) || isAtsConnected;
	const statusSubtitle = sipStatus?.localPbxOnline
		? `Линия ${activeLineId || "1"}: АТС подключена`
		: sipStatus?.cloudWebhookActive === true
			? "Облачная АТС подключена"
			: "АТС не подключена";

	const mobileTabs = (
		<div className="sm:hidden w-full">
			<DenteSegmented
				ariaLabel="Разделы телефонии"
				size="sm"
				fullWidth
				mobileLayout="grid2"
				value={activeMobileTab}
				onChange={setActiveMobileTab}
				options={[
					{ value: "journal", label: "Журнал", testId: "telephony-tab-journal" },
					{ value: "dialer", label: "Набор", testId: "telephony-tab-dialer" },
				]}
			/>
		</div>
	);

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Журнал звонков"
			mobileTitle="Журнал звонков"
			subtitle={statusSubtitle}
			size={isEmptyDisconnected ? "lg" : "studio"}
			fillBody={!isEmptyDisconnected}
			initialFocus="surface"
			closeOnBackdrop
			testId="telephony-studio"
			headerActions={mobileTabs}
			footer={
				showFooter ? (
					<TelephonyStudioFooter
						hasDialed={hasDialed}
						dialedNumber={dialedNumber}
						isNoteSaved={isNoteSaved}
						hasSelectedCall={Boolean(selectedCall)}
						inModalFooter
						activeMobileTab={activeMobileTab}
						isAtsConnected={isAtsConnected}
						onOpenDialer={() => setActiveMobileTab("dialer")}
						onOpenAtsSettings={handleOpenAtsSettings}
						onDialCall={handleDialNumber}
						onBookAction={handleBookAction}
						onPrimaryAction={handlePrimaryAction}
					/>
				) : undefined
			}
		>
			<div data-testid="telephony-studio-modal-root" className="dnt-telephony-split flex-1 min-h-0">
				<TelephonyCallList
					calls={filteredCalls} selectedCallId={selectedCall?.id || ""}
					onSelectCall={(id) => { setSelectedCallId(id); setActiveMobileTab("dialer"); }}
					searchQuery={searchQuery} onSearchChange={setSearchQuery}
					activeFilter={activeFilter} onFilterChange={setActiveFilter} activeMobileTab={activeMobileTab}
					isAtsConnected={isAtsConnected}
					onOpenAtsSettings={handleOpenAtsSettings}
				/>
				<div className={`dnt-telephony-details-pane ${activeMobileTab === "dialer" ? "" : "is-mobile-hidden"}`}>
					<div className={isEmptyDisconnected ? "flex-1 h-full flex flex-col items-center justify-center p-4 sm:p-6" : "flex-1 overflow-y-auto p-3 sm:p-4 pb-2.5 space-y-2.5"}>
						<TelephonyCallHistoryList selectedCall={selectedCall} hasCalls={baseCalls.length > 0} callNote={callNote} onCallNoteChange={setCallNote} onOpenCard={handleOpenCard} onCallPatient={handleCallPatient} />
						<TelephonySoftphoneDialpad
							dialedNumber={dialedNumber}
							onDigitClick={handleDigitClick}
							onBackspace={handleBackspace}
							onDialCall={handleDialNumber}
							isPrimaryAction={!selectedCall && !hasDialed}
							hideMobileCallButton={!selectedCall && !hasDialed}
							isAtsConnected={isAtsConnected}
							hasCalls={hasCalls}
							onOpenAtsSettings={handleOpenAtsSettings}
						/>
					</div>
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};

export default TelephonyStudioModal;
