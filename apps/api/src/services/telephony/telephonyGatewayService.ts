/**
 * DENTE Dental CRM — Telephony Gateway Service (WebRTC SIP Asterisk & Cloud Fallback Engine).
 * Фасад (SSOT), декомпозированный по доменным модулям `gatewayModules/`.
 */
import type { TenantDb } from "../../db/rls.js";
import { processAsteriskAmiEvent } from "./gatewayModules/telephonyAmiIngest.js";
import {
	clearForcedFailoverCache,
	clearLocalPbxCache,
	evaluateTelephonyGatewayStatus,
	generateWebRtcSipCredentials,
	getDefaultAsteriskConfig,
	setForcedFailover,
	type AsteriskAmiEventPayload,
	type CloudProviderType,
	type LocalAsteriskPbxConfig,
	type TelephonyGatewayStatus,
	type TelephonyMode,
	type TelephonyStructuredLogger,
	type WebRtcSipCredentials,
} from "./gatewayModules/telephonyGatewayConfig.js";
import {
	dispatchAsteriskOriginate,
	dispatchBeelineOutboundCall,
	dispatchMangoCallback,
	dispatchMegafonMakeCall,
	dispatchMtsExolveMakeCall,
	dispatchRostelecomOutboundCall,
	dispatchSipuniCallback,
	dispatchUisCallback,
	dispatchZadarmaCallback,
	initiateOutboundCall,
} from "./gatewayModules/telephonyOutboundClients.js";
import type { VpbxHttpTransportOptions } from "./providers/rfVpbxTypes.js";
import {
	dispatchAsteriskTransfer,
	transferCall,
} from "./gatewayModules/telephonyTransferClient.js";

export type {
	TelephonyStructuredLogger,
	TelephonyMode,
	CloudProviderType,
	LocalAsteriskPbxConfig,
	WebRtcSipCredentials,
	TelephonyGatewayStatus,
	AsteriskAmiEventPayload,
};

export class TelephonyGatewayService {
	public static getDefaultAsteriskConfig(): LocalAsteriskPbxConfig {
		return getDefaultAsteriskConfig();
	}

	public static generateWebRtcSipCredentials(params: {
		organizationId: string;
		userId: string;
		extension?: string | undefined;
		staffFullName?: string | undefined;
		config?: Partial<LocalAsteriskPbxConfig> | undefined;
	}): WebRtcSipCredentials {
		return generateWebRtcSipCredentials(params);
	}

	public static async evaluateTelephonyGatewayStatus(
		organizationId: string,
		config?: Partial<LocalAsteriskPbxConfig>,
	): Promise<TelephonyGatewayStatus> {
		return evaluateTelephonyGatewayStatus(organizationId, config);
	}

	public static async setForcedFailover(
		organizationId: string,
		forceCloudFallback: boolean,
	): Promise<void> {
		return setForcedFailover(organizationId, forceCloudFallback);
	}

	public static clearLocalPbxCache(): void {
		clearLocalPbxCache();
	}

	public static clearForcedFailoverCache(): void {
		clearForcedFailoverCache();
	}

	public static async processAsteriskAmiEvent(
		organizationId: string,
		payload: AsteriskAmiEventPayload,
		externalTx?: TenantDb,
	) {
		return processAsteriskAmiEvent(organizationId, payload, externalTx);
	}

	public static async dispatchAsteriskTransfer(params: {
		callId: string;
		host: string;
		port: number;
		username: string;
		secret: string;
		channel: string;
		exten: string;
		context: string;
		transferType: "blind" | "attended";
	}) {
		return dispatchAsteriskTransfer(params);
	}

	public static async transferCall(params: {
		organizationId: string;
		callId: string;
		targetExtensionOrPhone: string;
		transferType: "blind" | "attended";
		initiatedByUserId?: string | undefined;
		logger?: {
			warn: (obj: unknown, msg?: string) => void;
			error: (obj: unknown, msg?: string) => void;
		} | undefined;
	}) {
		return transferCall(params);
	}

	public static async dispatchMangoCallback(params: {
		callId: string;
		apiKey: string;
		apiSalt: string;
		phone: string;
		extension: string;
	}) {
		return dispatchMangoCallback(params);
	}

	public static async dispatchZadarmaCallback(params: {
		callId: string;
		apiKey: string;
		apiSecret: string;
		phone: string;
		extension: string;
	}) {
		return dispatchZadarmaCallback(params);
	}

	public static async dispatchUisCallback(params: {
		callId: string;
		apiKey: string;
		phone: string;
		extension: string;
	}) {
		return dispatchUisCallback(params);
	}

	public static async dispatchAsteriskOriginate(params: {
		callId: string;
		host: string;
		port: number;
		username: string;
		secret: string;
		phone: string;
		channel: string;
		context: string;
		callerId?: string | undefined;
	}) {
		return dispatchAsteriskOriginate(params);
	}

	public static async dispatchMegafonMakeCall(params: {
		callId: string;
		crmToken: string;
		phone: string;
		extension: string;
		apiUrl?: string | undefined;
		transport?: VpbxHttpTransportOptions | undefined;
	}) {
		return dispatchMegafonMakeCall(params);
	}

	public static async dispatchBeelineOutboundCall(params: {
		callId: string;
		apiToken: string;
		phone: string;
		abonentId: string;
		baseUrl?: string | undefined;
		transport?: VpbxHttpTransportOptions | undefined;
	}) {
		return dispatchBeelineOutboundCall(params);
	}

	public static async dispatchMtsExolveMakeCall(params: {
		callId: string;
		apiKey: string;
		phone: string;
		sourceNumber: string;
		baseUrl?: string | undefined;
		transport?: VpbxHttpTransportOptions | undefined;
	}) {
		return dispatchMtsExolveMakeCall(params);
	}

	public static async dispatchSipuniCallback(params: {
		callId: string;
		userId: string;
		secretKey: string;
		phone: string;
		sipNumber: string;
		baseUrl?: string | undefined;
		transport?: VpbxHttpTransportOptions | undefined;
	}) {
		return dispatchSipuniCallback(params);
	}

	public static async dispatchRostelecomOutboundCall(params: {
		callId: string;
		clientId: string;
		clientSignKey: string;
		phone: string;
		pin: string;
		baseUrl?: string | undefined;
		transport?: VpbxHttpTransportOptions | undefined;
	}) {
		return dispatchRostelecomOutboundCall(params);
	}

	public static async initiateOutboundCall(params: {
		organizationId: string;
		callerPhone: { e164: string; national10: string };
		patientId?: string | null | undefined;
		patientName?: string | undefined;
		staffUserId?: string | null | undefined;
		extension?: string | undefined;
		providerOverride?: CloudProviderType | undefined;
		transport?: VpbxHttpTransportOptions | undefined;
		dryRun?: boolean | undefined;
		logger?: {
			warn: (obj: unknown, msg?: string) => void;
			error: (obj: unknown, msg?: string) => void;
		} | undefined;
	}) {
		return initiateOutboundCall(params);
	}
}
