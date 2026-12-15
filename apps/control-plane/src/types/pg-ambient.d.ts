declare module "pg" {
	export type QueryResultRow = Record<string, unknown>;

	export interface QueryResult<R extends QueryResultRow = QueryResultRow> {
		readonly rows: R[];
		readonly rowCount: number | null;
	}

	export interface PoolConfig {
		readonly connectionString?: string | undefined;
		readonly max?: number | undefined;
		readonly idleTimeoutMillis?: number | undefined;
		readonly connectionTimeoutMillis?: number | undefined;
		readonly statement_timeout?: number | undefined;
		readonly options?: string | undefined;
	}

	export interface PoolClient {
		query<R extends QueryResultRow = QueryResultRow>(
			text: string,
			values?: readonly unknown[],
		): Promise<QueryResult<R>>;
		release(err?: Error | boolean): void;
	}

	export class Pool {
		constructor(config?: PoolConfig);
		query<R extends QueryResultRow = QueryResultRow>(
			text: string,
			values?: readonly unknown[],
		): Promise<QueryResult<R>>;
		connect(): Promise<PoolClient>;
		end(): Promise<void>;
		on(event: "error", listener: (err: Error, client: PoolClient) => void): this;
	}

	const pgDefault: {
		readonly Pool: typeof Pool;
	};
	export default pgDefault;
}
