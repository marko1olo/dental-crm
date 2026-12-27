/**
 * clinicalPackagePrintEngine.ts
 *
 * Канонический масштабируемый печатный движок терапевтического / клинического пакета DENTE.
 * Включает в себя 3 обязательных листа:
 * 1. Информированное добровольное согласие на терапевтическое лечение (кариес, пульпит, эндодонтия)
 * 2. Лист информированного согласия на местную инфильтрационную / проводниковую анестезию
 * 3. Памятка пациенту после эндодонтического и терапевтического вмешательства
 */

import { generateClinicalPackageHtml } from "./clinicalPackage/generateHtml";
import { printHtmlViaIframe } from "./printHtmlViaIframe";
import type { ClinicalPackagePrintOptions } from "./clinicalPackage/types";

export * from "./clinicalPackage/types";
export { CLINICAL_PACKAGE_CSS } from "./clinicalPackage/css";
export { buildClinicalRequisitesContext } from "./clinicalPackage/helpers";
export { renderClinicalConsentSheet } from "./clinicalPackage/consentSheet";
export { renderClinicalAnesthesiaSheet } from "./clinicalPackage/anesthesiaSheet";
export { renderClinicalMemoSheet } from "./clinicalPackage/memoSheet";
export { generateClinicalPackageHtml } from "./clinicalPackage/generateHtml";

/**
 * Отправляет клинический терапевтический пакет на печать
 */
export function printClinicalPackage(
	options: ClinicalPackagePrintOptions,
): void {
	const html = generateClinicalPackageHtml(options);
	printHtmlViaIframe(html, "dente-clinical-package-print-iframe");
}
