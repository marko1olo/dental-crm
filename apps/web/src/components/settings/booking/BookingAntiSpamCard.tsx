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
				<ShieldCheck size={18} className="text-[var(--teal-text)]" />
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

				<div className="grid grid-cols-1 xl:grid-cols-2 gap-3 pt-2 border-t border-[var(--line-subtle)]">
					<DenteSelect
						label="На сколько дней вперёд открыта запись"
						value={String(config.bookingHorizonDays)}
						onChange={(val) => update({ bookingHorizonDays: Number(val) })}
						options={[
							{ value: "7", label: "7 дней" },
							{ value: "14", label: "14 дней" },
							{ value: "30", label: "30 дней" },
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

					<div className="xl:col-span-2">
						<DenteSelect
							label="Когда закрывать запись"
							value={String(config.minHoursBeforeAppointment)}
							onChange={(val) => update({ minHoursBeforeAppointment: Number(val) })}
							options={[
								{ value: "0", label: "Не закрывать" },
								{ value: "1", label: "За 1 час до приёма" },
								{ value: "2", label: "За 2 часа до приёма" },
								{ value: "4", label: "За 4 часа до приёма" },
								{ value: "12", label: "За 12 часов до приёма" },
								{ value: "24", label: "За 24 часа до приёма" },
							]}
						/>
					</div>
				</div>
			</div>
		</div>
	);
};
