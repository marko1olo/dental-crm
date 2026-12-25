/**
 * packages/shared/src/sanpin/kraftPrinterEncoding.ts
 * Генераторы команд печати маркировки партий стерилизации (TSPL, ZPL, ESC-POS).
 * Мандат 8b: строго <= 120 строк.
 * Мандат 8x, 8ap: чистый русский язык без советского канцелярита.
 */

import type { KraftPackageRecord, ThermalLabelSize } from "./kraftPackageTypes.js";
import { clampLabelCopies, sanitizeForThermalPrinter, sanitizeForZpl } from "./thermalLabelEngine.js";

export function encodeStringToCp866(text: string): Uint8Array {
	const bytes = new Uint8Array(text.length);
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (code === 0x0a) bytes[i] = 0x0a;
		else if (code < 0x20 || code === 0x7f) bytes[i] = 0x20;
		else if (code <= 0x7e) bytes[i] = code;
		else if (code >= 0x0410 && code <= 0x043f) bytes[i] = code - 0x0410 + 0x80;
		else if (code >= 0x0440 && code <= 0x044f) bytes[i] = code - 0x0440 + 0xe0;
		else if (code === 0x0401) bytes[i] = 0xf0;
		else if (code === 0x0451) bytes[i] = 0xf1;
		else if (code === 0x2116) bytes[i] = 0xfc;
		else bytes[i] = 0x3f;
	}
	return bytes;
}

export function generateTsplLabelCode(
	record: KraftPackageRecord,
	options: { size?: ThermalLabelSize | undefined; clinicName?: string | undefined; copies?: number | undefined } = {},
): string {
	const size = options.size || "58x40";
	const clinicName = sanitizeForThermalPrinter(options.clinicName?.trim() || "");
	const copies = clampLabelCopies(options.copies);
	const cleanName = sanitizeForThermalPrinter(record.toolSetNameRu).slice(0, 22);
	const cleanAutoclave = sanitizeForThermalPrinter(record.autoclaveId);
	const cleanCycle = sanitizeForThermalPrinter(String(record.cycleNumber));
	const cleanDataMatrix = sanitizeForThermalPrinter(record.barcodeDataMatrixPayload);
	const cleanBarcode = sanitizeForThermalPrinter(record.barcode128);
	const cleanPackDate = sanitizeForThermalPrinter(record.packDate);
	const cleanExpDate = sanitizeForThermalPrinter(record.expDate);
	const cleanOperator = sanitizeForThermalPrinter(record.operatorName.split(" ")[0] ?? "");

	if (size === "43x25") {
		return [
			"SIZE 43 mm, 25 mm\r\nGAP 2 mm, 0 mm\r\nDIRECTION 1\r\nCLS",
			'TEXT 15,10,"2",0,1,1,"STERILE SANPIN"',
			`TEXT 220,10,"2",0,1,1,"${cleanAutoclave}/#${cleanCycle}"`,
			`DMATRIX 15,35,90,90,"${cleanDataMatrix}"`,
			`TEXT 120,40,"2",0,1,1,"${cleanName.slice(0, 15)}"`,
			`TEXT 120,65,"1",0,1,1,"SN: ${cleanBarcode}"`,
			`TEXT 120,85,"2",0,1,1,"PACK:${cleanPackDate}"`,
			`TEXT 120,110,"2",0,1,1,"EXP: ${cleanExpDate}"`,
			`PRINT 1,${copies}\r\n`,
		].join("\r\n");
	}

	return [
		"SIZE 58 mm, 40 mm\r\nGAP 3 mm, 0 mm\r\nDIRECTION 1\r\nCLS",
		'TEXT 20,15,"3",0,1,1,"STERILE - SANPIN 3.3686-21"',
		...(clinicName ? [`TEXT 20,40,"2",0,1,1,"${clinicName.slice(0, 28)}"`] : []),
		`TEXT 340,15,"2",0,1,1,"${cleanAutoclave}/#${cleanCycle}"`,
		"BAR 20,62,420,2",
		`DMATRIX 20,75,130,130,"${cleanDataMatrix}"`,
		`TEXT 165,75,"3",0,1,1,"${cleanName}"`,
		`TEXT 165,105,"2",0,1,1,"SN: ${cleanBarcode}"`,
		`TEXT 165,130,"2",0,1,1,"PACK: ${cleanPackDate}"`,
		`TEXT 165,155,"3",0,1,1,"EXP:  ${cleanExpDate}"`,
		"BAR 20,225,420,2",
		`TEXT 20,235,"2",0,1,1,"OPERATOR: ${cleanOperator}"`,
		`PRINT 1,${copies}\r\n`,
	].join("\r\n");
}

