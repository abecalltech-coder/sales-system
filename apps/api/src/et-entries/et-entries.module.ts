import { Module } from '@nestjs/common';
import { EtEntriesController } from './et-entries.controller';
import { EtEntriesService } from './et-entries.service';
import { DealsModule } from '../deals/deals.module';

@Module({ imports: [DealsModule], controllers: [EtEntriesController], providers: [EtEntriesService] })
export class EtEntriesModule {}
