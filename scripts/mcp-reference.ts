import { writeFileSync } from "node:fs";
import { reference } from "../packages/mcp/reference";

writeFileSync("docs/mcp/tools.md", reference());
