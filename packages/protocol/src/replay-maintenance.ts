export interface ReplayMaintenanceStatus {
  status: "idle" | "running" | "complete" | "cancelled" | "failed";
  totalGames: number; completedGames: number; failedGames: number; frames: number;
  beforeBytes: number; afterBytes: number; startedAt?: string; completedAt?: string; error?: string;
}
