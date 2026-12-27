import { CLINICAL_PACKAGE_CSS } from "./css";
import { buildClinicalRequisitesContext } from "./helpers";
import { renderClinicalConsentSheet } from "./consentSheet";
import { renderClinicalAnesthesiaSheet } from "./anesthesiaSheet";
import { renderClinicalMemoSheet } from "./memoSheet";
import { escapeHtml } from "../documentPrintFormatters";
import type { ClinicalPackagePrintOptions } from "./types";

export function generateClinicalPackageHtml(
	options: ClinicalPackagePrintOptions,
): string {
	const ctx = buildClinicalRequisitesContext(options);
	const titlePatientSuffix = options.patient?.fullName?.trim()
		? ` — ${escapeHtml(options.patient.fullName.trim())}`
		: "";

	return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <title>Терапевтический пакет документов${titlePatientSuffix}</title>
  <style>${CLINICAL_PACKAGE_CSS}</style>
</head>
<body>
${renderClinicalConsentSheet(ctx)}
${renderClinicalAnesthesiaSheet(ctx)}
${renderClinicalMemoSheet(ctx)}
</body>
</html>`;
}
