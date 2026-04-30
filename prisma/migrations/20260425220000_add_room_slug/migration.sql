-- AlterTable
ALTER TABLE "Room" ADD COLUMN "slug" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Room_slug_key" ON "Room"("slug");
