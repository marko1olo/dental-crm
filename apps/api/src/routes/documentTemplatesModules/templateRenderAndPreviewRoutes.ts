import { randomInt } from "node:crypto";
import {
	buildTemplateVariablesMap,
	kopecksToRubles,
	parseKopecks,
	renderDocumentTemplate,
	type TemplateExecutionContext,
} from "@dental/shared";
import { type SQL, and, eq, isNull, or } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineTenantQuery } from "../../core/routeFactories.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { getRequestIdentity } from "../../security/identity.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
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
	UUID_REGEX,
} from "./typesAndSchemas.js";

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
		authOptions: { allowClinicTokenWithoutStaff: true, allowAdminSecretBypass: true },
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
				specialties: identity.specialties ?? null,
			});
			const hasClinicalAccess = clinicalAccess.hasClinicalAccess;

			let org: typeof organizations.$inferSelect | undefined;
			if (UUID_REGEX.test(organizationId)) {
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
				name: readStr(rawClinicOverride, "name") || "Стоматологическая клиника",
				inn: readStr(rawClinicOverride, "inn"),
				kpp: readStr(rawClinicOverride, "kpp"),
				legalAddress: readStr(rawClinicOverride, "address"),
				email: readStr(rawClinicOverride, "phone"),
				medicalLicenseNumber: readStr(rawClinicOverride, "licenseNumber"),
				medicalLicenseIssuedAt: "",
				medicalLicenseIssuer: "Департамент здравоохранения",
			};

				// 2. Поиск шаблона с учетом изоляции тенанта (системные либо принадлежащие данной клинике)
				const templateConditions: SQL[] = [];
				if (UUID_REGEX.test(identifier)) {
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
					phone: currentOrg.email || "",
					licenseNumber: currentOrg.medicalLicenseNumber || "",
					licenseIssuedDate: currentOrg.medicalLicenseIssuedAt || "",
					licenseValidity: "Бессрочно",
					licenseIssuer:
						currentOrg.medicalLicenseIssuer ||
						"Департамент здравоохранения города Москвы",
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

				if (body.patientId && UUID_REGEX.test(body.patientId)) {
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

				let dentalFormulaContextData: TemplateExecutionContext["dentalFormula"] =
					hasClinicalAccess
						? (body.dentalFormula as TemplateExecutionContext["dentalFormula"])
						: undefined;

				if (body.visitId && UUID_REGEX.test(body.visitId)) {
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

					if (visitRecord) {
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
							interface AutosaveDraftStructure {
								draft?: {
									quality?: {
										detectedToothStates?: TemplateExecutionContext["dentalFormula"];
									};
								};
								teeth?: TemplateExecutionContext["dentalFormula"];
								dentalFormula?: TemplateExecutionContext["dentalFormula"];
							}
							const autosave =
								typeof visitRecord.draftAutosave === "object" && visitRecord.draftAutosave !== null
									? (visitRecord.draftAutosave as AutosaveDraftStructure)
									: null;
							if (autosave?.draft?.quality?.detectedToothStates) {
								dentalFormulaContextData =
									autosave.draft.quality.detectedToothStates;
							} else if (autosave?.teeth) {
								dentalFormulaContextData = autosave.teeth;
							} else if (autosave?.dentalFormula) {
								dentalFormulaContextData = autosave.dentalFormula;
							}
						}
					}
				} else if (body.appointmentId && UUID_REGEX.test(body.appointmentId)) {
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

					if (appRecord) {
						const appDate = appRecord.startsAt;
						appointmentContextData = {
							id: appRecord.id,
							date: appDate,
							time: appDate
								? `${String(appDate.getHours()).padStart(2, "0")}:${String(appDate.getMinutes()).padStart(2, "0")}`
								: undefined,
						};
					}
				}

				// Финансовый контекст (сумма, договор, акт, счет)
				let financialContextData: TemplateExecutionContext["financial"] =
					body.financial;
				if (!financialContextData && body.visitId && UUID_REGEX.test(body.visitId)) {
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

				// Данные активного врача
				let doctorContextData: TemplateExecutionContext["doctor"] = {
					fullName: "___________________",
					position: "Лечащий врач-стоматолог",
					specialty: "Стоматология",
				};

				if (body.doctorId && UUID_REGEX.test(body.doctorId)) {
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
							position: docUser.role ?? "Врач-стоматолог",
							specialty: "Стоматология",
						};
					}
				}

				// Данные администратора клиники
				let administratorContextData: TemplateExecutionContext["administrator"] =
					undefined;
				if (body.administratorId && UUID_REGEX.test(body.administratorId)) {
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
							position: adminUser.role ?? "Администратор",
							specialty: "Администрация",
						};
					}
				}

				// Текущий пользователь системы (врач, администратор или сессия)
				let currentUserContextData: TemplateExecutionContext["currentUser"] =
					body.currentUser;
				if (!currentUserContextData) {
					const sessionUser = request.user as
						| { fullName?: string; role?: string }
						| undefined;
					if (sessionUser?.fullName) {
						currentUserContextData = {
							fullName: sessionUser.fullName,
							position: sessionUser.role ?? "Сотрудник клиники",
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
				const executionContext: TemplateExecutionContext = {
					clinic: !org && overrides?.clinic
						? (overrides.clinic as TemplateExecutionContext["clinic"])
						: clinicData,
					patient:
						patientContextData ??
						(overrides?.patient as TemplateExecutionContext["patient"]),
					representative:
						representativeContextData ??
						(overrides?.representative as TemplateExecutionContext["representative"]),
					authorizedPerson:
						authorizedPersonContextData ??
						(overrides?.authorizedPerson as TemplateExecutionContext["authorizedPerson"]),
					doctor: allowDoctorOverride && overrides?.doctor
						? (overrides.doctor as TemplateExecutionContext["doctor"])
						: doctorContextData,
					administrator:
						administratorContextData ??
						(overrides?.administrator as TemplateExecutionContext["administrator"]),
					currentUser: currentUserContextData,
					appointment:
						appointmentContextData ??
						(overrides?.appointment as TemplateExecutionContext["appointment"]),
					financial: financialContextData,
					clinicalExamination:
						clinicalExamContextData ??
						(overrides?.clinicalExamination as TemplateExecutionContext["clinicalExamination"]),
					dentalFormula:
						dentalFormulaContextData ??
						(overrides?.dentalFormula as TemplateExecutionContext["dentalFormula"]),
					currentDate: new Date(),
					document: {
						number: `БЛ-${randomInt(1000, 10000)}`,
						createdAt: new Date(),
					},
				};

				// Рендеринг HTML
				const renderedHtml = renderDocumentTemplate(
					templateHtml,
					executionContext,
					{
						emptyPlaceholder: body.emptyPlaceholder,
						preserveUnknownTokens: false,
					},
				);

				const appliedVariables = buildTemplateVariablesMap(executionContext);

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
