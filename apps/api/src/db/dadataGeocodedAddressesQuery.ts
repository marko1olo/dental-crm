import { eq } from "drizzle-orm";
import type { TenantDb } from "./client.js";
import { dadataGeocodedAddresses } from "./schema.js";

export async function getDadataGeocodedAddressesFromDb(
	orgId: string,
	targetDb: TenantDb,
) {
	return targetDb
		.select()
		.from(dadataGeocodedAddresses)
		.where(eq(dadataGeocodedAddresses.organizationId, orgId));
}
