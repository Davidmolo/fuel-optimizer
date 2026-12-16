import dotenv from "dotenv";
import path from "path";
import mongoose from "mongoose";

dotenv.config({ path: path.resolve(__dirname, "../.env.local") });

async function main() {
  await mongoose.connect(process.env.MONGODB_URI!);
  const runs = await mongoose.connection.db!
    .collection("jobruns")
    .find({ jobId: "trimble.trip-status" })
    .sort({ queuedAt: -1 })
    .limit(10)
    .toArray();

  console.log(
    JSON.stringify(
      runs.map((r) => ({
        status: r.status,
        trigger: r.trigger,
        queuedAt: r.queuedAt,
        skip: r.skipReason,
        ms: r.durationMs,
      })),
      null,
      2,
    ),
  );

  await mongoose.disconnect();
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
