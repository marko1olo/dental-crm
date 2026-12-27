import { FileText, PhoneMissed, RefreshCw } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { isPlainRecord } from "../../lib/apiResponseHandler";
import { sanitizeCommunicationDisplayText } from "./communicationsTextSanitizer";
import { useAppStore } from "../../store/appStore";
import {
	fetchMissedCallsApi,
	saveTelephonyCallTranscriptApi,
} from "../../services/communicationsApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { DenteBadge, DenteButton, DenteCard, DenteTextarea } from "../ui";

export interface MissedCallItem {
	readonly id: string;
	readonly phone: string;
	readonly callerName: string;
	readonly calledAtLabel: string;
	readonly transcriptSnippet: string;
	readonly attemptsCount: number;
}

export function parseMissedCallsPayload(raw: unknown, clinicTimezone?: string | null): MissedCallItem[] {
	const tz = resolveClinicTimeZone(clinicTimezone);
	const list = Array.isArray(raw)
		? raw
		: isPlainRecord(raw) && Array.isArray(raw.missedCalls)
			? raw.missedCalls
			: isPlainRecord(raw) && Array.isArray(raw.calls)
				? raw.calls
				: [];
	const grouped = new Map<string, MissedCallItem>();
	for (let i = 0; i < list.length; i += 1) {
		const row = list[i];
		if (!isPlainRecord(row)) continue;
		const id = typeof row.id === "string" && row.id.trim() ? row.id.trim() : `call-${i}`;
		const rawPhone =
			typeof row.callerPhone === "string"
				? row.callerPhone
				: typeof row.phone === "string"
					? row.phone
					: typeof row.fromNumber === "string"
						? row.fromNumber
						: "Номер скрыт";
		const phone = sanitizeCommunicationDisplayText(rawPhone) || "Номер скрыт";
		const rawCallerName =
			typeof row.patientName === "string" && row.patientName.trim()
				? row.patientName.trim()
				: typeof row.callerName === "string" && row.callerName.trim()
					? row.callerName.trim()
					: "Неизвестный абонент";
		const callerName = sanitizeCommunicationDisplayText(rawCallerName) || "Неизвестный абонент";
		const rawDate = row.startedAt ?? row.createdAt ?? row.calledAt;
		let calledAtLabel = "Сегодня";
		if (typeof rawDate === "string" && rawDate.trim()) {
			const parsed = new Date(rawDate);
			calledAtLabel = Number.isNaN(parsed.getTime())
				? "—"
				: parsed.toLocaleString("ru-RU", {
						day: "2-digit",
						month: "2-digit",
						hour: "2-digit",
						minute: "2-digit",
						timeZone: tz,
					});
		}
		const rawSnippet =
			typeof row.transcriptText === "string"
				? row.transcriptText
				: typeof row.summaryText === "string"
					? row.summaryText
					: "";
		const transcriptSnippet = sanitizeCommunicationDisplayText(rawSnippet);
		const dedupeKey = phone !== "Номер скрыт" ? phone : id;
		const existing = grouped.get(dedupeKey);
		if (existing) {
			grouped.set(dedupeKey, {
				...existing,
				attemptsCount: existing.attemptsCount + 1,
				transcriptSnippet: existing.transcriptSnippet || transcriptSnippet,
			});
			continue;
		}
		grouped.set(dedupeKey, {
			id,
			phone,
			callerName,
			calledAtLabel,
			transcriptSnippet,
			attemptsCount: 1,
		});
	}
	return Array.from(grouped.values());
}

