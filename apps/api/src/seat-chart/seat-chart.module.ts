import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, Module, Put } from '@nestjs/common';
import { IsArray, IsOptional, IsString, MaxLength } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../auth/types';

/** 座席表のボックス(席ブロック or 部屋)。位置・大きさは画面のpx */
export interface SeatBlock {
  id: string;
  kind: 'seat' | 'room';
  /** 部屋の名前 / 責任者席の薄い表示(席ブロックの名前は付けない=要望) */
  label: string;
  rows: number;
  cols: number;
  /** 責任者席(一番上の1席)をつけるか */
  head: boolean;
  /** 固定のボックス(削除できない。移動はできる) */
  fixed: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}

// 元の座席表(A島・B島・C島=責任者席つき6行×2列、喫煙所、小会議室)。削除できない
const DEFAULT_BLOCKS: SeatBlock[] = [
  { id: 'A', kind: 'seat', label: 'A島', rows: 6, cols: 2, head: true, fixed: true, x: 16, y: 24, w: 0, h: 0 },
  { id: 'B', kind: 'seat', label: 'B島', rows: 6, cols: 2, head: true, fixed: true, x: 184, y: 24, w: 0, h: 0 },
  { id: 'C', kind: 'seat', label: 'C島', rows: 6, cols: 2, head: true, fixed: true, x: 352, y: 24, w: 0, h: 0 },
  { id: 'r1', kind: 'room', label: '喫煙所', rows: 0, cols: 0, head: false, fixed: true, x: 528, y: 24, w: 104, h: 28 },
  { id: 'r2', kind: 'room', label: '小会議室', rows: 0, cols: 0, head: false, fixed: true, x: 528, y: 72, w: 104, h: 96 },
];

const LAYOUT_KEY = 'seatChartLayout';
const ADMIN_ROLES = ['SUPER_ADMIN', 'ADMIN'];

class SaveLayoutDto {
  @IsArray() blocks!: unknown[];
}

class AssignDto {
  @IsString() @MaxLength(80) seatKey!: string;
  @IsOptional() @IsString() userId?: string | null;
  /** 手打ちの名前(userId が無いとき) */
  @IsOptional() @IsString() @MaxLength(20) label?: string | null;
}

const int = (v: unknown, min: number, max: number, def: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : def;
};

/** 画面から来た配置を安全な形にそろえる(固定のボックスは必ず残し、種類・席数は元のまま) */
export function sanitizeBlocks(raw: unknown): SeatBlock[] {
  if (!Array.isArray(raw)) throw new BadRequestException('配置の形式が正しくありません');
  const out: SeatBlock[] = [];
  const seen = new Set<string>();
  for (const r of raw.slice(0, 80)) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const id = typeof o.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(o.id) ? o.id : null;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const def = DEFAULT_BLOCKS.find((d) => d.id === id);
    const x = int(o.x, 0, 3000, 0);
    const y = int(o.y, 0, 5000, 0);
    if (def) {
      out.push({ ...def, x, y, ...(def.kind === 'room' ? { w: int(o.w, 24, 600, def.w), h: int(o.h, 24, 600, def.h) } : {}) });
      continue;
    }
    const kind = o.kind === 'room' ? 'room' : 'seat';
    const label = typeof o.label === 'string' ? o.label.trim().slice(0, 40) : '';
    if (kind === 'room') {
      out.push({ id, kind, label: label || '部屋', rows: 0, cols: 0, head: false, fixed: false, x, y, w: int(o.w, 24, 600, 104), h: int(o.h, 24, 600, 64) });
    } else {
      out.push({ id, kind, label: '', rows: int(o.rows, 1, 12, 1), cols: int(o.cols, 1, 3, 1), head: o.head === true, fixed: false, x, y, w: 0, h: 0 });
    }
  }
  // 固定のボックスが抜けていたら元の位置で戻す
  for (const d of DEFAULT_BLOCKS) if (!seen.has(d.id)) out.push({ ...d });
  return out;
}

/** 席のキーが、いまの配置に実在する席か */
export function seatExists(blocks: SeatBlock[], key: string): boolean {
  const m = /^([A-Za-z0-9_-]{1,40}):(h|\d{1,3})$/.exec(key);
  if (!m) return false;
  const b = blocks.find((x) => x.id === m[1]);
  if (!b || b.kind !== 'seat') return false;
  if (m[2] === 'h') return b.head;
  return Number(m[2]) < b.rows * b.cols;
}

