import { createHash, randomUUID } from "node:crypto";
import type {
	CreatePdnDestructionActBody,
	CreatePdnIncidentBody,
	GeneratePdnLnaBundleBody,
	PdnLegalForm,
	UpdatePdnIncidentBody,
} from "@dental/shared";
import { and, count, desc, eq, isNull } from "drizzle-orm";
import { verifyAuditHashChain } from "../../db/auditHashChain.js";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import type { TenantDb } from "../../db/rls.js";
import {
	organizations,
	patientConsents,
	patients,
	pdnComplianceProfiles,
	pdnDestructionActs,
	pdnSecurityIncidents,
	users,
	visits,
	type PdnComplianceProfileRow,
	type PdnDestructionActRow,
	type PdnSecurityIncidentRow,
} from "../../db/schema.js";
import { getClinicSettingsFromDb } from "../../db/settingsQuery.js";
import {
	cleanDigits,
	resolveValidIanaTimeZone,
	todayDateKeyInTimeZone,
} from "@dental/shared";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { MedLegalDomainError } from "./signingEngine/types.js";

const EMK_RETENTION_PROTECTED_TERMS = [
	"emk",
	"эмк",
	"medical_record",
	"visits",
	"clinical",
	"медкарт",
	"043",
	"история болезни",
	"осмотр",
	"рентген",
	"клкт",
	"оптг",
	"зубная формула",
	"зубную формулу",
	"идс",
	"анамнез",
	"выписк",
	"сним",
];

function addYearsUtc(base: Date, years: number): Date {
	const result = new Date(base.getTime());
	result.setUTCFullYear(result.getUTCFullYear() + years);
	return result;
}

export interface GeneratedLnaDocumentSummary {
	code: string;
	title: string;
	statutoryBasis: string;
	applicableFor: PdnLegalForm;
	contentMarkdown: string;
}

function resolveEffectiveLegalForm(
	explicitForm: PdnLegalForm | undefined,
	storedForm: string | undefined,
	clinicInnDigits: string,
	staffCount: number,
): PdnLegalForm {
	if (explicitForm) return explicitForm;
	if (
		storedForm === "ip_solo" ||
		storedForm === "ip_with_staff" ||
		storedForm === "ooo"
	) {
		return storedForm;
	}
	if (clinicInnDigits.length === 12) {
		return staffCount <= 1 ? "ip_solo" : "ip_with_staff";
	}
	return "ooo";
}

