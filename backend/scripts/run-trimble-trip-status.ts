import dotenv from "dotenv";
import path from "path";
import { connectDatabase } from "../src/config/database";
import { runManualJob } from "../src/modules/jobs/jobs.service";

dotenv.config({ path: path.resolve(__dirname, "../.env.local") });

async function main() {
  await connectDatabase();
  const run = await runManualJob("trimble.trip-status");
  console.log(JSON.stringify(run, null, 2));
}

void main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
