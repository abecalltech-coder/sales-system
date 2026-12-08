-- ET実績の「解約金補填（エネパル）」から自動作成したCB案件を一覧から外す(要望: エネパルは反映しない・過去分も消してよい)。
-- 人が登録した案件(sourceKey が無いもの)は触らない。論理削除。
UPDATE "CbCase" SET "deletedAt" = NOW() WHERE "sourceKey" LIKE 'et:%:enepal' AND "deletedAt" IS NULL;
