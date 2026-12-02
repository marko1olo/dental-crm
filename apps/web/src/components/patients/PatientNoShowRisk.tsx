/**
 * PatientNoShowRisk.tsx — Дисциплина визитов и аналитика неявок пациента (Фича №35, Мандат 8b).
 * Монолитный модуль в Sweet Spot (200-300 строк), консолидирующий типы, статистику и хуки загрузки.
 */

import type { Appointment } from "@dental/shared";
import {
	AlertTriangle,
	CalendarClock,
	CheckCircle,
	ShieldAlert,
} from "lucide-react";
import React, { useEffect, useMemo, useState } from "react";
import { DenteButton } from "../ui";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../../lib/denteRequestHeaders";
import type { PanelSubject } from "../../lib/panelStateText";
import { logger } from "../../utils/logger";
import { PanelLoadFailure } from "../PanelLoadFailure";

// ─── 1. КОНСТАНТЫ И УТИЛИТЫ ОЦЕНКИ РИСКА ──────────────────────────────────────

export const NO_SHOW_SUBJECT: PanelSubject = {
	notLoadedTitle: "Риск неявки не рассчитан",
	accusative: "оценку риска неявки",
	emptyTitle: "Риск неявки не рассчитан",
	emptyHint: "Расчёт опирается на историю записей пациента: сколько раз приходил, сколько отменял.",
	failureConsequence:
		"Расчёт не выполнен, поэтому пациента нельзя считать ни надёжным, ни рискованным. Позвоните и подтвердите запись обычным порядком.",
};

export function getRiskClass(level: string): string {
	switch (level) {
		case "high":
			return "text-red-600 dark:text-red-400";
		case "medium":
			return "text-amber-600 dark:text-amber-400";
		case "low":
			return "text-emerald-600 dark:text-emerald-400";
		default:
			return "text-slate-600 dark:text-slate-400";
	}
}

export function getRiskLabel(level: string, noShows = 0, considered = 1): string {
	if (considered <= 0) return "Новый пациент: нет истории визитов";
	if (noShows === 0) return "Надёжный пациент: визиты без пропусков";
	switch (level) {
		case "high":
			return "Повышенное внимание: были неявки в истории";
		case "medium":
			return "Умеренная дисциплина: единичные пропуски";
		case "low":
			return "Надёжный пациент: регулярная явка";
		default:
			return "История визитов формируется";
	}
}

export function getRiskIcon(level: string, noShows = 0, considered = 1): React.ReactElement {
	if (considered <= 0) {
		return React.createElement(CalendarClock, { size: 16, className: "text-[var(--muted)] shrink-0" });
	}
	if (noShows === 0) return React.createElement(CheckCircle, { size: 16, className: "text-[var(--primary)] shrink-0" });
	switch (level) {
		case "high":
			return React.createElement(ShieldAlert, { size: 16, className: "text-red-500 shrink-0" });
		case "medium":
			return React.createElement(AlertTriangle, { size: 16, className: "text-amber-500 shrink-0" });
		case "low":
			return React.createElement(CheckCircle, { size: 16, className: "text-[var(--primary)] shrink-0" });
		default:
			return React.createElement(CalendarClock, { size: 16, className: "text-[var(--muted)] shrink-0" });
	}
}

export type PatientNoShowRiskProps = {
	readonly patientId: string | null;
	readonly appointments?: readonly Appointment[] | undefined;
};

const DECIDED_PAST_STATUSES = new Set([
	"completed",
	"arrived",
	"in_treatment",
	"no_show",
	"cancelled",
]);

function countLocalDecidedPastAppointments(
	appointments: readonly Appointment[],
	patientId: string,
): number {
	const nowMs = Date.now();
	let count = 0;
	for (const appt of appointments) {
		if (appt.patientId !== patientId) continue;
		if (!DECIDED_PAST_STATUSES.has(appt.status)) continue;
		const startsMs = Date.parse(appt.startsAt);
		if (Number.isFinite(startsMs) && startsMs < nowMs) {
			count += 1;
		}
	}
	return count;
}

function parsePatientNoShowRiskData(raw: unknown): PatientNoShowRiskData | null {
	const unwrapped = unwrapApiEnvelope(raw);
	if (!isPlainRecord(unwrapped)) return null;
	const historyRaw = unwrapped.history;
	let history: PatientNoShowRiskData["history"];
	if (isPlainRecord(historyRaw)) {
		history = {
			attended: typeof historyRaw.attended === "number" ? historyRaw.attended : 0,
			noShows: typeof historyRaw.noShows === "number" ? historyRaw.noShows : 0,
			cancellations: typeof historyRaw.cancellations === "number" ? historyRaw.cancellations : 0,
			consideredAppointments:
				typeof historyRaw.consideredAppointments === "number"
					? historyRaw.consideredAppointments
					: 0,
		};
	}
	return {
		score: typeof unwrapped.score === "number" ? unwrapped.score : undefined,
		riskLevel: typeof unwrapped.riskLevel === "string" ? unwrapped.riskLevel : undefined,
		recommendedAction:
			typeof unwrapped.recommendedAction === "string" ? unwrapped.recommendedAction : undefined,
		isNewPatient: typeof unwrapped.isNewPatient === "boolean" ? unwrapped.isNewPatient : undefined,
		history,
		factors: Array.isArray(unwrapped.factors) ? unwrapped.factors : undefined,
		explanation: typeof unwrapped.explanation === "string" ? unwrapped.explanation : undefined,
	};
}

