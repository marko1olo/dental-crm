import { Printer } from "lucide-react";
import React from "react";
import { DenteButton, DenteCard, DenteInput } from "../../ui/index.js";
import type { MedicalWasteJournalRecord } from "./medicalWasteEngine.js";

export interface MedicalWasteTransferActTabProps {
	readonly actNumber: string;
	readonly setActNumber: (num: string) => void;
	readonly disposalCompanyName: string;
	readonly setDisposalCompanyName: (name: string) => void;
	readonly disposalContractNo: string;
	readonly setDisposalContractNo: (contract: string) => void;
	readonly driverName: string;
	readonly setDriverName: (name: string) => void;
	readonly vehiclePlate: string;
	readonly setVehiclePlate: (plate: string) => void;
	readonly records: MedicalWasteJournalRecord[];
	readonly onCreateAndPrintAct: () => void;
}

export function MedicalWasteTransferActTab({
	actNumber, setActNumber, disposalCompanyName, setDisposalCompanyName,
	disposalContractNo, setDisposalContractNo, driverName, setDriverName,
	vehiclePlate, setVehiclePlate, records, onCreateAndPrintAct,
}: MedicalWasteTransferActTabProps) {
	const accumulatingRecords = records.filter((r) => r.status === "accumulating");
	const totalWeightKg = accumulatingRecords.reduce((acc, r) => acc + r.netWeightKg, 0).toFixed(2);

	return (
		<div className="flex flex-col gap-4">
			<DenteCard padding="md" className="bg-[var(--paper-soft)] grid grid-cols-1 md:grid-cols-2 gap-3">
				<DenteInput
					id="waste-act-number"
					type="text"
					label="Номер акта приёма-передачи"
					value={actNumber}
					onChange={(e) => setActNumber(e.target.value)}
					className="font-semibold"
				/>

				<DenteInput
					id="waste-disposal-company"
					type="text"
					label="Лицензированный спецоператор по вывозу"
					value={disposalCompanyName}
					onChange={(e) => setDisposalCompanyName(e.target.value)}
				/>

				<DenteInput
					id="waste-contract-number"
					type="text"
					label="Номер договора"
					value={disposalContractNo}
					onChange={(e) => setDisposalContractNo(e.target.value)}
				/>

				<div>
					<label htmlFor="waste-driver-name" className="text-xs font-semibold text-[var(--ink-muted)] block mb-1">
						ФИО водителя и госномер спецавтотранспорта
					</label>
					<div className="flex gap-2">
						<DenteInput
							id="waste-driver-name"
							type="text"
							placeholder="Водитель"
							value={driverName}
							onChange={(e) => setDriverName(e.target.value)}
							containerClassName="flex-1"
						/>
						<DenteInput
							type="text"
							placeholder="ГРЗ авто"
							value={vehiclePlate}
							onChange={(e) => setVehiclePlate(e.target.value)}
							containerClassName="w-32"
							className="text-center font-mono"
						/>
					</div>
				</div>
			</DenteCard>

			<DenteCard padding="md" className="border-[var(--primary)]/30 bg-[var(--primary)]/5 flex items-center justify-between gap-3 flex-wrap">
				<div>
					<div className="text-xs font-semibold text-[var(--ink-muted)]">Партия к передаче</div>
					<div className="text-base font-semibold text-[var(--ink)]">
						{accumulatingRecords.length} мест • Масса нетто: {totalWeightKg} кг
					</div>
				</div>

				<DenteButton
					type="button"
					variant="primary"
					size="md"
					onClick={onCreateAndPrintAct}
					leftIcon={<Printer className="w-4 h-4" />}
				>
					Сформировать и распечатать акт (А4)
				</DenteButton>
			</DenteCard>
		</div>
	);
}
