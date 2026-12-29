import React, { useState } from "react";
import { Printer } from "lucide-react";
import { escapeHtml } from "@dental/shared";
import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../../store/appStore.js";
import { HardwarePrinter } from "../../../services/hardware/HardwarePrinter.js";
import { DenteButton } from "../../ui";
import { showToast } from "../../GlobalToast.js";
import { type LabelPresetType, type PackageType, getValidityDays } from "./printer/printerTypes.js";
import { PrinterHeaderAndTabs } from "./printer/PrinterHeaderAndTabs.js";
import { PrinterModelConfig } from "./printer/PrinterModelConfig.js";
import { PrinterSanpinForm } from "./printer/PrinterSanpinForm.js";
import { PrinterPrpForm } from "./printer/PrinterPrpForm.js";
import { PrinterPreviewAndActions } from "./printer/PrinterPreviewAndActions.js";

export function HardwareLabelPrinterSection() {
	const rawClinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const clinicTimezone = resolveClinicTimeZone(rawClinicTimezone);
	const [activePreset, setActivePreset] = useState<LabelPresetType>("kraft_sanpin");
	const [printerModel, setPrinterModel] = useState("xprinter_365");
	const [labelSize, setLabelSize] = useState("58x40");
	const [isPrinting, setIsPrinting] = useState(false);

	const [autoclaveName, setAutoclaveName] = useState("Автоклав №1");
	const [sterilizationMode, setSterilizationMode] = useState("134 °C · 2,1 бар · 5 мин");
	const [cycleNumber, setCycleNumber] = useState("142");
	const [responsibleStaff, setResponsibleStaff] = useState("");
	const [packageType, setPackageType] = useState<PackageType>("combined_heat_seal");

	const [patientName, setPatientName] = useState("");
	const [tubeVolume, setTubeVolume] = useState("Пробирка с гепарином 9,0 мл");
	const [clinicRoom, setClinicRoom] = useState("Кабинет №1");

	const validityDays = getValidityDays(packageType);
	const now = new Date();
	const expirationDate = new Date(now.getTime() + validityDays * 24 * 3600 * 1000);
	const formattedNow = formatInClinicTz(now, clinicTimezone, "DD.MM.YYYY HH:mm");
	const formattedExpiry = formatInClinicTz(expirationDate, clinicTimezone, "DD.MM.YYYY");

	const handlePrintLabel = async () => {
		setIsPrinting(true);
		try {
			const printer = new HardwarePrinter();
			const testLabelHtml = `
				<div style="font-family: monospace; width: 220px; padding: 6px; border: 1px dashed black; font-size: 11px;">
					<div style="text-align: center; font-weight: bold; font-size: 12px; margin-bottom: 4px;">
						${activePreset === "kraft_sanpin" ? "СТЕРИЛЬНО" : "ПРОБИРКА ПЛАЗМОЛИФТИНГА"}
					</div>
					${activePreset === "kraft_sanpin" ? `
						<div>Оборудование: ${escapeHtml(autoclaveName)}</div>
						<div>Режим: ${escapeHtml(sterilizationMode)}</div>
						<div>Цикл: №${escapeHtml(cycleNumber)}</div>
						<div>Дата: ${escapeHtml(formattedNow)}</div>
						<div>Срок: до ${escapeHtml(formattedExpiry)} (${validityDays} сут.)</div>
						${responsibleStaff.trim() ? `<div>Ответственный: ${escapeHtml(responsibleStaff.trim())}</div>` : ""}
						<div style="text-align: center; margin-top: 6px; font-weight: bold;">*ПАРТИЯ-${escapeHtml(cycleNumber)}*</div>
					` : `
						<div>Пациент: <strong>${escapeHtml(patientName)}</strong></div>
						<div>Биоматериал: ${escapeHtml(tubeVolume)}</div>
						<div>Кабинет: ${escapeHtml(clinicRoom)}</div>
						<div>Забор: ${escapeHtml(formattedNow)}</div>
						<div style="text-align: center; margin-top: 6px; font-weight: bold;">*TUBE-${escapeHtml(cycleNumber)}*</div>
					`}
				</div>
			`;

			await printer.printThermalLabelHtml(testLabelHtml, {
				title: activePreset === "kraft_sanpin" ? "Этикетка упаковки" : "Этикетка пробирки",
				downloadFilename: `${activePreset}_label.html`,
			});
			showToast(
				activePreset === "kraft_sanpin"
					? "Этикетка упаковки отправлена на печать"
					: "Этикетка пробирки отправлена на печать",
				"success",
			);
		} catch (err) {
			showToast(`Ошибка печати этикетки: ${err instanceof Error ? err.message : String(err)}`, "error");
		} finally {
			setIsPrinting(false);
		}
	};

	return (
		<div className="hw-label-printer-section scroll-mt-24 flex flex-col gap-4 max-md:pb-24" data-testid="hardware-label-printer-section">
			<PrinterHeaderAndTabs activePreset={activePreset} onPresetChange={setActivePreset} />
			<PrinterModelConfig printerModel={printerModel} labelSize={labelSize} onPrinterModelChange={setPrinterModel} onLabelSizeChange={setLabelSize} />
			{activePreset === "kraft_sanpin" ? (
				<PrinterSanpinForm autoclaveName={autoclaveName} sterilizationMode={sterilizationMode} cycleNumber={cycleNumber} packageType={packageType} responsibleStaff={responsibleStaff} onAutoclaveNameChange={setAutoclaveName} onSterilizationModeChange={setSterilizationMode} onCycleNumberChange={setCycleNumber} onPackageTypeChange={setPackageType} onResponsibleStaffChange={setResponsibleStaff} />
			) : (
				<PrinterPrpForm patientName={patientName} tubeVolume={tubeVolume} clinicRoom={clinicRoom} onPatientNameChange={setPatientName} onTubeVolumeChange={setTubeVolume} onClinicRoomChange={setClinicRoom} />
			)}
			<PrinterPreviewAndActions activePreset={activePreset} labelSize={labelSize} autoclaveName={autoclaveName} sterilizationMode={sterilizationMode} cycleNumber={cycleNumber} responsibleStaff={responsibleStaff} validityDays={validityDays} expirationDate={expirationDate} patientName={patientName} tubeVolume={tubeVolume} clinicRoom={clinicRoom} now={now} clinicTimezone={clinicTimezone} />
			<div className="flex justify-end pt-1 max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-30 max-md:bg-[var(--paper)] max-md:border-t max-md:border-[var(--line)] max-md:px-3 max-md:pt-2.5 max-md:pb-[calc(10px+env(safe-area-inset-bottom,0px))] max-md:shadow-[0_-4px_16px_rgba(0,0,0,0.08)]">
				<DenteButton
					type="button"
					variant="primary"
					size="md"
					onClick={handlePrintLabel}
					data-testid="label-btn-print"
					className="max-md:w-full max-md:min-h-[52px] max-md:h-[52px] max-md:rounded-xl max-md:text-base max-md:font-semibold"
					leftIcon={<Printer className={`w-4 h-4 shrink-0 ${isPrinting ? "animate-spin" : ""}`} />}
				>
					Напечатать пробную этикетку
				</DenteButton>
			</div>
		</div>
	);
}
