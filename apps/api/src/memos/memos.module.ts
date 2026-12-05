import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Patch, Post, Res } from '@nestjs/common';
import { Response } from 'express';
import { IsBoolean, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../auth/types';

class SaveMemoDto {
  @IsOptional() @IsString() @MaxLength(200) title?: string;
  @IsOptional() @IsString() @MaxLength(100_000) body?: string;
  @IsOptional() @IsBoolean() pinned?: boolean;
  // フォルダ(要望)。null でフォルダから出す
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsString() folderId?: string | null;
}

class SaveFolderDto {
  @IsString() @MaxLength(100) name!: string;
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsString() parentId?: string | null;
}

/** ノートに貼るファイル(要望: エクセル・PDFなども)。中身は base64 で受け取る */
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_FILES_PER_MEMO = 20;
class AddFileDto {
  @IsString() memoId!: string;
  @IsString() @MaxLength(255) name!: string;
  @IsString() @MaxLength(150) mimeType!: string;
  @IsString() @MaxLength(15_000_000) data!: string;
}

/** メモ(要望: 題名ごとにいろいろな内容を残せる)。自分のメモだけ見られる */
@Injectable()
class MemosService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string) {
    const memos = await this.prisma.memo.findMany({
      where: { userId, deletedAt: null },
      orderBy: [{ pinned: 'desc' }, { updatedAt: 'desc' }],
    });
    // 貼った画像(要望)。中身は <img> で note-images から読むので、ここでは ID だけ返す
    const images = await this.prisma.noteImage.findMany({
      where: { ownerType: 'MEMO', ownerId: { in: memos.map((m) => m.id) } },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, ownerId: true },
    });
    const files = await this.prisma.noteFile.findMany({
      where: { memoId: { in: memos.map((m) => m.id) } },
      orderBy: { createdAt: 'asc' },
      select: { id: true, memoId: true, name: true, size: true, mimeType: true },
    });
    return memos.map((m) => ({
      ...m,
      imageIds: images.filter((i) => i.ownerId === m.id).map((i) => i.id),
      files: files.filter((f) => f.memoId === m.id),
    }));
  }

  listFolders(userId: string) {
    return this.prisma.memoFolder.findMany({ where: { userId, deletedAt: null }, orderBy: { createdAt: 'asc' } });
  }

  async createFolder(userId: string, name: string, parentId?: string | null) {
    if (parentId) await this.ownFolder(parentId, userId);
    return this.prisma.memoFolder.create({ data: { userId, name: name.trim() || '新しいフォルダ', parentId: parentId ?? null } });
  }

  private async ownFolder(id: string, userId: string) {
    const f = await this.prisma.memoFolder.findFirst({ where: { id, userId, deletedAt: null } });
    if (!f) throw new NotFoundException('フォルダが見つかりません');
    return f;
  }

  async renameFolder(id: string, userId: string, name: string) {
    await this.ownFolder(id, userId);
    return this.prisma.memoFolder.update({ where: { id }, data: { name: name.trim() || '新しいフォルダ' } });
  }

  /** フォルダを消しても中のノート・フォルダは消さず、ひとつ上のフォルダ(無ければ一番上)へ移す */
  async removeFolder(id: string, userId: string) {
    const folder = await this.ownFolder(id, userId);
    await this.prisma.memo.updateMany({ where: { userId, folderId: id }, data: { folderId: folder.parentId } });
    await this.prisma.memoFolder.updateMany({ where: { userId, parentId: id, deletedAt: null }, data: { parentId: folder.parentId } });
    await this.prisma.memoFolder.update({ where: { id }, data: { deletedAt: new Date() } });
    return { ok: true };
  }

  async addFile(dto: AddFileDto, userId: string) {
    await this.own(dto.memoId, userId);
    const count = await this.prisma.noteFile.count({ where: { memoId: dto.memoId } });
    if (count >= MAX_FILES_PER_MEMO) throw new BadRequestException(`ファイルは1つのノートに${MAX_FILES_PER_MEMO}個までです`);
    const buf = Buffer.from(dto.data, 'base64');
    if (buf.length === 0) throw new BadRequestException('ファイルが空です');
    if (buf.length > MAX_FILE_BYTES) throw new BadRequestException('ファイルは10MBまでです');
    return this.prisma.noteFile.create({
      data: { memoId: dto.memoId, name: dto.name.trim() || 'ファイル', mimeType: dto.mimeType || 'application/octet-stream', size: buf.length, data: buf, createdBy: userId },
      select: { id: true, memoId: true, name: true, size: true, mimeType: true },
    });
  }

  async getFile(id: string, userId: string) {
    const f = await this.prisma.noteFile.findUnique({ where: { id } });
    if (!f) throw new NotFoundException('ファイルが見つかりません');
    await this.own(f.memoId, userId);
    return f;
  }

  async removeFile(id: string, userId: string) {
    const f = await this.getFile(id, userId);
    await this.prisma.noteFile.delete({ where: { id: f.id } });
    return { ok: true };
  }

  create(userId: string, dto: SaveMemoDto) {
    return this.prisma.memo.create({
      data: { userId, title: dto.title?.trim() || '無題のノート', body: dto.body ?? '', pinned: dto.pinned ?? false, folderId: dto.folderId ?? null },
    });
  }

  private async own(id: string, userId: string) {
    const m = await this.prisma.memo.findFirst({ where: { id, deletedAt: null } });
    if (!m) throw new NotFoundException('メモが見つかりません');
    if (m.userId !== userId) throw new ForbiddenException('自分のメモだけ編集できます');
    return m;
  }

  async update(id: string, userId: string, dto: SaveMemoDto) {
    await this.own(id, userId);
    return this.prisma.memo.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() || '無題のノート' } : {}),
        ...(dto.body !== undefined ? { body: dto.body } : {}),
        ...(dto.pinned !== undefined ? { pinned: dto.pinned } : {}),
        ...(dto.folderId !== undefined ? { folderId: dto.folderId } : {}),
      },
    });
  }

  async remove(id: string, userId: string) {
    await this.own(id, userId);
    await this.prisma.memo.update({ where: { id }, data: { deletedAt: new Date() } });
    return { ok: true };
  }
}

