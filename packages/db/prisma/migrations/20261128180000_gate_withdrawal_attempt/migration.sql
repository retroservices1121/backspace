CREATE TABLE IF NOT EXISTS "GateWithdrawalAttempt" (
    "id" TEXT NOT NULL,
    "userId" BIGINT NOT NULL,
    "activeUserId" BIGINT,
    "state" TEXT NOT NULL,
    "network" TEXT NOT NULL,
    "terms" JSONB NOT NULL,
    "previewExpiresAt" TIMESTAMP(3) NOT NULL,
    "bindingExpiresAt" TIMESTAMP(3),
    "gateTimestamp" BIGINT,
    "typedDataHash" TEXT,
    "signatureHash" TEXT,
    "eventId" TEXT,
    "gateStatus" INTEGER,
    "submittedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GateWithdrawalAttempt_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "GateWithdrawalAttempt_activeUserId_key" ON "GateWithdrawalAttempt"("activeUserId");
CREATE INDEX IF NOT EXISTS "GateWithdrawalAttempt_userId_createdAt_idx" ON "GateWithdrawalAttempt"("userId", "createdAt");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'GateWithdrawalAttempt_userId_fkey'
          AND conrelid = '"GateWithdrawalAttempt"'::regclass
    ) THEN
        ALTER TABLE "GateWithdrawalAttempt" ADD CONSTRAINT "GateWithdrawalAttempt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
