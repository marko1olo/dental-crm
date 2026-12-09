import React from "react";
import { Calendar, Check, Loader2 } from "lucide-react";
import { DenteButton, DenteDateInput } from "../../ui/index.js";

export interface LabTrackingFittingDatesProps {
	frameworkTrialDate: string;
	setFrameworkTrialDate: (d: string) => void;
	ceramicTrialDate: string;
	setCeramicTrialDate: (d: string) => void;
	deliveryDate: string;
	setDeliveryDate: (d: string) => void;
	handleSaveFittingDates: () => Promise<void> | void;
	isUpdating: boolean;
}

export function LabTrackingFittingDates({
	frameworkTrialDate,
	setFrameworkTrialDate,
	ceramicTrialDate,
	setCeramicTrialDate,
	deliveryDate,
	setDeliveryDate,
	handleSaveFittingDates,
	isUpdating,
}: LabTrackingFittingDatesProps): React.JSX.Element {
	return (
		<div className="p-4 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-4">
			<div className="flex items-center justify-between">
				<div className="flex items-center gap-2">
					<Calendar className="w-4 h-4 text-[var(--primary)]" />
					<h3 className="text-sm font-bold text-[var(--ink)] m-0">
						График клинических примерок и сдачи работы
					</h3>
				</div>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
				<DenteDateInput
					label="1. Примерка каркаса"
					value={frameworkTrialDate}
					onChange={setFrameworkTrialDate}
				/>

				<DenteDateInput
					label="2. Примерка керамики"
					value={ceramicTrialDate}
					onChange={setCeramicTrialDate}
				/>

				<DenteDateInput
					label="3. Финальная сдача"
					value={deliveryDate}
					onChange={setDeliveryDate}
				/>
			</div>

			<div className="flex justify-end">
				<DenteButton
					type="button"
					variant="primary"
					size="md"
					onClick={() => {
						if (!isUpdating) void handleSaveFittingDates();
					}}
					aria-busy={isUpdating}
					leftIcon={isUpdating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
				>
					Сохранить даты примерок
				</DenteButton>
			</div>
		</div>
	);
}