function build152FzLnaDocuments(params: {
	legalForm: PdnLegalForm;
	clinicName: string;
	inn: string;
	ogrn: string;
	dpoName: string | null;
	rknRegistryNumber: string | null;
	patientsCount: number;
	aiPrivacyMode: string;
}): GeneratedLnaDocumentSummary[] {
	const dpoLabel = params.dpoName?.trim() || null;
	const operatorLine =
		params.legalForm === "ip_solo"
			? `Индивидуальный предприниматель ${params.clinicName} (ИНН ${params.inn || "не указан"}, ОГРНИП ${params.ogrn || "не указан"}), осуществляющий обработку ПДн единолично без привлечения наёмного персонала.`
			: `${params.clinicName} (ИНН ${params.inn || "не указан"}, ОГРН ${params.ogrn || "не указан"}), ответственный за организацию обработки ПДн: ${dpoLabel ?? "не указан"}.`;

	const rknLine = params.rknRegistryNumber
		? `Регистрационный номер в реестре операторов РКН: ${params.rknRegistryNumber}.`
		: "Уведомление РКН по форме № 180: требуется проверка/подача.";

	const aiLine =
		params.aiPrivacyMode === "full_strict" || params.aiPrivacyMode === "strict_152fz"
			? "Активирован строгий контур 152-ФЗ: персональные данные маскируются перед обращением к внешним сервисам анализа текста."
			: `Режим обработки ИИ-контура: ${params.aiPrivacyMode} (хранение всех баз ПДн граждан РФ локально в PostgreSQL на территории РФ по ч. 5 ст. 18 152-ФЗ).`;

	const baseDocs: Array<{
		code: string;
		title: string;
		statutoryBasis: string;
		body: string;
	}> = [
		{
			code: "LNA-01",
			title: "Политика оператора в отношении обработки персональных данных",
			statutoryBasis: "ст. 18.1 ч. 2 152-ФЗ",
			body: `${operatorLine}\n${rknLine}\nСубъектов в активной базе клиники: ${params.patientsCount}.\n${aiLine}`,
		},
		{
			code: "LNA-02",
			title: "Положение об обработке и защите специальных категорий ПДн (данные о состоянии здоровья)",
			statutoryBasis: "ст. 10 152-ФЗ, ст. 13 323-ФЗ",
			body: "Стоматологическая медкарта, снимки КЛКТ/РВГ и диагнозы МКБ-10 относятся к специальной категории ПДн и врачебной тайне. Доступ разграничен по RLS на уровне БД и ролевой матрице.",
		},
		{
			code: "LNA-03",
			title: "Приказ о назначении ответственного за организацию обработки ПДн",
			statutoryBasis: "ст. 22.1 152-ФЗ",
			body:
				params.legalForm === "ip_solo"
					? dpoLabel
						? `Обязанности ответственного за организацию обработки ПДн возложены лично на ИП (${dpoLabel}) без создания фиктивной комиссии.`
						: "Обязанности ответственного за организацию обработки ПДн возложены лично на ИП (ФИО не указано — заполните перед подписанием) без создания фиктивной комиссии."
					: dpoLabel
						? `Ответственным за организацию обработки ПДн назначен: ${dpoLabel}. Утверждены должностная инструкция и журнал контроля доступа.`
						: "Ответственный за организацию обработки ПДн: не указан (заполните ФИО перед подписанием). Должностная инструкция и журнал контроля доступа подлежат утверждению приказом.",
		},
		{
			code: "LNA-04",
			title: "Перечень обрабатываемых ПДн, целей, правовых оснований и сроков хранения",
			statutoryBasis: "ст. 5, 18.1 152-ФЗ; Приказ МЗ РФ (срок ЭМК 25 лет)",
			body: "Медицинская документация (ЭМК приёма, ИДС, протоколы снимков) хранится 25 лет; договоры/чеки/налоговые справки КНД 1151156 — 5 лет; акты уничтожения ПДн по Приказу РКН № 179 — не менее 3 лет.",
		},
		{
			code: "LNA-05",
			title: "Инструкция по локализации баз ПДн граждан РФ",
			statutoryBasis: "ч. 5 ст. 18 152-ФЗ",
			body: `${aiLine}\nПервичная запись, обновление и хранение ПДн пациентов выполняются исключительно на сервере БД на территории РФ.`,
		},
		{
			code: "LNA-06",
			title: "Регламент реагирования на инциденты информационной безопасности и уведомления РКН",
			statutoryBasis: "420-ФЗ, ч. 3.1 ст. 21 152-ФЗ (+24ч / +72ч)",
			body: "При выявлении утечки/компрометации ПДн первичное уведомление РКН направляется в течение 24 часов, итоговый отчёт расследования и оценка вреда — в течение 72 часов с сохранением криптографического среза журнала аудита.",
		},
		{
			code: "LNA-07",
			title: "Оценка вреда, который может быть причинён субъектам ПДн",
			statutoryBasis: "Приказ РКН № 178",
			body: `Установлена высокая степень потенциального вреда (специальная категория — сведения о здоровье). Применяются меры уровня защищённости УЗ-2 / УЗ-3 для ${params.legalForm === "ip_solo" ? "соло-кабинета ИП" : "клиники"}.`,
		},
		{
			code: "LNA-08",
			title: "Порядок подтверждения уничтожения персональных данных (Акт по форме РКН № 179)",
			statutoryBasis: "Приказ РКН № 179",
			body: "Уничтожение неклинических ПДн и отзыв маркетинговых согласий оформляются Актом уничтожения + выгрузкой из хэш-цепочки журнала аудита с защитой от удаления на 3 года и безусловным запретом удаления ЭМК младше 25 лет.",
		},
		{
			code: "LNA-09",
			title: "Типовые формы согласий субъекта ПДн (основное, маркетинг, публикация отзывов/фото, отказ от ЕГИСЗ)",
			statutoryBasis: "ст. 9, 10.1, 15 152-ФЗ",
			body: "Раздельные гранулярные согласия: лечение/передача в ЕГИСЗ (с правом отказа), рекламная рассылка (строго отдельное согласие), обезличенный фотопротокол.",
		},
		{
			code: "LNA-10",
			title: "Модель угроз и перечень технических мер защиты ИСПДн",
			statutoryBasis: "Постановление Правительства РФ № 1119, Приказ ФСТЭК № 21",
			body: "Применяются: RLS-изоляция арендаторов, шифрование секретов KeyRing, ГОСТ УКЭП, журнал аудита с SHA-256 хэш-цепью, контроль прав доступа RBAC.",
		},
		{
			code: "LNA-11",
			title: "Регламент резервного копирования и аварийного восстановления (DR)",
			statutoryBasis: "ст. 19 152-ФЗ, Постановление № 1119",
			body: "Регулярное шифрованное резервное копирование БД с проверкой AuthTag и целостности восстановления.",
		},
		{
			code: "LNA-12",
			title: "Журнал учёта обращений субъектов ПДн (ст. 14, 20, 21 152-ФЗ)",
			statutoryBasis: "ч. 4 ст. 21 152-ФЗ",
			body: "Срок ответа пациенту на запрос сведений об обработке ПДн или требование прекращения рассылки — не более 10 рабочих дней.",
		},
	];

	if (params.legalForm !== "ip_solo") {
		baseDocs.push(
			{
				code: "LNA-13",
				title: "Список лиц, допущенных к обработке ПДн, и обязательство о неразглашении врачебной тайны",
				statutoryBasis: "Постановление ПРФ № 687, ст. 13 323-ФЗ",
				body: "Утверждён для наёмного медицинского и административного персонала клиники. Каждый сотрудник подписывает обязательство о соблюдении конфиденциальности при приёме на работу.",
			},
			{
				code: "LNA-14",
				title: "Приказ о создании комиссии по уничтожению ПДн и проведению внутренних проверок ИБ",
				statutoryBasis: "Приказ РКН № 179, ч. 1 ст. 18.1 152-ФЗ",
				body: dpoLabel
					? `Комиссия в составе не менее 2 сотрудников под председательством ${dpoLabel} подписывает акты уничтожения ПДн и ежегодного внутреннего аудита 152-ФЗ.`
					: "Комиссия в составе не менее 2 сотрудников (председатель: не указан — заполните ФИО перед подписанием) подписывает акты уничтожения ПДн и ежегодного внутреннего аудита 152-ФЗ.",
			},
		);
	}

	return baseDocs.map((d) => ({
		code: d.code,
		title: d.title,
		statutoryBasis: d.statutoryBasis,
		applicableFor: params.legalForm,
		contentMarkdown: d.body,
	}));
}

