export type JsonScalar = string | number | boolean | null;
export type JsonValue = JsonScalar | JsonObject | readonly JsonValue[];
export interface JsonObject {
	readonly [key: string]: JsonValue | undefined;
}

export interface DenteNodePropertyOption {
	readonly name: string;
	readonly value: string;
	readonly description?: string | undefined;
}

export interface DenteNodeDisplayOptions {
	readonly show?: Readonly<Record<string, readonly string[]>> | undefined;
}

export interface DenteNodeProperty {
	readonly displayName: string;
	readonly name: string;
	readonly type: "string" | "number" | "boolean" | "options" | "multiOptions" | "json";
	readonly default: string | number | boolean | readonly string[];
	readonly required?: boolean | undefined;
	readonly description?: string | undefined;
	readonly typeOptions?: { readonly password?: boolean | undefined } | undefined;
	readonly options?: readonly DenteNodePropertyOption[] | undefined;
	readonly displayOptions?: DenteNodeDisplayOptions | undefined;
}

export interface DenteCredentialType {
	readonly name: string;
	readonly displayName: string;
	readonly documentationUrl?: string | undefined;
	readonly properties: readonly DenteNodeProperty[];
}

export interface DenteNodeExecutionItem {
	readonly json: JsonObject;
}

export interface DenteNodeTypeDescription {
	readonly displayName: string;
	readonly name: string;
	readonly group: readonly string[];
	readonly version: number;
	readonly description: string;
	readonly defaults: { readonly name: string };
	readonly inputs: readonly string[];
	readonly outputs: readonly string[];
	readonly credentials: readonly { readonly name: string; readonly required: boolean }[];
	readonly webhooks?: readonly {
		readonly name: string;
		readonly httpMethod: "POST";
		readonly responseMode: "onReceived";
		readonly path: string;
	}[] | undefined;
	readonly properties: readonly DenteNodeProperty[];
}

export interface DenteExecuteContext {
	getInputData(): readonly DenteNodeExecutionItem[];
	getNodeParameter(parameterName: string, itemIndex: number): unknown;
	getCredentials(type: string): Promise<Record<string, unknown>>;
}

export interface DenteWebhookRequest {
	readonly headers: Readonly<Record<string, string | string[] | undefined>>;
	readonly rawBody?: Buffer | string | undefined;
	readonly body: unknown;
}

export interface DenteWebhookContext {
	getNodeParameter(parameterName: string): unknown;
	getCredentials(type: string): Promise<Record<string, unknown>>;
	getRequestObject(): DenteWebhookRequest;
	getResponseObject(): {
		status(code: number): { json(payload: JsonObject): void };
	};
}

export interface DenteWebhookResponseData {
	readonly workflowData?: readonly (readonly DenteNodeExecutionItem[])[] | undefined;
	readonly webhookResponse?: JsonObject | undefined;
}

export interface DenteNodeType {
	readonly description: DenteNodeTypeDescription;
	execute?(this: DenteExecuteContext): Promise<readonly (readonly DenteNodeExecutionItem[])[]>;
	webhook?(this: DenteWebhookContext): Promise<DenteWebhookResponseData>;
}
