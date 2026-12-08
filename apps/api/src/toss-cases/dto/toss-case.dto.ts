import { IsArray, IsBoolean, IsDateString, IsInt, IsOptional, Matches, IsString, IsUUID, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class CreateTossCaseDto {
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsString() caseName?: string; // 案件名(未指定時はcorporateNameを使用)
  @IsOptional() @IsString() corporateName?: string; // customerId未指定時、この場で顧客を新規作成する(店舗名)
  @IsOptional() @IsString() contactName?: string; // 担当者名
  @IsOptional() @IsString() phone?: string; // 店舗連絡先
  @IsOptional() @IsString() email?: string;
  @IsOptional() @IsString() address?: string; // 住所(都道府県から入力必須)
  @IsOptional() @IsString() postalCode?: string;

  @IsOptional() @IsUUID() productId?: string;
  @IsOptional() @IsUUID() sourceId?: string;
  @IsOptional() @IsUUID() tossUserId?: string;
  @IsOptional() @IsUUID() salesUserId?: string;
  @IsOptional() @IsUUID() fieldSalesUserId?: string;
  @IsOptional() @IsDateString() desiredAt?: string;
  @IsOptional() @IsString() statusId?: string; // 未指定ならTOSS_NEWを既定値に使う
  @IsOptional() @IsString() memo?: string; // 備考
  @IsOptional() @IsArray() @IsString({ each: true }) tags?: string[];

  // トス実績項目
  @IsOptional() @IsString() apStaffName?: string;
  @IsOptional() @IsString() department?: string;
  @IsOptional() @IsString() proposal?: string;
  @IsOptional() @IsString() listName?: string;
  @IsOptional() @IsString() callDirection?: string;
  @IsOptional() @IsString() industry?: string;
  @IsOptional() @IsString() hook?: string;
  @IsOptional() @IsString() existingContract?: string;
  @IsOptional() @IsString() forwardNote?: string; // 転送
  @IsOptional() @IsString() region?: string; // 地域(一括投入)
  @IsOptional() @IsString() preConfirmStatusId?: string;
  @IsOptional() @IsString() progressStatusId?: string;
  @IsOptional() @IsString() ngReasonStatusId?: string;
  @IsOptional() @IsDateString() nextActionAt?: string;
  // 一括投入(要望)で過去日のトス日/対応中フラグを指定できるようにする。未指定時はDB既定値(作成時刻/false)を使う
  @IsOptional() @IsDateString() receivedAt?: string;
  @IsOptional() @IsBoolean() isCallingInProgress?: boolean;
}

/** 一括投入の1行。進捗が前確OKの行はアポ詳細も作り、本文に「アポFMT」列の文章を使う(要望) */
export class BulkCreateTossCaseRowDto extends CreateTossCaseDto {
  @IsOptional() @IsString() appointmentMemo?: string;
}

/** 一括投入(要望): 外部シートを貼り付けてまとめてトス案件を作成する */
export class BulkCreateTossCasesDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BulkCreateTossCaseRowDto)
  rows!: BulkCreateTossCaseRowDto[];

  /** 指定した月(YYYY-MM)を貼った表に入れ直す(今ある行は置き換え、表に無い行は外す。手打ちした項目は残す) */
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  replaceMonth?: string;
}

export class UpdateTossCaseDto {
  @IsInt()
  version!: number;

  @IsOptional() @IsString() caseName?: string;
  @IsOptional() @IsUUID() productId?: string;
  @IsOptional() @IsUUID() sourceId?: string;
  @IsOptional() @IsUUID() tossUserId?: string;
  @IsOptional() @IsUUID() salesUserId?: string;
  @IsOptional() @IsUUID() fieldSalesUserId?: string;
  @IsOptional() @IsDateString() desiredAt?: string;
  @IsOptional() @IsDateString() confirmedStartAt?: string;
  @IsOptional() @IsDateString() confirmedEndAt?: string;
  @IsOptional() @IsString() statusId?: string;
  @IsOptional() @IsString() memo?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) tags?: string[];

  // 顧客側の項目(店舗名/担当者名/店舗連絡先/住所)。customerIdが紐づいている場合のみ反映される。
  @IsOptional() @IsString() corporateName?: string;
  @IsOptional() @IsString() contactName?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() address?: string;
  @IsOptional() @IsString() postalCode?: string;

  // トス実績項目
  @IsOptional() @IsString() apStaffName?: string;
  @IsOptional() @IsString() department?: string;
  @IsOptional() @IsString() proposal?: string;
  @IsOptional() @IsString() listName?: string;
  @IsOptional() @IsString() callDirection?: string;
  @IsOptional() @IsString() industry?: string;
  @IsOptional() @IsString() hook?: string;
  @IsOptional() @IsString() existingContract?: string;
  @IsOptional() @IsString() forwardNote?: string; // 転送
  @IsOptional() @IsString() preConfirmStatusId?: string;
  @IsOptional() @IsString() progressStatusId?: string;
  @IsOptional() @IsString() ngReasonStatusId?: string;
  @IsOptional() @IsDateString() nextActionAt?: string;

  // ステータスをアポイントへ変更する際に必須で入力する前連日時(セクション追加要望)。
  // TossCase自体には保存せず、アポ案件自動作成時にAppointment.preContactAtへそのまま渡す。
  @IsOptional() @IsDateString() initialPreContactAt?: string;
}

export class BulkUpdateTossCaseDto {
  @IsArray() @IsUUID('4', { each: true }) ids!: string[];
  @IsOptional() @IsString() statusId?: string;
  @IsOptional() @IsString() progressStatusId?: string;
  @IsOptional() @IsUUID() salesUserId?: string;
}

export class SetCallingFlagDto {
  @IsBoolean()
  active!: boolean;
}