export async function getPdnComplianceOverviewInTx(
	tx: TenantDb,
	organizationId: string,
): Promise<{
	profile: PdnComplianceProfileRow | null;
	inferredLegalForm: PdnLegalForm;
	patientsCount: number;
	aiPrivacyMode: string;
	incidents: PdnSecurityIncidentRow[];
	destructionActs: PdnDestructionActRow[];
}> {
	const [profile] = await tx
		.select()
		.from(pdnComplianceProfiles)
		.where(eq(pdnComplianceProfiles.organizationId, organizationId))
		.limit(1);

	const settings = await getClinicSettingsFromDb(organizationId, tx);
	const [orgRow] = await tx
		.select({ workspaceFeatureFlags: organizations.workspaceFeatureFlags })
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);
	const flags = isPlainRecord(orgRow?.workspaceFeatureFlags)
		? orgRow.workspaceFeatureFlags
		: null;
	const aiPrivacyMode =
		flags && typeof flags.aiPrivacyMode === "string"
			? flags.aiPrivacyMode
			: "strict_152fz";

	const [patientCountRow] = await tx
		.select({ value: count() })
		.from(patients)
		.where(eq(patients.organizationId, organizationId));

	const [staffCountRow] = await tx
		.select({ value: count() })
		.from(users)
		.where(and(eq(users.organizationId, organizationId), eq(users.isActive, true)));

	const inferredLegalForm = resolveEffectiveLegalForm(
		undefined,
		profile?.entityLegalForm,
		cleanDigits(settings.profile.inn),
		Number(staffCountRow?.value ?? 1),
	);

	const incidents = await tx
		.select()
		.from(pdnSecurityIncidents)
		.where(eq(pdnSecurityIncidents.organizationId, organizationId))
		.orderBy(desc(pdnSecurityIncidents.createdAt), desc(pdnSecurityIncidents.id))
		.limit(30);
	const destructionActs = await tx
		.select()
		.from(pdnDestructionActs)
		.where(eq(pdnDestructionActs.organizationId, organizationId))
		.orderBy(desc(pdnDestructionActs.createdAt), desc(pdnDestructionActs.id))
		.limit(30);

	return {
		profile: profile ?? null,
		inferredLegalForm,
		patientsCount: Number(patientCountRow?.value ?? 0),
		aiPrivacyMode,
		incidents,
		destructionActs,
	};
}

