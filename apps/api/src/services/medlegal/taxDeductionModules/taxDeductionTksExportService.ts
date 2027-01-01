import {
	cleanDigits,
	resolveValidIanaTimeZone,
	todayDateKeyInTimeZone,
	type ExportTksZipBody,
	type FnsKinshipCode,
	type TaxSubmissionChannel,
} from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { executeSignDetachedGost } from "../../../crypto/cryptoProCliEngine.js";
import { recordAuditEventInDb } from "../../../db/auditQuery.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import {
	clinicEncryptedSecrets,
	patients,
	taxDeductionSubmissions,
} from "../../../db/schema.js";
import { getClinicSettingsFromDb } from "../../../db/settingsQuery.js";
import {
	combineAbortSignals,
	outboundCircuitBreakerRegistry,
} from "../../../lib/outboundCircuitBreaker.js";
import { isPlainRecord, readResponseTextBounded } from "../../../lib/safeHttpJson.js";
import { resolveEffectiveTaxOfficeCode } from "../../../routes/documents/sharedDocUtils/taxCertificateEngine.js";
import { enqueueMessage } from "../../communications/dispatcher.js";
import {
	assertSafeOutboundWebhookUrl,
	type DnsLookupFn,
	WebhookSsrfError,
} from "../../openPlatform/ssrfGuard.js";
import { resolveOperationalVaultSecret } from "../../settings/clinicSecretVaultService.js";

const MAX_TKS_RESPONSE_BYTES = 1024 * 1024;
import { MedLegalDomainError } from "../signingEngine/types.js";
import { readExplicitIdentityDocTypeCode } from "./taxDeductionPayer.pure.js";
import type { TaxTksExportResult } from "./taxDeductionTypes.js";
import {
	buildFnsPayloadForSubmission,
	buildTksZipManifestBuffer,
	buildValidatedTaxXml,
	packZipBuffers,
} from "./taxDeductionXmlBuilder.pure.js";

function resolveTksChannel(
	raw: string | undefined | null,
): TaxSubmissionChannel {
	if (
		raw === "tks_kontur" ||
		raw === "tks_saby" ||
		raw === "tks_astral" ||
		raw === "lk_ul_manual"
	) {
		return raw;
	}
	return "paper_and_xml_zip";
}

/**
 * TX-split exporter:
 * 1) Short READ ONLY transaction loads submission, patient, settings & TKS credentials.
 * 2) Off-TX: XML validation/encoding, GOST signing, outbound TKS HTTPS call, ZIP packing.
 * 3) Short WRITE transaction persists exported status, audit event, and patient notification.
 */
