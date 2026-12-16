import { eq } from "drizzle-orm";
import type { TenantDb } from "./client.js";
import { landingFieldMappings } from "./schema.js";

export async function getLandingFieldMappingsFromDb(
	orgId: string,
	targetDb: TenantDb,
) {
	return targetDb
		.select()
		.from(landingFieldMappings)
		.where(eq(landingFieldMappings.organizationId, orgId));
}
