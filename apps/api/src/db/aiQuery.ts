import { randomUUID } from "node:crypto";
import type {
	AiRecognitionJob,
	CreateAiRecognitionJobInput,
} from "@dental/shared";
import { desc, eq } from "drizzle-orm";
import { createApiLogger, safeLogError } from "../observability/logger.js";
import { recordAuditEventInDb } from "./auditQuery.js";
import { withSavepoint, withTenantReadCtx, withTenantWriteCtx } from "./rls.js";
import { aiJobs } from "./schema.js";

const logger = createApiLogger("aiQuery");

/**
 * Честная очередь ручной обработки (мандаты 8bi/8a): сервер НЕ выполняет распознавание —
 * ни результат, ни confidence не выдумываются. Регулярные выражения с «уверенностью 0.82»
 * имитировали модель; теперь задача создаётся без фиктивных данных и ждёт оператора
 * или реального AI-провайдера.
 */
function buildManualReviewOutput(input: CreateAiRecognitionJobInput) {
	return {
		resultText: "",
		confidence: 0,
		warnings: [
			"Автоматическое распознавание не выполнялось — результат и уверенность не выдуманы.",
			input.inputText.trim().length === 0 ? "Исходный текст пуст." : "Текст ожидает ручной обработки оператором.",
		],
		suggestedNextStep: "Обработать данные вручную и подтвердить перед сохранением.",
	};
}

export async function listAiRecognitionJobsFromDb(
	organizationId: string,
): Promise<AiRecognitionJob[]> {
	const jobs = await withTenantReadCtx(organizationId, async (tx) =>
		tx
			.select()
			.from(aiJobs)
			.where(eq(aiJobs.organizationId, organizationId))
			.orderBy(desc(aiJobs.createdAt))
			.limit(50),
	);

	return jobs.map((j) => ({
		id: j.id,
		organizationId: j.organizationId,
		patientId: j.patientId,
		imagingStudyId: j.imagingStudyId,
		kind: j.kind,
		target: j.target,
		status: j.status,
		sourceLabel: j.sourceLabel,
		inputText: j.inputText ?? "",
		resultText: j.resultText ?? "",
		confidence: j.confidence ?? 0,
		warnings: j.warnings ?? [],
		suggestedNextStep: j.suggestedNextStep ?? "",
		createdAt: j.createdAt.toISOString(),
		updatedAt: j.updatedAt.toISOString(),
	}));
}

export async function createAiRecognitionJobInDb(
	organizationId: string,
	input: CreateAiRecognitionJobInput,
): Promise<AiRecognitionJob> {
	const output = buildManualReviewOutput(input);
	return withTenantWriteCtx(organizationId, async (tx) => {
		const [job] = await tx
			.insert(aiJobs)
			.values({
				id: randomUUID(),
				organizationId,
				patientId: input.patientId ?? null,
				imagingStudyId: input.imagingStudyId ?? null,
				kind: input.kind,
				target: input.target,
				status: "needs_review",
				sourceLabel: input.sourceLabel,
				inputText: input.inputText,
				resultText: output.resultText,
				confidence: output.confidence ?? 0,
				warnings: output.warnings ?? [],
				suggestedNextStep: output.suggestedNextStep ?? "review_result",
			})
			.returning();

		if (!job) throw new Error("Не удалось создать задачу ИИ в базе данных");

		const aiJob: AiRecognitionJob = {
			id: job.id,
			organizationId: job.organizationId,
			patientId: job.patientId,
			imagingStudyId: job.imagingStudyId,
			kind: job.kind,
			target: job.target,
			status: job.status,
			sourceLabel: job.sourceLabel,
			inputText: job.inputText ?? "",
			resultText: job.resultText ?? "",
			confidence: job.confidence ?? 0,
			warnings: job.warnings ?? [],
			suggestedNextStep: job.suggestedNextStep ?? "",
			createdAt: job.createdAt.toISOString(),
			updatedAt: job.updatedAt.toISOString(),
		};

		try {
			await withSavepoint(tx, (spTx) =>
				recordAuditEventInDb(
					organizationId,
					{
						entityType: "ai_job",
						entityId: job.id,
						action: "ai_recognition_prepared",
						reason: `${job.kind} подготовлен для ${job.target}.`,
					},
					spTx,
				),
			);
		} catch (e) {
			// Audit logging must never block AI job creation, but a failure here is a
			// 152-FZ traceability gap and must be surfaced, not silently swallowed.
			logger.warn(
				{ err: safeLogError(e), organizationId, jobId: job.id },
				"Failed to record ai_recognition_prepared audit event",
			);
		}

		return aiJob;
	});
}
