import { IsArray, IsInt, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import {
  Body,
  CanActivate,
  Controller,
  Delete,
  ExecutionContext,
  ForbiddenException,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../auth/types';

/** HP制作情報のタブ(ユーザー管理の「役職ごとのタブ表示」で出し入れする) */
const HP_TAB = '/hp-projects';

interface HpField {
  key: string;
  label: string;
  hint: string;
  /** 入力欄に薄く出す記入例 */
  example: string;
}

/** テンプレートの項目を整える(キーが無ければ振る。ラベルが空の行は捨てる) */
const cleanFields = (raw: unknown): HpField[] => {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: HpField[] = [];
  for (const f of raw.slice(0, 200)) {
    const label = String((f as HpField)?.label ?? '').trim().slice(0, 200);
    if (!label) continue;
    let key = String((f as HpField)?.key ?? '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
    if (!key || seen.has(key)) key = `f${Math.random().toString(36).slice(2, 10)}`;
    seen.add(key);
    out.push({ key, label, hint: String((f as HpField)?.hint ?? '').slice(0, 1000), example: String((f as HpField)?.example ?? '').slice(0, 1000) });
  }
  return out;
};

class SaveTemplateDto {
  @IsOptional() @IsString() @MaxLength(100) name?: string;
  @IsOptional() @IsArray() fields?: unknown[];
}

class CreateProjectDto {
  @IsOptional() @IsString() @MaxLength(200) shopName?: string;
  @IsString() templateId!: string;
}

class UpdateProjectDto {
  @IsOptional() @IsString() @MaxLength(200) shopName?: string;
  @IsOptional() @IsString() @MaxLength(100_000) memo?: string;
  /** 変えた項目だけを送る(キー → 文字列)。同時に別の項目を直しても上書きしない */
  @IsOptional() @IsObject() answers?: Record<string, string>;
  /** 貼り付けた回収文を履歴に足す */
  @IsOptional() @IsString() @MaxLength(200_000) appendPasted?: string;
  /** テンプレートの最新の項目を反映する(入力済みの内容は消えない) */
  @IsOptional() syncTemplate?: boolean;
}

@Injectable()
class HpTabGuard implements CanActivate {
  canActivate(ctx: ExecutionContext) {
    const user = ctx.switchToHttp().getRequest<{ user?: AuthenticatedUser }>().user;
    if (!user) return false;
    const isAdmin = user.roles.includes('SUPER_ADMIN') || user.roles.includes('ADMIN');
    if (isAdmin || !user.visibleTabs || user.visibleTabs.includes(HP_TAB)) return true;
    throw new ForbiddenException('HP制作情報を使う権限がありません(ユーザー管理の役職ごとのタブ表示で設定します)');
  }
}

/** HP制作情報(要望: お客様から回収する情報のメモ。全員で共有、消えないよう常に自動保存) */
@Injectable()
class HpProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  private changed() {
    this.realtime.emitToAll('hp-projects.updated', {});
  }

  // ---- テンプレート ----
  listTemplates() {
    return this.prisma.hpTemplate.findMany({ where: { deletedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
  }

  async createTemplate(dto: SaveTemplateDto) {
    const count = await this.prisma.hpTemplate.count({ where: { deletedAt: null } });
    const t = await this.prisma.hpTemplate.create({
      data: { name: (dto.name ?? '').trim() || '新しい業種', fields: cleanFields(dto.fields) as never, sortOrder: count },
    });
    this.changed();
    return t;
  }

  async updateTemplate(id: string, dto: SaveTemplateDto) {
    const ex = await this.prisma.hpTemplate.findFirst({ where: { id, deletedAt: null } });
    if (!ex) throw new NotFoundException('業種が見つかりません');
    const t = await this.prisma.hpTemplate.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() || ex.name } : {}),
        ...(dto.fields !== undefined ? { fields: cleanFields(dto.fields) as never } : {}),
      },
    });
    this.changed();
    return t;
  }

  /** 業種の削除は論理削除(作成済みの案件は項目のコピーを持っているので影響しない) */
  async removeTemplate(id: string) {
    await this.prisma.hpTemplate.updateMany({ where: { id }, data: { deletedAt: new Date() } });
    this.changed();
    return { ok: true };
  }

  // ---- 案件 ----
  async list() {
    const rows = await this.prisma.hpProject.findMany({ where: { deletedAt: null }, orderBy: { updatedAt: 'desc' } });
    return rows.map((r) => {
      const fields = (r.fields as unknown as HpField[]) ?? [];
      const answers = (r.answers as Record<string, string>) ?? {};
      const filled = fields.filter((f) => (answers[f.key] ?? '').trim() !== '').length;
      return { id: r.id, shopName: r.shopName, industry: r.industry, filled, total: fields.length, updatedAt: r.updatedAt, createdAt: r.createdAt };
    });
  }

  async get(id: string) {
    const r = await this.prisma.hpProject.findFirst({ where: { id, deletedAt: null } });
    if (!r) throw new NotFoundException('案件が見つかりません');
    const images = await this.prisma.noteImage.findMany({ where: { ownerType: 'HP_PROJECT', ownerId: id }, orderBy: { order: 'asc' }, select: { id: true } });
    return { ...r, imageIds: images.map((i) => i.id) };
  }

  async create(dto: CreateProjectDto, userId: string) {
    const t = await this.prisma.hpTemplate.findFirst({ where: { id: dto.templateId, deletedAt: null } });
    if (!t) throw new NotFoundException('業種が見つかりません');
    const created = await this.prisma.hpProject.create({
      data: { shopName: (dto.shopName ?? '').trim(), industry: t.name, templateId: t.id, fields: t.fields as never, createdBy: userId, updatedBy: userId },
    });
    this.changed();
    return created;
  }

  /** 部分更新。項目は jsonb の結合でキーごとに入れ替える(同時編集でも他の項目を消さない) */
  async update(id: string, dto: UpdateProjectDto, userId: string) {
    const ex = await this.prisma.hpProject.findFirst({ where: { id, deletedAt: null } });
    if (!ex) throw new NotFoundException('案件が見つかりません');
    if (dto.answers && Object.keys(dto.answers).length) {
      const clean: Record<string, string> = {};
      for (const [k, v] of Object.entries(dto.answers).slice(0, 300)) clean[k.slice(0, 40)] = String(v ?? '').slice(0, 100_000);
      await this.prisma.$executeRaw`UPDATE "HpProject" SET "answers" = "answers" || ${JSON.stringify(clean)}::jsonb WHERE "id" = ${id}`;
    }
    if (dto.appendPasted) {
      const stamp = new Date().toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' });
      await this.prisma.$executeRaw`UPDATE "HpProject" SET "pasted" = "pasted" || ${`【${stamp} 貼り付け】\n${dto.appendPasted}\n\n`} WHERE "id" = ${id}`;
    }
    if (dto.syncTemplate && ex.templateId) {
      const t = await this.prisma.hpTemplate.findFirst({ where: { id: ex.templateId, deletedAt: null } });
      if (t) await this.prisma.hpProject.update({ where: { id }, data: { fields: t.fields as never, industry: t.name } });
    }
    await this.prisma.hpProject.update({
      where: { id },
      data: {
        ...(dto.shopName !== undefined ? { shopName: dto.shopName.trim() } : {}),
        ...(dto.memo !== undefined ? { memo: dto.memo } : {}),
        updatedBy: userId,
      },
    });
    this.changed();
    return { ok: true, updatedAt: new Date() };
  }

  /** 削除は論理削除(データは残す) */
  async remove(id: string, userId: string) {
    await this.prisma.hpProject.updateMany({ where: { id, deletedAt: null }, data: { deletedAt: new Date(), updatedBy: userId } });
    this.changed();
    return { ok: true };
  }
}