@Controller('memos')
class MemosController {
  constructor(private readonly memos: MemosService) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.memos.list(user.id);
  }

  @Get('folders')
  listFolders(@CurrentUser() user: AuthenticatedUser) {
    return this.memos.listFolders(user.id);
  }

  @Post('folders')
  createFolder(@Body() dto: SaveFolderDto, @CurrentUser() user: AuthenticatedUser) {
    return this.memos.createFolder(user.id, dto.name, dto.parentId);
  }

  @Patch('folders/:id')
  renameFolder(@Param('id') id: string, @Body() dto: SaveFolderDto, @CurrentUser() user: AuthenticatedUser) {
    return this.memos.renameFolder(id, user.id, dto.name);
  }

  @Delete('folders/:id')
  removeFolder(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.memos.removeFolder(id, user.id);
  }

  @Post('files')
  addFile(@Body() dto: AddFileDto, @CurrentUser() user: AuthenticatedUser) {
    return this.memos.addFile(dto, user.id);
  }

  /** ファイルのダウンロード(自分のノートのものだけ) */
  @Get('files/:id')
  async getFile(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser, @Res() res: Response) {
    const f = await this.memos.getFile(id, user.id);
    res.setHeader('Content-Type', f.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(Buffer.from(f.data));
  }

  @Delete('files/:id')
  removeFile(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.memos.removeFile(id, user.id);
  }

  @Post()
  create(@Body() dto: SaveMemoDto, @CurrentUser() user: AuthenticatedUser) {
    return this.memos.create(user.id, dto);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: SaveMemoDto, @CurrentUser() user: AuthenticatedUser) {
    return this.memos.update(id, user.id, dto);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.memos.remove(id, user.id);
  }
}

@Module({ providers: [MemosService], controllers: [MemosController] })
export class MemosModule {}
