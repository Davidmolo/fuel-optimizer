/**
 * Mark active job runs failed (ops recovery when a worker dies mid-run).
 *
 * Usage:
 *   node scripts/mark-job-run-failed.mjs relay.transactions
 */
import dotenv from "dotenv";
import mongoose from "mongoose";

const jobId = process.argv[2];
if (!jobId) {
  console.error("Usage: node scripts/mark-job-run-failed.mjs <jobId>");
  process.exit(1);
}

dotenv.config({ path: ".env.prod" });
if (!process.env.MONGODB_URI) {
  dotenv.config({ path: ".env.local" });
}

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error("MONGODB_URI not configured");
  process.exit(1);
}

await mongoose.connect(uri);
const collection = mongoose.connection.collection("jobruns");
const now = new Date();
const result = await collection.updateMany(
  { jobId, status: { $in: ["queued", "running"] } },
  {
    $set: {
      status: "failed",
      finishedAt: now,
      error: "Manually cleared stuck run",
    },
  },
);
console.log(`Updated ${result.modifiedCount} run(s) for ${jobId}`);
await mongoose.disconnect();