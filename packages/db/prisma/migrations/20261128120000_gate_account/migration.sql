CREATE TABLE "GateAccount" (
    "id" BIGSERIAL NOT NULL,
    "userId" BIGINT NOT NULL,
    "chain" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "gateUserId" TEXT,
    "brokerUid" TEXT,
    "projectId" TEXT,
    "registeredAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT false,
    "signerProvider" TEXT NOT NULL DEFAULT 'cdp',

    CONSTRAINT "GateAccount_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "GateAccount_chain_address_key" ON "GateAccount"("chain", "address");
CREATE UNIQUE INDEX "GateAccount_userId_chain_key" ON "GateAccount"("userId", "chain");
CREATE INDEX "GateAccount_userId_idx" ON "GateAccount"("userId");

ALTER TABLE "GateAccount" ADD CONSTRAINT "GateAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
