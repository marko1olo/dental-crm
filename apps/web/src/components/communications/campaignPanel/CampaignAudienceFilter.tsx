import { DenteButton, DenteCheckbox, DenteInput, DenteSelect } from "../../ui";

export type CampaignAudienceFilterProps = {
	scope: "service" | "marketing";
	setScope: (scope: "service" | "marketing") => void;
	monthsSinceVisit: string;
	setMonthsSinceVisit: (months: string) => void;
	excludeBooked: boolean;
	setExcludeBooked: (exclude: boolean) => void;
	onApplyPreset: (preset: {
		title: string;
		scope: "service" | "marketing";
		months: string;
		excludeBooked: boolean;
	}) => void;
};

export function CampaignQuickPresets({ onApplyPreset }: { onApplyPreset: CampaignAudienceFilterProps["onApplyPreset"] }) {
	return (
		<div className="quick-chips-row mb-2" role="toolbar" aria-label="Быстрый выбор аудитории">
			<span className="ops-note">Быстрый выбор:</span>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				data-testid="preset-recall-6m"
				onClick={() => onApplyPreset({ title: "Приглашение на плановый профосмотр (6 мес.)", scope: "service", months: "6", excludeBooked: true })}
			>
				Профосмотр 6 мес.
			</DenteButton>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				data-testid="preset-recall-12m"
				onClick={() => onApplyPreset({ title: "Приглашение на контрольный осмотр (12 мес.)", scope: "service", months: "12", excludeBooked: true })}
			>
				Профосмотр 12 мес.
			</DenteButton>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				data-testid="preset-hygiene-3m"
				onClick={() => onApplyPreset({ title: "Плановый осмотр и гигиена (3 мес.)", scope: "service", months: "3", excludeBooked: true })}
			>
				Гигиена 3 мес.
			</DenteButton>
		</div>
	);
}

export function CampaignAudienceFilter({
	scope, setScope, monthsSinceVisit, setMonthsSinceVisit, excludeBooked, setExcludeBooked,
}: Omit<CampaignAudienceFilterProps, "onApplyPreset">) {
	return (
		<>
			<div className="ops-field min-w-[240px]">
				<DenteSelect
					id="campaign-scope"
					label="Вид"
					value={scope}
					options={[
						{ value: "service", label: "Сервисная — по договору на лечение" },
						{ value: "marketing", label: "Рекламная — нужно согласие пациента" },
					]}
					onChange={(val) => setScope(val === "marketing" ? "marketing" : "service")}
				/>
			</div>
			<div className="ops-field w-[150px]">
				<DenteInput
					id="campaign-months"
					label="Не был, месяцев"
					type="number"
					min={0}
					max={120}
					value={monthsSinceVisit}
					onChange={(e) => setMonthsSinceVisit(e.target.value)}
				/>
			</div>
			<div className="flex items-end pb-1">
				<DenteCheckbox
					id="campaign-exclude-booked"
					checked={excludeBooked}
					onCheckedChange={setExcludeBooked}
					label="Не писать тем, кто уже записан"
				/>
			</div>
		</>
	);
}

export default CampaignAudienceFilter;
