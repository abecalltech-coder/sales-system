-- ET実績の解約金補填から自動作成したCB案件の元(重複作成を防ぐ)
ALTER TABLE "CbCase" ADD COLUMN "sourceKey" TEXT;
CREATE UNIQUE INDEX "CbCase_sourceKey_key" ON "CbCase"("sourceKey");
