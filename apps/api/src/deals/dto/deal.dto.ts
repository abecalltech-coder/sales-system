import { IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Matches, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

const DATA_TYPES = ['TEXT', 'DATE', 'SELECT', 'USER'] as const;

export class ListDealsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pageSize?: number = 100;

  @IsOptional()
  @IsString()
  keyword?: string;
}

export class CreateDealDto {
  @IsOptional()
  @IsObject()
  values?: Record<string, unknown>;
}

/** 一括投入で既存の案件へ入れる値(案件名+申込番号が一致した行) */
export class ImportIntoDealDto {
  @IsString()
  id!: string;

  @IsObject()
  values!: Record<string, unknown>;
}

/** 一括投入(要望): 外部シートを貼り付けてまとめて案件を作成する。既存の案件は手打ちの値を守って追記する */
export class BulkCreateDealsDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateDealDto)
  rows!: CreateDealDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ImportIntoDealDto)
  updates?: ImportIntoDealDto[];

  /** 取り込み先の月シート(YYYY-MM)。作成も追記もこの月にする */
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  periodMonth?: string;
}

export class UpdateDealDto {
  @IsInt()
  version!: number;

  @IsObject()
  values!: Record<string, unknown>;
}

export class CreateDealFieldDto {
  @IsString()
  label!: string;

  @IsIn(DATA_TYPES)
  dataType!: (typeof DATA_TYPES)[number];

  @IsOptional()
  @IsInt()
  order?: number;

  /** SELECT型のとき、初期選択肢のラベル一覧 */
  @IsOptional()
  options?: string[];
}

export class UpdateDealFieldDto {
  @IsOptional()
  @IsString()
  label?: string;

  @IsOptional()
  @IsInt()
  order?: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class CreateDealFieldOptionDto {
  @IsString()
  label!: string;

  @IsOptional()
  @IsString()
  color?: string;

  @IsOptional()
  @IsInt()
  order?: number;
}

export class UpdateDealFieldOptionDto {
  @IsOptional()
  @IsString()
  label?: string;

  @IsOptional()
  @IsString()
  color?: string;

  /** 選択時の文字色。空文字で解除 */
  @IsOptional()
  @IsString()
  textColor?: string;

  @IsOptional()
  @IsInt()
  order?: number;
}
