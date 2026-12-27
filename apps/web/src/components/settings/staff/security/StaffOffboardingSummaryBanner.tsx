import { AlertCircle, ArrowRightLeft, CalendarClock, CheckCircle2 } from "lucide-react";
import React, { useMemo, useState } from "react";
import { navigateClinicHash } from "../../../../router/hashRouteBus";
import type { StaffOffboardingSummaryDto } from "../../../../services/settingsApi";
import { DenteButton, DenteSelect } from "../../../ui";
import {
	buildOffboardingTailRows,
	hasOffboardingTails,
	hasReassignableClinicalItems,
} from "./staffOffboardingHelpers";

export interface StaffReassignCandidate {
	readonly id: string;
	readonly fullName: string;
	readonly role: string;
}

interface StaffOffboardingSummaryBannerProps {
	readonly summary: StaffOffboardingSummaryDto | null;
	readonly loading: boolean;
	readonly error: string | null;
	readonly onRetry: () => void;
	readonly reassignCandidates: readonly StaffReassignCandidate[];
	readonly isReassigning: boolean;
	readonly conflictingAppointmentsCount: number;
	readonly onReassign: (targetDoctorId: string) => void;
}

export const StaffOffboardingSummaryBanner: React.FC<
	StaffOffboardingSummaryBannerProps
> = ({
	summary,
	loading,
	error,
	onRetry,
	reassignCandidates,
	isReassigning,
	conflictingAppointmentsCount,
	onReassign,
}) => {
	const [selectedDoctorId, setSelectedDoctorId] = useState("");

	const selectOptions = useMemo(
		() =>
			reassignCandidates.map((doc) => ({
				value: doc.id,
				label: doc.fullName,
			})),
		[reassignCandidates],
	);

	const tailRows = useMemo(
		() => (summary ? buildOffboardingTailRows(summary) : []),
		[summary],
	);

	const hasRevocationStats = Boolean(
		summary &&
			(summary.sessionsRevokedCount > 0 || summary.telegramUnlinkedCount > 0),
	);
	const hasTails = summary ? hasOffboardingTails(summary) : false;
	const needsClinicalReassign = Boolean(
		summary && hasReassignableClinicalItems(summary),
	);
	const canReassign = Boolean(
		needsClinicalReassign && reassignCandidates.length > 0,
	);
	const hasNoReassignCandidates = Boolean(
		needsClinicalReassign && reassignCandidates.length === 0,
	);

	if (error) {
		return (
			<div
				role="alert"
				className="rounded-lg border border-[var(--bad-fg)]/25 bg-[var(--bad-bg)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--bad-fg)]"
				data-testid="staff-offboarding-summary-error"
			>
				<span className="inline-flex items-center gap-2 min-w-0">
					<AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
					<span className="break-words">{error}</span>
				</span>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onRetry}
					className="min-h-[44px] sm:min-h-[32px]"
					data-testid="btn-offboarding-retry"
				>
					Повторить
				</DenteButton>
			</div>
		);
	}

	if (loading && !summary) {
		return (
			<div
				className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]/50 px-3.5 py-2.5 text-xs text-[var(--ink)]"
				data-testid="staff-offboarding-summary-loading"
			>
				Проверяем незакрытые записи, планы и расчёты сотрудника
			</div>
		);
	}

	if (!summary || (!hasTails && !hasRevocationStats && conflictingAppointmentsCount === 0)) {
		return null;
	}

	return (
		<div
			role="status"
			className="rounded-lg border border-[var(--line)] bg-[var(--warn-bg,var(--paper-soft))] px-3.5 py-3 space-y-2.5 text-xs text-[var(--ink)]"
			data-testid="staff-offboarding-future-appointments-banner"
		>
			{hasRevocationStats ? (
				<div
					className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--ink)]"
					data-testid="staff-offboarding-revocation-stats"
				>
					<span className="inline-flex items-center gap-1.5 text-[var(--ink)] font-medium">
						<CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
						<span>Доступ отключён</span>
					</span>
					{summary.sessionsRevokedCount > 0 ? (
						<span className="tabular-nums">
							Завершено сессий: {summary.sessionsRevokedCount}
						</span>
					) : null}
					{summary.telegramUnlinkedCount > 0 ? (
						<span className="tabular-nums">
							Отвязано чатов Telegram: {summary.telegramUnlinkedCount}
						</span>
					) : null}
				</div>
			) : null}

			{hasTails ? (
				<div className="space-y-2">
					<div className="flex items-start gap-2 min-w-0">
						<CalendarClock
							className="w-4 h-4 shrink-0 mt-0.5 text-[var(--warn-fg,var(--primary))]"
							aria-hidden="true"
						/>
						<div className="min-w-0 flex-1 space-y-1">
							<p className="m-0 font-medium text-[var(--ink)]">
								Остались незакрытые дела сотрудника
							</p>
							<ul className="m-0 pl-4 space-y-0.5 text-[11px] text-[var(--ink)]">
								{tailRows.map((row) => (
									<li key={row.key} className="break-words">
										<span>{row.label}</span>
										{row.count !== undefined ? (
											<>
												{": "}
												<strong className="font-semibold tabular-nums">
													{row.count}
												</strong>
											</>
										) : null}
										{row.amountRub ? (
											<span className="tabular-nums whitespace-nowrap text-[var(--ink)]">
												{row.count !== undefined
													? ` · ${row.amountRub.replace(/ /g, "\u00a0")}`
													: `: ${row.amountRub.replace(/ /g, "\u00a0")}`}
											</span>
										) : null}
									</li>
								))}
							</ul>
						</div>
					</div>

					{conflictingAppointmentsCount > 0 ? (
						<p
							className="m-0 text-[11px] text-[var(--warn-fg,var(--ink))]"
							data-testid="staff-offboarding-conflict-note"
						>
							Из-за пересечений по времени в расписании осталось записей:{" "}
							<strong className="font-semibold tabular-nums">
								{conflictingAppointmentsCount}
							</strong>
							. Перенесите их вручную.
						</p>
					) : null}

					{hasNoReassignCandidates ? (
						<p
							className="m-0 text-[11px] text-[var(--ink)]"
							data-testid="staff-offboarding-no-candidates-hint"
						>
							Добавьте врача в разделе «Сотрудники», чтобы передать приёмы.
						</p>
					) : null}

					<div className="flex flex-wrap items-end gap-2 pt-1">
						{canReassign ? (
							<>
								<div className="min-w-[180px] flex-1">
									<DenteSelect
										options={selectOptions}
										value={selectedDoctorId}
										onChange={setSelectedDoctorId}
										label="Передать записи и планы врачу"
										placeholder="Выберите врача"
										ariaLabel="Врач для передачи дел"
										testId="select-offboarding-target-doctor"
										disabled={isReassigning}
									/>
								</div>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									loading={isReassigning}
									onClick={() => onReassign(selectedDoctorId)}
									className="min-h-[44px] sm:min-h-[36px] shrink-0"
									leftIcon={<ArrowRightLeft className="w-3.5 h-3.5" />}
									data-testid="btn-offboarding-reassign"
								>
									Передать дела
								</DenteButton>
							</>
						) : null}

						{summary.futureAppointmentsCount > 0 || conflictingAppointmentsCount > 0 ? (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => navigateClinicHash("#schedule")}
								className="min-h-[44px] sm:min-h-[36px] shrink-0"
								data-testid="btn-offboarding-open-schedule"
							>
								Открыть расписание
							</DenteButton>
						) : null}
					</div>
				</div>
			) : null}
		</div>
	);
};