export function createNewPatientFallbackRisk(considered = 0): PatientNoShowRiskData {
	return {
		history: {
			consideredAppointments: considered,
			attended: considered,
			noShows: 0,
			cancellations: 0,
		},
		riskLevel: "new",
		isNewPatient: true,
		factors: ["Новый пациент: формируется история посещений"],
		recommendedAction: "Подтвердить запись за 24 часа телефонным звонком или сообщением",
	};
}

// ─── 2. ПРЕДСТАВЛЕНИЕ СТАТИСТИКИ ──────────────────────────────────────────────

export type PatientNoShowRiskFactor = string | {
	factor: string;
	impact?: string | number | undefined;
	description?: string | undefined;
};

export interface PatientNoShowRiskData {
	score?: number | undefined;
	riskLevel?: string | undefined;
	recommendedAction?: string | undefined;
	isNewPatient?: boolean | undefined;
	history?: {
		attended: number;
		noShows: number;
		cancellations: number;
		consideredAppointments: number;
	} | undefined;
	factors?: PatientNoShowRiskFactor[] | undefined;
	explanation?: string | undefined;
}

export interface PatientNoShowRiskStatsProps {
	readonly riskData: PatientNoShowRiskData | null | undefined;
}

export function PatientNoShowRiskStats({ riskData }: PatientNoShowRiskStatsProps) {
	if (!riskData) return null;
	const { history, riskLevel, factors, recommendedAction } = riskData;
	const considered = history?.consideredAppointments ?? 0;
	const hasHistory = considered > 0;

	return (
		<div>
			{history && (
				<div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-3">
					<div className="p-2.5 rounded-lg bg-[var(--paper-soft)]">
						<div className="text-xs font-medium text-[var(--muted)]">Визитов</div>
						<div className={`text-[15px] font-bold font-mono tabular-nums ${hasHistory ? "text-[var(--primary-text,var(--accent-text))]" : "text-[var(--ink)]"}`}>
							{history.attended}
						</div>
					</div>
					<div className="p-2.5 rounded-lg bg-[var(--paper-soft)]">
						<div className="text-xs font-medium text-[var(--muted)]">Неявок</div>
						<div
							className={`text-[15px] font-bold font-mono tabular-nums ${
								history.noShows > 0 ? "text-rose-600 dark:text-rose-400" : "text-[var(--ink)]"
							}`}
						>
							{history.noShows}
						</div>
					</div>
					<div className="p-2.5 rounded-lg bg-[var(--paper-soft)]">
						<div className="text-xs font-medium text-[var(--muted)]">Отмен</div>
						<div className="text-[15px] font-bold font-mono tabular-nums text-[var(--ink)]">{history.cancellations}</div>
					</div>
					<div className="p-2.5 rounded-lg bg-[var(--paper-soft)]">
						<div className="text-xs font-medium text-[var(--muted)]">Дисциплина</div>
						{hasHistory ? (
							<div className="text-[15px] font-bold font-mono tabular-nums text-[var(--primary-text,var(--accent-text))]">
								{`${Math.round((history.attended / considered) * 100)}%`}
							</div>
						) : (
							<div className="text-[13px] font-semibold text-[var(--muted)]">Нет истории</div>
						)}
					</div>
				</div>
			)}

			<div className="flex flex-wrap justify-between items-center gap-2 mb-3 p-3 rounded-lg bg-[var(--paper-soft)]">
				<div className="flex items-center gap-2 min-w-0">
					{getRiskIcon(riskLevel ?? "", history?.noShows ?? 0, considered)}
					<span className={`text-[13px] font-semibold ${hasHistory ? getRiskClass(riskLevel ?? "") : "text-[var(--ink)]"}`}>
						{getRiskLabel(riskLevel ?? "", history?.noShows ?? 0, considered)}
					</span>
				</div>
				<div className="px-2.5 py-1 rounded-md text-xs font-medium bg-[var(--paper-strong)] text-[var(--ink)]">
					{`Визитов: ${history?.attended ?? 0}, неявок: ${history?.noShows ?? 0}, отмен: ${history?.cancellations ?? 0}`}
				</div>
			</div>

			{(factors ?? []).length > 0 && (
				<div className="mt-3">
					<span className="text-xs font-bold text-[var(--ink)]">Факторы надёжности расписания:</span>
					<ul className="mt-1 space-y-1 text-xs text-[var(--muted)] pl-4 list-disc">
						{(factors ?? []).map((factor, idx) => {
							const text = typeof factor === "string" ? factor : factor.factor;
							const key = typeof factor === "string" ? `${factor}-${idx}` : factor.factor;
							return <li key={key}>{text}</li>;
						})}
					</ul>
				</div>
			)}

			{recommendedAction && (
				<div className="mt-3 p-2.5 rounded bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/80 text-xs text-emerald-800 dark:text-emerald-200">
					<strong>Рекомендуемое действие администратора:</strong> {recommendedAction}
				</div>
			)}
		</div>
	);
}

