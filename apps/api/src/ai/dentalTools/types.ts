/**
 * types.ts — Типы данных, рантайм-матрица и сериализация JSON Schema для Dental Tool Arsenal.
 *
 * Поддерживает три профиля выполнения:
 * - "web_browser": безопасный режим браузера (CRM, клинические расчеты, UI-триггеры).
 * - "desktop_native": режим локального десктопного приложения/ПК (запуск просмотрщиков VATECH/Planmeca, чтение файлов, порты).
 * - "android_capacitor": мобильное приложение Android (Capacitor; CRM/клиника и мобильные возможности, но без ФС/процессов ПК).
 */

import type { ToothNotation } from "@dental/shared/intl";
import { z } from "zod";
import type { db } from "../../db/client.js";
import type { TenantDb } from "../../db/rls.js";

export type AgentRuntimeMode = "web_browser" | "desktop_native" | "android_capacitor";

export interface OpenAIFunctionDefinition {
	name: string;
	description: string;
	parameters: Record<string, unknown>;
}

export interface OpenAIToolDefinition {
	type: "function";
	function: OpenAIFunctionDefinition;
}

export interface CopilotScreenContext {
	view?: string | undefined;
	viewLabel?: string | undefined;
	userRole?: string | undefined;
	clinicMode?: string | undefined;
	isSoloDoctor?: boolean | undefined;
	clinicTimezone?: string | undefined;
	todayDateKey?: string | undefined;
	patientBirthDate?: string | undefined;
	activeDoctor?: string | undefined;
	todayScheduleSummary?: string | undefined;
	toothFormula?: Record<string, string> | undefined;
	diagnosesByTooth?: Record<string, string> | undefined;
	clinicalEmkContext?: {
		complaints?: string | undefined;
		anamnesis?: string | undefined;
		objectiveStatus?: string | undefined;
		diagnosis?: string | undefined;
		treatmentPlan?: string | undefined;
		recommendations?: string | undefined;
	} | undefined;
}

export interface DentalToolContext {
	organizationId: string;
	userId?: string | undefined;
	doctorId?: string | undefined;
	patientId?: string | undefined;
	activeVisitId?: string | undefined;
	activeTooth?: number | null | undefined;
	runtimeMode?: AgentRuntimeMode | undefined;
	localDropzonePath?: string | undefined;
	patientAllergies?: string[] | undefined;
	somaticHistory?: string[] | string | undefined;
	undoBatchId?: string | undefined;
	copilotSessionId?: string | undefined;
	userRole?: string | undefined;
	clinicMode?: string | undefined;
	clinicTimezone?: string | undefined;
	uiContext?: CopilotScreenContext | undefined;
	branchId?: string | undefined;
	workstationId?: string | undefined;
	hookExecutionDepth?: number | undefined;
	untrustedDataTainted?: boolean | undefined;
	db?: TenantDb | typeof db | undefined;
	allowLocalExecution?: boolean | undefined;
	requireConfirmation?: boolean | undefined;
	/** Active clinic tooth numbering notation for doctor input/display ("fdi" | "universal" | "palmer"). DB always stores canonical FDI. */
	toothNotation?: ToothNotation | undefined;
	/** Preferred staff interface/response locale (e.g. "ru-RU", "en-US", "kk-KZ", "ar-AE"). */
	responseLocale?: string | undefined;
	/** Preferred patient output locale for estimates/memos/documents. */
	patientOutputLocale?: string | undefined;
}

export type AnyDentalToolEntry = DentalToolEntry<z.ZodTypeAny, unknown>;

export interface DentalToolEntry<
	TSchema extends z.ZodTypeAny = z.ZodTypeAny,
	TResult = unknown,
> {
	name: string;
	description: string;
	schema: TSchema;
	supportedModes: readonly AgentRuntimeMode[];
	definition: OpenAIToolDefinition;
	destructive?: boolean;
	titleRu?: string;
	handler(
		args: z.infer<TSchema>,
		context: DentalToolContext,
	): Promise<TResult>;
}

/**
 * Конвертер Zod-схем в JSON Schema для OpenAI Function Calling
 */
export function zodToJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
	if (schema instanceof z.ZodObject) {
		const shape = schema.shape;
		const properties: Record<string, unknown> = {};
		const required: string[] = [];

		for (const [key, propSchema] of Object.entries(shape)) {
			if (!(propSchema instanceof z.ZodType)) continue;
			let current: z.ZodTypeAny = propSchema;
			let isOptional = false;

			if (current instanceof z.ZodOptional) {
				isOptional = true;
				current = current.unwrap();
			} else if (current instanceof z.ZodNullable) {
				isOptional = true;
				current = current.unwrap();
			} else if (current instanceof z.ZodDefault) {
				isOptional = true;
				current = current._def.innerType;
			}

			if (!isOptional) {
				required.push(key);
			}

			properties[key] = zodToJsonSchema(current);
		}

		return {
			type: "object",
			properties,
			required,
			additionalProperties: false,
		};
	}

	if (schema instanceof z.ZodString) {
		const result: Record<string, unknown> = { type: "string" };
		if (schema.description) result.description = schema.description;
		return result;
	}

	if (schema instanceof z.ZodNumber) {
		const result: Record<string, unknown> = { type: "number" };
		if (schema.description) result.description = schema.description;
		return result;
	}

	if (schema instanceof z.ZodBoolean) {
		const result: Record<string, unknown> = { type: "boolean" };
		if (schema.description) result.description = schema.description;
		return result;
	}

	if (schema instanceof z.ZodEnum) {
		return {
			type: "string",
			enum: schema._def.values,
			...(schema.description ? { description: schema.description } : {}),
		};
	}

	if (schema instanceof z.ZodArray) {
		return {
			type: "array",
			items: zodToJsonSchema(schema.element),
			...(schema.description ? { description: schema.description } : {}),
		};
	}

	if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) {
		return zodToJsonSchema(schema.unwrap());
	}

	if (schema instanceof z.ZodRecord) {
		return {
			type: "object",
			additionalProperties: zodToJsonSchema(schema.valueSchema),
			...(schema.description ? { description: schema.description } : {}),
		};
	}

	if (schema instanceof z.ZodLiteral) {
		return {
			type: typeof schema.value,
			enum: [schema.value],
			...(schema.description ? { description: schema.description } : {}),
		};
	}

	if (schema instanceof z.ZodUnion) {
		return {
			anyOf: schema._def.options.map((opt: z.ZodTypeAny) =>
				zodToJsonSchema(opt),
			),
			...(schema.description ? { description: schema.description } : {}),
		};
	}

	if (schema instanceof z.ZodUnknown || schema instanceof z.ZodAny) {
		return {
			type: "object",
			...(schema.description ? { description: schema.description } : {}),
		};
	}

	return { type: "string" };
}

export function createOpenAIToolDefinition(
	name: string,
	description: string,
	schema: z.ZodTypeAny,
): OpenAIToolDefinition {
	return {
		type: "function",
		function: {
			name,
			description,
			parameters: zodToJsonSchema(schema),
		},
	};
}
