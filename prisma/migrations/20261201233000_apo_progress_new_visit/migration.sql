-- アポ実績の進捗「新規」と「新規訪問」を「新規訪問」(internalCode PROG_NEW_VISIT)に統一し、色は白にする。
-- 別に作られていた「新規」「新規訪問」は、案件の進捗を PROG_NEW_VISIT に付け替えてから削除する。
UPDATE "Appointment"
SET "progressStatusId" = (SELECT "id" FROM "StatusMaster" WHERE "category" = 'APPOINTMENT_PROGRESS' AND "internalCode" = 'PROG_NEW_VISIT' LIMIT 1)
WHERE "progressStatusId" IN (
    SELECT "id" FROM "StatusMaster"
    WHERE "category" = 'APPOINTMENT_PROGRESS' AND "internalCode" <> 'PROG_NEW_VISIT' AND "displayName" IN ('新規', '新規訪問')
  )
  AND EXISTS (SELECT 1 FROM "StatusMaster" WHERE "category" = 'APPOINTMENT_PROGRESS' AND "internalCode" = 'PROG_NEW_VISIT');

DELETE FROM "StatusMaster"
WHERE "category" = 'APPOINTMENT_PROGRESS' AND "internalCode" <> 'PROG_NEW_VISIT' AND "displayName" IN ('新規', '新規訪問')
  AND EXISTS (SELECT 1 FROM "StatusMaster" WHERE "category" = 'APPOINTMENT_PROGRESS' AND "internalCode" = 'PROG_NEW_VISIT');

UPDATE "StatusMaster" SET "displayName" = '新規訪問', "color" = '#ffffff'
WHERE "category" = 'APPOINTMENT_PROGRESS' AND "internalCode" = 'PROG_NEW_VISIT';