export async function generatePdnLnaBundleInTx(
	tx: TenantDb,
	organizationId: string,
	actorUserId: string | null,
	body: GeneratePdnLnaBundleBody,
): Promise<{
	profile: PdnComplianceProfileRow;
	legalForm: PdnLegalForm;
	documents: GeneratedLnaDocumentSummary[];
}> {
	const settings = await getClinicSettingsFromDb(organizationId, tx);
	const [existing] = await tx
		.select()
		.from(pdnComplianceProfiles)
		.where(eq(pdnComplianceProfiles.organizationId, organizationId))
		.limit(1);

	const [staffCountRow] = await tx
		.select({ value: count() })
		.from(users)
		.where(and(eq(users.organizationId, organizationId), eq(users.isActive, true)));
	const [patientCountRow] = await tx
		.select({ value: count() })
		.from(patients)
		.where(eq(patients.organizationId, organizationId));

	const [orgRow] = await tx
		.select({ workspaceFeatureFlags: organizations.workspaceFeatureFlags })
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);
	const flags = isPlainRecord(orgRow?.workspaceFeatureFlags)
		? orgRow.workspaceFeatureFlags
		: null;
	const aiPrivacyMode =
		flags && typeof flags.aiPrivacyMode === "string"
			? flags.aiPrivacyMode
			: "strict_152fz";

	const clinicInn = cleanDigits(settings.profile.inn);
	const legalForm = resolveEffectiveLegalForm(
		body.entityLegalForm,
		existing?.entityLegalForm,
		clinicInn,
		Number(staffCountRow?.value ?? 1),
	);

	const resolvedClinicName =
		settings.profile.legalName?.trim() ||
		settings.profile.clinicName?.trim() ||
		"";
	if (!resolvedClinicName) {
		throw new MedLegalDomainError(
			409,
			"PdnClinicNameRequired",
			"Укажите наименование клиники в настройках организации.",
		);
	}

	const dpoFullName =
		body.dpoFullName?.trim() ||
		existing?.dpoFullName?.trim() ||
		settings.profile.signatoryName?.trim() ||
		null;

	const nextVersion = existing ? existing.lnaBundleVersion + 1 : 1;
	const now = new Date();
	const rknRegistered =
		body.rknRegistered ?? existing?.rknRegistered ?? false;
	const rknRegistryNumber =
		body.rknRegistryNumber !== undefined
			? body.rknRegistryNumber
			: (existing?.rknRegistryNumber ?? null);

	const [profile] = existing
		? await tx
				.update(pdnComplianceProfiles)
				.set({
					entityLegalForm: legalForm,
					rknRegistered,
					rknRegistryNumber,
					rknNotifiedAt: rknRegistered
						? (existing.rknNotifiedAt ?? now)
						: existing.rknNotifiedAt,
					dpoUserId:
						body.dpoUserId !== undefined ? body.dpoUserId : existing.dpoUserId,
					dpoFullName,
					lnaBundleVersion: nextVersion,
					lastLnaGeneratedAt: now,
					updatedAt: now,
				})
				.where(eq(pdnComplianceProfiles.organizationId, organizationId))
				.returning()
		: await tx
				.insert(pdnComplianceProfiles)
				.values({
					organizationId,
					entityLegalForm: legalForm,
					rknRegistered,
					rknRegistryNumber,
					rknNotifiedAt: rknRegistered ? now : null,
					dpoUserId: body.dpoUserId ?? null,
					dpoFullName,
					lnaBundleVersion: 1,
					lastLnaGeneratedAt: now,
				})
				.returning();

	if (!profile) {
		throw new MedLegalDomainError(
			500,
			"PdnProfileSaveFailed",
			"Не удалось сохранить профиль 152-ФЗ.",
		);
	}

	const documents = build152FzLnaDocuments({
		legalForm,
		clinicName: resolvedClinicName,
		inn: clinicInn,
		ogrn: cleanDigits(settings.profile.ogrn),
		dpoName: dpoFullName,
		rknRegistryNumber,
		patientsCount: Number(patientCountRow?.value ?? 0),
		aiPrivacyMode,
	});

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "pdn_compliance_profile",
			entityId: profile.id,
			action: "PDN_LNA_BUNDLE_GENERATED",
			reason: `Форма=${legalForm}, версия=${profile.lnaBundleVersion}, документов=${documents.length}`,
			actorUserId,
		},
		tx,
	);

	return {
		profile,
		legalForm,
		documents,
	};
}

