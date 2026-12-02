/**
 * DENTE Dental CRM — Patient Duplicate Merge Queues Widget
 * Mandate 8b (<= 120 lines Facade), Mandate 8e, Mandate 8n
 */

import type React from "react";
import { useMemo } from "react";
import { CheckCircle2, Users } from "lucide-react";
import {
	DOUBTFUL_BELOW,
	type DuplicateCandidate,
	duplicatePairKey,
} from "../../lib/patientDuplicatesApi";
import { DenteBadge, DenteEmptyState, DenteVirtualTable, type DenteVirtualColumn } from "../ui";
import { PatientDuplicateActions } from "./patientDuplicates/PatientDuplicateActions";
import { formatBirthDate } from "./patientDuplicates/patientDuplicateFormatters";
import { usePatientDuplicates } from "./patientDuplicates/usePatientDuplicates";

export interface PatientDuplicateMergeQueuesWidgetProps {
	readonly patientId?: string | undefined;
}

export const PatientDuplicateMergeQueuesWidget: React.FC<PatientDuplicateMergeQueuesWidgetProps> = ({
	patientId,
}) => {
	const {
		report,
		error,
		loading,
		busyPair,
		notice,
		confirming,
		setConfirming,
		merge,
		dismiss,
	} = usePatientDuplicates(patientId);

	const candidates = report?.candidates ?? [];

	const columns = useMemo<readonly DenteVirtualColumn<DuplicateCandidate>[]>(
		() => [
			{
				key: "left",
				header: "Первая карточка",
				render: (candidate) => (
					<div className="space-y-0.5">
						<div className="font-semibold text-[var(--ink)]">{candidate.leftName}</div>
						<div className="text-xs text-[var(--ink-muted)]">{formatBirthDate(candidate.left?.birthDate)}</div>
						<div className="text-xs text-[var(--ink-muted)]">{candidate.left?.phone ?? "телефон не указан"}</div>
						{candidate.left?.email ? (
							<div className="text-xs text-[var(--ink-muted)]">{candidate.left.email}</div>
						) : null}
					</div>
				),
			},
			{
				key: "right",
				header: "Вторая карточка",
				render: (candidate) => (
					<div className="space-y-0.5">
						<div className="font-semibold text-[var(--ink)]">{candidate.rightName}</div>
						<div className="text-xs text-[var(--ink-muted)]">{formatBirthDate(candidate.right?.birthDate)}</div>
						<div className="text-xs text-[var(--ink-muted)]">{candidate.right?.phone ?? "телефон не указан"}</div>
						{candidate.right?.email ? (
							<div className="text-xs text-[var(--ink-muted)]">{candidate.right.email}</div>
						) : null}
					</div>
				),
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
						просмотрено карточек: {report.examinedPatients}
					</DenteBadge>
				) : null}
			</div>

			{error ? (
				<p className="ops-notice ops-notice--error" role="alert">
					Список не построен: {error}
				</p>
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
					<>
						<DenteVirtualTable
							rows={candidates}
							columns={columns}
							getRowKey={(candidate) => duplicatePairKey(candidate)}
							rowHeightPx={116}
							containerHeightPx={460}
							ariaLabel="Пары похожих карточек пациентов"
							emptyState={
								<DenteEmptyState
									icon={<Users className="w-8 h-8" />}
									title="Список дублей пуст"
								/>
							}
							renderMobileCard={(candidate) => {
								const key = duplicatePairKey(candidate);
								const doubtful = candidate.confidence < DOUBTFUL_BELOW;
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
										<div className="grid grid-cols-1 gap-1.5 text-xs text-[var(--ink-muted)] bg-[var(--paper-soft)] p-2 rounded-lg border border-[var(--line)]">
											<div>
												<strong className="text-[var(--ink)]">1:</strong> {formatBirthDate(candidate.left?.birthDate)} · {candidate.left?.phone ?? "телефон не указан"}
											</div>
											<div>
												<strong className="text-[var(--ink)]">2:</strong> {formatBirthDate(candidate.right?.birthDate)} · {candidate.right?.phone ?? "телефон не указан"}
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

						<p className="ops-hint">
							{report.note}
							{report.dismissedPairs > 0
								? ` Скрыто пар по решению «это разные люди»: ${report.dismissedPairs}.`
								: ""}{" "}
							При объединении вторая карточка не удаляется: она остаётся архивной ссылкой на первую, а все записи, оплаты и снимки переносятся.
						</p>
					</>
				)
			) : null}
		</section>
	);
};

export default PatientDuplicateMergeQueuesWidget;