export const MissedCallsQuickPanel: React.FC = () => {
	const clinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const resolvedClinicTz = resolveClinicTimeZone(clinicTimezone);
	const [calls, setCalls] = useState<readonly MissedCallItem[]>([]);
	const [loading, setLoading] = useState(false);
	const [errorText, setErrorText] = useState<string | null>(null);
	const [editingCallId, setEditingCallId] = useState<string | null>(null);
	const [transcriptDraft, setTranscriptDraft] = useState("");
	const [savingCallId, setSavingCallId] = useState<string | null>(null);

	const loadMissedCalls = useCallback(async (signal?: AbortSignal) => {
		setLoading(true);
		setErrorText(null);
		try {
			const raw = await fetchMissedCallsApi({ limit: 8 }, signal ? { signal } : undefined);
			if (signal?.aborted) return;
			setCalls(parseMissedCallsPayload(raw, resolvedClinicTz));
		} catch (err: unknown) {
			if (signal?.aborted) return;
			clientLogger.warn("[MissedCallsQuickPanel] Failed to fetch missed calls", err);
			setErrorText(
				err instanceof Error
					? err.message
					: "Не удалось загрузить пропущенные звонки. Нажмите «Повторить».",
			);
		} finally {
			if (!signal?.aborted) setLoading(false);
		}
	}, [resolvedClinicTz]);

	useEffect(() => {
		const controller = new AbortController();
		void loadMissedCalls(controller.signal);
		return () => controller.abort();
	}, [loadMissedCalls]);

	const handleSaveTranscript = async (callId: string) => {
		const text = transcriptDraft.trim();
		if (!text) {
			showToast("Введите текст расшифровки или заметки по звонку", "warning");
			return;
		}
		setSavingCallId(callId);
		try {
			await saveTelephonyCallTranscriptApi(callId, {
				transcriptText: text,
				summaryText: text,
			});
			setCalls((prev) =>
				prev.map((c) => (c.id === callId ? { ...c, transcriptSnippet: text } : c)),
			);
			setEditingCallId(null);
			setTranscriptDraft("");
			showToast("Расшифровка звонка сохранена", "success");
		} catch (err: unknown) {
			clientLogger.warn("[MissedCallsQuickPanel] Failed to save call transcript", err);
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось сохранить расшифровку звонка. Попробуйте снова.",
				"error",
			);
		} finally {
			setSavingCallId(null);
		}
	};

	if (!loading && !errorText && calls.length === 0) {
		return null;
	}

	return (
		<DenteCard
			padding="md"
			className="mb-4 space-y-2.5"
			data-testid="missed-calls-quick-panel"
		>
			<div className="flex items-center justify-between gap-2">
				<div className="flex items-center gap-2 min-w-0">
					<PhoneMissed className="w-4 h-4 text-[var(--danger)] shrink-0" aria-hidden="true" />
					<h3 className="text-sm font-semibold text-[var(--ink)] m-0">
						Пропущенные звонки
					</h3>
					<DenteBadge tone={calls.length > 0 ? "danger" : "neutral"}>
						{calls.length}
					</DenteBadge>
				</div>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					loading={loading}
					onClick={() => void loadMissedCalls()}
					leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
				>
					<span>Обновить</span>
				</DenteButton>
			</div>

			{errorText ? (
				<div
					className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--danger-line,var(--line))] bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]"
					role="alert"
				>
					<span>{errorText}</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void loadMissedCalls()}
					>
						Повторить
					</DenteButton>
				</div>
			) : (
				<div className="space-y-2">
					{calls.map((call) => {
						const isEditing = editingCallId === call.id;
						return (
							<div
								key={call.id}
								className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-2.5 space-y-2"
							>
								<div className="flex flex-wrap items-center justify-between gap-2">
									<div className="min-w-0">
										<div className="text-xs font-semibold text-[var(--ink)] truncate">
											{call.callerName} ·{" "}
											<span className="font-mono tabular-nums">{call.phone}</span>
										</div>
										<div className="text-[11px] text-[var(--ink-muted)]">
											{call.calledAtLabel}
											{call.transcriptSnippet ? ` · ${call.transcriptSnippet}` : ""}
										</div>
									</div>
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										onClick={() => {
											if (isEditing) {
												setEditingCallId(null);
												setTranscriptDraft("");
											} else {
												setEditingCallId(call.id);
												setTranscriptDraft(call.transcriptSnippet);
											}
										}}
										leftIcon={<FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
									>
										<span>{isEditing ? "Скрыть заметку" : "Записать расшифровку"}</span>
									</DenteButton>
								</div>
								{isEditing ? (
									<div className="space-y-2">
										<DenteTextarea
											rows={2}
											value={transcriptDraft}
											onChange={(e) => setTranscriptDraft(e.target.value)}
											placeholder="Краткое содержание разговора или причина звонка"
											aria-label="Текст расшифровки звонка"
										/>
										<div className="flex justify-end gap-2">
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												loading={savingCallId === call.id}
												onClick={() => void handleSaveTranscript(call.id)}
											>
												Сохранить расшифровку
											</DenteButton>
										</div>
									</div>
								) : null}
							</div>
						);
					})}
				</div>
			)}
		</DenteCard>
	);
};