export async function createPdnIncidentInTx(
	tx: TenantDb,
	organizationId: string,
	actorUserId: string | null,
	body: CreatePdnIncidentBody,
): Promise<PdnSecurityIncidentRow> {
	const detectedAt = body.detectedAtIso
		? new Date(body.detectedAtIso)
		: new Date();
	const primaryRknDeadlineAt = new Date(detectedAt.getTime() + 24 * 60 * 60 * 1000);
	const investigationRknDeadlineAt = new Date(
		detectedAt.getTime() + 72 * 60 * 60 * 1000,
	);

	const chainVerification = await verifyAuditHashChain(tx, {
		table: "audit_events",
		organizationId,
		maxRows: 200,
	});
	const auditExcerptSha256 = createHash("sha256")
		.update(
			JSON.stringify({
				organizationId,
				title: body.title,
				severity: body.severity,
				detectedAt: detectedAt.toISOString(),
				chainValid: chainVerification.valid,
				checkedCount: chainVerification.checkedCount,
			}),
			"utf-8",
		)
		.digest("hex");

	const [incident] = await tx
		.insert(pdnSecurityIncidents)
		.values({
			organizationId,
			severity: body.severity,
			title: body.title,
			description: body.description,
			affectedPatientsCount: body.affectedPatientsCount,
			detectedAt,
			primaryRknDeadlineAt,
			investigationRknDeadlineAt,
			status: "open",
			auditExcerptSha256,
			createdByUserId: actorUserId,
		})
		.returning();

	if (!incident) {
		throw new MedLegalDomainError(
			500,
			"PdnIncidentCreateFailed",
			"Не удалось зарегистрировать инцидент 420-ФЗ.",
		);
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "pdn_security_incident",
			entityId: incident.id,
			action: "PDN_420FZ_INCIDENT_REGISTERED",
			reason: `Уровень=${body.severity}, 24ч=${primaryRknDeadlineAt.toISOString()}, 72ч=${investigationRknDeadlineAt.toISOString()}`,
			actorUserId,
		},
		tx,
	);

	return incident;
}

export async function updatePdnIncidentInTx(
	tx: TenantDb,
	organizationId: string,
	incidentId: string,
	actorUserId: string | null,
	body: UpdatePdnIncidentBody,
): Promise<PdnSecurityIncidentRow> {
	const [existing] = await tx
		.select()
		.from(pdnSecurityIncidents)
		.where(
			and(
				eq(pdnSecurityIncidents.organizationId, organizationId),
				eq(pdnSecurityIncidents.id, incidentId),
			),
		)
		.limit(1);

	if (!existing) {
		throw new MedLegalDomainError(
			404,
			"PdnIncidentNotFound",
			"Инцидент информационной безопасности не найден.",
		);
	}

	const now = new Date();
	const [updated] = await tx
		.update(pdnSecurityIncidents)
		.set({
			status: body.status,
			rknPrimaryNotifiedAt:
				body.status === "primary_sent" || body.status === "closed"
					? (existing.rknPrimaryNotifiedAt ?? now)
					: existing.rknPrimaryNotifiedAt,
			rknPrimaryRefNumber:
				body.rknPrimaryRefNumber !== undefined
					? body.rknPrimaryRefNumber
					: existing.rknPrimaryRefNumber,
			rknFinalNotifiedAt:
				body.status === "closed"
					? (existing.rknFinalNotifiedAt ?? now)
					: existing.rknFinalNotifiedAt,
			rknFinalRefNumber:
				body.rknFinalRefNumber !== undefined
					? body.rknFinalRefNumber
					: existing.rknFinalRefNumber,
			updatedAt: now,
		})
		.where(
			and(
				eq(pdnSecurityIncidents.organizationId, organizationId),
				eq(pdnSecurityIncidents.id, incidentId),
			),
		)
		.returning();

	if (!updated) {
		throw new MedLegalDomainError(404, "PdnIncidentNotFound", "Инцидент не найден.");
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "pdn_security_incident",
			entityId: updated.id,
			action: "PDN_420FZ_INCIDENT_UPDATED",
			reason: `Статус=${body.status}`,
			actorUserId,
		},
		tx,
	);

	return updated;
}

