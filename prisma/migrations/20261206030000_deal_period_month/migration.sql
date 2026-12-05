-- 案件(Deal)に「何月シートか」を持たせる(ET実績の一括投入で月を選べるように)。
-- これまでの案件は作成日(JST)の月にしておく。
ALTER TABLE "Deal" ADD COLUMN "periodMonth" TEXT;
UPDATE "Deal" SET "periodMonth" = to_char("createdAt" AT TIME ZONE 'Asia/Tokyo', 'YYYY-MM');
CREATE INDEX "Deal_periodMonth_idx" ON "Deal"("periodMonth");
