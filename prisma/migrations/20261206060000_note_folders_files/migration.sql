-- ノートのフォルダとファイル添付
ALTER TABLE "Memo" ADD COLUMN "folderId" TEXT;

CREATE TABLE "MemoFolder" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),
    CONSTRAINT "MemoFolder_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "MemoFolder_userId_idx" ON "MemoFolder"("userId");

CREATE TABLE "NoteFile" (
    "id" TEXT NOT NULL,
    "memoId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "NoteFile_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "NoteFile_memoId_idx" ON "NoteFile"("memoId");
