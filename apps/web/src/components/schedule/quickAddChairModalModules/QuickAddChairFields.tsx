import { DenteButton, DenteCheckbox, DenteInput } from "../../ui";
import { CHAIR_NAME_SUGGESTIONS } from "./chairPresets";
import { QuickAddChairDoctorSelect } from "./QuickAddChairDoctorSelect";
import { QuickAddChairSpecialtyPicker } from "./QuickAddChairSpecialtyPicker";
import type { QuickAddChairFieldsProps } from "./types";

export function QuickAddChairFields({
	chairName,
	setChairName,
	defaultChairName,
	roomNumber,
	setRoomNumber,
	defaultRoomName,
	selectedSpecialty,
	setSelectedSpecialty,
	defaultDoctorId,
	setDefaultDoctorId,
	isActive,
	setIsActive,
	doctors,
}: QuickAddChairFieldsProps) {
	return (
		<div className="space-y-4">
			<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
				<div>
					<DenteInput
						id="chair-name-input"
						label="Название кресла"
						data-testid="quick-add-chair-name-input"
						type="text"
						value={chairName}
						onChange={(e) => setChairName(e.target.value)}
						placeholder={defaultChairName}
					/>
					<div className="flex flex-wrap gap-1.5 mt-2">
						{CHAIR_NAME_SUGGESTIONS.map((suggestion, idx) => (
							<DenteButton
								key={suggestion}
								type="button"
								variant="secondary"
								size="sm"
								data-testid={`quick-add-chair-name-suggestion-${idx}`}
								onClick={() => setChairName(suggestion)}
							>
								{suggestion}
							</DenteButton>
						))}
					</div>
				</div>
				<div>
					<DenteInput
						id="room-number-input"
						label="Кабинет / Помещение"
						data-testid="quick-add-chair-room-input"
						type="text"
						value={roomNumber}
						onChange={(e) => setRoomNumber(e.target.value)}
						placeholder={defaultRoomName}
					/>
				</div>
			</div>

			<QuickAddChairSpecialtyPicker
				selectedSpecialty={selectedSpecialty}
				setSelectedSpecialty={setSelectedSpecialty}
			/>

			<div>
				<QuickAddChairDoctorSelect
					defaultDoctorId={defaultDoctorId}
					setDefaultDoctorId={setDefaultDoctorId}
					doctors={doctors}
				/>
			</div>

			<div className="pt-1">
				<DenteCheckbox
					id="chair-is-active"
					checked={isActive}
					onCheckedChange={setIsActive}
					label="Кресло активно и доступно в расписании"
				/>
			</div>
		</div>
	);
}
