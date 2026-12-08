-- CB管理に 部署・担当者(CL名)の列を追加。
ALTER TABLE "CbCase" ADD COLUMN "department" TEXT;
ALTER TABLE "CbCase" ADD COLUMN "closer" TEXT;
