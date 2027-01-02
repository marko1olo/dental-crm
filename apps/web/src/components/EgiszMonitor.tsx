import {
	AlertTriangle,
	CheckCircle2,
	Download,
	Info,
	RefreshCcw,
	ShieldCheck,
	ShieldOff,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isValidUuid } from "@dental/shared";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { useAppLogicContext } from "../contexts/AppLogicContext";
import { isPlainRecord } from "../lib/apiResponseHandler";
import { useEffectiveClinicTimezone } from "../lib/effectiveClinicTimezone";
import { sanitizeDownloadFileName } from "../services/documentsApi";
import {
	fetchEgiszIntegrationStatusRawApi,
	fetchEgiszPatientLogsRawApi,
	fetchEgiszVisitCdaApi,
	sendEgiszVisitRawApi,
} from "../services/egiszApi";
import { fetchPatientRecentVisitSummariesApi } from "../services/visitApi";
import { clientLogger } from "../services/logging/clientLogger";
import {
	classifyFailedHttpStatus,
	type EgiszEndpointOutcome,
	type EgiszIntegrationStatus,
	type EgiszTone,
	type EgiszVisitTransmission,
	readIntegrationStatus,
	readVisitTransmission,
	resolveEgiszPanelState,
} from "./integrations/egiszAvailability";
import { DenteButton } from "./ui/DenteButton";
import { DenteSelect, type DenteSelectOption } from "./ui/DenteSelect";

/**
 * ПАНЕЛЬ СОСТОЯНИЯ ОТЧЁТНОСТИ В ЕГИСЗ.
 *
 * КОНТРАКТ С СЕРВЕРОМ (apps/api/src/routes/egiszModules/egiszRoutes.ts):
 * - GET  /api/clinical/egisz/integration-status (:357) — отдаёт `configured`,
 *        `capabilities.remdTransmission` и имена незаданных настроек.
 * - GET  /api/egisz/logs/:patientId (:573) — журнал выгрузок пациента; вызывается
 *        только когда шлюз настроен и подтвердил `remdTransmission === true`.
 * - POST /api/egisz/send (:599) — проверяет подписанный дневник и УКЭП врача.
 * - GET  /api/egisz/visits/:visitId/cda — выгрузка документа приёма.
 *
 * Решение о состоянии и доступности отправки целиком принимает
 * resolveEgiszPanelState в ./integrations/egiszAvailability.
 */

export interface EgiszMonitorProps {
	readonly patientId?: string | undefined;
	readonly visitId?: string | undefined;
	readonly secondaryActionOnly?: boolean | undefined;
}

/** Внешний вид состояния. Тон приходит из чистого модуля, цвета живут здесь. */
const TONE_STYLES: Record<
	EgiszTone,
	{ readonly frame: string; readonly headline: string; readonly icon: string }
> = {
	neutral: {
		frame: "border-[var(--line)]",
		headline: "text-[var(--ink)]",
		icon: "text-[var(--ink-muted)]",
	},
	info: {
		frame: "border-[var(--info-border)]",
		headline: "text-[var(--ink)]",
		icon: "text-[var(--info-ink)]",
	},
	warning: {
		frame: "border-[var(--warning-line)]",
		headline: "text-[var(--warning-ink)]",
		icon: "text-[var(--warning-ink)]",
	},
	danger: {
		frame: "border-[var(--danger-line)]",
		headline: "text-[var(--danger-ink)]",
		icon: "text-[var(--danger-ink)]",
	},
	success: {
		frame: "border-[var(--success-line)]",
		headline: "text-[var(--success-ink)]",
		icon: "text-[var(--success-ink)]",
	},
};

const CDA_OBJECT_URL_REVOKE_DELAY_MS = 10_000;

