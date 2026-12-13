// === LIFECYCLE WORKER =====================================================
//
// Two jobs share one queue:
//
//   "lifecycle-scan"      the daily scan that keeps UserLifecycle current.
//   "lifecycle-dispatch"  the tick that may SEND a lifecycle message.
//
// The scan sends nothing. It exists so the platform always knows who is
// lapsing, even while the messaging switch is off — knowing and writing are
// different permissions, and the switch only controls the second.
//
// The dispatch tick is the ONLY thing that can send a lifecycle message, and
// it checks LIFECYCLE_MESSAGING_ENABLED itself before it does anything. The
// flag is therefore safe to flip at runtime: turning it on starts the traffic
// on the next tick, turning it off stops it on the next tick, and neither
// needs a redeploy.
import { Worker } from "bullmq";
import { redis } from "../lib/redis.js";
import { logger } from "../lib/logger.js";
import { env } from "../config/env.js";
import { lifecycleQueue } from "./queues.js";
import { refreshAllLifecycles } from "../lib/engagement/lifecycle.service.js";
import { dispatchLifecycleMessages } from "../lib/engagement/lifecycle.messaging.js";

export const lifecycleWorker = new Worker(
  lifecycleQueue.name,
  async (job) => {
    if (job.name === "lifecycle-dispatch") {
      return dispatchLifecycleMessages();
    }
    return refreshAllLifecycles();
  },
  { connection: redis },
);

lifecycleWorker.on("failed", (job, err) => {
  logger.error({ err, jobId: job?.id, jobName: job?.name }, "Lifecycle job failed");
});

/** BullMQ deduplicates by jobId, so running this on every boot is safe. */
export async function scheduleLifecycleJob() {
  await lifecycleQueue.add(
    "lifecycle-scan",
    {},
    {
      repeat: { pattern: env.LIFECYCLE_SCAN_CRON },
      jobId: "lifecycle-scan-periodic",
      removeOnComplete: 20,
      removeOnFail: 20,
    },
  );

  // The dispatch tick runs often enough that a message deferred by quiet
  // hours goes out shortly after the quiet window closes, and often enough
  // that the 24-hour allowance is enforced rather than merely intended.
  await lifecycleQueue.add(
    "lifecycle-dispatch",
    {},
    {
      repeat: { pattern: env.LIFECYCLE_DISPATCH_CRON },
      jobId: "lifecycle-dispatch-periodic",
      removeOnComplete: 20,
      removeOnFail: 20,
    },
  );
}