/**
 * 座席表(要望: 管理タブの座席表。表外の登録ユーザーをドラッグして席へ入れる。入っている席へ別の人を入れたら前の人は表外へ戻る)。
 * 閲覧と名前入れは全員。ボックス(席・部屋)の追加・移動・削除はユーザー管理の役職ごとの「座席表の編集」で許可した人(管理者は常に可)。
 */
@Injectable()
class SeatChartService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  async canEdit(user: AuthenticatedUser) {
    if (user.roles.some((r) => ADMIN_ROLES.includes(r))) return true;
    const n = await this.prisma.role.count({ where: { code: { in: user.roles }, canEditSeatChart: true } });
    return n > 0;
  }

  private async blocks(): Promise<SeatBlock[]> {
    const row = await this.prisma.systemSetting.findUnique({ where: { key: LAYOUT_KEY } });
    const raw = (row?.value as { blocks?: unknown } | null)?.blocks;
    return raw ? sanitizeBlocks(raw) : DEFAULT_BLOCKS.map((d) => ({ ...d }));
  }

  async get(user: AuthenticatedUser) {
    const [blocks, assigns, users, canEdit] = await Promise.all([
      this.blocks(),
      this.prisma.seatAssignment.findMany(),
      // 表外に並べる「登録ユーザー」=在籍中のアカウント
      this.prisma.user.findMany({
        where: { status: 'ACTIVE', deletedAt: null },
        orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true },
      }),
      this.canEdit(user),
    ]);
    const seats: Record<string, string> = {};
    const labels: Record<string, string> = {};
    for (const a of assigns) {
      if (a.userId) seats[a.seatKey] = a.userId;
      else if (a.label) labels[a.seatKey] = a.label;
    }
    return { canEdit, blocks, seats, labels, users };
  }

  /** 席へ名前を入れる/外す。入れる側は他の席から外し(移動)、入れた先にいた人は席が無くなる(=表外へ戻る) */
  async assign(dto: AssignDto) {
    const blocks = await this.blocks();
    if (!seatExists(blocks, dto.seatKey)) throw new BadRequestException('その席は存在しません');
    if (dto.userId) {
      const u = await this.prisma.user.findFirst({ where: { id: dto.userId, status: 'ACTIVE', deletedAt: null }, select: { id: true } });
      if (!u) throw new BadRequestException('ユーザーが見つかりません');
      await this.prisma.$transaction([
        this.prisma.seatAssignment.deleteMany({ where: { OR: [{ userId: dto.userId }, { seatKey: dto.seatKey }] } }),
        this.prisma.seatAssignment.create({ data: { seatKey: dto.seatKey, userId: dto.userId } }),
      ]);
    } else {
      // 手打ちの名前(空なら席を空ける)。入っていた人は表外へ戻る
      const label = (dto.label ?? '').replace(/[\s\u3000]+/g, ' ').trim();
      await this.prisma.seatAssignment.deleteMany({ where: { seatKey: dto.seatKey } });
      if (label) await this.prisma.seatAssignment.create({ data: { seatKey: dto.seatKey, label } });
    }
    this.realtime.emitToAll('seat-chart.updated', {});
    return { ok: true };
  }

  async saveLayout(dto: SaveLayoutDto, user: AuthenticatedUser) {
    if (!(await this.canEdit(user))) throw new ForbiddenException('座席表を編集する権限がありません(ユーザー管理の役職ごとの設定で許可します)');
    const blocks = sanitizeBlocks(dto.blocks);
    await this.prisma.systemSetting.upsert({
      where: { key: LAYOUT_KEY },
      create: { key: LAYOUT_KEY, value: { blocks } as never },
      update: { value: { blocks } as never },
    });
    // 消したボックスの席に入っていた人は表外へ戻す
    const assigns = await this.prisma.seatAssignment.findMany({ select: { seatKey: true } });
    const stale = assigns.filter((a) => !seatExists(blocks, a.seatKey)).map((a) => a.seatKey);
    if (stale.length) await this.prisma.seatAssignment.deleteMany({ where: { seatKey: { in: stale } } });
    this.realtime.emitToAll('seat-chart.updated', {});
    return { ok: true };
  }
}

@Controller('seat-chart')
class SeatChartController {
  constructor(private readonly chart: SeatChartService) {}

  @Get()
  get(@CurrentUser() user: AuthenticatedUser) {
    return this.chart.get(user);
  }

  @Put('assign')
  assign(@Body() dto: AssignDto) {
    return this.chart.assign(dto);
  }

  @Put('layout')
  layout(@Body() dto: SaveLayoutDto, @CurrentUser() user: AuthenticatedUser) {
    return this.chart.saveLayout(dto, user);
  }
}

@Module({ providers: [SeatChartService], controllers: [SeatChartController] })
export class SeatChartModule {}
