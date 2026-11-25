import path from "node:path";
import { openDatabase } from "./helpers.js";

const file = process.env.MAITIAN_DB || path.resolve(process.cwd(), "data", "maitian.db");
openDatabase(file);
console.log(`[maitian/db] migrated: ${file}`);
