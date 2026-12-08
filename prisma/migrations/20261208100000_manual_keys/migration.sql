-- 手打ちで直した項目名の記録(トス/アポ/ET実績。一括投入で入れ直しても手打ちを優先するため)。
ALTER TABLE "TossCase" ADD COLUMN "manualKeys" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "Appointment" ADD COLUMN "manualKeys" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "EtEntry" ADD COLUMN "manualKeys" JSONB NOT NULL DEFAULT '[]';
