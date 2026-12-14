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
						<span className="text-xs font-semibold px-1.5 py-0.5 rounded bg-[var(--success-soft)] text-[var(--success)] border border-[var(--line)]">
							Соло-практика
						</span>
					</div>
					<p className="text-[11px] text-[var(--muted)] m-0 leading-relaxed">
						Для соло-врачей и небольших клиник: все интеграционные проверки носят исключительно информационный характер. Сохранение приёма, печать протоколов и касса никогда не блокируются.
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
					className="p-3 rounded-xl bg-emerald-500/5 border border-emerald-500/20 flex items-start gap-2.5"
					data-testid="egisz-autonomous-banner"
				>
					<ShieldCheck size={16} className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
					<div className="space-y-0.5">
						<strong className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 block">
							Автономный режим активен: полная автономия врача (Мандаты 8e и 8n)
						</strong>
						<p className="text-xs text-[var(--ink)] m-0 leading-relaxed">
							Приём пациентов, сохранение дневника, печать протоколов и касса работают без блокировок шлюза. Документы подписываются локально и ставятся в очередь отправки в РЭМД без задержек у кресла.
						</p>
					</div>
				</div>
			)}
		</>
	);
};
