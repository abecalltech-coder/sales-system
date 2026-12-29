import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { IsArray, IsInt, IsObject, IsString, Matches, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { RequirePermissions } from '../common/decorators/permissions.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../auth/types';
import { BulkIdsDto } from '../common/dto/reorder.dto';
import { EtEntriesService } from './et-entries.service';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

class MonthQuery {
  @Matches(MONTH) periodMonth!: string;
}
class RowDto {
  @IsObject() values!: Record<string, unknown>;
}
class ImportDto {
  @Matches(MONTH) periodMonth!: string;
  @IsArray() @ValidateNested({ each: true }) @Type(() => RowDto) rows!: RowDto[];
}
class CreateDto {
  @Matches(MONTH) periodMonth!: string;
}
class UpdateDto {
  @IsInt() version!: number;
  @IsObject() values!: Record<string, unknown>;
}

/** ET実績(月ごとのシート)。権限は案件管理と同じ */
@Controller('et-entries')
export class EtEntriesController {
  constructor(private readonly service: EtEntriesService) {}

  /** トップ画面の集計用(全員が見られる。行の中身は返さない) */
  @Get('summary')
  summary(@Query() q: MonthQuery) {
    return this.service.summaryRows(q.periodMonth);
  }

  /** トップ画面「過去含む」用: 指定の月にマッチングした地点(ET日の月は問わない) */
  @Get('matching-summary')
  matchingSummary(@Query() q: MonthQuery) {
    return this.service.matchedInMonth(q.periodMonth);
  }

  @RequirePermissions({ resource: 'deal', action: 'view' })
  @Get()
  list(@Query() q: MonthQuery) {
    return this.service.list(q.periodMonth);
  }

  @RequirePermissions({ resource: 'deal', action: 'create' })
  @Post()
  create(@Body() dto: CreateDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.create(dto.periodMonth, user.id);
  }

  @RequirePermissions({ resource: 'deal', action: 'create' })
  @Post('import')
  import(@Body() dto: ImportDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.importRows(dto.periodMonth, dto.rows.map((r) => r.values), user.id);
  }

  @RequirePermissions({ resource: 'deal', action: 'edit' })
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.update(id, dto.version, dto.values, user.id);
  }

  @RequirePermissions({ resource: 'deal', action: 'delete' })
  @Post('bulk-delete')
  bulkDelete(@Body() dto: BulkIdsDto) {
    return this.service.bulkDelete(dto.ids);
  }
}
