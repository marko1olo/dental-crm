import { z } from "zod";

export const signTreatmentPlanPepSchema = z.object({
	action: z.enum(["request_code", "confirm"]).default("confirm"),
	method: z.enum(["sms", "qr_touch", "paper"]).default("sms"),
	phone: z.string().trim().optional(),
	code: z.string().trim().optional(),
	signerName: z.string().trim().optional(),
	signatureBase64: z.string().trim().optional(),
}).strict();
