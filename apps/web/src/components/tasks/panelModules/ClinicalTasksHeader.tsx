import React from "react";

export interface ClinicalTasksHeaderProps {
	readonly openTasksCount: number | null;
}

export const ClinicalTasksHeader: React.FC<ClinicalTasksHeaderProps> = ({
	openTasksCount,
}) => {
	return (
		<>
			<div className="panel-heading !flex !flex-row !items-center !justify-between gap-2">
				<h2 className="min-w-0">Передача между этапами</h2>
				{openTasksCount !== null ? (
					<span
						className={`status-pill !w-auto shrink-0 self-center ${openTasksCount > 0 ? "status-arrived" : "status-planned"}`}
					>
						{openTasksCount}
					</span>
				) : null}
			</div>

			<p className="ops-hint max-sm:text-xs max-sm:mb-2">
				Когда терапевтический или хирургический этап закончен, зафиксируйте это
				здесь — ортопед получит задачу в карте пациента. Приём, подпись и оплату
				закрывайте своими шагами ниже.
			</p>
		</>
	);
};
