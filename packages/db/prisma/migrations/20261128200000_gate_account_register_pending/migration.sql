-- In-flight users/register marker for a Gate wallet reservation.
ALTER TABLE "GateAccount" ADD COLUMN IF NOT EXISTS "registerToken" TEXT,
ADD COLUMN IF NOT EXISTS "registerPendingUntil" TIMESTAMP(3);
