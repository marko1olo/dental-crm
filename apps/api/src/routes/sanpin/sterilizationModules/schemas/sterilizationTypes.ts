import type { z } from "zod";
import type {
	quickNormCycleSchema,
	sanpinCycleCreateSchema,
} from "./sterilizationBodySchemas.js";

export type QuickNormCycleInput = z.infer<typeof quickNormCycleSchema>;
export type SanpinCycleCreateBody = z.infer<typeof sanpinCycleCreateSchema>;