export async function exportTaxSubmissionTksZipOffTx(
	organizationId: string,
	submissionId: string,
	actorUserId: string | null,
	body: ExportTksZipBody,
	deps?: {
		readonly resolveDns?: DnsLookupFn | undefined;
		readonly fetchFn?: typeof fetch | undefined;
	},
): Promise<TaxTksExportResult> {
	const readSnap = await withTenantReadCtx(organizationId, async (tx) => {
		const [sub] = await tx
			.select()
			.from(taxDeductionSubmissions)
			.where(
				and(
					eq(taxDeductionSubmissions.organizationId, organizationId),
					eq(taxDeductionSubmissions.id, submissionId),
				),
			)
			.limit(1);
		if (!sub) {
			throw new MedLegalDomainError(
				404,
				"TaxSubmissionNotFound",
				"Налоговый пакет КНД 1151156 не найден.",
			);
		}

		const [patient] = await tx
			.select()
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, organizationId),
					eq(patients.id, sub.patientId),
				),
			)
			.limit(1);
		if (!patient) {
			throw new MedLegalDomainError(404, "PatientNotFound", "Пациент не найден.");
		}

		const settings = await getClinicSettingsFromDb(organizationId, tx);
		const dbOrEnvTaxOfficeCode = await resolveEffectiveTaxOfficeCode(organizationId, tx);
		const tksChannel = resolveTksChannel(
			body.submissionChannel ?? sub.submissionChannel,
		);
		const tksSecretKey =
			tksChannel === "tks_kontur" ||
			tksChannel === "tks_saby" ||
			tksChannel === "tks_astral"
				? `${tksChannel}_api_token`
				: null;
		const tksSecret = tksSecretKey
			? await resolveOperationalVaultSecret(organizationId, tksSecretKey, { tx })
			: null;
		const [tksEndpointRow] = tksSecretKey
			? await tx
					.select({
						allowedEgressHosts: clinicEncryptedSecrets.allowedEgressHosts,
					})
					.from(clinicEncryptedSecrets)
					.where(
						and(
							eq(clinicEncryptedSecrets.organizationId, organizationId),
							eq(clinicEncryptedSecrets.secretKey, tksSecretKey),
						),
					)
					.limit(1)
			: [];

		return { sub, patient, settings, dbOrEnvTaxOfficeCode, tksChannel, tksSecret, tksEndpointRow };
	});

	const { sub, patient, settings, dbOrEnvTaxOfficeCode, tksChannel, tksSecret } = readSnap;
	const basis = isPlainRecord(sub.calculationBasisJson)
		? sub.calculationBasisJson
		: {};
	const adminProfile = isPlainRecord(patient.administrativeProfile)
		? patient.administrativeProfile
		: null;
	const taxOfficeCode =
		typeof basis.taxOfficeCode === "string" &&
		cleanDigits(basis.taxOfficeCode).length === 4
			? cleanDigits(basis.taxOfficeCode)
			: dbOrEnvTaxOfficeCode ?? "";
	if (taxOfficeCode.length !== 4) {
		throw new MedLegalDomainError(
			409,
			"TaxOfficeCodeMissing",
			"Укажите 4-значный код ИФНС (настройка clinic.legal.tax_office_code или переменная окружения DENTE_FNS_TAX_OFFICE_CODE) перед выгрузкой пакета ФНС.",
		);
	}

	const certificateKind: "1" | "2" | "3" =
		sub.correctionNumber >= 999
			? "3"
			: sub.correctionNumber > 0
				? "2"
				: "1";
	const kinship: FnsKinshipCode =
		sub.patientKinshipCode === "2" ||
		sub.patientKinshipCode === "3" ||
		sub.patientKinshipCode === "4" ||
		sub.patientKinshipCode === "5"
			? sub.patientKinshipCode
			: "1";
	const payerBirthDate =
		typeof basis.payerBirthDate === "string" && basis.payerBirthDate
			? basis.payerBirthDate
			: patient.birthDate ?? "";
	if (!payerBirthDate.trim()) {
		throw new MedLegalDomainError(
			409,
			"TaxPayerBirthDateMissing",
			"Укажите дату рождения налогоплательщика перед выгрузкой XML/ZIP пакета ФНС.",
		);
	}
	const payerIdentityDocument =
		typeof basis.payerIdentityDocument === "string"
			? basis.payerIdentityDocument
			: adminProfile && typeof adminProfile.identityDocument === "string"
				? adminProfile.identityDocument
				: null;
	const payerIdentityDocumentType =
		typeof basis.payerIdentityDocumentType === "string" &&
		basis.payerIdentityDocumentType.trim()
			? basis.payerIdentityDocumentType.trim()
			: typeof basis.payerIdentityDocument !== "string"
				? readExplicitIdentityDocTypeCode(adminProfile, [
						"identityDocumentType",
						"identityDocTypeCode",
						"docTypeCode",
					])
				: undefined;
	const patientIdentityDocumentType =
		typeof basis.patientIdentityDocumentType === "string" &&
		basis.patientIdentityDocumentType.trim()
			? basis.patientIdentityDocumentType.trim()
			: readExplicitIdentityDocTypeCode(adminProfile, [
					"identityDocumentType",
					"identityDocTypeCode",
					"docTypeCode",
				]);

	const xmlEncoding: "windows-1251" | "UTF-8" =
		sub.xmlEncoding === "UTF-8" ? "UTF-8" : "windows-1251";
	const issuedDateIso = todayDateKeyInTimeZone(
		resolveValidIanaTimeZone(settings.profile.timezone),
		new Date(),
	);
	const payload = buildFnsPayloadForSubmission({
		certificateNumber: sub.certificateNumber,
		issuedDateIso,
		taxYear: sub.taxYear,
		taxInspectionCode: taxOfficeCode,
		certificateKind,
		correctionNumber: sub.correctionNumber,
		clinicProfile: settings.profile,
		payerFullName: sub.payerFullName,
		payerInn: sub.payerInn,
		payerBirthDate,
		payerIdentityDocument,
		payerIdentityDocumentType,
		patientKinshipCode: kinship,
		patientFullName: patient.fullName,
		patientBirthDate: patient.birthDate ?? payerBirthDate,
		patientInn:
			adminProfile && typeof adminProfile.taxpayerInn === "string"
				? adminProfile.taxpayerInn
				: null,
		patientIdentityDocument:
			adminProfile && typeof adminProfile.identityDocument === "string"
				? adminProfile.identityDocument
				: null,
		patientIdentityDocumentType,
		code1Kopecks: Number(sub.code1Kopecks),
		code2Kopecks: Number(sub.code2Kopecks),
	});

	const builtXml = buildValidatedTaxXml({ payload, xmlEncoding });

	let signatureBase64 =
		body.moSignaturePkcs7?.trim() || sub.moSignaturePkcs7?.trim() || null;
	if (!signatureBase64 && body.certThumbprint) {
		const signResult = await executeSignDetachedGost(
			builtXml.xmlBytes,
			body.certThumbprint,
		);
		if (!signResult.success) {
			throw new MedLegalDomainError(
				502,
				"CryptoProCliSignFailed",
				`КриптоПро CSP отклонил подписание: ${signResult.message}`,
			);
		}
		signatureBase64 = signResult.signatureBase64;
	}

	let tksReceiptId: string | null = sub.fnsReceiptId ?? null;
	if (
		tksChannel === "tks_kontur" ||
		tksChannel === "tks_saby" ||
		tksChannel === "tks_astral"
	) {
		if (!tksSecret) {
			throw new MedLegalDomainError(
				409,
				"TksChannelNotConfigured",
				`Оператор ЭДО/ТКС (${tksChannel}) не настроен в сейфе ключей клиники. Выберите выгрузку ZIP или сохраните токен ${tksChannel}_api_token.`,
			);
		}
		if (!signatureBase64) {
			throw new MedLegalDomainError(
				409,
				"TksSignatureRequired",
				"Для автоматической отправки через ТКС/ЭДО требуется откреплённая УКЭП МО (.sig).",
			);
		}
		const endpointHost = tksSecret.allowedEgressHosts[0];
		if (!endpointHost) {
			throw new MedLegalDomainError(
				409,
				"TksEndpointNotConfigured",
				`В сейфе секретов для ${tksChannel} не указан разрешённый хост шлюза ТКС.`,
			);
		}
		const rawUploadUrl = `https://${endpointHost}/v1/fns/knd1151156/submit`;
		let safeUploadUrl: string;
		try {
			const checked = await assertSafeOutboundWebhookUrl(rawUploadUrl, {
				requireHttps: true,
				resolveDns: deps?.resolveDns,
			});
			safeUploadUrl = checked.url.href;
		} catch (err) {
			if (err instanceof WebhookSsrfError) {
				throw new MedLegalDomainError(403, "TksSsrfBlocked", err.message);
			}
			throw err;
		}
		const resp = await outboundCircuitBreakerRegistry.execute<Response>(
			`tks_${tksChannel}`,
			async (breakerSignal) => {
				const { signal: combinedSignal, cleanup: cleanupAbort } = combineAbortSignals(
					12_000,
					breakerSignal,
				);
				try {
					const fetchImpl = deps?.fetchFn ?? globalThis.fetch;
					return await fetchImpl(safeUploadUrl, {
						method: "POST",
						headers: {
							"Content-Type": "application/json",
							Authorization: `Bearer ${tksSecret.plaintext}`,
						},
						body: JSON.stringify({
							fileName: `${builtXml.fileName}.xml`,
							xmlBase64: builtXml.xmlBytes.toString("base64"),
							signaturePkcs7Base64: signatureBase64,
							sha256: builtXml.xmlSha256,
						}),
						redirect: "error",
						signal: combinedSignal,
					});
				} finally {
					cleanupAbort();
				}
			},
			{ requestTimeoutMs: 12_000 },
		);
		if (!resp.ok) {
			const errText = await readResponseTextBounded(resp, MAX_TKS_RESPONSE_BYTES);
			throw new MedLegalDomainError(
				502,
				"TksGatewayRejected",
				`Шлюз ТКС ${tksChannel} вернул HTTP ${resp.status}: ${errText.slice(0, 300)}`,
			);
		}
		const respText = await readResponseTextBounded(resp, MAX_TKS_RESPONSE_BYTES);
		const jsonRaw: unknown = respText.trim() ? JSON.parse(respText) : null;
		if (isPlainRecord(jsonRaw) && typeof jsonRaw.receiptId === "string") {
			tksReceiptId = jsonRaw.receiptId;
		} else {
			tksReceiptId = `TKS-${builtXml.xmlSha256.slice(0, 12)}`;
		}
	}

	const entries: Array<{ name: string; content: Buffer }> = [
		{ name: `${builtXml.fileName}.xml`, content: builtXml.xmlBytes },
		{
			name: "manifest.json",
			content: buildTksZipManifestBuffer({
				xmlEncoding,
				taxYear: sub.taxYear,
				correctionNumber: sub.correctionNumber,
				xmlFileName: builtXml.fileName,
				xmlSha256: builtXml.xmlSha256,
				signatureAttached: Boolean(signatureBase64),
				tksChannel,
				tksReceiptId,
			}),
		},
	];
	if (signatureBase64) {
		entries.push({
			name: `${builtXml.fileName}.xml.sig`,
			content: Buffer.from(signatureBase64, "base64"),
		});
	}

	const zipBuffer = await packZipBuffers(entries);

	const updatedSubmission = await withTenantWriteCtx(organizationId, async (tx) => {
		const [updated] = await tx
			.update(taxDeductionSubmissions)
			.set({
				submissionChannel: tksChannel,
				submissionStatus: signatureBase64 ? "exported_or_sent" : "validated",
				moSignaturePkcs7: signatureBase64,
				xmlFileName: builtXml.fileName,
				xmlSha256: builtXml.xmlSha256,
				fnsReceiptId: tksReceiptId,
				submittedAt: new Date(),
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(taxDeductionSubmissions.organizationId, organizationId),
					eq(taxDeductionSubmissions.id, sub.id),
				),
			)
			.returning();

		if (!updated) {
			throw new MedLegalDomainError(
				404,
				"TaxSubmissionNotFound",
				"Справка не найдена.",
			);
		}

		await recordAuditEventInDb(
			organizationId,
			{
				entityType: "tax_deduction_submission",
				entityId: updated.id,
				action: "TAX_PACKAGE_EXPORTED",
				reason: `Канал=${tksChannel}, файл=${builtXml.fileName}.xml, УКЭП=${signatureBase64 ? "да" : "нет"}`,
				actorUserId,
			},
			tx,
		);

		if (body.notifyPatient && (patient.phone || patient.email)) {
			const channel = patient.phone ? "sms" : "email";
			const recipient = patient.phone ?? patient.email ?? "";
			if (recipient) {
				await enqueueMessage(
					{
						organizationId,
						patientId: patient.id,
						channel,
						intent: "document_ready",
						scope: "service",
						recipientAddress: recipient,
						subject: `Справка ФНС КНД 1151156 за ${sub.taxYear} год`,
						body: `Ваша справка об оплате медицинских услуг за ${sub.taxYear} год (№ ${sub.certificateNumber}) готова и оформлена в клинике.`,
						dedupeKey: `tax-sub-ready-${updated.id}-corr-${updated.correctionNumber}`,
					},
					tx,
				);
			}
		}

		return updated;
	});

	return {
		submission: updatedSubmission,
		zipBuffer,
		xmlFileName: builtXml.fileName,
		xmlSha256: builtXml.xmlSha256,
		tksChannel,
		tksReceiptId,
		signatureAttached: Boolean(signatureBase64),
	};
}
