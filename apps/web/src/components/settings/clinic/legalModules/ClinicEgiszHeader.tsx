import React from "react";
import { Network, ShieldCheck } from "lucide-react";
import { DenteSwitch } from "../../../ui";
import type { UpdateClinicProfileDraftFn } from "./clinicLegalTypes";

interface ClinicEgiszHeaderProps {
	isEgiszEnabled: boolean;
	isAutonomousMode: boolean;
	updateClinicProfileDraft: UpdateClinicProfileDraftFn;
}

export const ClinicEgiszHeader: React.FC<ClinicEgiszHeaderProps> = ({
	isEgiszEnabled,
	isAutonomousMode,
	updateClinicProfileDraft,
}) => {
	return (
		<>
			<div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
				<div className="flex items-center gap-2.5">
					<div className="w-8 h-8 rounded-lg bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
						<Network size={18} aria-hidden="true" />
					</div>
					<div>
						<h4 className="text-sm font-bold text-[var(--ink)] m-0">
							Интеграция с ЕГИСЗ (ФРМО / РЭМД Минздрава РФ)
						</h4>
						<p className="text-xs text-[var(--muted)] m-0 mt-0.5">
							Передача электронных медицинских документов (ЭМД) в федеральный реестр
						</p>
					</div>
				</div>
				<div className="flex items-center gap-2">
					{isAutonomousMode && (
						<span
							className="text-xs font-semibold px-2.5 py-1 rounded-full bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)] flex items-center gap-1.5"
							data-testid="badge-egisz-autonomous"
						>
							<ShieldCheck size={13} className="text-current shrink-0" aria-hidden="true" />
							<span>Автономия врача</span>
						</span>
					)}
					<span
						className={`text-xs font-semibold px-2.5 py-1 rounded-full flex items-center gap-1.5 ${
							isEgiszEnabled
								? "bg-[var(--teal-surface)] text-[var(--teal-text)] border border-[var(--teal-border)]"
								: "bg-[var(--paper-soft)] text-[var(--muted)] border border-[var(--line)]"
						}`}
						data-testid="badge-egisz-status"
					>
						{isEgiszEnabled ? (
							<>
								<ShieldCheck size={13} className="text-current shrink-0" aria-hidden="true" />
								<span>Адаптер активен</span>
							</>
						) : (
							<span>Отключён (по умолчанию)</span>
						)}
					</span>
				</div>
			</div>

			<div className="flex items-center justify-between pt-3 border-t border-[var(--line)]">
				<div className="space-y-0.5">
					<span className="text-xs font-bold text-[var(--ink)] block">
						Включить передачу протоколов в ЕГИСЗ
					</span>
					<p className="text-[11px] text-[var(--muted)] m-0">
						Требуется для частных клиник по Постановлению Правительства № 140
					</p>
				</div>
				<div className="shrink-0">
					<DenteSwitch
						testId="toggle-egisz-enabled"
						checked={isEgiszEnabled}
						onCheckedChange={(checked) => updateClinicProfileDraft("egiszEnabled", checked)}
						ariaLabel="Включить передачу протоколов в ЕГИСЗ"
					/>
				</div>
			</div>
		</>
	);
};
