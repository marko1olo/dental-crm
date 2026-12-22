import { generateQrCodeSvg } from "@dental/shared";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import type { ShareConsentLinkInput } from "./types.js";

export function generateConsentShareLink(
	origin: string,
	orgIdOrPatientId: string,
	patientIdOrInput: string | ShareConsentLinkInput,
	maybeInput?: ShareConsentLinkInput,
	logger?: { warn: (obj: unknown, msg?: string) => void },
	options?: { qrRenderer?: typeof generateQrCodeSvg | undefined },
) {
	let orgId = "";
	let patientId = "";
	let input: ShareConsentLinkInput;

	if (typeof patientIdOrInput === "string") {
		orgId = orgIdOrPatientId;
		patientId = patientIdOrInput;
		if (!maybeInput) {
			throw new Error("Missing required ShareConsentLinkInput in generateConsentShareLink");
		}
		input = maybeInput;
	} else {
		patientId = orgIdOrPatientId;
		input = patientIdOrInput;
	}

	const tokenPayload = {
		scope: "cs",
		pid: patientId,
		oid: orgId || undefined,
		k: input.kind,
		title: input.title?.trim() || undefined,
		vid: input.visitId || undefined,
	};

	let shareToken: string;
	try {
		shareToken = signToken(tokenPayload, authTokenSecret(), 7200); // 2 часа (TTL)
	} catch (err) {
		logger?.warn({ err }, "[shareLink] Не удалось подписать криптографический токен согласия");
		throw new Error("ConsentTokenGenerationFailed: Криптографическая подпись токена не удалась");
	}

	const params = new URLSearchParams({
		token: shareToken,
	});
	if (input.visitId) params.set("visitId", input.visitId);

	const signUrl = `${origin.replace(/\/$/, "")}/portal/consents/sign?${params.toString()}`;
	const qrRenderer = options?.qrRenderer ?? generateQrCodeSvg;
	let qrSvg: string | null = null;
	let qrAvailable = false;
	try {
		qrSvg = qrRenderer(signUrl, {
			size: 180,
			margin: 1,
			errorCorrectionLevel: "L",
			foregroundColor: "#0f766e",
			backgroundColor: "#ffffff",
			title: `Подписание согласия: ${input.title ?? "Информированное согласие"}`,
		});
		qrAvailable = Boolean(qrSvg);
	} catch (err) {
		logger?.warn({ err }, "[shareLink] Ошибка построения QR-кода для ссылки согласия");
		qrSvg = null;
		qrAvailable = false;
	}

	const sharePrompt =
		"Здравствуйте! Для начала стоматологического лечения в клинике, пожалуйста, ознакомьтесь и подпишите согласие онлайн со смартфона:";
	const encodedText = encodeURIComponent(`${sharePrompt} ${signUrl}`);
	const encodedUrl = encodeURIComponent(signUrl);
	const encodedTitle = encodeURIComponent(sharePrompt);
	const cleanPhone = input.phone ? input.phone.replace(/[^\d+]/g, "") : "";
	const cleanDigits = input.phone ? input.phone.replace(/\D/g, "") : "";

	const smsUrl = cleanPhone ? `sms:${cleanPhone}?body=${encodedText}` : `sms:?body=${encodedText}`;
	const telegramUrl = `https://t.me/share/url?url=${encodedUrl}&text=${encodedTitle}`;
	const vkUrl = `https://vk.com/share.php?url=${encodedUrl}&title=${encodedTitle}`;
	const maxUrl = `https://max.ru/?text=${encodedText}`;
	const whatsappUrl =
		input.channel === "whatsapp"
			? cleanDigits
				? `https://wa.me/${cleanDigits}?text=${encodedText}`
				: `https://wa.me/?text=${encodedText}`
			: undefined;

	const channelLinks = {
		sms: smsUrl,
		telegram: telegramUrl,
		vk: vkUrl,
		max: maxUrl,
		qr: signUrl,
		...(whatsappUrl ? { whatsapp: whatsappUrl } : {}),
	};

	const recommendedShareUrl =
		input.channel === "telegram"
			? telegramUrl
			: input.channel === "vk"
				? vkUrl
				: input.channel === "max"
					? maxUrl
					: input.channel === "qr"
						? signUrl
						: input.channel === "whatsapp" && whatsappUrl
							? whatsappUrl
							: smsUrl;

	return {
		signUrl,
		token: shareToken,
		qrSvg,
		qrAvailable,
		smsUrl,
		telegramUrl,
		vkUrl,
		maxUrl,
		recommendedChannel: input.channel,
		recommendedShareUrl,
		channelLinks,
		...(whatsappUrl ? { whatsappUrl } : {}),
		expiresInHours: 2,
	};
}
