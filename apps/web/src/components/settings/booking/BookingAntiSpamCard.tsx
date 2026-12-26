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
					label="Подтверждение телефона по SMS или звонку"
				/>

				<DenteCheckbox
					checked={config.honeypotSpamShield}
					onCheckedChange={(checked) => update({ honeypotSpamShield: checked })}
					label="Скрытая защита от спам-ботов"
				/>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--line-subtle)]">
					<DenteSelect
						label="На сколько дней вперёд открыта запись"
						value={String(config.bookingHorizonDays)}
						onChange={(val) => update({ bookingHorizonDays: Number(val) })}
						options={[
							{ value: "7", label: "7 дней (1 неделя)" },
							{ value: "14", label: "14 дней (2 недели)" },
							{ value: "30", label: "30 дней (1 месяц)" },
						]}
					/>

					<DenteSelect
						label="Максимум активных записей на один номер"
						value={String(config.maxActiveBookingsPerPhone)}
						onChange={(val) => update({ maxActiveBookingsPerPhone: Number(val) })}
						options={[
							{ value: "1", label: "1 запись" },
							{ value: "2", label: "2 записи" },
							{ value: "3", label: "3 записи" },
							{ value: "5", label: "5 записей" },
						]}
					/>

					<DenteSelect
						label="Минимум часов до приёма"
						value={String(config.minHoursBeforeAppointment)}
						onChange={(val) => update({ minHoursBeforeAppointment: Number(val) })}
						options={[
							{ value: "0", label: "Без ограничения" },
							{ value: "1", label: "За 1 час" },
							{ value: "2", label: "За 2 часа" },
							{ value: "4", label: "За 4 часа" },
							{ value: "24", label: "За 24 часа" },
						]}
					/>
				</div>
			</div>
		</div>
	);
};
