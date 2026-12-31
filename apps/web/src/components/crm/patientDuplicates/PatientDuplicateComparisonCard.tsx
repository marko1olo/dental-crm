import type React from "react";
import { ArrowLeftRight, AlertTriangle, CheckCircle2, Archive } from "lucide-react";
import {
	DOUBTFUL_BELOW,
	type DuplicateCandidate,
	type DuplicateSide,
} from "../../../lib/patientDuplicatesApi";
import { DenteBadge, DenteButton } from "../../ui";
import {
	formatBirthDate,
	formatDuplicateBalanceLabel,
} from "./patientDuplicateFormatters";

interface PatientDuplicateComparisonCardProps {
	readonly candidate: DuplicateCandidate;
	readonly keepLeft: boolean;
	readonly isBusy: boolean;
	readonly hideFooter?: boolean | undefined;
	readonly onSwapSides: () => void;
	readonly onCancel: () => void;
	readonly onMerge: (candidate: DuplicateCandidate, keepLeft: boolean) => void;
	readonly onDismiss: (candidate: DuplicateCandidate) => void;
}

interface SideColumnProps {
	readonly side: DuplicateSide;
	readonly role: "archive" | "keep";
}

const SideColumn: React.FC<SideColumnProps> = ({ side, role }) => {
	const isKeep = role === "keep";
	const balance = formatDuplicateBalanceLabel(side.balanceKopecks);
	const visitsCount = side.visitsCount ?? 0;
	const bonusPoints = side.bonusPoints ?? 0;

	return (
		<div
			data-testid={isKeep ? "duplicate-side-keep" : "duplicate-side-archive"}
			className={
				isKeep
					? "rounded-xl border-2 border-[var(--primary)]/60 bg-[var(--paper)] p-3 sm:p-4 flex flex-col justify-between gap-2.5"
					: "rounded-xl border border-[var(--warn-border)] bg-[var(--warn-bg)] p-3 sm:p-4 flex flex-col justify-between gap-2.5"
			}
		>
			<div className="space-y-2">
				<div className="flex items-center justify-between gap-2">
					{isKeep ? (
						<DenteBadge tone="success">
							<span className="inline-flex items-center gap-1">
								<CheckCircle2 className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />
								Остаётся
							</span>
						</DenteBadge>
					) : (
						<span className="inline-flex rounded-full bg-[var(--paper)] shrink-0">
							<DenteBadge tone="warning">
								<span className="inline-flex items-center gap-1">
									<Archive className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />
									Архивируется
								</span>
							</DenteBadge>
						</span>
					)}
					<span className={`text-[11px] font-medium ${isKeep ? "text-[var(--ink-muted)]" : "text-[var(--ink)]"}`}>
						{isKeep ? "Основная карта" : "Перенесётся и закроется"}
					</span>
				</div>

				<div>
					<div className="text-sm font-bold text-[var(--ink)] break-words">
						{side.fullName}
					</div>
					<div className={`mt-1 space-y-0.5 text-xs ${isKeep ? "text-[var(--ink-muted)]" : "text-[var(--ink)]"}`}>
						<div>{formatBirthDate(side.birthDate)}</div>
						<div>{side.phone ?? "Телефон не указан"}</div>
						{side.email ? <div className="break-all">{side.email}</div> : null}
					</div>
				</div>
			</div>

			<dl
				className={
					isKeep
						? "grid grid-cols-3 gap-2 pt-2.5 border-t border-[var(--line)] text-xs"
						: "grid grid-cols-3 gap-2 rounded-lg bg-[var(--paper)] border border-[var(--warn-border)] px-2.5 py-2 text-xs"
				}
			>
				<div>
					<dt className="text-[11px] text-[var(--ink-muted)]">Визиты</dt>
					<dd className="font-semibold text-[var(--ink)] font-mono tabular-nums mt-0.5">
						{visitsCount}
					</dd>
				</div>
				<div>
					<dt className="text-[11px] text-[var(--ink-muted)]">Баланс</dt>
					<dd
						className={
							balance.tone === "debt"
								? "font-semibold text-[var(--bad-fg)] font-mono tabular-nums mt-0.5"
								: balance.tone === "credit"
									? "font-semibold text-[var(--ok-fg)] font-mono tabular-nums mt-0.5"
									: "font-semibold text-[var(--ink)] font-mono tabular-nums mt-0.5"
						}
					>
						{balance.text}
					</dd>
				</div>
				<div>
					<dt className="text-[11px] text-[var(--ink-muted)]">Бонусы</dt>
					<dd className="font-semibold text-[var(--ink)] font-mono tabular-nums mt-0.5">
						{bonusPoints}
					</dd>
				</div>
			</dl>
		</div>
	);
};

