import { randomInt } from "node:crypto";
import {
	buildTemplateVariablesMap,
	escapeHtml,
	isValidUuid,
	kopecksToRubles,
	parseKopecks,
	resolveValidIanaTimeZone,
	sanitizeClinicLogoUrl,
	sanitizePrintHtml,
	type TemplateExecutionContext,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, formatInClinicTz } from "@dental/shared/time/clinicTime";
import { type SQL, and, eq, isNull, or } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineTenantQuery } from "../../core/routeFactories.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { getRequestIdentity } from "../../security/identity.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { clinicTimeZone } from "../../services/reports/managerReports/timezone.js";
import {
	appointments,
	documentTemplates,
	organizations,
	patients,
	payments,
	users,
	visits,
} from "../../db/schema.js";
import {
	parsePassportFromString,
	resolveRenderTemplateContentHtml,
} from "./defaultStatutoryTemplates.js";
import {
	renderDocumentBodySchema,
} from "./typesAndSchemas.js";

const PRE_RENDERED_HTML_TEMPLATE_TOKENS = new Set<string>([
	"ПервичныйОсмотр.ЗубнаяФормула",
	"ЗубнаяФормула",
	"ЗаказНаряд.Таблица",
	"ПланЛечения.Таблица",
	"ПланЛечения.ТаблицаПоЗубам",
	"Акт.ТаблицаУслуг",
	"ТаблицаУслуг",
]);