export const EgiszMonitor: React.FC<EgiszMonitorProps> = ({
	patientId = "",
	visitId = "",
	secondaryActionOnly = false,
}) => {
	// `|| {}` убран: useAppLogicContext() либо отдаёт контекст, либо бросает
	// исключение (contexts/AppLogicContext.tsx) — пустой объект он больше не
	// выдумывает, и вторая ветка была недостижима. Проверка на сам `auth` ниже
	// остаётся: контекст может быть, а раздела авторизации в нём — нет.
	const appLogic = useAppLogicContext();
	const authContext = appLogic?.auth;
	const clinicTimezone = useEffectiveClinicTimezone();

	const [statusOutcome, setStatusOutcome] =
		useState<EgiszEndpointOutcome<EgiszIntegrationStatus> | null>(null);
	const [journalOutcome, setJournalOutcome] =
		useState<EgiszEndpointOutcome<EgiszVisitTransmission | null> | null>(null);
	const [isSending, setIsSending] = useState(false);
	const [sendProblem, setSendProblem] = useState<string | null>(null);
	const [isExportingCda, setIsExportingCda] = useState(false);
	const [selectedVisitId, setSelectedVisitId] = useState("");
	const [recentVisitOptions, setRecentVisitOptions] = useState<readonly DenteSelectOption[]>([]);
	const [isLoadingVisits, setIsLoadingVisits] = useState(false);
	const [visitsLoadError, setVisitsLoadError] = useState<string | null>(null);
	const loadReqSeqRef = useRef(0);
	const loadAbortRef = useRef<AbortController | null>(null);
	const visitsReqSeqRef = useRef(0);
	const revokeTimerRef = useRef<number | null>(null);
	const activeObjectUrlRef = useRef<string | null>(null);
	const effectiveVisitId = visitId.trim() || selectedVisitId.trim();

	useEffect(() => {
		return () => {
			loadAbortRef.current?.abort();
			if (revokeTimerRef.current !== null && typeof window !== "undefined") {
				window.clearTimeout(revokeTimerRef.current);
				revokeTimerRef.current = null;
			}
			if (activeObjectUrlRef.current) {
				URL.revokeObjectURL(activeObjectUrlRef.current);
				activeObjectUrlRef.current = null;
			}
		};
	}, []);

	/**
	 * Одно правило для всех запросов: сначала проверяем статус шлюза, а журнал
	 * выгрузок запрашиваем только при подтверждённой передаче РЭМД.
	 */
	const load = useCallback(async () => {
		const seq = ++loadReqSeqRef.current;
		loadAbortRef.current?.abort();
		const controller = new AbortController();
		loadAbortRef.current = controller;

		setStatusOutcome(null);
		setJournalOutcome(null);
		setSendProblem(null);

		const headers = authContext ? authContext.denteClinicalReadHeaders() : undefined;
		let status: EgiszEndpointOutcome<EgiszIntegrationStatus>;
		try {
			const res = await fetchEgiszIntegrationStatusRawApi({
				signal: controller.signal,
				...(headers ? { headers } : {}),
			});
			if (seq !== loadReqSeqRef.current) return;
			if (!res.ok) {
				clientLogger.warn("[EgiszMonitor] Status endpoint returned non-OK status", { status: res.status });
				status = classifyFailedHttpStatus(res.status);
			} else {
				status = readIntegrationStatus(res.payload);
			}
		} catch (err: unknown) {
			if (controller.signal.aborted || seq !== loadReqSeqRef.current) return;
			clientLogger.warn("[EgiszMonitor] Status request failed", err);
			status = { kind: "network" };
		}

		let journal: EgiszEndpointOutcome<EgiszVisitTransmission | null> = {
			kind: "ok",
			data: null,
		};
		const trimmedPatientId = patientId.trim();
		const canQueryLogs =
			status.kind === "ok" &&
			status.data.configured &&
			status.data.remdTransmission &&
			trimmedPatientId.length > 0;
		if (canQueryLogs) {
			try {
				const res = await fetchEgiszPatientLogsRawApi(trimmedPatientId, {
					signal: controller.signal,
					...(headers ? { headers } : {}),
				});
				if (seq !== loadReqSeqRef.current) return;
				if (!res.ok) {
					clientLogger.warn("[EgiszMonitor] Logs endpoint returned non-OK status", { status: res.status });
					journal = classifyFailedHttpStatus(res.status);
				} else {
					journal = readVisitTransmission(res.payload, effectiveVisitId);
				}
			} catch (err: unknown) {
				if (controller.signal.aborted || seq !== loadReqSeqRef.current) return;
				clientLogger.warn("[EgiszMonitor] Logs request failed", err);
				journal = { kind: "network" };
			}
		}

		if (seq !== loadReqSeqRef.current) return;
		setStatusOutcome(status);
		setJournalOutcome(journal);
	}, [authContext, patientId, effectiveVisitId]);

	useEffect(() => {
		void load();
	}, [load]);

	useEffect(() => {
		const trimmedPatientId = patientId.trim();
		if (visitId.trim() || !isValidUuid(trimmedPatientId)) {
			setRecentVisitOptions([]);
			setVisitsLoadError(null);
			setIsLoadingVisits(false);
			return;
		}
		const seq = ++visitsReqSeqRef.current;
		const controller = new AbortController();
		setIsLoadingVisits(true);
		setVisitsLoadError(null);
		const headers = authContext ? authContext.denteClinicalReadHeaders() : undefined;
		void fetchPatientRecentVisitSummariesApi(trimmedPatientId, {
			signal: controller.signal,
			...(headers ? { headers } : {}),
		})
			.then((rows) => {
				if (controller.signal.aborted || seq !== visitsReqSeqRef.current) return;
				const options: DenteSelectOption[] = [];
				for (const item of rows) {
					if (!isPlainRecord(item) || typeof item.id !== "string" || !item.id.trim()) continue;
					const rawDate = typeof item.visitDate === "string" ? new Date(item.visitDate) : null;
					const dateLabel =
						rawDate && !Number.isNaN(rawDate.getTime())
							? formatInClinicTz(rawDate, clinicTimezone, "DD.MM.YYYY HH:mm")
							: "Дата не указана";
					const diagnosis =
						typeof item.diagnosis === "string" && item.diagnosis.trim()
							? ` · ${item.diagnosis.trim()}`
							: "";
					options.push({
						value: item.id,
						label: `${dateLabel}${diagnosis}`,
					});
				}
				setRecentVisitOptions(options);
				setSelectedVisitId((prev) =>
					prev && options.some((o) => o.value === prev) ? prev : "",
				);
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted || seq !== visitsReqSeqRef.current) return;
				clientLogger.warn("[EgiszMonitor] Failed to load recent patient visits", err);
				setRecentVisitOptions([]);
				setVisitsLoadError("Не удалось загрузить список недавних приёмов пациента.");
			})
			.finally(() => {
				if (!controller.signal.aborted && seq === visitsReqSeqRef.current) {
					setIsLoadingVisits(false);
				}
			});
		return () => {
			controller.abort();
		};
	}, [authContext, clinicTimezone, patientId, visitId]);

	const state = resolveEgiszPanelState({ statusOutcome, journalOutcome });
	const tone = TONE_STYLES[state.tone];
	const isLoading = state.kind === "loading";

	const handleSend = async () => {
		if (!state.canTransmit || isSending) return;
		if (!effectiveVisitId) {
			setSendProblem("Выберите сохранённый приём из списка перед отправкой в ЕГИСЗ.");
			return;
		}

		setIsSending(true);
		setSendProblem(null);
		try {
			const headers = authContext ? authContext.denteClinicalMutationHeaders() : undefined;
			const res = await sendEgiszVisitRawApi(
				{ patientId, visitId: effectiveVisitId },
				headers ? { headers } : undefined,
			);
			if (!res.ok) {
				const problem = classifyFailedHttpStatus(res.status);
				setSendProblem(
					problem.kind === "missing"
						? "Отправка не выполнена: сервер программы не принимает выгрузку в ЕГИСЗ."
						: problem.kind === "unauthorized"
							? "Отправка не выполнена: права на выгрузку не подтверждены. Войдите в кабинет клиники заново."
							: "Отправка не выполнена: сервер программы ответил ошибкой. Документ в Минздрав не ушёл.",
				);
			}
		} catch (err: unknown) {
			clientLogger.warn("[EgiszMonitor] Failed to send document to EGISZ", err);
			setSendProblem(
				"Отправка не выполнена: запрос не дошёл до сервера. Документ в Минздрав не ушёл.",
			);
		} finally {
			setIsSending(false);
			await load();
		}
	};

	const handleDownloadVisitCda = async () => {
		if (isExportingCda) return;
		if (!effectiveVisitId) {
			setSendProblem("Выберите сохранённый приём из списка, чтобы выгрузить документ.");
			return;
		}
		setIsExportingCda(true);
		setSendProblem(null);
		try {
			const xml = await fetchEgiszVisitCdaApi(effectiveVisitId);
			const blob = new Blob([xml], { type: "application/xml;charset=utf-8" });
			if (revokeTimerRef.current !== null && typeof window !== "undefined") {
				window.clearTimeout(revokeTimerRef.current);
				revokeTimerRef.current = null;
			}
			if (activeObjectUrlRef.current) {
				URL.revokeObjectURL(activeObjectUrlRef.current);
				activeObjectUrlRef.current = null;
			}
			const url = URL.createObjectURL(blob);
			activeObjectUrlRef.current = url;
			let link: HTMLAnchorElement | null = null;
			try {
				link = document.createElement("a");
				link.href = url;
				link.download = sanitizeDownloadFileName(
					`visit-cda-${effectiveVisitId}.xml`,
					"visit-cda.xml",
				);
				document.body.appendChild(link);
				link.click();
			} finally {
				if (link?.parentNode) {
					link.parentNode.removeChild(link);
				}
				if (typeof window !== "undefined") {
					revokeTimerRef.current = window.setTimeout(() => {
						URL.revokeObjectURL(url);
						if (activeObjectUrlRef.current === url) {
							activeObjectUrlRef.current = null;
						}
						revokeTimerRef.current = null;
					}, CDA_OBJECT_URL_REVOKE_DELAY_MS);
				} else {
					URL.revokeObjectURL(url);
					activeObjectUrlRef.current = null;
				}
			}
		} catch (err: unknown) {
			clientLogger.warn("[EgiszMonitor] Failed to export visit CDA XML", err);
			setSendProblem(
				err instanceof Error
					? err.message
					: "Не удалось выгрузить электронный документ приёма.",
			);
		} finally {
			setIsExportingCda(false);
		}
	};

	const visitOptions = useMemo(() => recentVisitOptions, [recentVisitOptions]);

	const StateIcon =
		state.kind === "accepted"
			? ShieldCheck
			: state.tone === "danger"
				? AlertTriangle
				: state.kind === "unavailable"
					? ShieldOff
					: state.tone === "warning"
						? AlertTriangle
						: isLoading
							? RefreshCcw
							: Info;

	return (
		<div
			data-testid="egisz-monitor-panel"
			data-egisz-state={state.kind}
			className={`panel mt-4 p-4 rounded-xl bg-[var(--paper-strong)] border ${tone.frame} text-[var(--ink)] flex flex-col gap-3 shadow-sm`}
		>
			<div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
				<div className="flex items-start gap-3 min-w-0">
					<StateIcon
						size={24}
						className={`shrink-0 mt-0.5 ${tone.icon} ${isLoading ? "animate-spin" : ""}`}
						aria-hidden="true"
					/>
					<div className="min-w-0">
						<h3 className="m-0 text-sm font-semibold text-[var(--ink)] break-words">
							Отчётность в ЕГИСЗ (РЭМД)
						</h3>
						<p
							className={`mt-1 mb-0 text-sm font-medium break-words ${tone.headline}`}
						>
							{state.headline}
						</p>
						<p className="mt-1 mb-0 text-xs text-[var(--ink-muted)] break-words">
							{state.detail}
						</p>
					</div>
				</div>

				{/*
					Кнопки и причина запрета стоят рядом, а не в подсказке: причину,
					спрятанную в title, врач не увидит. §3.
				*/}
				<div className="flex flex-col items-stretch gap-1.5 sm:items-end sm:shrink-0">
					<div className="flex flex-wrap gap-2 sm:justify-end">
						<DenteButton
							variant="secondary"
							size="md"
							onClick={() => void handleDownloadVisitCda()}
							loading={isExportingCda}
							leftIcon={<Download size={14} className="text-current shrink-0" aria-hidden="true" />}
							data-testid="btn-egisz-download-cda"
						>
							{isExportingCda ? "Выгружаем документ" : "Скачать документ СЭМД"}
						</DenteButton>
						{state.canRetryLoad && (
							<DenteButton
								variant="secondary"
								size="md"
								clinicalAutonomy={false}
								onClick={() => void load()}
								disabled={isLoading || isSending}
								leftIcon={<RefreshCcw size={14} className="text-current shrink-0" aria-hidden="true" />}
							>
								Проверить снова
							</DenteButton>
						)}
						<DenteButton
							variant={secondaryActionOnly || state.kind === "failed" ? "secondary" : "primary"}
							size="md"
							clinicalAutonomy={false}
							onClick={handleSend}
							disabled={!state.canTransmit || isSending || isLoading}
							aria-disabled={!state.canTransmit || isSending || isLoading}
							rightIcon={
								state.kind === "accepted" ? (
									<CheckCircle2 size={16} className="text-current shrink-0" aria-hidden="true" />
								) : undefined
							}
						>
							{isSending
								? "Отправляем"
								: state.kind === "failed"
									? "Отправить заново"
									: "Отправить в ЕГИСЗ"}
						</DenteButton>
					</div>
					{state.transmitBlockedReason && (
						<p className="m-0 text-xs text-[var(--ink-muted)] break-words sm:text-right sm:max-w-[16rem]">
							{state.transmitBlockedReason}
						</p>
					)}
				</div>
			</div>

			{!visitId.trim() && (
				<div className="max-w-md space-y-1">
					<DenteSelect
						label="Приём для выгрузки СЭМД"
						placeholder={
							!patientId.trim()
								? "Сначала откройте карту пациента"
								: isLoadingVisits
									? "Загружаем последние приёмы"
									: visitOptions.length > 0
										? "Выберите приём из списка"
										: "Нет завершённых приёмов пациента"
						}
						options={visitOptions}
						value={selectedVisitId}
						onChange={setSelectedVisitId}
						error={visitsLoadError ?? undefined}
						testId="egisz-monitor-visit-id-input"
					/>
				</div>
			)}

			{/*
				Имена переменных окружения — технические идентификаторы, поэтому они
				стоят отдельным блоком и не вставляются внутрь русской фразы.
			*/}
			{state.missingConfiguration.length > 0 && (
				<div className="p-3 rounded-lg bg-[var(--warning-soft)] border border-[var(--warning-line)]">
					<p className="m-0 mb-1.5 text-xs font-semibold text-[var(--warning-ink)]">
						Не заданы настройки сервера:
					</p>
					<ul className="m-0 pl-4 flex flex-col gap-0.5">
						{state.missingConfiguration?.map((name) => (
							<li
								key={name}
								className="text-xs font-mono text-[var(--warning-ink)] break-all"
							>
								{name}
							</li>
						))}
					</ul>
				</div>
			)}

			{sendProblem && (
				<p
					data-testid="egisz-send-problem"
					className="m-0 p-3 rounded-lg text-xs font-medium bg-[var(--danger-soft)] border border-[var(--danger-line)] text-[var(--danger-ink)] break-words"
				>
					{sendProblem}
				</p>
			)}

			{state.transactionId && (
				<p className="m-0 text-xs text-[var(--ink-muted)] break-all">
					Номер транзакции:{" "}
					<span className="font-mono text-[var(--ink)]">
						{state.transactionId}
					</span>
				</p>
			)}

			{state.xmlPreview && (
				<div className="p-3 bg-[var(--paper-soft)] rounded-lg border border-[var(--line)]">
					<p className="m-0 mb-2 text-xs font-semibold text-[var(--ink-muted)]">
						Сгенерированный документ СЭМД (предпросмотр)
					</p>
					<pre className="m-0 text-xs text-[var(--ink)] overflow-x-auto whitespace-pre-wrap font-mono">
						{state.xmlPreview}
					</pre>
				</div>
			)}
		</div>
	);
};