@UseGuards(HpTabGuard)
@Controller('hp-projects')
class HpProjectsController {
  constructor(private readonly service: HpProjectsService) {}

  @Get() list() { return this.service.list(); }
  @Get('templates') templates() { return this.service.listTemplates(); }
  @Post('templates') createTemplate(@Body() dto: SaveTemplateDto) { return this.service.createTemplate(dto); }
  @Patch('templates/:id') updateTemplate(@Param('id') id: string, @Body() dto: SaveTemplateDto) { return this.service.updateTemplate(id, dto); }
  @Delete('templates/:id') removeTemplate(@Param('id') id: string) { return this.service.removeTemplate(id); }
  @Post() create(@Body() dto: CreateProjectDto, @CurrentUser() u: AuthenticatedUser) { return this.service.create(dto, u.id); }
  @Get(':id') get(@Param('id') id: string) { return this.service.get(id); }
  @Patch(':id') update(@Param('id') id: string, @Body() dto: UpdateProjectDto, @CurrentUser() u: AuthenticatedUser) { return this.service.update(id, dto, u.id); }
  @Delete(':id') remove(@Param('id') id: string, @CurrentUser() u: AuthenticatedUser) { return this.service.remove(id, u.id); }
}

@Module({ providers: [HpProjectsService], controllers: [HpProjectsController] })
export class HpProjectsModule {}
