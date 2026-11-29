-- In-flight send marker for a Gate withdrawal attempt (first send or replay).
ALTER TABLE "GateWithdrawalAttempt" ADD COLUMN IF NOT EXISTS "lastSendAt" TIMESTAMP(3);
