-- Posts keep only Gate's stable identifier. Market metadata remains live.
ALTER TABLE "Post" ADD COLUMN IF NOT EXISTS "gateMarketId" TEXT;
CREATE INDEX IF NOT EXISTS "Post_gateMarketId_idx" ON "Post"("gateMarketId");