export const PatientDuplicateComparisonCard: React.FC<PatientDuplicateComparisonCardProps> = ({
	candidate,
	keepLeft,
	isBusy,
	hideFooter = false,
	onSwapSides,
	onCancel,
	onMerge,
	onDismiss,
}) => {
	const keepSide = keepLeft ? candidate.left : candidate.right;
	const archiveSide = keepLeft ? candidate.right : candidate.left;
	const doubtful = candidate.confidence < DOUBTFUL_BELOW;

	return (
		<div
			data-testid="duplicate-merge-comparison"
			className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 sm:p-4 space-y-3 sm:space-y-4"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="space-y-0.5 min-w-0">
					<div className="flex flex-wrap items-center gap-2">
						<h3 className="text-sm font-bold text-[var(--ink)] m-0">
							Сравнение карточек
						</h3>
						<DenteBadge tone={doubtful ? "warning" : "success"}>
							{Math.round(candidate.confidence * 100)}% совпадения
						</DenteBadge>
					</div>
					<p className="text-xs text-[var(--ink-muted)] m-0">
						{candidate.explanation}
					</p>
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					disabled={isBusy}
					onClick={onSwapSides}
					data-testid="btn-swap-duplicate-sides"
					className="min-h-[44px] sm:min-h-[36px]"
				>
					<ArrowLeftRight className="w-4 h-4 shrink-0" />
					Поменять местами
				</DenteButton>
			</div>

			<div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
				<SideColumn side={archiveSide} role="archive" />
				<SideColumn side={keepSide} role="keep" />
			</div>

			{candidate.caution ? (
				<div
					role="note"
					className="flex items-start gap-2 rounded-lg border border-[var(--warn-border)] bg-[var(--warn-bg)] px-3 py-2 text-xs text-[var(--warn-fg)]"
				>
					<AlertTriangle className="w-4 h-4 text-current shrink-0 mt-0.5" aria-hidden="true" />
					<span>{candidate.caution}</span>
				</div>
			) : null}

			<p className="text-xs text-[var(--ink-muted)] m-0">
				Все визиты, записи, планы лечения, снимки, счета, оплаты, бонусы и семейный баланс перенесутся в карту «{keepSide.fullName}». Карта «{archiveSide.fullName}» перейдёт в архив без удаления истории.
			</p>

			{!hideFooter ? (
				<div className="pt-2 border-t border-[var(--line)] flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						disabled={isBusy}
						onClick={() => onDismiss(candidate)}
						className="min-h-[44px] sm:min-h-[36px] justify-center"
					>
						Это разные люди
					</DenteButton>

					<div className="flex flex-row items-center gap-2">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							disabled={isBusy}
							onClick={onCancel}
							className="flex-1 sm:flex-none min-h-[44px] sm:min-h-[36px] justify-center"
						>
							Отмена
						</DenteButton>
						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							loading={isBusy}
							clinicalAutonomy
							data-testid="btn-merge-duplicates-primary"
							onClick={() => onMerge(candidate, keepLeft)}
							className="flex-1 sm:flex-none min-h-[44px] sm:min-h-[36px] justify-center"
						>
							{isBusy ? "Объединяем" : "Объединить карточки"}
						</DenteButton>
					</div>
				</div>
			) : null}
		</div>
	);
};

export interface PatientDuplicateComparisonFooterProps {
	readonly candidate: DuplicateCandidate;
	readonly keepLeft: boolean;
	readonly isBusy: boolean;
	readonly onCancel: () => void;
	readonly onMerge: (candidate: DuplicateCandidate, keepLeft: boolean) => void;
	readonly onDismiss: (candidate: DuplicateCandidate) => void;
}

export const PatientDuplicateComparisonFooter: React.FC<PatientDuplicateComparisonFooterProps> = ({
	candidate,
	keepLeft,
	isBusy,
	onCancel,
	onMerge,
	onDismiss,
}) => (
	<div className="w-full min-w-0 grid grid-cols-2 gap-2 sm:flex sm:flex-row sm:items-center sm:gap-2">
		<DenteButton
			type="button"
			variant="ghost"
			size="sm"
			disabled={isBusy}
			onClick={() => onDismiss(candidate)}
			className="col-span-1 row-start-2 w-full sm:w-auto sm:mr-auto min-w-0 min-h-[44px] sm:min-h-[36px] justify-center"
		>
			Разные люди
		</DenteButton>
		<DenteButton
			type="button"
			variant="secondary"
			size="sm"
			disabled={isBusy}
			onClick={onCancel}
			className="col-span-1 row-start-2 w-full sm:w-auto min-w-0 min-h-[44px] sm:min-h-[36px] justify-center"
		>
			Отмена
		</DenteButton>
		<DenteButton
			type="button"
			variant="primary"
			size="sm"
			loading={isBusy}
			clinicalAutonomy
			data-testid="btn-merge-duplicates-primary"
			onClick={() => onMerge(candidate, keepLeft)}
			className="col-span-2 row-start-1 w-full sm:w-auto min-w-0 min-h-[44px] sm:min-h-[36px] justify-center"
		>
			{isBusy ? "Объединяем" : "Объединить карточки"}
		</DenteButton>
	</div>
);
