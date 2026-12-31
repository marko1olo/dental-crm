import React from "react";
import { ShieldCheck } from "lucide-react";
import { DenteSwitch } from "../../../ui";
import type { UpdateClinicProfileDraftFn } from "./clinicLegalTypes";

interface ClinicEgiszAutonomousRowProps {
	isAutonomousMode: boolean;
	updateClinicProfileDraft: UpdateClinicProfileDraftFn;
}

export const ClinicEgiszAutonomousRow: React.FC<ClinicEgiszAutonomousRowProps> = ({
	isAutonomousMode,
	updateClinicProfileDraft,
}) => {
	return (
		<>
			<div
				className="flex items-center justify-between pt-3 border-t border-[var(--line)]"
				data-testid="egisz-autonomous-mode-row"
			>
				<div className="space-y-0.5 pr-4">
					<div className="flex items-center gap-2">
						<span className="text-xs font-bold text-[var(--ink)] block">
							Автономный режим (без принудительной выгрузки в ЕГИСЗ)
						</span>
						<span className="text-xs font-semibold px-1.5 py-0.5 rounded bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)]">
							Локальный режим
						</span>
					</div>
					<p className="text-[11px] text-[var(--muted)] m-0 leading-relaxed">
						Для соло-врачей и небольших клиник: проверки предупреждают, но не блокируют работу. Сохранение приёма, печать протоколов и касса остаются доступны.
					</p>
				</div>
				<div className="shrink-0">
					<DenteSwitch
						testId="toggle-egisz-autonomous-mode"
						checked={isAutonomousMode}
						onCheckedChange={(checked) =>
							updateClinicProfileDraft("egiszAutonomousMode", checked)
						}
						ariaLabel="Автономный режим (без принудительной выгрузки в ЕГИСЗ)"
					/>
				</div>
			</div>

			{isAutonomousMode && (
				<div
					className="p-3 rounded-xl bg-[var(--ok-bg)] border border-[var(--ok-border)] flex items-start gap-2.5 text-[var(--ok-fg)]"
					data-testid="egisz-autonomous-banner"
				>
					<ShieldCheck size={16} className="text-current shrink-0 mt-0.5" aria-hidden="true" />
					<div className="space-y-0.5">
						<strong className="text-xs font-semibold text-[var(--ok-fg)] block">
							Автономный режим активен: приём без блокировок
						</strong>
						<p className="text-xs text-[var(--ink)] m-0 leading-relaxed">
							Приём пациентов, сохранение дневника, печать протоколов и касса работают независимо от шлюза. Документы подписываются локально и ставятся в очередь отправки в РЭМД без задержек у кресла.
						</p>
					</div>
				</div>
			)}
		</>
	);
};
