import React, { useCallback, useEffect, useId, useState } from "react";
import { RefreshCw, CalendarClock, CheckCircle2, Share2, TrendingDown } from "lucide-react";
import {
	generateUuidV7,
	perioHealingDeltaSummarySchema,
	perioHealingPointSchema,
	type PerioHealingPoint,
	type PerioHealingTimelineResponse,
} from "@dental/shared";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { getDenteAuthHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { DenteButton } from "../ui/DenteButton";

function parseTimelineResponse(unwrapped: unknown): PerioHealingTimelineResponse {
	if (!isPlainRecord(unwrapped) || typeof unwrapped.patientId !== "string" || !Array.isArray(unwrapped.points)) {
		throw new Error("Некорректный формат ответа графика заживления.");
	}
	const points: PerioHealingPoint[] = [];
	for (const entry of unwrapped.points) {
		const parsed = perioHealingPointSchema.safeParse(entry);
		if (!parsed.success) {
			clientLogger.warn("[PerioHealingProgressChart] Invalid healing timeline point", {
				issues: parsed.error.issues.slice(0, 3),
			});
			throw new Error("Сервер вернул некорректную точку динамики заживления.");
		}
		points.push(parsed.data);
	}
	const deltaParsed = perioHealingDeltaSummarySchema.safeParse(unwrapped.deltaSummary);
	if (!deltaParsed.success) {
		clientLogger.warn("[PerioHealingProgressChart] Invalid healing deltaSummary", {
			issues: deltaParsed.error.issues.slice(0, 3),
		});
		throw new Error("Сервер вернул некорректную сводку динамики заживления.");
	}
	return {
		patientId: unwrapped.patientId,
		points,
		deltaSummary: deltaParsed.data,
	};
}

export interface PerioHealingProgressChartProps {
	readonly patientId: string;
	readonly refreshToken?: number | undefined;
}

export { parseTimelineResponse };

export const PerioHealingProgressChart: React.FC<PerioHealingProgressChartProps> = ({
	patientId,
	refreshToken = 0,
}) => {
	const chartUid = useId().replace(/:/g, "");
	const [timeline, setTimeline] = useState<PerioHealingTimelineResponse | null>(null);
	const [isLoading, setIsLoading] = useState(false);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);
	const [schedulingRecall, setSchedulingRecall] = useState(false);
	const [recallScheduledAt, setRecallScheduledAt] = useState<string | null>(null);
	const [showcasePublished, setShowcasePublished] = useState(false);

	const loadTimeline = useCallback(async () => {
		if (!patientId || patientId === "demo-patient") return;
		setIsLoading(true);
		setErrorMsg(null);
		try {
			const res = await fetch(
				`/api/periodontogram/patients/${encodeURIComponent(patientId)}/healing-timeline`,
				{ headers: getDenteAuthHeaders() },
			);
			if (!res.ok) {
				setErrorMsg("Не удалось загрузить динамику заживления.");
				return;
			}
			const unwrapped = unwrapApiEnvelope(await res.json());
			const data = parseTimelineResponse(unwrapped);
			setTimeline(data);
			const last = data.points[data.points.length - 1];
			if (last?.recallRecommendedAt) {
				setRecallScheduledAt(last.recallRecommendedAt);
			}
			if (last?.showcasePublished) {
				setShowcasePublished(true);
			}
		} catch (err) {
			clientLogger.warn("[PerioHealingProgressChart] Load timeline failed", err);
			setTimeline(null);
			setErrorMsg(
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось загрузить график заживления. Повторите попытку.",
			);
		} finally {
			setIsLoading(false);
		}
	}, [patientId]);

	useEffect(() => {
		void loadTimeline();
	}, [loadTimeline, refreshToken]);

	const handleScheduleRecall = async () => {
		if (!patientId || patientId === "demo-patient") {
			showToast("Контрольный визит через 3 месяца зафиксирован в карточке", "success");
			return;
		}
		setSchedulingRecall(true);
		try {
			const res = await fetch(
				`/api/periodontogram/${encodeURIComponent(patientId)}/schedule-spt-recall`,
				{
					method: "POST",
					headers: getDenteAuthHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
					}),
					body: JSON.stringify({
						intervalMonths: 3,
						note: "Контрольная пародонтограмма и поддерживающая гигиена",
					}),
				},
			);
			if (!res.ok) {
				showToast("Не удалось запланировать контрольный визит", "error");
				return;
			}
			const json: unknown = await res.json();
			const unwrapped = unwrapApiEnvelope(json);
			const recommended =
				isPlainRecord(unwrapped) && typeof unwrapped.recommendedAt === "string"
					? unwrapped.recommendedAt
					: null;
			setRecallScheduledAt(recommended);
			showToast("Контрольный визит через 3 месяца запланирован", "success");
		} catch (err) {
			clientLogger.warn("[PerioHealingProgressChart] Schedule recall failed", err);
			showToast("Ошибка сети при планировании контроля", "error");
		} finally {
			setSchedulingRecall(false);
		}
	};

	const points = timeline?.points ?? [];
	const delta = timeline?.deltaSummary;

	const svgWidth = 520;
	const svgHeight = 140;
	const padX = 28;
	const padY = 18;
	const innerW = svgWidth - padX * 2;
	const innerH = svgHeight - padY * 2;

	const toX = (idx: number) =>
		points.length <= 1
			? padX + innerW / 2
			: padX + (idx / (points.length - 1)) * innerW;
	const toY = (pct: number) =>
		padY + innerH - (Math.max(0, Math.min(100, pct)) / 100) * innerH;

	const bopPolyline = points.map((p, idx) => `${toX(idx)},${toY(p.bopPercent)}`).join(" ");
	const plaquePolyline = points
		.map((p, idx) => `${toX(idx)},${toY(p.plaqueIndexPercent)}`)
		.join(" ");

	return (
		<section
			data-testid="perio-healing-progress-chart"
			className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3 space-y-2.5"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2">
					<TrendingDown className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
					<h4 className="text-sm font-semibold text-[var(--ink)]">
						График заживления дёсен До и После
					</h4>
				</div>
				<div className="flex items-center gap-2 flex-wrap">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => {
							setShowcasePublished((prev) => !prev);
							showToast(
								!showcasePublished
									? "Деперсонализированный кейс отмечен для витрины клиники"
									: "Кейс скрыт из витрины клиники",
								"info",
							);
						}}
						leftIcon={<Share2 className="w-3.5 h-3.5" />}
					>
						{showcasePublished ? "Показано пациенту" : "Показать пациенту"}
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={schedulingRecall}
						onClick={() => void handleScheduleRecall()}
						leftIcon={<CalendarClock className="w-3.5 h-3.5" />}
					>
						Контроль через 3 мес.
					</DenteButton>
				</div>
			</div>

			{errorMsg ? (
				<div
					role="alert"
					data-testid="perio-healing-error"
					className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] px-3 py-2 text-xs text-[var(--bad-fg)]"
				>
					<span>{errorMsg}</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void loadTimeline()}
						leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
					>
						Повторить
					</DenteButton>
				</div>
			) : null}

			{isLoading && points.length === 0 ? (
				<div className="text-xs text-[var(--ink-muted)] py-3 text-center">
					Загружаем историю осмотров
				</div>
			) : points.length === 0 ? (
				<div className="text-xs text-[var(--ink-muted)] py-2">
					Динамика кровоточивости и карманов появится после сохранения первого осмотра и повторного визита.
				</div>
			) : points.length === 1 && points[0] ? (
				<div className="rounded-lg bg-[var(--paper-soft)]/70 px-3 py-2 text-xs text-[var(--ink-muted)]">
					Первичный осмотр сохранён ({new Date(points[0].recordedAt).toLocaleDateString("ru-RU")}): кровоточивость {points[0].bopPercent}%, налёт {points[0].plaqueIndexPercent}%. График динамики появится на повторном визите.
				</div>
			) : (
				<>
					<div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
						<div className="rounded-lg bg-[var(--paper-soft)] px-3 py-2 flex items-center justify-between sm:block">
							<div className="text-[var(--ink-muted)]">Динамика кровоточивости</div>
							<div className="font-semibold tabular-nums text-sm text-[var(--ink)]">
								{delta ? `${delta.bopDeltaPct > 0 ? "+" : ""}${delta.bopDeltaPct}%` : "0%"}
							</div>
						</div>
						<div className="rounded-lg bg-[var(--paper-soft)] px-3 py-2 flex items-center justify-between sm:block">
							<div className="text-[var(--ink-muted)]">Динамика налёта</div>
							<div className="font-semibold tabular-nums text-sm text-[var(--ink)]">
								{delta ? `${delta.plaqueDeltaPct > 0 ? "+" : ""}${delta.plaqueDeltaPct}%` : "0%"}
							</div>
						</div>
						<div className="rounded-lg bg-[var(--paper-soft)] px-3 py-2 flex items-center justify-between sm:block">
							<div className="text-[var(--ink-muted)]">Карманы 5 мм и глубже</div>
							<div className="font-semibold tabular-nums text-sm text-[var(--ink)]">
								{delta
									? `${delta.pocketGte5DeltaCount > 0 ? "+" : ""}${delta.pocketGte5DeltaCount}`
									: "0"}
							</div>
						</div>
					</div>

					<svg
						viewBox={`0 0 ${svgWidth} ${svgHeight}`}
						className="w-full h-32 text-[var(--ink-muted)]"
						role="img"
						aria-labelledby={`${chartUid}-title`}
					>
						<title id={`${chartUid}-title`}>Динамика кровоточивости и индекса налёта</title>
						<line x1={padX} y1={padY + innerH} x2={svgWidth - padX} y2={padY + innerH} stroke="currentColor" strokeOpacity="0.2" />
						<line x1={padX} y1={padY} x2={padX} y2={padY + innerH} stroke="currentColor" strokeOpacity="0.2" />
						{points.length > 1 ? (
							<>
								<polyline
									fill="none"
									stroke="var(--bad-fg)"
									strokeWidth="2.5"
									strokeLinecap="round"
									strokeLinejoin="round"
									points={bopPolyline}
								/>
								<polyline
									fill="none"
									stroke="var(--teal-text)"
									strokeWidth="2"
									strokeDasharray="4 3"
									strokeLinecap="round"
									strokeLinejoin="round"
									points={plaquePolyline}
								/>
							</>
						) : null}
						{points.map((pt, idx) => (
							<g key={pt.snapshotId}>
								<circle cx={toX(idx)} cy={toY(pt.bopPercent)} r="4" fill="var(--bad-fg)" />
								<circle cx={toX(idx)} cy={toY(pt.plaqueIndexPercent)} r="3.5" fill="var(--teal-text)" />
								<text
									x={toX(idx)}
									y={svgHeight - 3}
									textAnchor="middle"
									fontSize="10"
									fill="currentColor"
								>
									{new Date(pt.recordedAt).toLocaleDateString("ru-RU", {
										day: "2-digit",
										month: "2-digit",
									})}
								</text>
							</g>
						))}
					</svg>
				</>
			)}

			{recallScheduledAt ? (
				<div className="flex items-center gap-1.5 text-xs text-[var(--primary-text)]">
					<CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
					<span>
						Следующий контроль запланирован на{" "}
						{new Date(recallScheduledAt).toLocaleDateString("ru-RU")}
					</span>
				</div>
			) : null}
		</section>
	);
};
