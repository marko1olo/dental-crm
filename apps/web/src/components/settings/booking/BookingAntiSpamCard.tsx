import { ShieldCheck } from "lucide-react";
import React from "react";
import { DenteCheckbox, DenteSelect } from "../../ui";
import type { PublicBookingWidgetConfig } from "./bookingConfigTypes";

interface Props {
	config: PublicBookingWidgetConfig;
	onChange: (updated: PublicBookingWidgetConfig) => void;
}

export const BookingAntiSpamCard: React.FC<Props> = ({ config, onChange }) => {
	const update = (partial: Partial<PublicBookingWidgetConfig>) => onChange({ ...config, ...partial });

	return (
		<div className="p-4 rounded-xl border border-[var(--line)] bg-[var(--paper-card)] space-y-4">
			<div className="flex items-center gap-2">
				<ShieldCheck size={18} className="text-[var(--teal)]" />
				<h4 className="m-0 text-sm font-semibold text-[var(--ink)]">Защита от спама и ложных записей</h4>
			</div>

			<div className="space-y-3">
				<DenteCheckbox
					checked={config.requirePhoneOtp}
					onCheckedChange={(checked) => update({ requirePhoneOtp: checked })}
					label="Подтверждение номера телефона через SMS / звонок-сброс"
				/>

				<DenteCheckbox
					checked={config.honeypotSpamShield}
					onCheckedChange={(checked) => update({ honeypotSpamShield: checked })}
					label="Автоматическая защита от ботов (скрытая Honeypot-ловушка)"
				/>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--line-subtle)]">
					<DenteSelect
						label="Горизонт записи вперёд"
						value={String(config.bookingHorizonDays)}
						onChange={(val) => update({ bookingHorizonDays: Number(val) })}
						options={[
							{ value: "7", label: "7 дней (1 неделя)" },
							{ value: "14", label: "14 дней (2 недели)" },
							{ value: "30", label: "30 дней (1 месяц)" },
						]}
					/>

					<DenteSelect
						label="Макс. активных броней на телефон"
						value={String(config.maxActiveBookingsPerPhone)}
						onChange={(val) => update({ maxActiveBookingsPerPhone: Number(val) })}
						options={[
							{ value: "1", label: "1 запись" },
							{ value: "2", label: "2 записи" },
							{ value: "3", label: "3 записи" },
						]}
					/>
				</div>
			</div>
		</div>
	);
};
