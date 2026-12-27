import { sql } from "drizzle-orm";
import {
	index,
	jsonb,
	pgTable,
	text,
	timestamp,
	uuid,
} from "drizzle-orm/pg-core";
import { organizations } from "./auth.js";

export type KnowledgeCategory =
	| "price_804n"
	| "clinical_protocol"
	| "patient_ehr"
	| "memo";

/**
 * clinical_knowledge_embeddings — Knowledge base for clinical RAG, 804n nomenclature,
 * clinical protocols, and patient EHR memory.
 * Stored as nullable jsonb number[] to match native Windows PostgreSQL 18.4 (no pgvector extension).
 */
export const clinicalKnowledgeEmbeddings = pgTable(
	"clinical_knowledge_embeddings",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		organizationId: uuid("organization_id")
			.notNull()
			// SAFE CASCADE: rebuildable RAG vector embedding index
			.references(() => organizations.id, { onDelete: "cascade" }),
		category: text("category").notNull().$type<KnowledgeCategory>(),
		title: text("title").notNull(),
		content: text("content").notNull(),
		embedding: jsonb("embedding").$type<number[] | null>(),
		metadata: jsonb("metadata").notNull().default(sql`'{}'::jsonb`),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgIdx: index("clinical_knowledge_embeddings_org_idx").on(t.organizationId),
		orgCategoryIdx: index("clinical_knowledge_embeddings_org_category_idx").on(
			t.organizationId,
			t.category,
		),
	}),
);