// ─── 3. ОСНОВНОЙ ВИДЖЕТ ПАНЕЛИ ────────────────────────────────────────────────

export const PatientNoShowRisk: React.FC<PatientNoShowRiskProps> = ({ patientId, appointments }) => {
	const appLogic = useOptionalAppLogicContext();
	const sourceAppointments = appointments ?? appLogic?.dashboard?.appointments;
	const localDecidedCount = useMemo(() => {
		if (!patientId || !sourceAppointments) return null;
		return countLocalDecidedPastAppointments(sourceAppointments, patientId);
	}, [patientId, sourceAppointments]);

	const [loading, setLoading] = useState(false);
	const [riskData, setRiskData] = useState<PatientNoShowRiskData | null>(null);
	const [reloadToken, setReloadToken] = useState(0);
	const [failure, setFailure] = useState<{ status: number | null } | null>(null);

	useEffect(() => {
		if (!patientId) {
			setRiskData(null);
			setFailure(null);
			setLoading(false);
			return;
		}
		if (localDecidedCount !== null && localDecidedCount < 2) {
			setRiskData(createNewPatientFallbackRisk(localDecidedCount));
			setFailure(null);
			setLoading(false);
			return;
		}
		setRiskData(null);
		setFailure(null);
		setLoading(true);

		const controller = new AbortController();
		let cancelled = false;

		(async () => {
			try {
				const res = await fetch("/api/ai/predict-no-show", {
					method: "POST",
					headers: { "Content-Type": "application/json", ...denteClinicalReadHeaders() },
					body: JSON.stringify({ patientId }),
					signal: controller.signal,
				});
				if (cancelled) return;
				if (res.ok) {
					let data: PatientNoShowRiskData | null = null;
					try {
						const raw: unknown = await res.json();
						data = parsePatientNoShowRiskData(raw);
					} catch (err: unknown) {
						logger.error(err);
					}
					if (cancelled) return;
					if (data) setRiskData(data);
					else setFailure({ status: res.status });
				} else if (res.status === 422) {
					let considered = 0;
					try {
						const raw: unknown = await res.json();
						const unwrapped = unwrapApiEnvelope(raw);
						if (isPlainRecord(unwrapped) && typeof unwrapped.consideredAppointments === "number") {
							considered = unwrapped.consideredAppointments;
						}
					} catch (err: unknown) {
						logger.warn("[PatientNoShowRisk] Non-JSON 422 response", err);
					}
					if (cancelled) return;
					setRiskData(createNewPatientFallbackRisk(considered));
				} else {
					setFailure({ status: res.status });
				}
			} catch (e: unknown) {
				if (cancelled || (e instanceof Error && e.name === "AbortError")) return;
				logger.error("Failed to fetch no-show discipline statistics", e);
				setFailure({ status: null });
			} finally {
				if (!cancelled) setLoading(false);
			}
		})();

		return () => {
			cancelled = true;
			controller.abort();
		};
	}, [patientId, localDecidedCount, reloadToken]);

	if (!patientId) return null;

	return (
		<div data-testid="patient-no-show-risk" className="panel p-3.5 rounded-xl border bg-[var(--paper)] border-[var(--line)] text-[var(--ink)] shadow-2xs">
			<h3 className="panel-heading compact-heading flex items-center gap-2 mb-3 pb-2 border-b border-[var(--line)]" title="Дисциплина визитов и статистика неявок пациента">
				<CalendarClock size={16} className="text-[var(--primary-text,var(--accent-text))] shrink-0" />
				<span className="text-sm font-semibold">Дисциплина визитов и статистика неявок</span>
			</h3>

			{loading ? (
				<div className="text-xs text-[var(--muted)] py-3">Загрузка статистики визитов пациента…</div>
			) : failure ? (
				<PanelLoadFailure subject={NO_SHOW_SUBJECT} status={failure.status} onRetry={() => setReloadToken((t) => t + 1)} />
			) : riskData ? (
				<PatientNoShowRiskStats riskData={riskData} />
			) : (
				<div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 py-2">
					<span className="text-xs text-[var(--muted)]">Статистика посещаемости по журналу приёмов</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setReloadToken((t) => t + 1)}
					>
						{loading ? "Загрузка…" : "Обновить статистику"}
					</DenteButton>
				</div>
			)}
		</div>
	);
};

export default PatientNoShowRisk;
