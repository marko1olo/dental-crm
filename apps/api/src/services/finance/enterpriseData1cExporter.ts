/**
 * enterpriseData1cExporter.ts — Thin facade for 1C:Accounting 3.0 EnterpriseData XML 1.15+ Exporter & Validator (W51 / H-25 / W23-C).
 *
 * Preserves 100% backward compatibility of all public exports by re-exporting from `./enterpriseData1cModules/*`.
 */

export {
	ENTERPRISE_DATA_FORMAT_URI,
	ENTERPRISE_DATA_VERSION,
	EnterpriseData1cError,
	type EnterpriseData1cExportResult,
	type EnterpriseData1cPackageInput,
	type EnterpriseDataAcquiringOp,
	type EnterpriseDataCashOrder,
	type EnterpriseDataCounterparty,
	type EnterpriseDataExportOptions,
	type EnterpriseDataJournalEntry,
	type EnterpriseDataPayrollDoc,
	type EnterpriseDataPayrollEmployee,
	type EnterpriseDataRetailSalesDoc,
	type EnterpriseDataSalesLine,
	type EnterpriseDataSupplierReceiptDoc,
	EXCHANGE_MESSAGE_NS,
	enterpriseDataExportRequestSchema,
	type ParsedEnterpriseDataValidationResult,
} from "./enterpriseData1cModules/enterpriseData1cTypes.js";
export {
	escapeXmlValue,
	generateEnterpriseData1cXml,
} from "./enterpriseData1cModules/enterpriseData1cXmlBuilder.pure.js";
export { parseAndValidateEnterpriseDataXml } from "./enterpriseData1cModules/enterpriseData1cXmlParser.pure.js";
export { exportEnterpriseData1cInTx } from "./enterpriseData1cModules/enterpriseData1cPgRepo.js";
