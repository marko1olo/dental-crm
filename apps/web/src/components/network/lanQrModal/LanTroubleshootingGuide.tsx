import React from "react";
import { ChevronDown, ChevronUp, ExternalLink, Info } from "lucide-react";
import { DenteButton } from "../../ui";
import { getApIsolationDiagnostics, type LanServerInterfaceItem } from "../lanQrEngine";

export interface LanTroubleshootingGuideProps {
	readonly interfaces?: readonly LanServerInterfaceItem[] | undefined;
	readonly pingMs?: number | null | undefined;
	readonly showDetails: boolean;
	readonly onToggleDetails: () => void;
}

export const LanTroubleshootingGuide: React.FC<LanTroubleshootingGuideProps> = ({
	interfaces,
	pingMs,
	showDetails,
	onToggleDetails,
}) => {
	const diagnostics = getApIsolationDiagnostics();

	return (
		<div className="space-y-3.5">
			{pingMs !== null && pingMs !== undefined && (
				<div className="px-3.5 py-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-xs flex items-center justify-between gap-2">
					<span className="text-[var(--ink-muted)]">Задержка отклика локального сервера:</span>
					<span className="font-mono font-semibold text-[var(--ok-fg)] tabular-nums">
						{`${pingMs} мс`}
					</span>
				</div>
			)}
			<div className="p-4 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-xs space-y-2">
				<div className="flex items-center gap-2 text-[var(--primary-text)] font-semibold text-sm">
					<Info className="w-4 h-4 shrink-0" />
					<span>{diagnostics.issueTitle}</span>
				</div>
				<p className="text-[var(--ink)] leading-relaxed">{diagnostics.cause}</p>
				<div className="p-2.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] text-[var(--ink)]">
					<p className="font-medium text-[var(--primary-text)]">{diagnostics.solutionTitle}</p>
					<p className="text-[11px] text-[var(--muted)] mt-0.5">{diagnostics.solutionDescription}</p>
				</div>
			</div>

			<div className="space-y-2">
				<h3 className="text-xs font-semibold text-[var(--ink)]">
					Пошаговая инструкция для Windows
				</h3>
				{diagnostics.steps.map((step) => (
					<div key={step.stepNumber} className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-xs flex items-start gap-3">
						<div className="flex items-center justify-center w-6 h-6 rounded-full bg-[var(--teal-soft)] text-[var(--primary-text)] font-bold shrink-0 text-xs">
							{step.stepNumber}
						</div>
						<div className="space-y-1 flex-1">
							<p className="font-medium text-[var(--ink)]">{step.title}</p>
							<p className="text-[var(--muted)] text-[11px] leading-relaxed">{step.description}</p>
							{step.command && (
								<div className="flex items-center gap-2 mt-1">
									<code className="px-2 py-0.5 rounded bg-[var(--paper)] border border-[var(--line)] text-[var(--primary-text)] font-mono text-[11px]">{step.command}</code>
									<a href={step.command} className="text-[11px] text-[var(--primary-text)] hover:underline flex items-center gap-1 font-medium">
										<ExternalLink className="w-3 h-3" />
										Открыть в Windows
									</a>
								</div>
							)}
						</div>
					</div>
				))}
			</div>

			<div className="space-y-1.5">
				<DenteButton
					variant="secondary"
					size="md"
					onClick={onToggleDetails}
					className="w-full justify-between"
					rightIcon={
						showDetails ? (
							<ChevronUp className="w-4 h-4 shrink-0" />
						) : (
							<ChevronDown className="w-4 h-4 shrink-0" />
						)
					}
				>
					<span>Подробная топология сетевых адаптеров сервера</span>
				</DenteButton>

				{showDetails && interfaces && (
					<div className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-[11px] space-y-2 max-h-48 overflow-y-auto font-mono">
						{interfaces.map((i) => (
							<div key={`${i.name}-${i.address}`} className="p-1.5 rounded bg-[var(--paper)] border border-[var(--line)] flex items-center justify-between">
								<div>
									<span className="text-[var(--ink)] font-semibold">{i.name}</span>
									<span className="text-[var(--muted)] ml-2">{i.address}</span>
								</div>
								<div className="flex items-center gap-2">
									<span className={`px-1.5 py-0.5 rounded text-[10px] ${i.isVirtual ? "bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-fg)]/20" : "bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-fg)]/20"}`}>
										{i.isVirtual ? "Виртуальный" : "Физический LAN"}
									</span>
									<span className="text-[var(--muted)]">Score: {i.score}</span>
								</div>
							</div>
						))}
					</div>
				)}
			</div>
		</div>
	);
};
