import { CalendarClock, RefreshCw, Users } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { fetchTelegramRetentionRadarApi } from "../../services/telegramApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { DenteBadge, DenteButton, DenteCard, DenteSelect } from "../ui";

interface RetentionCandidateView {
	readonly id: string;
	readonly fullName: string;
	readonly phone: string;
	readonly monthsSinceVisit: number | null;
}

function parseRetentionCandidates(
	raw: readonly Record<string, unknown>[],
): RetentionCandidateView[] {
	const items: RetentionCandidateView[] = [];
	for (let i = 0; i < raw.length; i += 1) {
		const row = raw[i];
		if (!row) continue;
		const id =
			typeof row.patientId === "string"
				? row.patientId
				: typeof row.id === "string"
					? row.id
					: `candidate-${i}`;
		const fullName =
			typeof row.fullName === "string" && row.fullName.trim()
				? row.fullName.trim()
				: typeof row.name === "string" && row.name.trim()
					? row.name.trim()
					: "Пациент клиники";
		const phone = typeof row.phone === "string" ? row.phone.trim() : "";
		const monthsRaw = row.monthsSinceVisit ?? row.monthsAgo;
		const monthsSinceVisit =
			typeof monthsRaw === "number" && Number.isFinite(monthsRaw)
				? Math.max(0, Math.round(monthsRaw))
				: null;
		items.push({ id, fullName, phone, monthsSinceVisit });
	}
	return items;
}

export const MarketingRetentionRadarCard: React.FC = () => {
	const [minMonths, setMinMonths] = useState<number>(6);
	const [candidates, setCandidates] = useState<readonly RetentionCandidateView[]>([]);
	const [totalCount, setTotalCount] = useState<number>(0);
	const [loading, setLoading] = useState<boolean>(false);
	const [errorText, setErrorText] = useState<string | null>(null);

	const loadRadar = useCallback(
		async (months: number, signal?: AbortSignal) => {
			setLoading(true);
			setErrorText(null);
			try {
				const res = await fetchTelegramRetentionRadarApi(
					{ minMonths: months, limit: 20 },
					signal ? { signal } : undefined,
				);
				if (signal?.aborted) return;
				setTotalCount(res.count);
				setCandidates(parseRetentionCandidates(res.candidates));
			} catch (err: unknown) {
				if (signal?.aborted) return;
				clientLogger.warn("[MarketingRetentionRadarCard] Retention radar load failed", err);
				setErrorText(
					err instanceof Error
						? err.message
						: "Не удалось загрузить список пациентов без визита. Нажмите «Повторить».",
				);
			} finally {
				if (!signal?.aborted) setLoading(false);
			}
		},
		[],
	);

	useEffect(() => {
		const controller = new AbortController();
		void loadRadar(minMonths, controller.signal);
		return () => controller.abort();
	}, [minMonths, loadRadar]);

	return (
		<DenteCard
			padding="md"
			className="mb-4 space-y-3"
			data-testid="marketing-retention-radar-card"
		>
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
				<div className="flex items-center gap-2 min-w-0">
					<CalendarClock className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
					<div className="min-w-0">
						<div className="flex flex-wrap items-center gap-2">
							<h3 className="text-sm font-semibold text-[var(--ink)] m-0">
								Пациенты без визита {minMonths}+ мес.
							</h3>
							<DenteBadge tone={totalCount > 0 ? "warning" : "neutral"}>
								{totalCount} чел.
							</DenteBadge>
						</div>
						<p className="text-xs text-[var(--ink-muted)] m-0 mt-0.5">
							Кандидаты для повторного приглашения на осмотр и профгигиену через бота.
						</p>
					</div>
				</div>

				<div className="flex flex-wrap items-center gap-2 shrink-0">
					<DenteSelect
						ariaLabel="Период без визитов"
						value={String(minMonths)}
						onChange={(val) => {
							const parsed = Number.parseInt(val, 10);
							if (Number.isFinite(parsed) && parsed > 0) {
								setMinMonths(parsed);
							}
						}}
						options={[
							{ value: "6", label: "6+ месяцев" },
							{ value: "9", label: "9+ месяцев" },
							{ value: "12", label: "12+ месяцев" },
						]}
					/>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={loading}
						onClick={() => void loadRadar(minMonths)}
						className="max-sm:min-h-[44px]"
						leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					>
						<span>Обновить</span>
					</DenteButton>
				</div>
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
						onClick={() => void loadRadar(minMonths)}
					>
						Повторить
					</DenteButton>
				</div>
			) : candidates.length === 0 ? (
				<div className="flex items-center gap-2 text-xs text-[var(--ink-muted)] py-1">
					<Users className="w-4 h-4 shrink-0" aria-hidden="true" />
					<span>
						{loading
							? "Проверяем историю визитов пациентов…"
							: "Все пациенты с привязанным ботом были на приёме за выбранный период."}
					</span>
				</div>
			) : (
				<div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
					{candidates.slice(0, 6).map((item) => (
						<div
							key={item.id}
							className="p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-between gap-2 min-w-0"
						>
							<div className="min-w-0">
								<div className="text-xs font-semibold text-[var(--ink)] truncate">
									{item.fullName}
								</div>
								{item.phone ? (
									<div className="text-[11px] text-[var(--ink-muted)] font-mono tabular-nums truncate">
										{item.phone}
									</div>
								) : null}
							</div>
							{item.monthsSinceVisit !== null ? (
								<DenteBadge tone="warning">
									{item.monthsSinceVisit} мес.
								</DenteBadge>
							) : null}
						</div>
					))}
				</div>
			)}
		</DenteCard>
	);
};