function escapeRegExpLiteral(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function renderEscapedDocumentTemplateHtml(
	templateHtml: string,
	varsMap: Record<string, string>,
	emptyPlaceholder: string,
	rawLogoUrl: string | null | undefined,
): string {
	if (!templateHtml) return "";
	const htmlVarsMap: Record<string, string> = {};
	const safeLogoUrl = sanitizeClinicLogoUrl(rawLogoUrl);
	for (const [token, value] of Object.entries(varsMap)) {
		if (token === "Логотип") {
			htmlVarsMap[token] = safeLogoUrl
				? `<img src="${safeLogoUrl}" alt="Логотип" class="clinic-logo" />`
				: "";
		} else if (PRE_RENDERED_HTML_TEMPLATE_TOKENS.has(token)) {
			htmlVarsMap[token] = sanitizePrintHtml(value);
		} else {
			htmlVarsMap[token] = escapeHtml(value);
		}
	}

	let result = templateHtml;
	const exclamationTokenRegex =
		/(?:\{\{|\{|\[)\x21\s*([А-Яа-яA-Za-z0-9_.-]+)\s*(?:\}\}|\}|\])/g;
	const exclamationTokens = new Set<string>();
	let exMatch: RegExpExecArray | null;
	while ((exMatch = exclamationTokenRegex.exec(result)) !== null) {
		if (exMatch[1]) {
			exclamationTokens.add(exMatch[1].trim());
		}
	}
	for (const tokenName of exclamationTokens) {
		const rawVal = varsMap[tokenName];
		const isFilled = rawVal !== undefined && rawVal !== null && rawVal.trim() !== "";
		const safeVal = isFilled ? (htmlVarsMap[tokenName] ?? escapeHtml(rawVal.trim())) : "";
		const tokenPatterns = [
			`\\{\\x21\\s*${escapeRegExpLiteral(tokenName)}\\s*\\}`,
			`\\{\\{\\x21\\s*${escapeRegExpLiteral(tokenName)}\\s*\\}\\}`,
			`\\[\\x21\\s*${escapeRegExpLiteral(tokenName)}\\s*\\]`,
		];
		for (const patternStr of tokenPatterns) {
			if (isFilled) {
				result = result.replace(new RegExp(patternStr, "g"), () => safeVal);
			} else {
				result = result.replace(
					new RegExp(`<tr[^>]*>(?:(?!<\\/tr>)[\\s\\S])*?${patternStr}(?:(?!<\\/tr>)[\\s\\S])*?<\\/tr>\\s*`, "gi"),
					"",
				);
				result = result.replace(
					new RegExp(`<p[^>]*>(?:(?!<\\/p>)[\\s\\S])*?${patternStr}(?:(?!<\\/p>)[\\s\\S])*?<\\/p>\\s*`, "gi"),
					"",
				);
				result = result.replace(
					new RegExp(`<li[^>]*>(?:(?!<\\/li>)[\\s\\S])*?${patternStr}(?:(?!<\\/li>)[\\s\\S])*?<\\/li>\\s*`, "gi"),
					"",
				);
				result = result.replace(
					new RegExp(`<div[^>]*>(?:(?!<\\/div>)[\\s\\S])*?${patternStr}(?:(?!<\\/div>)[\\s\\S])*?<\\/div>\\s*`, "gi"),
					"",
				);
				result = result.replace(
					new RegExp(`(?:^|>)[^<\\n]*?${patternStr}[^<\\n]*?<br\\s*\\/?>\\s*`, "gim"),
					(m) => (m.startsWith(">") ? ">" : ""),
				);
				result = result.replace(
					new RegExp(`^[^\r\n]*?${patternStr}[^\r\n]*(?:\r?\n|$)`, "gm"),
					"",
				);
				result = result.replace(new RegExp(patternStr, "g"), "");
			}
		}
	}

	const escapedEmpty = escapeHtml(emptyPlaceholder);
	result = result.replace(
		/\{\{\s*([^{}]+?)\s*\}\}/g,
		(_match, tokenName: string) => {
			const cleanToken = tokenName.trim();
			if (Object.hasOwn(varsMap, cleanToken)) {
				const rawVal = varsMap[cleanToken];
				return rawVal && rawVal.trim() !== ""
					? (htmlVarsMap[cleanToken] ?? escapeHtml(rawVal))
					: escapedEmpty;
			}
			return escapedEmpty;
		},
	);
	result = result.replace(
		/\[([А-Яа-яA-Za-z0-9_.-]+)\]/g,
		(_match, tokenName: string) => {
			const cleanToken = tokenName.trim();
			if (Object.hasOwn(varsMap, cleanToken)) {
				const rawVal = varsMap[cleanToken];
				return rawVal && rawVal.trim() !== ""
					? (htmlVarsMap[cleanToken] ?? escapeHtml(rawVal))
					: escapedEmpty;
			}
			return escapedEmpty;
		},
	);
	result = result.replace(
		/\{([А-Яа-яA-Za-z0-9_.-]+)\}/g,
		(match, tokenName: string) => {
			const cleanToken = tokenName.trim();
			if (Object.hasOwn(varsMap, cleanToken)) {
				const rawVal = varsMap[cleanToken];
				return rawVal && rawVal.trim() !== ""
					? (htmlVarsMap[cleanToken] ?? escapeHtml(rawVal))
					: escapedEmpty;
			}
			return match;
		},
	);
	return result;
}

/**
 * Маршрут рендеринга и предпросмотра готового HTML бланка с подстановкой данных пациента/визита
 */
export async function registerTemplateRenderAndPreviewRoutes(
	app: FastifyInstance,
): Promise<void> {
	/**
	 * POST /api/document-templates/:id/render
	 * Рендеринг готового HTML бланка с подстановкой реальных данных пациента/визита
	 */
	defineTenantQuery(app, {
		method: "POST",
		path: "/api/document-templates/:id/render",
		permission: { anyOf: ["clinical.read", "patients.read"] },
		authOptions: { allowClinicTokenWithoutStaff: true },
		handler: async ({ organizationId, tx, request, reply }) => {
			const rawParams = request.params;
			const rawId =
				typeof rawParams === "object" && rawParams !== null && "id" in rawParams && typeof rawParams.id === "string"
					? rawParams.id
					: undefined;
			const identifier = rawId?.trim();
			if (!identifier) {
				return reply.code(400).send({
					error: "MissingId",
					message: "Не указан идентификатор шаблона документа.",
				});
			}

			const parseResult = renderDocumentBodySchema.safeParse(request.body);
			if (!parseResult.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры запроса рендеринга документа.",
					details: parseResult.error.format(),
				});
			}
			const body = parseResult.data;

			// 152-ФЗ / 323-ФЗ ст. 13: клинические секции бланка (диагноз, жалобы, анамнез,
			// соматический статус, аллергии, зубная формула) подставляются только сотруднику
			// с клиническим доступом — тот же гейт, что и на просмотре HTML/PDF документов.
			const identity = getRequestIdentity(request);
			const clinicalAccess = evaluateClinicalAccess(identity.role, {
				clinicalRole: identity.clinicalRole ?? null,
				canSignMedicalRecords: identity.canSignMedicalRecords ?? false,
				isMedicalWorker: identity.isMedicalWorker,
				specialties: identity.specialties ?? null,
			});
			const hasClinicalAccess = clinicalAccess.hasClinicalAccess;

			let org: typeof organizations.$inferSelect | undefined;
			if (organizationId === organizationId.trim() && isValidUuid(organizationId)) {
				const [foundOrg] = await tx
					.select()
					.from(organizations)
					.where(eq(organizations.id, organizationId))
					.limit(1);
				org = foundOrg;
			}

			const rawClinicOverride = isPlainRecord(body.overrides?.clinic)
				? body.overrides.clinic
				: null;
			const readStr = (rec: Record<string, unknown> | null, key: string): string =>
				rec && typeof rec[key] === "string" ? rec[key] : "";

			type RenderOrgContext = Pick<
				typeof organizations.$inferSelect,
				| "id"
				| "name"
				| "inn"
				| "kpp"
				| "legalAddress"
				| "email"
				| "medicalLicenseNumber"
				| "medicalLicenseIssuedAt"
				| "medicalLicenseIssuer"
			>;

			const currentOrg: RenderOrgContext = org ?? {
				id: organizationId,
				name: readStr(rawClinicOverride, "name"),
				inn: readStr(rawClinicOverride, "inn"),
				kpp: readStr(rawClinicOverride, "kpp"),
				legalAddress: readStr(rawClinicOverride, "address"),
				email: readStr(rawClinicOverride, "phone"),
				medicalLicenseNumber: readStr(rawClinicOverride, "licenseNumber"),
				medicalLicenseIssuedAt: "",
				medicalLicenseIssuer: readStr(rawClinicOverride, "licenseIssuer"),
			};

				// 2. Поиск шаблона с учетом изоляции тенанта (системные либо принадлежащие данной клинике)
				const templateConditions: SQL[] = [];
				if (isValidUuid(identifier)) {
					templateConditions.push(eq(documentTemplates.id, identifier));
				} else if (/^\d+$/.test(identifier)) {
					templateConditions.push(
						eq(documentTemplates.externalTemplateId, Number.parseInt(identifier, 10)),
					);
				} else {
					templateConditions.push(eq(documentTemplates.systemAlias, identifier));
				}

				const tenantTemplateFilter =
					or(
						eq(documentTemplates.organizationId, currentOrg.id),
						isNull(documentTemplates.organizationId),
					) ?? eq(documentTemplates.organizationId, currentOrg.id);

				const [templateRecord] = await tx
					.select()
					.from(documentTemplates)
					.where(and(or(...templateConditions), tenantTemplateFilter))
					.limit(1);

				const templateName = templateRecord?.name ?? identifier;
				const systemAlias = templateRecord?.systemAlias ?? identifier;
				const templateHtml = resolveRenderTemplateContentHtml(
					identifier,
					templateName,
					templateRecord?.contentHtml,
				);

				const clinicData = {
					name: currentOrg.name || "",
					inn: currentOrg.inn || "",
					kpp: currentOrg.kpp || "",
					address: currentOrg.legalAddress || "",
					phone: org ? "" : readStr(rawClinicOverride, "phone"),
					licenseNumber: currentOrg.medicalLicenseNumber || "",
					licenseIssuedDate: currentOrg.medicalLicenseIssuedAt || "",
					licenseValidity: "Бессрочно",
					licenseIssuer: currentOrg.medicalLicenseIssuer || "",
				};

				// Данные пациента
				let patientContextData: TemplateExecutionContext["patient"] = undefined;
				let representativeContextData: TemplateExecutionContext["representative"] =
					body.representative
						? {
								fullName: body.representative.fullName,
								relationType: body.representative.relationType,
								phone: body.representative.phone,
								passport: body.representative.passport,
								birthDate: body.representative.birthDate,
								address: body.representative.address,
								basis: body.representative.basis,
								snils: body.representative.snils,
							}
						: undefined;

				if (body.patientId && isValidUuid(body.patientId)) {
					const [patientRecord] = await tx
						.select()
						.from(patients)
						.where(
							and(
								eq(patients.id, body.patientId),
								eq(patients.organizationId, currentOrg.id),
							),
						)
						.limit(1);

					if (patientRecord) {
						const adminProfile = patientRecord.administrativeProfile;
						const parsedPassport = parsePassportFromString(
							adminProfile?.identityDocument,
						);

						const adminProfileRecord = isPlainRecord(adminProfile)
							? adminProfile
							: null;

						patientContextData = {
							id: patientRecord.id,
							fullName: patientRecord.fullName,
							birthDate: patientRecord.birthDate,
							phone: patientRecord.phone,
							email: patientRecord.email,
							address: adminProfile?.registrationAddress ?? "",
							actualAddress:
								adminProfile?.residentialAddress ??
								adminProfile?.registrationAddress ??
								"",
							inn: adminProfile?.taxpayerInn ?? "",
							snils: adminProfile?.snils ?? "",
							omsPolicy: adminProfile?.insurancePolicyNumber ?? "",
							specialNotes: patientRecord.notes ?? "",
							comment: patientRecord.notes ?? "",
							somaticStatus: hasClinicalAccess
								? ((typeof adminProfileRecord?.["somaticStatus"] === "string"
										? adminProfileRecord["somaticStatus"]
										: null) ?? patientRecord.notes ?? "")
								: "",
							allergyStatus: hasClinicalAccess
								? (typeof adminProfileRecord?.["allergyStatus"] === "string"
										? adminProfileRecord["allergyStatus"]
										: "")
								: "",
							drugIntolerance: hasClinicalAccess
								? (typeof adminProfileRecord?.["drugIntolerance"] === "string"
										? adminProfileRecord["drugIntolerance"]
										: "")
								: "",
							gender: adminProfile?.gender,
							passport: {
								series: parsedPassport.series,
								number: parsedPassport.number,
								issuedDate: parsedPassport.issuedDate,
								issuedBy: parsedPassport.issuedBy,
								divisionCode: parsedPassport.divisionCode,
							},
						};

						// Если у пациента указан представитель в анкете, подтягиваем его
						if (
							!representativeContextData?.fullName &&
							adminProfile?.legalRepresentativeFullName
						) {
							const repParsedPassport = parsePassportFromString(
								adminProfile.legalRepresentativeIdentityDocument,
							);
							representativeContextData = {
								fullName: adminProfile.legalRepresentativeFullName,
								relationType:
									adminProfile.legalRepresentativeRelationship ?? "родитель",
								phone: adminProfile.legalRepresentativePhone ?? "",
								basis: adminProfile.legalRepresentativeIdentityDocument
									? "Паспорт"
									: "",
								passport: {
									series: repParsedPassport.series,
									number: repParsedPassport.number,
									issuedDate: repParsedPassport.issuedDate,
									issuedBy: repParsedPassport.issuedBy,
									divisionCode: repParsedPassport.divisionCode,
								},
							};
						}
					}
				}

				// Данные приема/визита и клинического протокола
				let appointmentContextData: TemplateExecutionContext["appointment"] =
					undefined;
				let clinicalExamContextData: TemplateExecutionContext["clinicalExamination"] =
					hasClinicalAccess && body.clinicalExamination
						? {
								examinationDate: body.clinicalExamination.examinationDate,
								doctorFullName: body.clinicalExamination.doctorFullName,
								doctorInitials: body.clinicalExamination.doctorInitials,
								complaints: body.clinicalExamination.complaints,
								anamnesis: body.clinicalExamination.anamnesis,
								pastDiseases: body.clinicalExamination.pastDiseases,
								diseaseHistory: body.clinicalExamination.diseaseHistory,
								externalExam: body.clinicalExamination.externalExam,
								bite: body.clinicalExamination.bite,
								mucousCondition: body.clinicalExamination.mucousCondition,
								xray: body.clinicalExamination.xray,
								objective: body.clinicalExamination.objective,
								diagnosis: body.clinicalExamination.diagnosis,
								treatment: body.clinicalExamination.treatment,
								recommendations: body.clinicalExamination.recommendations,
								treatmentDateTime: body.clinicalExamination.treatmentDateTime,
							}
						: undefined;

				const readOptStr = (rec: Record<string, unknown> | undefined, key: string): string | undefined =>
					rec && typeof rec[key] === "string" ? rec[key] : undefined;
				const readOptStrOrDate = (rec: Record<string, unknown> | undefined, key: string): string | Date | undefined => {
					const v = rec?.[key];
					return typeof v === "string" || v instanceof Date ? v : undefined;
				};
				const readOptPassport = (rec: Record<string, unknown> | undefined) => {
					const p = rec?.passport;
					if (!isPlainRecord(p)) return undefined;
					return {
						series: readOptStr(p, "series"),
						number: readOptStr(p, "number"),
						issuedDate: readOptStrOrDate(p, "issuedDate"),
						issuedBy: readOptStr(p, "issuedBy"),
						divisionCode: readOptStr(p, "divisionCode"),
					};
				};
				const isDentalFormulaValue = (
					val: unknown,
				): val is NonNullable<TemplateExecutionContext["dentalFormula"]> =>
					isPlainRecord(val) || Array.isArray(val);
				const readOptDentalFormula = (val: unknown): TemplateExecutionContext["dentalFormula"] =>
					isDentalFormulaValue(val) ? val : undefined;
				const toStaffOverride = (rec: Record<string, unknown> | undefined): TemplateExecutionContext["doctor"] =>
					rec
						? {
								fullName: readOptStr(rec, "fullName"),
								initials: readOptStr(rec, "initials"),
								position: readOptStr(rec, "position"),
								specialty: readOptStr(rec, "specialty"),
							}
						: undefined;

				let dentalFormulaContextData: TemplateExecutionContext["dentalFormula"] =
					hasClinicalAccess
						? readOptDentalFormula(body.dentalFormula)
						: undefined;

				if (body.visitId && isValidUuid(body.visitId)) {
					const [visitRecord] = await tx
						.select()
						.from(visits)
						.where(
							and(
								eq(visits.id, body.visitId),
								eq(visits.organizationId, currentOrg.id),
							),
						)
						.limit(1);

					if (!visitRecord || (body.patientId && visitRecord.patientId !== body.patientId)) {
						return reply.code(404).send({
							error: "VisitNotFound",
							message: "Визит не найден у указанного пациента.",
						});
					}

					{
						appointmentContextData = {
							id: visitRecord.id,
							date: visitRecord.signedAt ?? visitRecord.createdAt,
						};

						// Извлечение протокола клинического осмотра из визита (только при клиническом доступе — 152-ФЗ)
						if (hasClinicalAccess && !clinicalExamContextData) {
							clinicalExamContextData = {
								examinationDate: visitRecord.signedAt ?? visitRecord.createdAt,
								complaints: visitRecord.complaint ?? undefined,
								anamnesis: visitRecord.anamnesis ?? undefined,
								objective: visitRecord.objectiveStatus ?? undefined,
								diagnosis: visitRecord.diagnosis ?? undefined,
								treatment: visitRecord.treatmentPlan ?? undefined,
								recommendations: visitRecord.doctorSummary ?? undefined,
								treatmentDateTime: visitRecord.signedAt ?? visitRecord.createdAt,
							};
						}

						// Извлечение зубной формулы из черновика визита (только при клиническом доступе — 152-ФЗ)
						if (hasClinicalAccess && !dentalFormulaContextData && visitRecord.draftAutosave) {
							const autosave = isPlainRecord(visitRecord.draftAutosave)
								? visitRecord.draftAutosave
								: null;
							const draftObj = autosave && isPlainRecord(autosave.draft) ? autosave.draft : null;
							const qualityObj = draftObj && isPlainRecord(draftObj.quality) ? draftObj.quality : null;
							const detectedStates = qualityObj ? readOptDentalFormula(qualityObj.detectedToothStates) : undefined;
							const teethFormula = autosave ? readOptDentalFormula(autosave.teeth) : undefined;
							const directFormula = autosave ? readOptDentalFormula(autosave.dentalFormula) : undefined;
							if (detectedStates) {
								dentalFormulaContextData = detectedStates;
							} else if (teethFormula) {
								dentalFormulaContextData = teethFormula;
							} else if (directFormula) {
								dentalFormulaContextData = directFormula;
							}
						}
					}
				} else if (body.appointmentId && isValidUuid(body.appointmentId)) {
					const [appRecord] = await tx
						.select()
						.from(appointments)
						.where(
							and(
								eq(appointments.id, body.appointmentId),
								eq(appointments.organizationId, currentOrg.id),
							),
						)
						.limit(1);

					if (!appRecord || (body.patientId && appRecord.patientId !== body.patientId)) {
						return reply.code(404).send({
							error: "AppointmentNotFound",
							message: "Запись на приём не найдена у указанного пациента.",
						});
					}

					{
						const appDate = appRecord.startsAt;
						const resolvedTz = resolveValidIanaTimeZone(
							await clinicTimeZone(currentOrg.id, tx),
							DEFAULT_CLINIC_TIMEZONE,
						);
						appointmentContextData = {
							id: appRecord.id,
							date: appDate,
							time: appDate
								? formatInClinicTz(appDate, resolvedTz, "HH:mm")
								: undefined,
						};
					}
				}

				// Финансовый контекст (сумма, договор, акт, счет)
				let financialContextData: TemplateExecutionContext["financial"] =
					body.financial;
				if (!financialContextData && body.visitId && isValidUuid(body.visitId)) {
					const visitPayments = await tx
						.select()
						.from(payments)
						.where(
							and(
								eq(payments.visitId, body.visitId),
								eq(payments.organizationId, currentOrg.id),
								eq(payments.status, "paid"),
							),
						);

					const paidAmounts = visitPayments
						.map((p) => ({
							payment: p,
							kopecks: Number(p.amountKopecks ?? 0),
						}))
						.filter((entry) => entry.kopecks > 0);

					if (paidAmounts.length > 0) {
						const totalKop = paidAmounts.reduce(
							(sum, entry) => sum + entry.kopecks,
							0,
						);
						financialContextData = {
							amountRubles: kopecksToRubles(totalKop),
							amountKopecks: totalKop,
							actNumber: paidAmounts[0]?.payment.documentId ?? undefined,
							actDate: paidAmounts[0]?.payment.createdAt ?? undefined,
						};
					}
				}

				// Данные активного врача (без фантомного ФИО/должности при непереданном doctorId)
				let doctorContextData: TemplateExecutionContext["doctor"] = {
					fullName: "___________________",
					position: "",
					specialty: "",
				};

				if (body.doctorId && isValidUuid(body.doctorId)) {
					const [docUser] = await tx
						.select()
						.from(users)
						.where(
							and(
								eq(users.id, body.doctorId),
								eq(users.organizationId, currentOrg.id),
							),
						)
						.limit(1);

					if (docUser) {
						doctorContextData = {
							fullName: docUser.fullName,
							position: docUser.role?.trim() || "",
							specialty: "Стоматология",
						};
					}
				}

				// Данные администратора клиники
				let administratorContextData: TemplateExecutionContext["administrator"] =
					undefined;
				if (body.administratorId && isValidUuid(body.administratorId)) {
					const [adminUser] = await tx
						.select()
						.from(users)
						.where(
							and(
								eq(users.id, body.administratorId),
								eq(users.organizationId, currentOrg.id),
							),
						)
						.limit(1);

					if (adminUser) {
						administratorContextData = {
							fullName: adminUser.fullName,
							position: adminUser.role?.trim() || "",
							specialty: "Администрация",
						};
					}
				}

				// Текущий пользователь системы (врач, администратор или сессия)
				let currentUserContextData: TemplateExecutionContext["currentUser"] =
					body.currentUser;
				if (!currentUserContextData) {
					const rawUser = request.user;
					const sessionUserFullName =
						rawUser && typeof rawUser === "object" && "fullName" in rawUser && typeof rawUser.fullName === "string"
							? rawUser.fullName
							: undefined;
					const sessionUserRole =
						rawUser && typeof rawUser === "object" && "role" in rawUser && typeof rawUser.role === "string"
							? rawUser.role
							: undefined;
					if (sessionUserFullName) {
						currentUserContextData = {
							fullName: sessionUserFullName,
							position: sessionUserRole?.trim() || "",
							specialty: "Стоматология",
						};
					} else if (
						doctorContextData &&
						doctorContextData.fullName !== "___________________"
					) {
						currentUserContextData = doctorContextData;
					} else if (administratorContextData) {
						currentUserContextData = administratorContextData;
					}
				}

				const authorizedPersonContextData: TemplateExecutionContext["authorizedPerson"] =
					body.authorizedPerson
						? {
								fullName: body.authorizedPerson.fullName,
								phone: body.authorizedPerson.phone,
								passport: body.authorizedPerson.passport,
								birthDate: body.authorizedPerson.birthDate,
								address: body.authorizedPerson.address,
								snils: body.authorizedPerson.snils,
							}
						: undefined;

				// Объединение контекста: БД-подтверждённые сущности, финансовые и системные поля документа не перезаписываются overrides
				const overrides = body.overrides;
				const allowDoctorOverride =
					!body.doctorId || doctorContextData.fullName === "___________________";
				const clinicOverride = overrides?.clinic;
				const patientOverride = overrides?.patient;
				const representativeOverride = overrides?.representative;
				const authorizedPersonOverride = overrides?.authorizedPerson;
				const doctorOverride = overrides?.doctor;
				const adminOverride = overrides?.administrator;
				const appointmentOverride = overrides?.appointment;
				const clinicalExamOverride = overrides?.clinicalExamination;
				const executionContext: TemplateExecutionContext = {
					clinic: !org && clinicOverride
						? {
								name: readOptStr(clinicOverride, "name"),
								inn: readOptStr(clinicOverride, "inn"),
								kpp: readOptStr(clinicOverride, "kpp"),
								ogrn: readOptStr(clinicOverride, "ogrn"),
								address: readOptStr(clinicOverride, "address"),
								phone: readOptStr(clinicOverride, "phone"),
								licenseNumber: readOptStr(clinicOverride, "licenseNumber"),
								licenseIssuedDate: readOptStrOrDate(clinicOverride, "licenseIssuedDate"),
								licenseValidity: readOptStr(clinicOverride, "licenseValidity"),
								licenseIssuer: readOptStr(clinicOverride, "licenseIssuer"),
								logoUrl: readOptStr(clinicOverride, "logoUrl"),
								bankName: readOptStr(clinicOverride, "bankName"),
								bik: readOptStr(clinicOverride, "bik"),
								checkingAccount: readOptStr(clinicOverride, "checkingAccount"),
								corrAccount: readOptStr(clinicOverride, "corrAccount"),
							}
						: clinicData,
					patient:
						patientContextData ??
						(patientOverride
							? {
									fullName: readOptStr(patientOverride, "fullName"),
									lastName: readOptStr(patientOverride, "lastName"),
									firstName: readOptStr(patientOverride, "firstName"),
									middleName: readOptStr(patientOverride, "middleName"),
									gender: readOptStr(patientOverride, "gender"),
									birthDate: readOptStrOrDate(patientOverride, "birthDate"),
									address: readOptStr(patientOverride, "address"),
									actualAddress: readOptStr(patientOverride, "actualAddress"),
									phone: readOptStr(patientOverride, "phone"),
									email: readOptStr(patientOverride, "email"),
									inn: readOptStr(patientOverride, "inn"),
									snils: readOptStr(patientOverride, "snils"),
									omsPolicy: readOptStr(patientOverride, "omsPolicy"),
									dmsPolicy: readOptStr(patientOverride, "dmsPolicy"),
									specialNotes: readOptStr(patientOverride, "specialNotes"),
									comment: readOptStr(patientOverride, "comment"),
									somaticStatus: hasClinicalAccess ? readOptStr(patientOverride, "somaticStatus") : "",
									allergyStatus: hasClinicalAccess ? readOptStr(patientOverride, "allergyStatus") : "",
									drugIntolerance: hasClinicalAccess ? readOptStr(patientOverride, "drugIntolerance") : "",
									passport: readOptPassport(patientOverride),
								}
							: undefined),
					representative:
						representativeContextData ??
						(representativeOverride
							? {
									fullName: readOptStr(representativeOverride, "fullName"),
									initials: readOptStr(representativeOverride, "initials"),
									phone: readOptStr(representativeOverride, "phone"),
									birthDate: readOptStrOrDate(representativeOverride, "birthDate"),
									address: readOptStr(representativeOverride, "address"),
									snils: readOptStr(representativeOverride, "snils"),
									basis: readOptStr(representativeOverride, "basis"),
									relationType: readOptStr(representativeOverride, "relationType"),
									passport: readOptPassport(representativeOverride),
								}
							: undefined),
					authorizedPerson:
						authorizedPersonContextData ??
						(authorizedPersonOverride
							? {
									fullName: readOptStr(authorizedPersonOverride, "fullName"),
									initials: readOptStr(authorizedPersonOverride, "initials"),
									phone: readOptStr(authorizedPersonOverride, "phone"),
									birthDate: readOptStrOrDate(authorizedPersonOverride, "birthDate"),
									address: readOptStr(authorizedPersonOverride, "address"),
									snils: readOptStr(authorizedPersonOverride, "snils"),
									passport: readOptPassport(authorizedPersonOverride),
								}
							: undefined),
					doctor: allowDoctorOverride && doctorOverride
						? toStaffOverride(doctorOverride)
						: doctorContextData,
					administrator:
						administratorContextData ??
						toStaffOverride(adminOverride),
					currentUser: currentUserContextData,
					appointment:
						appointmentContextData ??
						(appointmentOverride
							? {
									id:
										typeof appointmentOverride.id === "string" || typeof appointmentOverride.id === "number"
											? appointmentOverride.id
											: undefined,
									date: readOptStrOrDate(appointmentOverride, "date"),
									fullDate: readOptStr(appointmentOverride, "fullDate"),
									time: readOptStr(appointmentOverride, "time"),
								}
							: undefined),
					financial: financialContextData,
					clinicalExamination: hasClinicalAccess
						? (clinicalExamContextData ??
								(clinicalExamOverride
									? {
											examinationDate: readOptStrOrDate(clinicalExamOverride, "examinationDate"),
											doctorFullName: readOptStr(clinicalExamOverride, "doctorFullName"),
											doctorInitials: readOptStr(clinicalExamOverride, "doctorInitials"),
											complaints: readOptStr(clinicalExamOverride, "complaints"),
											anamnesis: readOptStr(clinicalExamOverride, "anamnesis"),
											pastDiseases: readOptStr(clinicalExamOverride, "pastDiseases"),
											diseaseHistory: readOptStr(clinicalExamOverride, "diseaseHistory"),
											externalExam: readOptStr(clinicalExamOverride, "externalExam"),
											bite: readOptStr(clinicalExamOverride, "bite"),
											mucousCondition: readOptStr(clinicalExamOverride, "mucousCondition"),
											xray: readOptStr(clinicalExamOverride, "xray"),
											objective: readOptStr(clinicalExamOverride, "objective"),
											diagnosis: readOptStr(clinicalExamOverride, "diagnosis"),
											treatment: readOptStr(clinicalExamOverride, "treatment"),
											recommendations: readOptStr(clinicalExamOverride, "recommendations"),
											treatmentDateTime: readOptStrOrDate(clinicalExamOverride, "treatmentDateTime"),
										}
									: undefined))
						: undefined,
					dentalFormula: hasClinicalAccess
						? (dentalFormulaContextData ??
								readOptDentalFormula(overrides?.dentalFormula))
						: undefined,
					currentDate: new Date(),
					document: {
						number: `БЛ-${randomInt(1000, 10000)}`,
						createdAt: new Date(),
					},
				};

				const appliedVariables = buildTemplateVariablesMap(executionContext);
				const renderedHtml = renderEscapedDocumentTemplateHtml(
					templateHtml,
					appliedVariables,
					body.emptyPlaceholder ?? "",
					executionContext.clinic?.logoUrl,
				);

				return reply.send({
					ok: true,
					template: {
						id: templateRecord?.id ?? null,
						externalTemplateId: templateRecord?.externalTemplateId ?? null,
						stomxId: templateRecord?.externalTemplateId ?? null,
						name: templateName,
						systemAlias,
						categoryId: templateRecord?.categoryId ?? 1,
					},
					renderedHtml,
					variablesCount: Object.keys(appliedVariables).length,
					appliedVariables,
				});
		},
	});
}