export async function createPdnDestructionActInTx(
	tx: TenantDb,
	organizationId: string,
	actorUserId: string | null,
	body: CreatePdnDestructionActBody,
): Promise<PdnDestructionActRow> {
	const includesClinicalEmk = body.destroyedCategories.some((cat) => {
		const lower = cat.toLowerCase().replace(/ё/g, "е");
		return EMK_RETENTION_PROTECTED_TERMS.some((term) => lower.includes(term));
	});

	if (includesClinicalEmk) {
		let latestRecordDate: Date | null = null;
		if (body.subjectPatientId) {
			const [latestVisit] = await tx
				.select({ createdAt: visits.createdAt })
				.from(visits)
				.where(
					and(
						eq(visits.organizationId, organizationId),
						eq(visits.patientId, body.subjectPatientId),
					),
				)
				.orderBy(desc(visits.createdAt))
				.limit(1);
			const [patientRow] = await tx
				.select({ createdAt: patients.createdAt })
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, organizationId),
						eq(patients.id, body.subjectPatientId),
					),
				)
				.limit(1);
			latestRecordDate = latestVisit?.createdAt ?? patientRow?.createdAt ?? new Date();
		} else {
			latestRecordDate = new Date();
		}

		const retentionEndsAt = addYearsUtc(latestRecordDate, 25);
		if (retentionEndsAt.getTime() > Date.now()) {
			const settings = await getClinicSettingsFromDb(organizationId, tx);
			const tz = resolveValidIanaTimeZone(settings.profile.timezone);
			const retentionEndDate = todayDateKeyInTimeZone(tz, retentionEndsAt);
			throw new MedLegalDomainError(
				422,
				"EmkRetention25YearsProtected",
				`Уничтожение медицинской карты (ЭМК / снимков / протоколов осмотра) запрещено до ${retentionEndDate}: установлен обязательный 25-летний срок хранения меддокументации. Допускается уничтожение только маркетинговых и неклинических контактов.`,
			);
		}
	}

	if (body.revokeMarketingConsents && body.subjectPatientId) {
		await tx
			.update(patientConsents)
			.set({ revokedAt: new Date() })
			.where(
				and(
					eq(patientConsents.organizationId, organizationId),
					eq(patientConsents.patientId, body.subjectPatientId),
					isNull(patientConsents.revokedAt),
				),
			);
	}

	const chainVerification = await verifyAuditHashChain(tx, {
		table: "audit_events",
		organizationId,
		maxRows: 500,
	});

	const now = new Date();
	const retainUntil = addYearsUtc(now, 3);
	const settings = await getClinicSettingsFromDb(organizationId, tx);
	const tz = resolveValidIanaTimeZone(settings.profile.timezone);
	const retainUntilDate = todayDateKeyInTimeZone(tz, retainUntil);
	const actNumber = `RKN179-${retainUntilDate.slice(0, 4)}-${randomUUID().slice(0, 8).toUpperCase()}`;

	const auditExcerpt: Record<string, unknown> = {
		verifiedAt: now.toISOString(),
		table: "audit_events",
		valid: chainVerification.valid,
		checkedCount: chainVerification.checkedCount,
		brokenRowId: chainVerification.brokenRowId,
		reason: chainVerification.reason,
	};

	const [act] = await tx
		.insert(pdnDestructionActs)
		.values({
			organizationId,
			actNumber,
			subjectPatientId: body.subjectPatientId ?? null,
			subjectDisplayMasked: body.subjectDisplayMasked,
			legalBasis: body.legalBasis,
			destroyedCategoriesJson: body.destroyedCategories,
			destructionMethod: body.destructionMethod,
			auditLogExcerptJson: auditExcerpt,
			auditChainVerified: chainVerification.valid,
			commissionMembersJson: body.commissionMembers ?? [],
			destroyedAt: now,
			retainUntil,
		})
		.returning();

	if (!act) {
		throw new MedLegalDomainError(
			500,
			"PdnDestructionActCreateFailed",
			"Не удалось оформить Акт уничтожения ПДн по Приказу РКН № 179.",
		);
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "pdn_destruction_act",
			entityId: act.id,
			action: "RKN_179_PDN_DESTRUCTION_ACT_CREATED",
			reason: `Акт ${actNumber}, retainUntil=${retainUntilDate}, hashChainValid=${chainVerification.valid}`,
			actorUserId,
		},
		tx,
	);

	return act;
}
