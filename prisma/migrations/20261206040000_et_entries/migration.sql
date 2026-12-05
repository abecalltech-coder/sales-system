-- ET実績(月ごとのシート。1行=1地点)。
CREATE TABLE "EtEntry" (
    "id" TEXT NOT NULL,
    "periodMonth" TEXT NOT NULL,
    "values" JSONB NOT NULL DEFAULT '{}',
    "manualOrder" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "deletedAt" TIMESTAMP(3),
    CONSTRAINT "EtEntry_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "EtEntry_periodMonth_idx" ON "EtEntry"("periodMonth");
CREATE INDEX "EtEntry_deletedAt_idx" ON "EtEntry"("deletedAt");

-- ET実績の進捗の色(マスタ管理「ET実績」で変えられる)
INSERT INTO "StatusMaster" ("id","category","internalCode","displayName","color","order","active") VALUES
  (gen_random_uuid(),'ET_PROGRESS','ET_ET','ET','#4a86e8',10,true),
  (gen_random_uuid(),'ET_PROGRESS','ET_CONTRACTED','成約','#c9daf8',20,true)
ON CONFLICT ("category","internalCode") DO NOTHING;
