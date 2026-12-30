import React, { useState } from "react";
import { Download, Printer, ShieldCheck } from "lucide-react";
import type { MedicalRecordExtractPayload } from "./egiszRemdPrintTemplates";
import { DenteButton, DenteTextarea } from "../ui";

export interface MedicalRecordExtractDrawerProps {
	readonly patientName: string;
	readonly doctorName?: string;
	readonly clinicName?: string;
	readonly onPrintExtract?: (payload: MedicalRecordExtractPayload) => void;
	readonly onDownloadPdf?: (payload: MedicalRecordExtractPayload) => void;
}

export const MedicalRecordExtractDrawer: React.FC<MedicalRecordExtractDrawerProps> = ({
	patientName,
	doctorName = "",
	clinicName = "",
	onPrintExtract,
	onDownloadPdf,
}) => {
	const [extractType, setExtractType] = useState<"sanitation" | "sanatorium" | "clinical_extract">("sanitation");
	const [conclusion, setConclusion] = useState<string>("");

	const extractOptions = [
		{ id: "sanitation", title: "Справка о санации", desc: "Для работы, бассейна, школы и плановой госпитализации" },
		{ id: "sanatorium", title: "Санаторно-курортная карта", desc: "Стоматологический раздел и допуск" },
		{ id: "clinical_extract", title: "Выписка из медицинской карты", desc: "Полная выписка диагнозов и оказанных услуг" },
	] as const;

	const currentPayload: MedicalRecordExtractPayload = {
		clinicName,
		patientFullName: patientName,
		extractType,
		doctorFullName: doctorName,
		...(conclusion.trim().length > 0 ? { conclusionText: conclusion.trim() } : {}),
	};

	return (
		<div className="space-y-4" data-testid="medical-extract-drawer">
			<div>
				<h3 className="m-0 text-base font-semibold text-[var(--ink)]">Выписки и медицинские справки</h3>
				<p className="m-0 mt-0.5 text-xs text-[var(--ink-muted)]">Формирование официальных справок на основе медкарты</p>
			</div>

			<div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
				{extractOptions.map((opt) => {
					const active = extractType === opt.id;
					return (
						<DenteButton
							key={opt.id}
							variant="secondary"
							size="md"
							onClick={() => setExtractType(opt.id)}
							className={`!h-auto !py-3 !px-3.5 !items-start !justify-start !text-left flex-col gap-1 whitespace-normal ${
								active ? "border-[var(--primary)] bg-[var(--paper-soft)] shadow-xs" : ""
							}`}
						>
							<span className="font-semibold text-xs text-[var(--ink)]">{opt.title}</span>
							<span className="text-xs font-normal text-[var(--ink-muted)]">{opt.desc}</span>
						</DenteButton>
					);
				})}
			</div>

			<DenteTextarea
				label="Клиническое заключение"
				rows={3}
				value={conclusion}
				onChange={(e) => setConclusion(e.target.value)}
				placeholder="Укажите клиническое заключение по данным осмотра"
			/>

			<div className="flex items-center gap-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3">
				<ShieldCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" strokeWidth={1.75} />
				<div>
					<div className="text-xs font-semibold text-[var(--ink)]">{doctorName.trim() || "—"}</div>
					<div className="text-xs text-[var(--ink-muted)]">{clinicName.trim() || "Наименование клиники не указано"}</div>
				</div>
			</div>

			<div className="flex flex-col gap-2">
				<DenteButton
					variant="primary"
					size="md"
					onClick={() => onPrintExtract?.(currentPayload)}
					className="w-full"
					data-testid="print-extract-btn"
					leftIcon={<Printer className="w-4 h-4" strokeWidth={1.75} />}
				>
					Распечатать официальный бланк
				</DenteButton>
				{onDownloadPdf ? (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onDownloadPdf?.(currentPayload)}
						className="w-full"
						leftIcon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
					>
						Сформировать и отправить в PDF
					</DenteButton>
				) : null}
			</div>
		</div>
	);
};
