import { pruneExpiredRecords } from "./db";
import { isDatabaseReady } from "./init-db";

const MAINTENANCE_INTERVAL_MS = 60 * 60 * 1000;

let maintenanceTimer: NodeJS.Timeout | undefined;

export async function runMaintenance(): Promise<void> {
  if (!isDatabaseReady()) return;
  const removed = await pruneExpiredRecords();
  if (removed.sessions > 0 || removed.resetTokens > 0) {
    console.log(
      `[DecoDoc Server] Pruned ${removed.sessions} expired sessions and ${removed.resetTokens} reset tokens`
    );
  }
}

/** Runs cleanup now and then hourly. The timer is unref'd so it never holds the process open. */
export function startMaintenanceLoop(): void {
  if (maintenanceTimer) return;
  const tick = () => {
    void runMaintenance().catch((error) => {
      console.error("Scheduled database cleanup failed:", error);
    });
  };
  tick();
  maintenanceTimer = setInterval(tick, MAINTENANCE_INTERVAL_MS);
  maintenanceTimer.unref();
}

export function stopMaintenanceLoop(): void {
  if (!maintenanceTimer) return;
  clearInterval(maintenanceTimer);
  maintenanceTimer = undefined;
}
