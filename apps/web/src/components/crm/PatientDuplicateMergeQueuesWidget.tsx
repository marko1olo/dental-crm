/**
 * DENTE Dental CRM — Patient Duplicate Merge Queues Widget
 * Mandate 8b (<= 120 lines Facade), Mandate 8e, Mandate 8n
 */

import type React from "react";
import { useEffect, useMemo } from "react";
import { CheckCircle2, Users } from "lucide-react";
import {
	DOUBTFUL_BELOW,
	type DuplicateCandidate,
	duplicatePairKey,
} from "../../lib/patientDuplicatesApi";
import { DenteBadge, DenteButton, DenteEmptyState, DenteVirtualTable, type DenteVirtualColumn } from "../ui";
import { PatientDuplicateActions } from "./patientDuplicates/PatientDuplicateActions";
import {
	PatientDuplicateComparisonCard,
	PatientDuplicateComparisonFooter,
} from "./patientDuplicates/PatientDuplicateComparisonCard";
import {
	formatBirthDate,
	formatDuplicateBalanceLabel,
} from "./patientDuplicates/patientDuplicateFormatters";
import { usePatientDuplicates } from "./patientDuplicates/usePatientDuplicates";

export interface PatientDuplicateMergeQueuesWidgetProps {
	readonly patientId?: string | undefined;
	readonly autoOpenFirstComparison?: boolean | undefined;
	readonly compact?: boolean | undefined;
	readonly onRenderFooter?: ((footer: React.ReactNode) => void) | undefined;
	readonly onMerged?: ((event: { keepPatientId: string; mergePatientId: string; summary: string }) => void) | undefined;
}

