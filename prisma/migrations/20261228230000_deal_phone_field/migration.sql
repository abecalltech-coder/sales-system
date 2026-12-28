-- 案件管理の電話番号列(要望): 既存の「連絡先」列(contact。アポ実績の店舗連絡先が入る)を電話番号として使う。
-- 無効にされていても表示に戻し、見出しを「電話番号」にそろえる(名前を変えていた場合は触らない)
UPDATE "DealField" SET "active" = true WHERE "fieldKey" = 'contact';
UPDATE "DealField" SET "label" = '電話番号' WHERE "fieldKey" = 'contact' AND "label" = '連絡先';
-- 本番で「連絡先」列が列管理から削除されていて無い場合は、電話番号として作り直す
INSERT INTO "DealField" ("id","fieldKey","label","dataType","order","active","createdAt","updatedAt")
SELECT gen_random_uuid(),'contact','電話番号','TEXT',111,true,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "DealField" WHERE "fieldKey" = 'contact');
