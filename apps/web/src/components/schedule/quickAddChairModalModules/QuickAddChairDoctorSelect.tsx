import React from "react";
import { DenteButton, DenteSelect } from "../../ui";

interface QuickAddChairDoctorSelectProps {
	readonly defaultDoctorId: string;
	readonly setDefaultDoctorId: (id: string) => void;
	readonly doctors?:
		| Array<{
				id: string;
				fullName: string;
		  }>
		| undefined;
}

export function QuickAddChairDoctorSelect({
	defaultDoctorId,
	setDefaultDoctorId,
	doctors,
}: QuickAddChairDoctorSelectProps): React.ReactElement {
	const doctorOptions = [
		{ value: "", label: "Без постоянного врача" },
		...(doctors ?? []).map((doc) => ({ value: doc.id, label: doc.fullName })),
	];

	return (
		<div className="space-y-1.5">
			<DenteSelect
				id="chair-default-doctor"
				label="Закрепленный врач (опционально)"
				testId="quick-add-chair-doctor-select"
				value={defaultDoctorId}
				onChange={setDefaultDoctorId}
				options={doctorOptions}
			/>
			{doctors && doctors.length > 0 && (
				<div className="flex flex-wrap gap-1.5 pt-1">
					{doctors.map((doc) => {
						const isSelected = defaultDoctorId === doc.id;
						return (
							<DenteButton
								key={doc.id}
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => setDefaultDoctorId(isSelected ? "" : doc.id)}
								title={doc.fullName}
								className={
									isSelected
										? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold"
										: ""
								}
								data-testid={`quick-add-chair-doc-chip-${doc.id}`}
							>
								<span className="truncate max-w-[140px]">{doc.fullName}</span>
							</DenteButton>
						);
					})}
				</div>
			)}
		</div>
	);
}
