import pg from "pg";
import { config } from "../config.ts";

// One shared connection pool for the whole API.
export const pool = new pg.Pool({ connectionString: config.databaseUrl });
