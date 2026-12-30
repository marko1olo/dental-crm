import React, { useRef } from "react";
import { ArrowLeft, Copy, Printer } from "lucide-react";
import { showToast } from "../GlobalToast.js";
import { copyToClinicClipboard } from "../ui/CopyableValue.js";
import { DenteButton } from "../ui/DenteButton.js";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface.js";
import {
	normalizeToOrthopedicPassportData,
	type OrthopedicPassportData,
	type OrthopedicPassportA4ModalProps,
	type ProstheticWarrantyPassport,
	type ProstheticWarrantyPassportWithNullableProtocol,
} from "./passport/orthopedicPassportTypes.js";
import { OrthopedicPassportHeader } from "./passport/OrthopedicPassportHeader.js";
import { OrthopedicPassportSpecsTable } from "./passport/OrthopedicPassportSpecsTable.js";
import { OrthopedicPassportCareNotice } from "./passport/OrthopedicPassportCareNotice.js";
import { OrthopedicPassportSignatures } from "./passport/OrthopedicPassportSignatures.js";
import { OrthopedicPassportMobileBar } from "./passport/OrthopedicPassportMobileBar.js";

export type {
	OrthopedicPassportData,
	OrthopedicPassportA4ModalProps,
	ProstheticWarrantyPassport,
	ProstheticWarrantyPassportWithNullableProtocol,
};

const DEFAULT_CARE_NOTES = [
	"Проведение обязательной профессиональной гигиены и осмотра врачом не реже 1 раза в 6 месяцев.",
	"Использование зубной щетки мягкой/средней жесткости, монопучковой щетки и суперфлосса.",
	"Регулярное использование ирригатора полости рта в деликатном режиме для очистки десневого края.",
	"Исключение экстремальных механических перегрузок (разгрызание скорлупы орехов, костей).",
	"При появлении дискомфорта или скола немедленно обратиться к лечащему врачу.",
];

