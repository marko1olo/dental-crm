import React from "react";
import { AlertTriangle, Zap } from "lucide-react";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";

export const EmergencyCareAlertBanner: React.FC = () => {
	return (
		<div className="p-3 rounded-xl bg-[var(--warn-bg)] border border-[var(--warn-border)] text-[var(--warn-fg)] text-xs leading-relaxed flex flex-col gap-2 mt-2">
			<div className="flex items-center gap-1.5 font-bold text-[var(--warn-fg)]">
				<AlertTriangle size={15} className="shrink-0 text-current" aria-hidden="true" />
				<span>Неотложная помощь при острой боли:</span>
			</div>
			<span>
				Отказ в медицинской помощи при острой боли или неотложном состоянии недопустим.
				Блокировка записи в ЧС не отменяет права пациента на неотложный приём у дежурного врача.
			</span>
			<div className="flex items-center gap-2 pt-1">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => {
						showToast(
							"Экстренная запись при острой боли открыта — ограничение записи не мешает неотложному приёму.",
							"info",
						);
					}}
					className="min-h-[44px] sm:min-h-[32px] px-3 bg-[var(--paper)]! hover:bg-[var(--paper-soft)]! border-[var(--warn-border)]! text-[var(--warn-fg)]! font-bold text-xs gap-1.5 shadow-xs"
					title="Разрешить запись пациента с острой болью"
					leftIcon={<Zap size={14} className="text-current shrink-0" aria-hidden="true" />}
				>
					<span>Экстренная запись при острой боли</span>
				</DenteButton>
			</div>
		</div>
	);
};
