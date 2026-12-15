/**
 * edoDocumentsAdapter.ts — Thin facade for EDO Kontur.Diadoc & SBIS (Tenzor) Adapter + UPD 5.03 Generator & XXE-Safe Validator (W51 / H-25 / W23-C).
 *
 * Preserves 100% backward compatibility of all public exports by re-exporting from `./edoModules/*`.
 */

export {
	DIADOC_DEFAULT_BASE_URL,
	type DiadocAdapterConfig,
	EDO_PROVIDER_CODES,
	type EdoHealthProbeResult,
	type EdoHttpTransportOptions,
	type EdoInboundDocumentItem,
	type EdoProviderCode,
	type EdoSendUpdInput,
	type EdoSendUpdResult,
	EdoDocumentError,
	edoProviderCodeSchema,
	type GeneratedUpd503Result,
	type GenerateUpd503Input,
	type IEdoDocumentAdapter,
	type ParsedUpd503Document,
	type ParsedUpd503Line,
	SBIS_DEFAULT_BASE_URL,
	type SbisAdapterConfig,
	type Upd503LineInput,
	type Upd503Party,
} from "./edoModules/edoTypes.js";
export {
	assertSafeUpdXmlText,
	generateUpd503Xml,
} from "./edoModules/upd503Xml.pure.js";
export { validateAndParseInboundUpd503 } from "./edoModules/upd503Parser.pure.js";
export { DiadocEdoAdapter } from "./edoModules/diadocEdoAdapter.js";
export { SbisEdoAdapter } from "./edoModules/sbisEdoAdapter.js";
export { loadClinicEdoAdapterInTx } from "./edoModules/edoSettingsRepo.js";