export function OrthopedicPassportA4Modal({ isOpen, onClose, passport, embedded = false }: OrthopedicPassportA4ModalProps) {
	const printRef = useRef<HTMLDivElement>(null);
	if (!isOpen) return null;

	const data = normalizeToOrthopedicPassportData(passport);

	const issueDate = data.issueDate || new Date().toLocaleDateString("ru-RU", { year: "numeric", month: "long", day: "numeric" });
	const passportNumber = data.passportNumber || (data.orderNumber ? `ГП-${data.orderNumber}` : `ГП-${Date.now().toString().slice(-6)}`);
	const clinicName = data.clinicName?.trim() || "";
	const labName = data.labName?.trim() || "Не указана";
	const patientName = data.patientName?.trim() || "";
	const doctorName = data.doctorName?.trim() || "";
	const technicianName = data.technicianName?.trim() || "";
	const warrantyLabelRu = data.warrantyLabelRu || (data.warrantyMonths ? `${data.warrantyMonths} мес.` : "По гарантийному талону клиники");
	const batchLot = data.batchLotNumber?.trim() || "Не указан";
	const standards = data.standardsCompliance || "ГОСТ ISO 6872:2015 / ГОСТ 31572 / CE 0123 / СанПиН 2.1.3678-20";
	const careNotes = data.careNotes && data.careNotes.length > 0 ? data.careNotes : DEFAULT_CARE_NOTES;

	const handlePrint = () => {
		if (typeof window === "undefined" || typeof window.print !== "function") {
			showToast("Печать недоступна в текущем окне — скопируйте текст паспорта", "info", 3000);
			return;
		}
		try {
			window.print();
		} catch {
			showToast("Окно печати заблокировано браузером — нажмите Ctrl+P", "info", 3000);
		}
	};

	const handleCopyText = async () => {
		const text = `Паспорт ортопедической конструкции и гарантийный талон № ${passportNumber}${clinicName ? `\nКлиника: ${clinicName}` : ""}\nЗТЛ: ${labName}${patientName ? `\nПациент: ${patientName}${data.patientChartNumber ? ` (карта № ${data.patientChartNumber})` : ""}` : ""}\nВрач: ${doctorName || "—"}\nТехник: ${technicianName || "—"}\nДата: ${issueDate}\nЗуб FDI: ${data.toothFdi}\nКонструкция: ${data.constructionName}\nМатериал: ${data.material}\nЦвет VITA: ${data.colorVita}\nГарантия: ${warrantyLabelRu}\nLOT: ${batchLot}\nСтандарты: ${standards}${data.integritySha256 ? `\nКонтрольный хеш подлинности (SHA-256): ${data.integritySha256}` : ""}`;
		const ok = await copyToClinicClipboard(text);
		showToast(
			ok ? "Текст паспорта скопирован в буфер обмена" : "Не удалось скопировать текст",
			ok ? "success" : "error",
			ok ? 2500 : 2000,
		);
	};

	const sheetContent = (
		<div className="p-1 sm:p-2 bg-[var(--paper-subtle)] rounded-xl">
			<div id="orthopedic-passport-print-area" ref={printRef} className="max-w-[800px] mx-auto bg-[var(--paper)] border border-[var(--line)] rounded-xl p-4 sm:p-7 shadow-sm text-[var(--ink)] font-sans" data-testid="passport-a4-sheet">
				<OrthopedicPassportHeader clinicName={clinicName} passportNumber={passportNumber} issueDate={issueDate} batchLot={batchLot} toothFdi={data.toothFdi} />
				<div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 mb-4 p-2.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-xs">
					<div><span className="text-[11px] font-bold text-[var(--ink-muted)] block mb-0.5">Пациент</span><div className="font-bold">{patientName || "—"}</div>{data.patientChartNumber && (<div className="text-[11px] text-[var(--ink-muted)]">Мед. карта № {data.patientChartNumber}</div>)}</div>
					<div><span className="text-[11px] font-bold text-[var(--ink-muted)] block mb-0.5">Врач-ортопед</span><div className="font-bold">{doctorName || "—"}</div>{clinicName ? <div className="text-[11px] text-[var(--ink-muted)]">{clinicName}</div> : null}</div>
					<div><span className="text-[11px] font-bold text-[var(--ink-muted)] block mb-0.5">Изготовитель (ЗТЛ)</span><div className="font-bold">{technicianName || "—"}</div><div className="text-[11px] text-[var(--ink-muted)]">{labName}</div></div>
				</div>
				<OrthopedicPassportSpecsTable passport={data} batchLot={batchLot} standards={standards} />
				<OrthopedicPassportCareNotice warrantyLabelRu={warrantyLabelRu} careNotes={careNotes} />
				{data.integritySha256 && (
					<div className="mb-3 px-3 py-1.5 rounded bg-[var(--paper-soft)] border border-[var(--line)] text-[11px] text-[var(--ink-muted)] font-mono flex items-center justify-between gap-2">
						<span>Контрольный хеш подлинности бланка (SHA-256):</span>
						<span className="font-bold select-all">{data.integritySha256}</span>
					</div>
				)}
				<OrthopedicPassportSignatures doctorName={doctorName} technicianName={technicianName} patientName={patientName} />
			</div>
		</div>
	);

	if (embedded) {
		return (
			<div className="space-y-3" data-testid="orthopedic-passport-embedded">
				<style>{`@media print {
					html body .no-print { display: none; }
					html body #orthopedic-passport-print-area { --paper: #ffffff; --paper-soft: #f6faf8; --ink: #111827; --ink-muted: #475569; --primary: #0f766e; --primary-text: #0f766e; --teal-surface: #f0fdfa; --teal-border: #99f6e4; --line: #cbd9d4; position: static; width: 100%; max-width: none; margin: 0; padding: 12mm 15mm; background: #fff; color: #111827; box-shadow: none; border: none; }
				}`}</style>
				<div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] no-print">
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onClose}
						leftIcon={<ArrowLeft size={15} className="shrink-0" />}
						className="min-h-[44px] sm:min-h-[36px] sm:h-9 px-3 rounded-xl sm:rounded-lg text-xs font-semibold"
						data-testid="passport-back-btn"
					>
						К протоколу
					</DenteButton>
					<div className="flex items-center gap-2">
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={() => void handleCopyText()}
							leftIcon={<Copy size={15} className="shrink-0 text-[var(--primary-text)]" />}
							className="min-h-[44px] sm:min-h-[36px] sm:h-9 px-3 rounded-xl sm:rounded-lg text-xs font-medium"
							data-testid="passport-copy-btn"
						>
							<span className="hidden sm:inline">Скопировать</span>
							<span className="sm:hidden">Копия</span>
						</DenteButton>
						<DenteButton
							type="button"
							variant="primary"
							size="md"
							onClick={handlePrint}
							leftIcon={<Printer size={15} className="shrink-0" />}
							className="min-h-[44px] sm:min-h-[36px] sm:h-9 px-4 rounded-xl sm:rounded-lg text-xs font-semibold shadow-sm"
							data-testid="passport-print-btn"
						>
							Печать (А4)
						</DenteButton>
					</div>
				</div>
				{sheetContent}
			</div>
		);
	}

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Паспорт ортопедической конструкции"
			subtitle={`${passportNumber} · Зуб FDI ${data.toothFdi}`}
			size="xl"
			mobilePresentation="bottom-sheet"
			testId="orthopedic-passport-modal"
			footer={
				<OrthopedicPassportMobileBar
					onCopyText={() => void handleCopyText()}
					onPrint={handlePrint}
					onClose={onClose}
				/>
			}
		>
			<style>{`@media print {
				html body > *:not([data-testid="orthopedic-passport-modal-backdrop"]) { display: none; }
				html body [data-testid="orthopedic-passport-modal-backdrop"] { position: static; inset: auto; background: transparent; backdrop-filter: none; padding: 0; overflow: visible; height: auto; display: block; }
				html body [data-testid="orthopedic-passport-modal"] { position: static; max-width: none; max-height: none; border: none; box-shadow: none; border-radius: 0; overflow: visible; background: #fff; }
				html body [data-testid="orthopedic-passport-modal"] > *:not([data-dente-modal-body="true"]) { display: none; }
				html body [data-testid="orthopedic-passport-modal"] [data-dente-modal-body="true"] { overflow: visible; padding: 0; }
				html body #orthopedic-passport-print-area { --paper: #ffffff; --paper-soft: #f6faf8; --ink: #111827; --ink-muted: #475569; --primary: #0f766e; --primary-text: #0f766e; --teal-surface: #f0fdfa; --teal-border: #99f6e4; --line: #cbd9d4; position: static; width: 100%; max-width: none; margin: 0; padding: 12mm 15mm; background: #fff; color: #111827; box-shadow: none; border: none; }
			}`}</style>
			{sheetContent}
		</ResponsiveModalSurface>
	);
}
