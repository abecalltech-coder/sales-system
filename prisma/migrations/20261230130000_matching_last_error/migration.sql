-- マッチング実績(要望): エラー修正後の再申請待ちを見分けるため、CSVを貼り直しても前回までのエラー内容を残す
ALTER TABLE "MatchingCsvRow" ADD COLUMN "lastError" TEXT NOT NULL DEFAULT '';
ALTER TABLE "MatchingCsvRow" ADD COLUMN "lastErrorAt" TIMESTAMP(3);
