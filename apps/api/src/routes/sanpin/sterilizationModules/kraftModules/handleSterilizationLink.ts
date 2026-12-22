import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared";
import { and, desc, eq, inArray } from "drizzle-orm";
import { onTenantTxCommit } from "../../../../db/rls.js";
import { sterilizationLogs, visitDiaries } from "../../../../db/schema.js";
import { clinicTimeZone } from "../../../../services/reports/managerReports/timezone.js";
import { wsBroker } from "../../../../services/websocketBroker.js";
import type { SanpinStreamContext } from "../../sanpinHandlerContext.js";
import {
	buildAutoProvisionSterilizationLogValues,
	evaluateSterilizationLogForLinking,
} from "../sterilizationHelpers.js";
import { linkSchema } from "../sterilizationSchemas.js";
import { executeLinkDiaryTransaction } from "./sterilizationLinkTransaction.js";

export async function handleSterilizationLink({
	tx,
	principal,
	organizationId,
	request: req,
	reply,
}: SanpinStreamContext) {
	const linkParsed = linkSchema.safeParse(req.body);
	if (!linkParsed.success) {
		return reply.code(400).send({ error: "ValidationError", message: "visitId обязателен." });
	}
	const { visitId, barcode } = linkParsed.data;
	const trimmedBarcode = (barcode || "").trim();
	const doctorUserId = principal?.userId ?? null;

	if (!trimmedBarcode) {
		const [existingDiary] = await tx
			.select()
			.from(visitDiaries)
			.where(and(eq(visitDiaries.visitId, visitId), eq(visitDiaries.organizationId, organizationId)))
			.limit(1);
		if (existingDiary) return reply.send(existingDiary);

		const result = await executeLinkDiaryTransaction({
			organizationId,
			visitId,
			trimmedBarcode: "",
			doctorUserId,
			isEmergencyAdmission: false,
			emergencyAdmissionNote: "",
			tx,
		});
		if (result.kind === "visit_not_found") {
			return reply.code(404).send({ error: "VisitNotFound", message: "Приём не найден в организации." });
		}
		return reply.send(result.kind === "ok" ? result.diary : { success: true, visitId });
	}

	const barcodeCandidates = [trimmedBarcode];
	if (trimmedBarcode.includes("|")) {
		const parts = trimmedBarcode.split("|");
		let firstPart = (parts[0] || "").trim();
		const hashIdx = firstPart.lastIndexOf("#");
		if (hashIdx !== -1) firstPart = firstPart.slice(0, hashIdx).trim();
		if (firstPart) barcodeCandidates.push(firstPart);
	}

	const foundLogs = await tx
		.select()
		.from(sterilizationLogs)
		.where(and(eq(sterilizationLogs.organizationId, organizationId), inArray(sterilizationLogs.barcode, barcodeCandidates)))
		.orderBy(desc(sterilizationLogs.timestamp));

	let log = barcodeCandidates.map((c) => foundLogs.find((l) => l.barcode === c)).find(Boolean);

	if (!log) {
		const autoValues = buildAutoProvisionSterilizationLogValues({
			organizationId,
			barcode: trimmedBarcode,
			operatorId: doctorUserId,
			now: new Date(),
		});
		const [autoCreatedLog] = await tx.insert(sterilizationLogs).values(autoValues).returning();
		if (!autoCreatedLog) {
			return reply.code(500).send({ error: "SterilizationAutoProvisionFailed", message: "Не удалось зарегистрировать лоток." });
		}
		log = autoCreatedLog;
		onTenantTxCommit(() => {
			wsBroker.broadcastToOrganization(organizationId, { type: "STERILIZATION_LOG_ADDED", payload: autoCreatedLog });
		});
	}

	const isEmergency = linkParsed.data.isEmergencyAdmission === true;
	const evalTz = isEmergency
		? ((await clinicTimeZone(organizationId, tx)) ?? DEFAULT_CLINIC_TIMEZONE)
		: undefined;
	const evaluation = evaluateSterilizationLogForLinking(log, new Date(), {
		isEmergencyAdmission: isEmergency,
		timeZone: evalTz,
	});
	// S-2 (досье R17): брак, карантин или просрочка без экстренных показаний
	// жёстко блокируют привязку лотка к визиту.
	if (!evaluation.allowed) {
		return reply.code(409).send({
			error: evaluation.errorCode ?? "SterilizationLinkBlocked",
			message: evaluation.errorMessage ?? "Привязка лотка заблокирована.",
		});
	}
	const isEmergencyAdmission = evaluation.isExpired;
	const emergencyAdmissionNote = evaluation.emergencyLogNote || "";

	const diaryResult = await executeLinkDiaryTransaction({
		organizationId,
		visitId,
		trimmedBarcode,
		doctorUserId,
		isEmergencyAdmission,
		emergencyAdmissionNote,
		tx,
	});

	if (diaryResult.kind === "visit_not_found") {
		return reply.code(404).send({ error: "VisitNotFound", message: "Приём не найден в организации." });
	}
	if (diaryResult.kind === "failed_insert") {
		return reply.code(500).send({ error: "VisitDiaryCreateFailed", message: "Не удалось инициализировать дневник визита." });
	}

	onTenantTxCommit(() => {
		wsBroker.broadcastToOrganization(organizationId, { type: "VISIT_DIARY_UPDATED", payload: diaryResult.diary });
	});

	return reply.send(diaryResult.diary);
}
