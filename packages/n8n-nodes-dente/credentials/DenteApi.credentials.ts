import type { DenteCredentialType, DenteNodeProperty } from "../nodes/Dente/n8nTypes.js";

export class DenteApi implements DenteCredentialType {
	readonly name = "denteApi";
	readonly displayName = "DENTE CRM API";
	readonly documentationUrl = "https://dentecrm.ru/docs/open-platform";
	readonly properties: readonly DenteNodeProperty[] = [
		{
			displayName: "Base URL",
			name: "baseUrl",
			type: "string",
			default: "https://app.dentecrm.ru",
			required: true,
			description: "Базовый URL сервера DENTE CRM (без завершающего слэша).",
		},
		{
			displayName: "API Key (dnt_live_...)",
			name: "apiKey",
			type: "string",
			typeOptions: { password: true },
			default: "",
			required: true,
			description: "Scoped Open API ключ или Bearer-токен доступа клиники.",
		},
		{
			displayName: "Webhook Signing Secret (whsec_...)",
			name: "webhookSecret",
			type: "string",
			typeOptions: { password: true },
			default: "",
			required: false,
			description: "Секрет подписи HMAC-SHA256 для проверки заголовка X-Dente-Signature.",
		},
	];
}