export function generateZplLabelCode(
	record: KraftPackageRecord,
	options: { size?: ThermalLabelSize | undefined; clinicName?: string | undefined; copies?: number | undefined } = {},
): string {
	const size = options.size || "58x40";
	const clinicName = sanitizeForZpl(options.clinicName?.trim() || "");
	const copies = clampLabelCopies(options.copies);
	const cleanName = sanitizeForZpl(record.toolSetNameRu).slice(0, 22);
	const cleanAutoclave = sanitizeForZpl(record.autoclaveId);
	const cleanCycle = sanitizeForZpl(String(record.cycleNumber));
	const cleanDataMatrix = sanitizeForZpl(record.barcodeDataMatrixPayload);
	const cleanBarcode = sanitizeForZpl(record.barcode128);
	const cleanPackDate = sanitizeForZpl(record.packDate);
	const cleanExpDate = sanitizeForZpl(record.expDate);
	const cleanOperator = sanitizeForZpl(record.operatorName.split(" ")[0] ?? "");

	if (size === "43x25") {
		return [
			"^XA\n^PW344\n^LL200\n^FO15,10^A0N,20,20^FDSTERILE SANPIN^FS",
			`^FO220,10^A0N,18,18^FD${cleanAutoclave}/#${cleanCycle}^FS`,
			`^FO15,35^BXN,5,200^FD${cleanDataMatrix}^FS`,
			`^FO115,40^A0N,20,20^FD${cleanName.slice(0, 15)}^FS`,
			`^FO115,65^A0N,16,16^FDSN: ${cleanBarcode}^FS`,
			`^FO115,85^A0N,18,18^FDPACK: ${cleanPackDate}^FS`,
			`^FO115,110^A0N,20,20^FDEXP:  ${cleanExpDate}^FS`,
			`^PQ${copies},0,1,Y\n^XZ`,
		].join("\n");
	}

	return [
		"^XA\n^PW464\n^LL320\n^FO20,15^A0N,22,22^FDSTERILE - SANPIN 3.3686-21^FS",
		...(clinicName ? [`^FO20,40^A0N,18,18^FD${clinicName.slice(0, 28)}^FS`] : []),
		`^FO320,15^A0N,20,20^FD${cleanAutoclave}/#${cleanCycle}^FS`,
		"^FO20,62^GB424,2,2^FS",
		`^FO20,75^BXN,7,200^FD${cleanDataMatrix}^FS`,
		`^FO160,75^A0N,24,24^FD${cleanName}^FS`,
		`^FO160,105^A0N,18,18^FDSN: ${cleanBarcode}^FS`,
		`^FO160,130^A0N,20,20^FDPACK: ${cleanPackDate}^FS`,
		`^FO160,160^A0N,24,24^FDEXP:  ${cleanExpDate}^FS`,
		"^FO20,230^GB424,2,2^FS",
		`^FO20,240^A0N,18,18^FDOPERATOR: ${cleanOperator}^FS`,
		`^PQ${copies},0,1,Y\n^XZ`,
	].join("\n");
}

export function generateEscPosSanpinLabelBinary(
	record: KraftPackageRecord,
	options: { clinicName?: string | undefined; cutPaper?: boolean | undefined } = {},
): Uint8Array {
	const clinicName = sanitizeForThermalPrinter(options.clinicName?.trim() || "");
	const cutPaper = options.cutPaper !== false;
	const headerPrefix = clinicName ? `${clinicName}\n` : "";
	const text = `${headerPrefix}СТЕРИЛИЗАЦИЯ И АВТОКЛАВИРОВАНИЕ\n--------------------------------\nНАБОР: ${sanitizeForThermalPrinter(record.toolSetNameRu)}\nПАРТИЯ: ${sanitizeForThermalPrinter(record.barcode128)}\nАВТОКЛАВ: ${sanitizeForThermalPrinter(record.autoclaveId)} (ЦИКЛ #${sanitizeForThermalPrinter(String(record.cycleNumber))})\nДАТА СТЕРИЛ.: ${sanitizeForThermalPrinter(record.packDate)}\nГОДЕН ДО:     ${sanitizeForThermalPrinter(record.expDate)} (${sanitizeForThermalPrinter(String(record.daysLifespan))} сут.)\nОПЕРАТОР:     ${sanitizeForThermalPrinter(record.operatorName)}\n--------------------------------\n\n\n`;
	const textBytes = encodeStringToCp866(text);
	const initHeader = new Uint8Array([0x1b, 0x40, 0x1b, 0x74, 0x11]);
	const cutFooter = cutPaper ? new Uint8Array([0x1d, 0x56, 0x42, 0x00]) : new Uint8Array([0x0a, 0x0a]);
	const out = new Uint8Array(initHeader.length + textBytes.length + cutFooter.length);
	out.set(initHeader, 0);
	out.set(textBytes, initHeader.length);
	out.set(cutFooter, initHeader.length + textBytes.length);
	return out;
}
