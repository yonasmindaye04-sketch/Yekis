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
// The dispatch tick is the ONLY thing that can send a lifecycle message. It
// first checks the default-off env fallback (LIFECYCLE_MESSAGING_ENABLED),
// then reads the runtime pause and per-template switches from Postgres on
// every tick (through a short cache). If the pause state cannot be read it
// does NOT send. Pausing globally or disabling a template is an audited staff
// action stored in the LifecycleControl table and takes effect without a
// redeploy; the env flag remains the default-off fallback. Neither touches
// transactional mail.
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