export const PatientDuplicateMergeQueuesWidget: React.FC<PatientDuplicateMergeQueuesWidgetProps> = ({
	patientId,
	autoOpenFirstComparison = false,
	compact = false,
	onRenderFooter,
	onMerged,
}) => {
	const {
		report,
		error,
		loading,
		busyPair,
		notice,
		confirming,
		setConfirming,
		reload,
		merge,
		dismiss,
	} = usePatientDuplicates({ patientId, autoOpenFirstComparison, onMerged });

	const candidates = report?.candidates ?? [];
	const activeCandidate = useMemo(
		() =>
			confirming
				? (candidates.find((c) => duplicatePairKey(c) === confirming.key) ?? null)
				: null,
		[candidates, confirming],
	);

	useEffect(() => {
		if (!onRenderFooter) return;
		if (activeCandidate && confirming) {
			onRenderFooter(
				<PatientDuplicateComparisonFooter
					candidate={activeCandidate}
					keepLeft={confirming.keepLeft}
					isBusy={busyPair === confirming.key}
					onCancel={() => setConfirming(null)}
					onMerge={merge}
					onDismiss={dismiss}
				/>,
			);
		} else {
			onRenderFooter(null);
		}
	}, [activeCandidate, busyPair, confirming, dismiss, merge, onRenderFooter, setConfirming]);

	const columns = useMemo<readonly DenteVirtualColumn<DuplicateCandidate>[]>(
		() => [
			{
				key: "left",
				header: "Первая карточка",
				render: (candidate) => {
					const balance = formatDuplicateBalanceLabel(candidate.left?.balanceKopecks);
					return (
						<div className="space-y-0.5">
							<div className="font-semibold text-[var(--ink)]">{candidate.leftName}</div>
							<div className="text-xs text-[var(--ink-muted)]">{formatBirthDate(candidate.left?.birthDate)}</div>
							<div className="text-xs text-[var(--ink-muted)]">{candidate.left?.phone ?? "Телефон не указан"}</div>
							<div className="text-[11px] text-[var(--ink-muted)] font-mono tabular-nums">
								Визитов: {candidate.left?.visitsCount ?? 0} · {balance.text}
							</div>
						</div>
					);
				},
			},
			{
				key: "right",
				header: "Вторая карточка",
				render: (candidate) => {
					const balance = formatDuplicateBalanceLabel(candidate.right?.balanceKopecks);
					return (
						<div className="space-y-0.5">
							<div className="font-semibold text-[var(--ink)]">{candidate.rightName}</div>
							<div className="text-xs text-[var(--ink-muted)]">{formatBirthDate(candidate.right?.birthDate)}</div>
							<div className="text-xs text-[var(--ink-muted)]">{candidate.right?.phone ?? "Телефон не указан"}</div>
							<div className="text-[11px] text-[var(--ink-muted)] font-mono tabular-nums">
								Визитов: {candidate.right?.visitsCount ?? 0} · {balance.text}
							</div>
						</div>
					);
				},
			},
			{
				key: "similarity",
				header: "Чем похожи",
				render: (candidate) => {
					const doubtful = candidate.confidence < DOUBTFUL_BELOW;
					return (
						<div className="space-y-1">
							<DenteBadge tone={doubtful ? "warning" : "success"}>
								{Math.round(candidate.confidence * 100)}% совпадения
							</DenteBadge>
							<div className="text-xs text-[var(--ink-muted)]">{candidate.explanation}</div>
							{candidate.caution ? (
								<div className="text-xs text-[var(--warning-ink)]">
									<strong>Осторожно:</strong> {candidate.caution}
								</div>
							) : null}
						</div>
					);
				},
			},
			{
				key: "actions",
				header: "Что делать",
				render: (candidate) => {
					const key = duplicatePairKey(candidate);
					return (
						<PatientDuplicateActions
							candidate={candidate}
							pairKey={key}
							isBusy={busyPair === key}
							pendingConfirm={confirming?.key === key ? confirming : null}
							onStartConfirm={(k, keepLeft) => setConfirming({ key: k, keepLeft })}
							onCancelConfirm={() => setConfirming(null)}
							onMerge={merge}
							onDismiss={dismiss}
						/>
					);
				},
			},
		],
		[busyPair, confirming, dismiss, merge, setConfirming],
	);

	return (
		<section
			className="panel ops-panel"
			data-testid="patient-duplicate-merge-queues-widget"
		>
			<div className="panel-heading">
				<h2>Дубли карточек пациентов</h2>
				{report ? (
					<DenteBadge tone="info">
						Просмотрено карточек: {report.examinedPatients}
					</DenteBadge>
				) : null}
			</div>

			{error ? (
				<div className="ops-notice ops-notice--error flex flex-wrap items-center justify-between gap-2" role="alert">
					<span>Не удалось загрузить дубли: {error}</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void reload()}
					>
						Повторить
					</DenteButton>
				</div>
			) : null}

			{notice ? (
				<p className="ops-notice" role="status" aria-live="polite">
					{notice}
				</p>
			) : null}

			{loading && report === null ? (
				<div className="ops-skeleton" aria-hidden="true">
					<span className="ops-skeleton__line" />
					<span className="ops-skeleton__line" />
				</div>
			) : null}

			{report ? (
				candidates.length === 0 ? (
					<DenteEmptyState
						icon={<CheckCircle2 className="w-8 h-8 text-[var(--ok-fg)]" />}
						title="Дубли карточек не обнаружены"
						description={`Просмотрено карточек: ${report.examinedPatients}. Картотека чистая.`}
					/>
				) : (
					<div className="space-y-4">
						{activeCandidate && confirming ? (
							<PatientDuplicateComparisonCard
								candidate={activeCandidate}
								keepLeft={confirming.keepLeft}
								isBusy={busyPair === confirming.key}
								hideFooter={Boolean(onRenderFooter)}
								onSwapSides={() =>
									setConfirming((prev) =>
										prev ? { ...prev, keepLeft: !prev.keepLeft } : null,
									)
								}
								onCancel={() => setConfirming(null)}
								onMerge={merge}
								onDismiss={dismiss}
							/>
						) : null}

						{compact ? (
							<div className="space-y-2.5">
								{candidates.map((candidate) => {
									const key = duplicatePairKey(candidate);
									const doubtful = candidate.confidence < DOUBTFUL_BELOW;
									const leftBal = formatDuplicateBalanceLabel(candidate.left?.balanceKopecks);
									const rightBal = formatDuplicateBalanceLabel(candidate.right?.balanceKopecks);
									return (
										<div
											key={key}
											className="space-y-2 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3"
										>
											<div className="flex items-start justify-between gap-2">
												<div className="text-xs font-semibold text-[var(--ink)] break-words">
													{candidate.leftName} ↔ {candidate.rightName}
												</div>
												<DenteBadge tone={doubtful ? "warning" : "success"}>
													{Math.round(candidate.confidence * 100)}%
												</DenteBadge>
											</div>
											<div className="space-y-1 text-xs text-[var(--ink-muted)]">
												<div>
													<strong className="text-[var(--ink)]">1:</strong> {formatBirthDate(candidate.left?.birthDate)} · {candidate.left?.phone ?? "Телефон не указан"} · {leftBal.text}
												</div>
												<div>
													<strong className="text-[var(--ink)]">2:</strong> {formatBirthDate(candidate.right?.birthDate)} · {candidate.right?.phone ?? "Телефон не указан"} · {rightBal.text}
												</div>
												<div>{candidate.explanation}</div>
											</div>
											<PatientDuplicateActions
												candidate={candidate}
												pairKey={key}
												isBusy={busyPair === key}
												pendingConfirm={confirming?.key === key ? confirming : null}
												onStartConfirm={(k, keepLeft) => setConfirming({ key: k, keepLeft })}
												onCancelConfirm={() => setConfirming(null)}
												onMerge={merge}
												onDismiss={dismiss}
											/>
										</div>
									);
								})}
							</div>
						) : !(activeCandidate && candidates.length === 1) ? (
							<DenteVirtualTable
								rows={candidates}
								columns={columns}
								getRowKey={(candidate) => duplicatePairKey(candidate)}
								rowHeightPx={124}
								containerHeightPx={Math.min(360, Math.max(160, candidates.length * 130 + 48))}
								ariaLabel="Пары похожих карточек пациентов"
								emptyState={
									<DenteEmptyState
										icon={<Users className="w-8 h-8" />}
										title="Похожих карточек не найдено"
										description="Когда в картотеке появятся совпадения по ФИО, телефону или СНИЛС, они отобразятся здесь."
									/>
								}
								renderMobileCard={(candidate) => {
									const key = duplicatePairKey(candidate);
									const doubtful = candidate.confidence < DOUBTFUL_BELOW;
									const leftBal = formatDuplicateBalanceLabel(candidate.left?.balanceKopecks);
									const rightBal = formatDuplicateBalanceLabel(candidate.right?.balanceKopecks);
									return (
										<div className="space-y-2.5">
											<div className="flex items-start justify-between gap-2">
												<div className="text-xs font-semibold text-[var(--ink)]">
													{candidate.leftName} ↔ {candidate.rightName}
												</div>
												<DenteBadge tone={doubtful ? "warning" : "success"}>
													{Math.round(candidate.confidence * 100)}%
												</DenteBadge>
											</div>
											<div className="grid grid-cols-1 gap-1.5 text-xs text-[var(--ink-muted)] bg-[var(--paper-soft)] p-2.5 rounded-lg border border-[var(--line)]">
												<div>
													<strong className="text-[var(--ink)]">1:</strong> {formatBirthDate(candidate.left?.birthDate)} · {candidate.left?.phone ?? "Телефон не указан"} · визитов: {candidate.left?.visitsCount ?? 0} · {leftBal.text}
												</div>
												<div>
													<strong className="text-[var(--ink)]">2:</strong> {formatBirthDate(candidate.right?.birthDate)} · {candidate.right?.phone ?? "Телефон не указан"} · визитов: {candidate.right?.visitsCount ?? 0} · {rightBal.text}
												</div>
												<div>{candidate.explanation}</div>
												{candidate.caution ? (
													<div className="text-[var(--warning-ink)]">
														<strong>Осторожно:</strong> {candidate.caution}
													</div>
												) : null}
											</div>
											<PatientDuplicateActions
												candidate={candidate}
												pairKey={key}
												isBusy={busyPair === key}
												pendingConfirm={confirming?.key === key ? confirming : null}
												onStartConfirm={(k, keepLeft) => setConfirming({ key: k, keepLeft })}
												onCancelConfirm={() => setConfirming(null)}
												onMerge={merge}
												onDismiss={dismiss}
											/>
										</div>
									);
								}}
							/>
						) : null}

						<p className="ops-hint">
							{report.note}
							{report.dismissedPairs > 0
								? ` Скрыто пар по решению «это разные люди»: ${report.dismissedPairs}.`
								: ""}{" "}
							При объединении вторая карточка не удаляется: она остаётся архивной ссылкой на первую, а все записи, оплаты и снимки переносятся.
						</p>
					</div>
				)
			) : null}
		</section>
	);
};

export default PatientDuplicateMergeQueuesWidget;
