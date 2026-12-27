import { z } from "zod";
import type { OutboundCircuitBreakerOptions } from "../../../lib/outboundCircuitBreaker.js";
import type { DnsLookupFn } from "../../openPlatform/ssrfGuard.js";

export const EDO_PROVIDER_CODES = ["diadoc", "sbis"] as const;
export const edoProviderCodeSchema = z.enum(EDO_PROVIDER_CODES);
export type EdoProviderCode = z.infer<typeof edoProviderCodeSchema>;

export const DIADOC_DEFAULT_BASE_URL = "https://diadoc-api.kontur.ru";
export const SBIS_DEFAULT_BASE_URL = "https://online.sbis.ru/service/?srv=1";

export class EdoDocumentError extends Error {
	readonly code: string;
	readonly statusCode: number;

	constructor(code: string, message: string, statusCode = 400) {
		super(message);
		this.name = "EdoDocumentError";
		this.code = code;
		this.statusCode = statusCode;
	}
}

export interface Upd503Party {
	readonly kind: "legal" | "ip" | "individual";
	readonly name: string;
	readonly inn?: string | undefined;
	readonly kpp?: string | undefined;
	readonly regionCode?: string | undefined;
	readonly address?: string | undefined;
}

export interface Upd503LineInput {
	readonly lineNumber?: number | undefined;
	readonly name: string;
	readonly sku?: string | undefined;
	readonly unitCode?: string | undefined;
	readonly unitName?: string | undefined;
	readonly itemTypeCode?: "1" | "2" | "3" | "4" | undefined;
	readonly quantity: number;
	readonly unitPriceExclVatKopecks: bigint;
	readonly netExclVatKopecks: bigint;
	readonly vatRateLabel: "без НДС" | "0%" | "5%" | "7%" | "10%" | "20%" | "22%";
	readonly vatAmountKopecks: bigint;
	readonly totalWithVatKopecks: bigint;
	readonly kizCodes?: readonly string[] | undefined;
	readonly batchNumber?: string | undefined;
	readonly expiryDateIso?: string | undefined;
}

export interface GenerateUpd503Input {
	readonly fileId?: string | undefined;
	readonly documentFunction: "СЧФДОП" | "ДОП" | "СЧФ";
	readonly documentNumber: string;
	readonly documentDateIso: string;
	readonly clinicTimeZone?: string | undefined;
	readonly seller: Upd503Party;
	readonly buyer: Upd503Party;
	readonly signatoryName: string;
	readonly signatoryPosition?: string | undefined;
	readonly currencyCode?: string | undefined;
	readonly basisDocumentName?: string | undefined;
	readonly basisDocumentNumber?: string | undefined;
	readonly basisDocumentDateIso?: string | undefined;
	readonly lines: readonly Upd503LineInput[];
}

export interface GeneratedUpd503Result {
	readonly formatVersion: "5.03";
	readonly fileId: string;
	readonly xml: string;
	readonly sha256: string;
	readonly totalExclVatKopecks: bigint;
	readonly totalVatKopecks: bigint;
	readonly totalWithVatKopecks: bigint;
}

export interface ParsedUpd503Line {
	readonly lineNumber: number;
	readonly name: string;
	readonly sku: string | null;
	readonly unitCode: string | null;
	readonly unitName: string | null;
	readonly quantity: number;
	readonly unitPriceExclVatKopecks: bigint;
	readonly netExclVatKopecks: bigint;
	readonly vatRateLabel: string;
	readonly vatAmountKopecks: bigint;
	readonly totalWithVatKopecks: bigint;
	readonly kizCodes: readonly string[];
}

export interface ParsedUpd503Document {
	readonly formatVersion: string;
	readonly fileId: string | null;
	readonly knd: string | null;
	readonly documentFunction: string | null;
	readonly documentNumber: string;
	readonly documentDateRu: string;
	readonly sellerName: string;
	readonly sellerInn: string | null;
	readonly buyerName: string;
	readonly buyerInn: string | null;
	readonly totalExclVatKopecks: bigint;
	readonly totalVatKopecks: bigint;
	readonly totalWithVatKopecks: bigint;
	readonly xmlSha256: string;
	readonly lines: readonly ParsedUpd503Line[];
}

export interface EdoHttpTransportOptions {
	readonly fetchFn?: typeof fetch | undefined;
	readonly timeoutMs?: number | undefined;
	readonly maxResponseBytes?: number | undefined;
	readonly allowTestLoopback?: boolean | undefined;
	readonly explicitAllowedHosts?: readonly string[] | undefined;
	readonly resolveDns?: DnsLookupFn | undefined;
	readonly circuitBreakerOptions?: OutboundCircuitBreakerOptions | undefined;
}

export interface EdoSendUpdInput {
	readonly organizationId: string;
	readonly counterpartyBoxId: string;
	readonly updXml: string;
	readonly signatureBase64?: string | undefined;
	readonly needRecipientSignature?: boolean | undefined;
	readonly fileName?: string | undefined;
	readonly comment?: string | undefined;
	readonly idempotencyKey?: string | undefined;
}

export interface EdoSendUpdResult {
	readonly providerCode: EdoProviderCode;
	readonly messageId: string;
	readonly documentId: string;
	readonly sha256: string;
	readonly status: "sent" | "queued";
}

export interface EdoInboundDocumentItem {
	readonly providerCode: EdoProviderCode;
	readonly externalDocumentId: string;
	readonly title: string;
	readonly parsedUpd: ParsedUpd503Document;
}

export interface EdoHealthProbeResult {
	readonly providerCode: EdoProviderCode;
	readonly ok: boolean;
	readonly latencyMs: number;
	readonly humanMessageRu: string;
	readonly errorCode?: string | undefined;
}

export interface IEdoDocumentAdapter {
	readonly providerCode: EdoProviderCode;
	sendUpd503(input: EdoSendUpdInput): Promise<EdoSendUpdResult>;
	fetchInboundUpd503(params: {
		readonly organizationId: string;
		readonly limit?: number | undefined;
	}): Promise<readonly EdoInboundDocumentItem[]>;
	healthProbe(organizationId: string): Promise<EdoHealthProbeResult>;
}

export interface DiadocAdapterConfig {
	readonly apiClientId: string;
	readonly authToken: string;
	readonly boxId: string;
	readonly baseUrl?: string | undefined;
	readonly transport?: EdoHttpTransportOptions | undefined;
}

export interface SbisAdapterConfig {
	readonly sessionId: string;
	readonly ourOrgInn: string;
	readonly baseUrl?: string | undefined;
	readonly transport?: EdoHttpTransportOptions | undefined;
}
