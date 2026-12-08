-- CB管理の部署・担当者(CL名)が空の案件に、ET実績の同じ店舗名の「部署」「CL」を入れる(要望)。
-- 店舗名の完全一致(前後の空白は無視)。新しい月のETを優先。人が入れた値は上書きしない。
UPDATE "CbCase" c SET "department" = s.v
FROM (
  SELECT DISTINCT ON (btrim(e."values"->>'店舗名')) btrim(e."values"->>'店舗名') AS name, btrim(e."values"->>'部署') AS v
  FROM "EtEntry" e
  WHERE e."deletedAt" IS NULL AND btrim(coalesce(e."values"->>'店舗名', '')) <> '' AND btrim(coalesce(e."values"->>'部署', '')) <> ''
  ORDER BY btrim(e."values"->>'店舗名'), e."periodMonth" DESC, e."createdAt" DESC
) s
WHERE c."deletedAt" IS NULL AND coalesce(c."department", '') = '' AND btrim(c."caseName") = s.name;

UPDATE "CbCase" c SET "closer" = s.v
FROM (
  SELECT DISTINCT ON (btrim(e."values"->>'店舗名')) btrim(e."values"->>'店舗名') AS name, btrim(e."values"->>'CL') AS v
  FROM "EtEntry" e
  WHERE e."deletedAt" IS NULL AND btrim(coalesce(e."values"->>'店舗名', '')) <> '' AND btrim(coalesce(e."values"->>'CL', '')) <> ''
  ORDER BY btrim(e."values"->>'店舗名'), e."periodMonth" DESC, e."createdAt" DESC
) s
WHERE c."deletedAt" IS NULL AND coalesce(c."closer", '') = '' AND btrim(c."caseName") = s.name;
