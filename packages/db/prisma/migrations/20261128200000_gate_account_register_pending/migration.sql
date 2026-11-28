-- In-flight users/register marker for a Gate wallet reservation.
ALTER TABLE "GateAccount" ADD COLUMN "registerToken" TEXT,
ADD COLUMN "registerPendingUntil" TIMESTAMP(3);
