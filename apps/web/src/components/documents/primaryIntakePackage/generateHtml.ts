import { PRIMARY_INTAKE_PACKAGE_CSS } from "./css";
import { buildIntakeRequisitesContext } from "./helpers";
import { renderContractSheet, resolveContractNumberPrefix } from "./contractSheet";
import { renderConsentSheet } from "./consentSheet";
import { renderPersonalDataSheet } from "./personalDataSheet";
import { renderQuestionnaireSheet } from "./questionnaireSheet";
import { escapeHtml } from "../documentPrintFormatters";
import type { PrimaryIntakePackagePrintOptions } from "./types";

export function generatePrimaryIntakePackageHtml(
	options: PrimaryIntakePackagePrintOptions,
): string {
	const ctx = buildIntakeRequisitesContext(options);
	const contractPrefix = resolveContractNumberPrefix(
		options.clinic?.clinicCode,
		options.clinic?.shortName,
	);
	const titlePatientSuffix = options.patient?.fullName?.trim()
		? ` — ${escapeHtml(options.patient.fullName.trim())}`
		: "";

	return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <title>Первичный пакет документов${titlePatientSuffix}</title>
  <style>${PRIMARY_INTAKE_PACKAGE_CSS}</style>
</head>
<body>
${renderContractSheet(ctx, contractPrefix)}
${renderConsentSheet(ctx)}
${renderPersonalDataSheet(ctx)}
${renderQuestionnaireSheet(ctx, options)}
</body>
</html>`;
}
