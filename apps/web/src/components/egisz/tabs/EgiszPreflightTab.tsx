/**
 * EgiszPreflightTab.tsx
 *
 * Tab 3: Preflight Validation Engine & Rules Inspector.
 * Verifies NSI Ministry of Health OID roots, SNILS checksum, and clinical mandatory fields.
 * Mandate 8e: Doctor Autonomy (Zero disabled buttons).
 */

import React from "react";
import { AlertCircle, AlertTriangle, CheckCircle2 } from "lucide-react";
import type { EgiszPreflightReport, FnsTaxPreflightReport } from "../egiszRemdEngine";

export interface EgiszPreflightTabProps {
	readonly preflightReport: EgiszPreflightReport | FnsTaxPreflightReport;
}

export const EgiszPreflightTab: React.FC<EgiszPreflightTabProps> = ({ preflightReport }) => {
	return (
		<div className="flex flex-col gap-4">
			<div
				className={[
					"flex items-center justify-between gap-3 p-4 rounded-xl border",
					preflightReport.isValid
						? "bg-[var(--ok-bg)] border-[var(--ok-fg)]/30"
						: "bg-[var(--bad-bg)] border-[var(--bad-fg)]/30",
				].join(" ")}
			>
				<div className="flex items-center gap-3">
					{preflightReport.isValid ? (
						<CheckCircle2 className="w-7 h-7 shrink-0 text-[var(--ok-fg)]" strokeWidth={1.75} />
					) : (
						<AlertCircle className="w-7 h-7 shrink-0 text-[var(--bad-fg)]" strokeWidth={1.75} />
					)}
					<div>
						<div className="text-base font-bold text-[var(--ink)]">
							{preflightReport.isValid ? "Документ полностью готов к передаче" : "Обнаружены блокирующие ошибки валидации"}
						</div>
						<div className="text-xs text-[var(--ink-muted)] mt-0.5">
							Успешно проверок: {preflightReport.passedCount} из {preflightReport.totalChecks} • Ошибок: {preflightReport.failedCount} • Предупреждений: {preflightReport.warningCount}
						</div>
					</div>
				</div>
				<div
					className={[
						"text-2xl font-extrabold font-mono tabular-nums",
						preflightReport.isValid ? "text-[var(--ok-fg)]" : "text-[var(--bad-fg)]",
					].join(" ")}
				>
					{preflightReport.scorePercent}%
				</div>
			</div>

			<div className="flex flex-col gap-2">
				{preflightReport.checks.map((chk) => (
					<div
						key={chk.id}
						className="flex items-start gap-3 px-4 py-3 rounded-lg bg-[var(--paper)] border border-[var(--line)]"
					>
						{chk.status === "passed" && (
							<CheckCircle2 className="w-[18px] h-[18px] text-[var(--ok-fg)] mt-0.5 shrink-0" strokeWidth={1.75} />
						)}
						{chk.status === "failed" && (
							<AlertCircle className="w-[18px] h-[18px] text-[var(--bad-fg)] mt-0.5 shrink-0" strokeWidth={1.75} />
						)}
						{chk.status === "warning" && (
							<AlertTriangle className="w-[18px] h-[18px] text-[var(--warn-fg)] mt-0.5 shrink-0" strokeWidth={1.75} />
						)}
						<div className="flex-1 min-w-0">
							<div className="text-sm font-semibold text-[var(--ink)]">
								{chk.title}
							</div>
							<div className="text-xs text-[var(--ink-muted)] mt-0.5">
								{chk.details}
							</div>
						</div>
					</div>
				))}
			</div>
		</div>
	);
};
