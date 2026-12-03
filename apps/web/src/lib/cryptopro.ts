import { showToast } from "../components/GlobalToast";
import {
	checkCryptoProPlugin,
	getPersonalCertificates,
	signBase64WithCertificate,
} from "../utils/cryptoPro";
import { logger } from "../utils/logger";
import {
	checkRutokenPlugin,
	getRutokenCertificates,
	signDataWithRutoken,
} from "../utils/rutoken";
import { actionFailureToast } from "./panelStateText";

export interface CertificateInfo {
	thumbprint: string; // For rutoken, this will be the cert id
	name: string;
	issuer: string;
	validFrom: string;
	validTo: string;
	provider: "cryptopro" | "rutoken";
	deviceId?: number; // Only for Rutoken
	serialNumber?: string | undefined;
	algorithmOid?: string | undefined;
}

function extractHttpStatus(err: unknown): number | null {
	return typeof err === "object" && err !== null && "status" in err && typeof err.status === "number"
		? err.status
		: null;
}

export class DigitalSignatureService {
	private isCryptoProAvailable: boolean = false;
	private isRutokenAvailable: boolean = false;
	private readonly inflightSigns = new Map<
		string,
		Promise<{ signatureBase64: string; provider: string }>
	>();

	/**
	 * Промис инициализации.
	 *
	 * БЫЛО: конструктор вызывал this.init() без await и без сохранения промиса.
	 * Экземпляр — модульный синглтон, поэтому диалог ЭЦП, открытый сразу после
	 * загрузки страницы, обращался к сервису ДО того, как определилось наличие
	 * плагина: флаги ещё false, список сертификатов приходил пустым, и врач
	 * видел «сертификаты не найдены». Со второй попытки всё работало.
	 */
	private readonly ready: Promise<void>;

	constructor() {
		this.ready = this.init().catch((error) => {
			logger.error("[DigitalSignature] Ошибка инициализации:", error);
		});
	}

	private async init() {
		// CryptoPro Initialization — тихое фоновое автоопределение без всплывающих красных тостов
		try {
			this.isCryptoProAvailable = await checkCryptoProPlugin();
			if (!this.isCryptoProAvailable) {
				logger.info("[CryptoPro] Плагин не обнаружен (штатный режим работы без СКЗИ).");
			}
		} catch (e) {
			logger.info("[CryptoPro] Плагин недоступен:", e);
			this.isCryptoProAvailable = false;
		}

		// Rutoken Initialization — тихое фоновое автоопределение
		try {
			this.isRutokenAvailable = await checkRutokenPlugin();
			if (!this.isRutokenAvailable) {
				logger.info("[Rutoken] Плагин не обнаружен (штатный режим работы без носителя).");
			}
		} catch (e) {
			logger.info("[Rutoken] Плагин недоступен:", e);
			this.isRutokenAvailable = false;
		}
	}

	async getCertificates(): Promise<CertificateInfo[]> {
		// Дожидаемся определения доступных провайдеров (см. поле ready).
		await this.ready;
		const allCerts: CertificateInfo[] = [];

		// CryptoPro Certificates
		if (this.isCryptoProAvailable) {
			try {
				const cpCerts = await getPersonalCertificates();
				allCerts.push(
					...cpCerts.map((c) => ({
						thumbprint: c.thumbprint,
						name: c.subjectName,
						issuer: c.issuerName,
						validFrom: c.validFrom,
						validTo: c.validTo,
						provider: "cryptopro" as const,
						serialNumber: c.serialNumber,
						algorithmOid: c.algorithmOid,
					})),
				);
			} catch (error) {
				showToast(
					actionFailureToast(
						"Ошибка выполнения операции",
						extractHttpStatus(error),
					),
					"error",
				);
				logger.error("Failed to fetch CryptoPro certificates:", error);
			}
		}

		// Rutoken Certificates
		if (this.isRutokenAvailable) {
			try {
				const rtCerts = await getRutokenCertificates();
				allCerts.push(
					...rtCerts.map((c) => ({
						thumbprint: c.id, // We use the ID as the thumbprint reference for Rutoken
						name: c.subjectName,
						issuer: c.issuerName,
						validFrom: c.validFrom,
						validTo: c.validTo,
						provider: "rutoken" as const,
						deviceId: c.deviceId,
					})),
				);
			} catch (error) {
				showToast(
					actionFailureToast(
						"Ошибка выполнения операции",
						extractHttpStatus(error),
					),
					"error",
				);
				logger.error("Failed to fetch Rutoken certificates:", error);
			}
		}

		return allCerts;
	}

	async signData(
		thumbprint: string,
		data: string,
		pin?: string,
		deviceId?: number,
	): Promise<{ signatureBase64: string; provider: string }> {
		// Подпись тоже не должна выполняться до окончания инициализации.
		await this.ready;

		const dedupeKey = `${deviceId ?? "cp"}:${thumbprint}:${data}`;
		const existingInflight = this.inflightSigns.get(dedupeKey);
		if (existingInflight) {
			return existingInflight;
		}

		const signPromise = (async () => {
			const isRutoken = deviceId !== undefined || thumbprint.length < 20;
			const provider = isRutoken ? "rutoken" : "cryptopro";

			if (provider === "rutoken") {
				if (!this.isRutokenAvailable)
					throw new Error("Rutoken plugin is not available.");
				if (deviceId === undefined)
					throw new Error("Device ID is required for Rutoken signing");
				if (!pin) throw new Error("PIN code is required for Rutoken signing");

				const signatureBase64 = await signDataWithRutoken(
					deviceId,
					thumbprint,
					data,
					pin,
				);
				return { signatureBase64, provider: "rutoken" };
			} else {
				if (!this.isCryptoProAvailable)
					throw new Error("CryptoPro plugin is not available.");

				const utf8Bytes = new TextEncoder().encode(data);
				let binary = "";
				for (let i = 0; i < utf8Bytes.byteLength; i++) {
					const byteVal = utf8Bytes[i];
					if (byteVal !== undefined) {
						binary += String.fromCharCode(byteVal);
					}
				}
				const base64Data = btoa(binary);
				const signatureBase64 = await signBase64WithCertificate(
					base64Data,
					thumbprint,
					pin,
				);
				return { signatureBase64, provider: "cryptopro" };
			}
		})();

		this.inflightSigns.set(dedupeKey, signPromise);
		try {
			return await signPromise;
		} finally {
			this.inflightSigns.delete(dedupeKey);
		}
	}
}

export const signatureService = new DigitalSignatureService();
