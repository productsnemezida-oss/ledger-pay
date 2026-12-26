import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
const secret = () => randomBytes(32).toString("hex");
writeFileSync(".env", "JWT_SECRET=" + secret() + "\nDB_PASSWORD=" + secret() + "\n", {
  flag: "wx",
  mode: 0o600,
});
