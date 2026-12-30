import { Activity, ChevronDown, ChevronRight, ExternalLink } from "lucide-react";
import React from "react";
import { routeOpenCephPopout } from "../../../utils/runtimeRouter";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";

export interface DiagnosticsCephSectionProps {
	isOpen: boolean;
	setIsOpen: React.Dispatch<React.SetStateAction<boolean>>;
	onOpenCephModal: () => void;
	patientId?: string | undefined;
	patientName?: string | undefined;
}

export function DiagnosticsCephSection({
	isOpen,
	setIsOpen,
	onOpenCephModal,
	patientId,
	patientName,
}: DiagnosticsCephSectionProps) {
	return (
		<div className="border border-[var(--line-subtle)] rounded-xl overflow-hidden bg-[var(--paper-soft)] hover:border-[var(--teal-border)] shadow-2xs transition-all">
			<DenteButton
				type="button"
				variant="ghost"
				size="md"
				multiline
				onClick={() => setIsOpen((prev) => !prev)}
				data-testid="toggle-advanced-diagnostics-btn"
				className="w-full p-3 justify-between gap-3 text-left rounded-none hover:bg-[var(--paper)]/50"
				aria-expanded={isOpen}
			>
				<span className="flex items-center justify-between gap-3 w-full min-w-0">
					<span className="flex items-center gap-2.5 min-w-0">
						<span className="w-6 h-6 rounded-md bg-[var(--paper)] border border-[var(--line-subtle)] text-[var(--ink-muted)] flex items-center justify-center shrink-0">
							{isOpen ? <ChevronDown className="w-3.5 h-3.5 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 shrink-0" />}
						</span>
						<span className="flex items-center gap-2 flex-wrap min-w-0">
							<span className="text-xs font-bold text-[var(--ink)]">
								Расширенная и ортодонтическая диагностика (ТРГ / Цефалометрия)
							</span>
							<span className="text-[10px] font-semibold text-[var(--ink-muted)] bg-[var(--paper)] px-2 py-0.5 rounded-md border border-[var(--line-subtle)]">
								Для ортодонтии и челюстно-лицевой хирургии
							</span>
						</span>
					</span>
					<span className="text-[11px] text-[var(--ink-muted)] shrink-0 hidden sm:inline">
						{isOpen ? "Свернуть секцию" : "Развернуть протокол ТРГ"}
					</span>
				</span>
			</DenteButton>

			<div
				data-testid="visit-ceph-diagnostic-card"
				className={`p-3 pt-0 border-t border-[var(--line-subtle)] ${isOpen ? "block" : "hidden"}`}
			>
				<div className="p-3 rounded-lg bg-[var(--paper)] border border-[var(--line-subtle)] hover:border-[var(--teal-border)] flex flex-col justify-between gap-2.5 shadow-2xs transition-all mt-2">
					<div className="flex items-start gap-3">
						<div className="w-9 h-9 rounded-lg bg-[var(--paper-soft)] border border-[var(--line-subtle)] text-[var(--teal-text)] flex items-center justify-center shrink-0 shadow-2xs">
							<Activity size={18} />
						</div>
						<div className="min-w-0 flex-1">
							<div className="flex items-center gap-2 flex-wrap">
								<strong className="text-xs sm:text-sm font-bold text-[var(--ink)]">
									Цефалометрический анализ ТРГ
								</strong>
								<span className="text-[10px] font-semibold text-[var(--ink-muted)] bg-[var(--paper-soft)] px-1.5 py-0.5 rounded border border-[var(--line-subtle)]">
									Протокол ТРГ
								</span>
							</div>
							<p className="text-xs text-[var(--ink-muted)] m-0 mt-0.5 leading-snug">
								Разметка анатомических ориентиров (S, N, A, B, Pog, Go, Gn), расчет угловых и линейных параметров Steiner / Tweed / Ricketts / McNamara, определение типа роста и перенос ортодонтического заключения в дневник приёма.
							</p>
						</div>
					</div>

					<div className="flex items-center justify-end gap-2 pt-1 border-t border-[var(--line-subtle)] flex-wrap">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={async () => {
								const res = await routeOpenCephPopout({
									patientId,
									patientName,
								});
								if (!res.success && res.error === "popup_blocked") {
									showToast("Разрешите всплывающие окна для вывода ТРГ на второй монитор", "warning");
								} else if (res.success) {
									showToast("Окно ТРГ Цефалометрии открыто для второго монитора", "success");
								}
							}}
							data-testid="open-visit-ceph-popout-btn"
							className="diag-btn"
							title="Вынести ТРГ Цефалометрию в отдельное окно (второй монитор)"
							aria-label="Вынести ТРГ в отдельное окно"
							leftIcon={<ExternalLink className="w-3.5 h-3.5 shrink-0 text-cyan-500" />}
						>
							<span>В окно (2-й монитор)</span>
						</DenteButton>

						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							onClick={onOpenCephModal}
							data-testid="open-visit-ceph-modal-btn"
							className="diag-btn-teal"
							leftIcon={<Activity className="w-3.5 h-3.5 shrink-0" />}
						>
							<span>Открыть анализ ТРГ</span>
						</DenteButton>
					</div>
				</div>
			</div>
		</div>
	);
}
