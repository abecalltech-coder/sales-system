-- マッチング実績(要望): 毎日貼るCSVの保存先と、タブ「マッチング実績」(ET実績の次)
CREATE TABLE "MatchingCsvRow" (
    "contractCode" TEXT NOT NULL,
    "applicationNo" TEXT NOT NULL,
    "supplyPointNo" TEXT NOT NULL DEFAULT '',
    "values" JSONB NOT NULL DEFAULT '{}',
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MatchingCsvRow_pkey" PRIMARY KEY ("contractCode")
);
CREATE INDEX "MatchingCsvRow_applicationNo_idx" ON "MatchingCsvRow"("applicationNo");
CREATE INDEX "MatchingCsvRow_supplyPointNo_idx" ON "MatchingCsvRow"("supplyPointNo");

-- タブを絞っている役職は、ET実績が見える役職にだけ新しいタブも出す
UPDATE "Role"
  SET "visibleTabs" = "visibleTabs" || '["/matching"]'::jsonb
  WHERE "visibleTabs" IS NOT NULL AND jsonb_typeof("visibleTabs") = 'array'
    AND "visibleTabs" @> '["/contracts"]'::jsonb
    AND NOT ("visibleTabs" @> '["/matching"]'::jsonb);
