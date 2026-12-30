/**
 * apps/web/src/pages/public/PublicConsentSignPage.tsx
 *
 * Публичный шлюз дистанционного подписания согласия пациентом (ИДС 1051н).
 * Открывается пациентом по QR-коду со смартфона или персональной ссылке из мессенджера.
 * Мандаты 8e (Автономия врача), 8n (Суверенитет масштаба), 8al (Apple HIG, тач >= 44px).
 */

import * as React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, FileSignature, ShieldCheck } from "lucide-react";
import { generateUuidV7, sha256Hex } from "@dental/shared";
import { DenteButton } from "../../components/ui/DenteButton";
import { extractErrorMessageFromPayload, isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { clientLogger } from "../../services/logging/clientLogger";
import { PublicBudgetSignaturePad } from "./PublicBudgetSignaturePad";

export interface PublicConsentSignPageProps {
	token?: string | undefined;
	patientId?: string | undefined;
	consentKind?: string | undefined;
}

interface ConsentShareInfo {
	valid: boolean;
	patientName: string;
	clinicName: string;
	title: string;
	kind: string;
	patientId: string;
	visitId?: string | null | undefined;
	legalParagraphs?: readonly string[] | undefined;
	agreementText?: string | undefined;
	submitButtonText?: string | undefined;
	signedHeading?: string | undefined;
	signedDescription?: string | undefined;
}

interface ConsentLegalCopy {
	readonly defaultTitle: string;
	readonly paragraphs: readonly string[];
	readonly agreementText: string;
	readonly submitButtonText: string;
	readonly signedHeading: string;
	readonly signedDescription: string;
}

function readOptionalString(value: unknown): string | undefined {
	return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function readOptionalStringArray(value: unknown): string[] | undefined {
	if (!Array.isArray(value)) return undefined;
	const items = value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
	return items.length > 0 ? items : undefined;
}

function isConsentShareInfo(value: unknown): value is ConsentShareInfo {
	if (!isPlainRecord(value)) return false;
	return (
		typeof value.valid === "boolean" &&
		typeof value.patientName === "string" &&
		typeof value.clinicName === "string" &&
		typeof value.title === "string" &&
		typeof value.kind === "string" &&
		typeof value.patientId === "string"
	);
}

/**
 * Фолбэк-тексты на случай ответа сервера без `legalParagraphs` (обратная совместимость).
 * Основной SSOT приходит с сервера (`GET /api/public/consents/share-info` → `buildConsentShareLegalCopy`).
 */
const INFORMED_CONSENT_FALLBACK_COPY: ConsentLegalCopy = {
	defaultTitle: "Информированное добровольное согласие",
	paragraphs: [
		"В соответствии со ст. 20 Федерального закона от 21.11.2011 № 323-ФЗ «Об основах охраны здоровья граждан в РФ» и Приказом Минздрава России от 12.11.2021 № 1051н настоящим подтверждаю, что мне в доступной форме разъяснены цели, методы оказания медицинской помощи, связанный с ними риск, возможные варианты медицинских вмешательств, их последствия, а также предполагаемые результаты лечения.",
		"Я подтверждаю, что сообщил(а) лечащему врачу все известные мне сведения о перенесенных заболеваниях, аллергических реакциях, принимаемых лекарственных препаратах и противопоказаниях. Мне разъяснено право отказаться от медицинского вмешательства или потребовать его прекращения.",
	],
	agreementText:
		"С текстом информированного добровольного согласия ознакомлен(а), условия понятны, на медицинское вмешательство согласен(на)",
	submitButtonText: "Подписать согласие",
	signedHeading: "Согласие подписано",
	signedDescription:
		"Электронная подпись зарегистрирована. Документ сохранён в медицинской карте и доступен лечащему врачу клиники.",
};

const CONSENT_KIND_FALLBACK_COPY: Readonly<Record<string, ConsentLegalCopy>> = {
	informed_consent: INFORMED_CONSENT_FALLBACK_COPY,
	general_treatment: INFORMED_CONSENT_FALLBACK_COPY,
	medical_intervention_refusal: {
		defaultTitle: "Отказ от медицинского вмешательства",
		paragraphs: [
			"В соответствии с ч. 3 ст. 20 Федерального закона от 21.11.2011 № 323-ФЗ «Об основах охраны здоровья граждан в РФ» и Приказом Минздрава России от 12.11.2021 № 1051н (Приложение № 2) настоящим подтверждаю, что мне в доступной форме разъяснены характер предложенного медицинского вмешательства, медицинские показания, возможные последствия отказа и альтернативные варианты.",
			"Мне понятно, что отказ от вмешательства может привести к прогрессированию заболевания, боли, развитию инфекции, потере зуба и иным осложнениям. Мне разъяснено право обратиться за медицинской помощью повторно в любое время.",
		],
		agreementText:
			"С текстом отказа от медицинского вмешательства ознакомлен(а), возможные последствия отказа мне разъяснены и понятны",
		submitButtonText: "Подписать отказ",
		signedHeading: "Отказ подписан",
		signedDescription:
			"Электронная подпись зарегистрирована. Отказ от медицинского вмешательства сохранён в медицинской карте и доступен лечащему врачу клиники.",
	},
	personal_data_processing_consent: {
		defaultTitle: "Согласие на обработку персональных данных",
		paragraphs: [
			"В соответствии с Федеральным законом от 27.07.2006 № 152-ФЗ «О персональных данных» добровольно, конкретно и информированно даю согласие клинике на обработку моих персональных данных, включая сведения о состоянии здоровья, в целях оказания стоматологической помощи, ведения медицинской карты, расчётов, связи по записи и выполнения требований законодательства РФ.",
			"Обработка включает сбор, систематизацию, хранение и использование данных в сроки хранения медицинской документации, установленные законом. Передача третьим лицам допускается только в случаях, предусмотренных законодательством РФ, либо по отдельному согласию. Согласие на рекламные рассылки (ч. 1 ст. 18 ФЗ № 38-ФЗ) и на распространение данных/публикацию изображений (ст. 10.1 ФЗ № 152-ФЗ) оформляются отдельно и не влияют на получение медицинской помощи.",
		],
		agreementText:
			"С текстом согласия на обработку персональных данных и сведений о здоровье ознакомлен(а) и даю согласие",
		submitButtonText: "Подписать согласие",
		signedHeading: "Согласие подписано",
		signedDescription:
			"Электронная подпись зарегистрирована. Согласие на обработку персональных данных сохранено в медицинской карте.",
	},
	marketing_communications_consent: {
		defaultTitle: "Согласие на получение информационных и рекламных рассылок",
		paragraphs: [
			"В соответствии с ч. 1 ст. 18 Федерального закона от 13.03.2006 № 38-ФЗ «О рекламе» и ст. 15 Федерального закона от 27.07.2006 № 152-ФЗ «О персональных данных» добровольно даю отдельное согласие на получение информационных и рекламных сообщений от клиники по каналам связи, указанным в карте (SMS, Telegram / VK / MAX, электронная почта, голосовые вызовы).",
			"Данное согласие является необязательным для получения медицинской помощи. Отказ от рекламы не влияет на лечение и сервисные уведомления (напоминания о записи, результаты обследований, гарантийные осмотры). Отозвать согласие можно в любой момент в регистратуре клиники по письменному заявлению, в личном кабинете или ответом «СТОП».",
		],
		agreementText:
			"Добровольно соглашаюсь получать информационные и рекламные сообщения клиники; знаю, что могу отозвать согласие в любой момент",
		submitButtonText: "Подписать согласие",
		signedHeading: "Согласие подписано",
		signedDescription:
			"Электронная подпись зарегистрирована. Настройка согласия на рекламные рассылки сохранена в медицинской карте.",
	},
	personal_data_dissemination_consent: {
		defaultTitle: "Согласие на распространение персональных данных",
		paragraphs: [
			"В соответствии со ст. 10.1 Федерального закона от 27.07.2006 № 152-ФЗ «О персональных данных» и Приказом Роскомнадзора от 24.02.2021 № 18 даю отдельное согласие на обработку персональных данных, разрешённых для распространения, на официальных информационных ресурсах клиники (сайт и официальные сообщества в VK, Telegram, MAX).",
			"Разрешённые категории — обезличенные фотографии полости рта / улыбки («до и после») без раскрытия ФИО, даты рождения, адреса, диагноза и контактов. Передача и обработка третьими лицами без обезличивания запрещены. Согласие действует до его отзыва; вы вправе в любой момент потребовать прекратить распространение данных и изображений.",
		],
		agreementText:
			"Даю отдельное согласие на распространение обезличенных материалов на указанных ресурсах клиники до момента отзыва",
		submitButtonText: "Подписать согласие",
		signedHeading: "Согласие подписано",
		signedDescription:
			"Электронная подпись зарегистрирована. Отдельное согласие на распространение данных сохранено в медицинской карте.",
	},
	photo_video_consent: {
		defaultTitle: "Согласие на фото-, видео- и рентген-материалы",
		paragraphs: [
			"Стоматологические фото, видео, цифровые сканы, рентген-снимки и КЛКТ используются для диагностики, планирования, контроля качества лечения и ведения медицинской документации. Рентген, КТ и сканы являются частью медицинской карты и не удаляются без законного основания.",
			"Передача зуботехнической лаборатории, использование для консультаций коллег, обучения или маркетинга допускаются только в пределах отмеченных пациентом целей. Публикация узнаваемых изображений лица/улыбки не разрешена по умолчанию и требует отдельного согласия на распространение персональных данных по ст. 10.1 ФЗ № 152-ФЗ. Согласие можно отозвать в порядке, установленном клиникой.",
		],
		agreementText:
			"С условиями использования фото-, видео- и рентген-материалов ознакомлен(а) и подтверждаю согласие",
		submitButtonText: "Подписать согласие",
		signedHeading: "Согласие подписано",
		signedDescription:
			"Электронная подпись зарегистрирована. Согласие на фото-, видео- и рентген-материалы сохранено в медицинской карте.",
	},
	anesthesia_consent_log: {
		defaultTitle: "Согласие на местную анестезию",
		paragraphs: [
			"Согласие на местную анестезию оформляется перед введением анестетика и дополняется журналом фактического введения препарата. Перед процедурой уточняются аллергические реакции, принимаемые лекарства, хронические заболевания, беременность/лактация и приём антикоагулянтов.",
			"Пациент предупреждён о временном онемении, риске случайной травмы мягких тканей и необходимости воздержаться от приёма горячей пищи до восстановления чувствительности. При появлении нежелательной реакции симптомы и действия врача фиксируются в записи приёма.",
		],
		agreementText:
			"О методе обезболивания, возможных реакциях и ограничениях после анестезии предупреждён(а), на проведение согласен(на)",
		submitButtonText: "Подписать согласие",
		signedHeading: "Согласие подписано",
		signedDescription:
			"Электронная подпись зарегистрирована. Согласие на обезболивание сохранено в медицинской карте.",
	},
	sedation: {
		defaultTitle: "Согласие на анестезиологическое пособие и седацию",
		paragraphs: [
			"Согласие на проведение обезболивания и седации оформляется перед началом вмешательства. При седации/наркозе клиника применяет отдельный утверждённый анестезиологический пакет. Перед введением препаратов уточняются аллергические реакции, принимаемые лекарства, хронические заболевания и ограничения.",
			"Пациент предупреждён о временном онемении, риске случайной травмы мягких тканей и необходимости воздержаться от приёма горячей пищи до восстановления чувствительности. При появлении нежелательной реакции симптомы и действия врача фиксируются в записи приёма.",
		],
		agreementText:
			"О методе обезболивания, возможных реакциях и ограничениях после анестезии предупреждён(а), на проведение согласен(на)",
		submitButtonText: "Подписать согласие",
		signedHeading: "Согласие подписано",
		signedDescription:
			"Электронная подпись зарегистрирована. Согласие на обезболивание сохранено в медицинской карте.",
	},
	minor_legal_representative_consent: {
		defaultTitle: "Согласие законного представителя несовершеннолетнего",
		paragraphs: [
			"В соответствии со ст. 20 Федерального закона от 21.11.2011 № 323-ФЗ законный представитель несовершеннолетнего пациента подтверждает согласие на указанное стоматологическое вмешательство после разъяснения целей, методов, рисков, альтернатив, стоимости и ожидаемого результата.",
			"Представитель подтверждает достоверность сведений об аллергиях, лекарствах и хронических заболеваниях ребёнка, а также наличие документа, подтверждающего полномочия. Ребёнку предоставляется объяснение процедуры в форме, доступной по возрасту и состоянию.",
		],
		agreementText:
			"Как законный представитель подтверждаю свои полномочия и даю согласие на указанное медицинское вмешательство",
		submitButtonText: "Подписать согласие",
		signedHeading: "Согласие подписано",
		signedDescription:
			"Электронная подпись законного представителя зарегистрирована и сохранена в медицинской карте.",
	},
	procedure_specific_consent_packet: {
		defaultTitle: "Процедурное информированное добровольное согласие",
		paragraphs: [
			"Специализированное приложение к информированному добровольному согласию по конкретному клиническому протоколу (ст. 20 Федерального закона от 21.11.2011 № 323-ФЗ, Приказ Минздрава России от 12.11.2021 № 1051н). Мне разъяснены суть, этапы, сроки, стоимость, необходимость контрольных снимков, возможные риски и альтернативные варианты данной процедуры.",
			"Я подтверждаю, что сообщил(а) лечащему врачу все известные сведения об аллергиях, хронических заболеваниях и принимаемых препаратах, включая средства, влияющие на свёртываемость крови, и получил(а) ответы на все вопросы до начала вмешательства.",
		],
		agreementText:
			"С текстом процедурного информированного добровольного согласия ознакомлен(а), риски и альтернативы понятны, на процедуру согласен(на)",
		submitButtonText: "Подписать согласие",
		signedHeading: "Согласие подписано",
		signedDescription:
			"Электронная подпись зарегистрирована. Процедурное согласие сохранено в медицинской карте и доступно лечащему врачу клиники.",
	},
};

const UNKNOWN_CONSENT_KIND_COPY: ConsentLegalCopy = {
	defaultTitle: "Документ согласия",
	paragraphs: [
		"Для просмотра полного текста этого документа обратитесь к администратору клиники или лечащему врачу перед подписанием.",
	],
	agreementText:
		"С содержанием документа ознакомлен(а), условия и последствия мне разъяснены и понятны",
	submitButtonText: "Подписать документ",
	signedHeading: "Документ подписан",
	signedDescription:
		"Электронная подпись зарегистрирована. Документ сохранён в медицинской карте и доступен лечащему врачу клиники.",
};

function isAbortDomException(err: unknown): boolean {
	return typeof DOMException !== "undefined" && err instanceof DOMException && err.name === "AbortError";
}

function resolveConsentLegalCopy(info: ConsentShareInfo | null): ConsentLegalCopy {
	if (!info) return UNKNOWN_CONSENT_KIND_COPY;

	const kindFallback =
		info.kind === "implantology" ||
		info.kind === "orthodontics" ||
		info.kind === "pediatric" ||
		info.kind === "radiation_xray"
			? CONSENT_KIND_FALLBACK_COPY.procedure_specific_consent_packet
			: CONSENT_KIND_FALLBACK_COPY[info.kind];
	const baseCopy = kindFallback ?? UNKNOWN_CONSENT_KIND_COPY;

	const serverParagraphs = readOptionalStringArray(info.legalParagraphs);
	return {
		defaultTitle: baseCopy.defaultTitle,
		paragraphs: serverParagraphs ?? baseCopy.paragraphs,
		agreementText: readOptionalString(info.agreementText) ?? baseCopy.agreementText,
		submitButtonText: readOptionalString(info.submitButtonText) ?? baseCopy.submitButtonText,
		signedHeading: readOptionalString(info.signedHeading) ?? baseCopy.signedHeading,
		signedDescription: readOptionalString(info.signedDescription) ?? baseCopy.signedDescription,
	};
}

export const PublicConsentSignPage: React.FC<PublicConsentSignPageProps> = ({
	token: propToken,
}) => {
	const [urlToken] = useState<string>(() => {
		if (typeof window !== "undefined") {
			const s = new URLSearchParams(window.location.search);
			const h = window.location.hash;
			const hashQuery = h.includes("?") ? new URLSearchParams(h.slice(h.indexOf("?"))) : null;
			return s.get("token") || s.get("t") || hashQuery?.get("token") || hashQuery?.get("t") || "";
		}
		return "";
	});
	const token = propToken || urlToken;

	const [info, setInfo] = useState<ConsentShareInfo | null>(null);
	const [isLoading, setIsLoading] = useState<boolean>(true);
	const [error, setError] = useState<string | null>(null);
	const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
	const [isSignedSuccess, setIsSignedSuccess] = useState<boolean>(false);

	const isMountedRef = useRef<boolean>(true);
	const fetchControllerRef = useRef<AbortController | null>(null);
	const activeTokenRef = useRef<string>(token);

	useEffect(() => {
		isMountedRef.current = true;
		return () => {
			isMountedRef.current = false;
			fetchControllerRef.current?.abort();
			fetchControllerRef.current = null;
		};
	}, []);

	const fetchInfo = useCallback(async (tok: string) => {
		fetchControllerRef.current?.abort();
		fetchControllerRef.current = null;

		if (!tok) {
			if (!isMountedRef.current) return;
			setIsLoading(false);
			setError("Ссылка для подписания не содержит токена или недействительна.");
			return;
		}

		const controller = new AbortController();
		fetchControllerRef.current = controller;

		try {
			setIsLoading(true);
			setError(null);
			const res = await fetch(`/api/public/consents/share-info?token=${encodeURIComponent(tok)}`, {
				signal: controller.signal,
			});
			if (controller.signal.aborted || !isMountedRef.current || fetchControllerRef.current !== controller) {
				return;
			}
			if (!res.ok) {
				let msg = "Срок действия ссылки истёк или ссылка недействительна.";
				try {
					const errRaw: unknown = await res.json();
					if (controller.signal.aborted || !isMountedRef.current || fetchControllerRef.current !== controller) {
						return;
					}
					msg = extractErrorMessageFromPayload(
						errRaw,
						"Срок действия ссылки истёк или ссылка недействительна.",
						res.status,
					);
				} catch (parseErr) {
					if (
						isAbortDomException(parseErr) ||
						controller.signal.aborted ||
						!isMountedRef.current ||
						fetchControllerRef.current !== controller
					) {
						return;
					}
					clientLogger.warn("[PublicConsentSignPage] Non-JSON share-info error", parseErr, {
						module: "PublicConsentSignPage",
						status: res.status,
					});
				}
				clientLogger.warn("[PublicConsentSignPage] share-info returned non-OK", {
					status: res.status,
					module: "PublicConsentSignPage",
				});
				setError(msg);
				return;
			}
			const raw: unknown = await res.json();
			if (controller.signal.aborted || !isMountedRef.current || fetchControllerRef.current !== controller) {
				return;
			}
			const unwrapped = unwrapApiEnvelope(raw);
			if (!isConsentShareInfo(unwrapped) || !unwrapped.valid) {
				clientLogger.warn("[PublicConsentSignPage] Invalid share-info payload shape", {
					module: "PublicConsentSignPage",
				});
				setError("Не удалось загрузить данные согласия. Повторите попытку или запросите новую ссылку.");
				return;
			}
			setInfo(unwrapped);
		} catch (err) {
			if (
				isAbortDomException(err) ||
				controller.signal.aborted ||
				!isMountedRef.current ||
				fetchControllerRef.current !== controller
			) {
				return;
			}
			clientLogger.warn("[PublicConsentSignPage] Ошибка проверки ссылки", err, {
				module: "PublicConsentSignPage",
			});
			setError("Не удалось связаться с сервером клиники. Пожалуйста, проверьте интернет-соединение.");
		} finally {
			if (isMountedRef.current && fetchControllerRef.current === controller) {
				setIsLoading(false);
			}
		}
	}, []);

	useEffect(() => {
		const isTokenChanged = activeTokenRef.current !== token;
		if (isTokenChanged) {
			activeTokenRef.current = token;
			setInfo(null);
			setIsSignedSuccess(false);
			setIsSubmitting(false);
			setError(null);
		}
		void fetchInfo(token);
		return () => {
			fetchControllerRef.current?.abort();
			fetchControllerRef.current = null;
		};
	}, [token, fetchInfo]);

	const handleSign = useCallback(
		async ({ signaturePng, signerName }: { signaturePng: string; signerName: string }) => {
			const requestToken = token;
			if (!requestToken) return;
			setIsSubmitting(true);
			setError(null);

			try {
				// DEF-DOM-Q-01 / 63-ФЗ: Вычисляем канонический SHA-256 хеш целостности снапшота документа
				const legalCopy = resolveConsentLegalCopy(info);
				const effectivePatientName = (info?.patientName ?? "").trim();
				const effectiveSignerName = (signerName || info?.patientName || "").trim();
				const snapshotPayload = JSON.stringify({
					title: info?.title || legalCopy.defaultTitle,
					clinic: (info?.clinicName ?? "").trim(),
					patient: effectivePatientName,
					patientId: info?.patientId || "",
					statutoryText: legalCopy.paragraphs.join(" "),
					signer: effectiveSignerName,
					token: requestToken,
				});
				const integrityHash = sha256Hex(snapshotPayload);

				// Оборачиваем PNG подписи в валидный SVG-контейнер согласно 63-ФЗ
				const signatureSvg = signaturePng.startsWith("<svg")
					? signaturePng
					: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 155" width="360" height="155"><image href="${signaturePng}" width="360" height="155"/></svg>`;

				const res = await fetch("/api/public/consents/sign", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
					},
					body: JSON.stringify({
						token: requestToken,
						signatureSvg,
						integrityHash,
						signatureType: "tablet_stylus",
						notes: effectiveSignerName
							? `Дистанционная цифровая подпись (${effectiveSignerName})`
							: "Дистанционная цифровая подпись",
					}),
				});

				if (!res.ok) {
					let msg = "Не удалось сохранить подпись. Попробуйте повторить.";
					try {
						const errRaw: unknown = await res.json();
						const unwrappedErr = unwrapApiEnvelope(errRaw);
						const payloadForMsg =
							isPlainRecord(unwrappedErr) && (typeof unwrappedErr.message === "string" || typeof unwrappedErr.error === "string")
								? unwrappedErr
								: errRaw;
						msg = extractErrorMessageFromPayload(
							payloadForMsg,
							"Не удалось сохранить подпись. Попробуйте повторить.",
							res.status,
						);
					} catch (parseErr) {
						clientLogger.warn("[PublicConsentSignPage] Non-JSON sign error", parseErr, {
							module: "PublicConsentSignPage",
							status: res.status,
						});
					}
					clientLogger.warn("[PublicConsentSignPage] consent sign returned non-OK", {
						status: res.status,
						module: "PublicConsentSignPage",
					});
					if (!isMountedRef.current || activeTokenRef.current !== requestToken) return;
					setError(msg);
					return;
				}

				if (!isMountedRef.current || activeTokenRef.current !== requestToken) return;
				setIsSignedSuccess(true);
			} catch (err) {
				clientLogger.warn("[PublicConsentSignPage] Ошибка отправки подписи", err, {
					module: "PublicConsentSignPage",
				});
				if (!isMountedRef.current || activeTokenRef.current !== requestToken) return;
				setError("Ошибка сети при отправке подписи. Пожалуйста, повторите.");
			} finally {
				if (isMountedRef.current && activeTokenRef.current === requestToken) {
					setIsSubmitting(false);
				}
			}
		},
		[token, info],
	);

	if (isLoading) {
		return (
			<div className="min-h-screen bg-[var(--paper-soft)] flex items-center justify-center p-4">
				<div className="flex flex-col items-center gap-3">
					<div className="w-8 h-8 border-3 border-[var(--primary)] border-t-transparent rounded-full animate-spin" />
					<p className="text-sm text-[var(--ink-muted)]">Загружаем бланк согласия</p>
				</div>
			</div>
		);
	}

	const legalCopy = resolveConsentLegalCopy(info);

	if (isSignedSuccess) {
		return (
			<div className="min-h-screen bg-[var(--paper-soft)] flex items-center justify-center p-4">
				<div className="max-w-md w-full bg-[var(--paper)] rounded-2xl shadow-lg border border-[var(--line)] p-6 text-center space-y-4">
					<div className="w-16 h-16 bg-[var(--success-soft)] text-[var(--ok-fg)] rounded-full flex items-center justify-center mx-auto">
						<CheckCircle2 className="w-9 h-9" />
					</div>
					<h1 className="text-xl font-semibold text-[var(--ink)]">
						{legalCopy.signedHeading}
					</h1>
					<p className="text-sm text-[var(--ink-muted)] leading-relaxed">
						{legalCopy.signedDescription}
					</p>
					{info?.clinicName?.trim() ? (
						<div className="pt-2 text-xs text-[var(--ink-muted)]">
							{info.clinicName.trim()}
						</div>
					) : null}
				</div>
			</div>
		);
	}

	if (error && !info) {
		return (
			<div className="min-h-screen bg-[var(--paper-soft)] flex items-center justify-center p-4">
				<div className="max-w-md w-full bg-[var(--paper)] rounded-2xl shadow-lg border border-[var(--line)] p-6 text-center space-y-4">
					<div className="w-14 h-14 bg-[var(--danger-soft)] text-[var(--danger)] rounded-full flex items-center justify-center mx-auto">
						<AlertCircle className="w-8 h-8" />
					</div>
					<h1 className="text-lg font-semibold text-[var(--ink)]">
						Ссылка недействительна
					</h1>
					<p className="text-sm text-[var(--ink-muted)] leading-relaxed">
						{error}
					</p>
					<p className="text-xs text-[var(--ink-muted)]">
						Обратитесь к администратору клиники или лечащему врачу для получения актуальной ссылки.
					</p>
					{token && (
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={() => void fetchInfo(token)}
							className="max-md:min-h-[44px]"
						>
							Повторить
						</DenteButton>
					)}
				</div>
			</div>
		);
	}

	return (
		<div className="min-h-screen bg-[var(--paper-soft)] text-[var(--ink)] py-6 px-4 sm:px-6">
			<div className="max-w-lg mx-auto bg-[var(--paper)] rounded-2xl shadow-sm border border-[var(--line)] overflow-hidden">
				{/* Шапка клиники */}
				<div className="p-5 border-b border-[var(--line)] bg-[var(--paper)]">
					{info?.clinicName?.trim() ? (
						<div className="flex items-center gap-2 text-[var(--primary-text)] text-xs font-medium mb-1">
							<ShieldCheck className="w-4 h-4 shrink-0" />
							<span>{info.clinicName.trim()}</span>
						</div>
					) : null}
					<h1 className="text-lg font-semibold tracking-tight text-[var(--ink)]">
						{info?.title || legalCopy.defaultTitle}
					</h1>
					{info?.patientName?.trim() ? (
						<p className="text-xs text-[var(--ink-muted)] mt-1">
							Пациент: <span className="font-medium text-[var(--ink)]">{info.patientName.trim()}</span>
						</p>
					) : null}
				</div>

				{/* Текст согласия */}
				<div className="p-5 space-y-4 text-xs sm:text-sm text-[var(--ink)] leading-relaxed max-h-[35vh] overflow-y-auto border-b border-[var(--line)] bg-[var(--paper-soft)]">
					{legalCopy.paragraphs.map((paragraph, idx) => (
						<p key={idx}>{paragraph}</p>
					))}
				</div>

				{/* Ошибки */}
				{error && (
					<div className="mx-5 mt-4 p-3 rounded-xl bg-[var(--danger-soft)] border border-[var(--bad-line)] text-xs text-[var(--danger)] flex items-center gap-2">
						<AlertCircle className="w-4 h-4 shrink-0" />
						<span>{error}</span>
					</div>
				)}

				{/* Поле электронной подписи */}
				<div className="p-5">
					<div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)] mb-3">
						<FileSignature className="w-4 h-4 text-[var(--primary-text)]" />
						<span>Подпись пациента (пальцем или стилусом)</span>
					</div>
					<PublicBudgetSignaturePad
						key={token}
						defaultSignerName={info?.patientName || ""}
						isSubmitting={isSubmitting}
						error={error}
						onSign={handleSign}
						agreementText={legalCopy.agreementText}
						submitButtonText={legalCopy.submitButtonText}
					/>
				</div>
			</div>
		</div>
	);
};

export default PublicConsentSignPage;
