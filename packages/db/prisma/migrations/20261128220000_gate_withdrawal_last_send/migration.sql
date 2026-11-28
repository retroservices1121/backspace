-- In-flight send marker for a Gate withdrawal attempt (first send or replay).
ALTER TABLE "GateWithdrawalAttempt" ADD COLUMN "lastSendAt" TIMESTAMP(3);
