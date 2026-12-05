import { Module } from '@nestjs/common';
import { EtEntriesController } from './et-entries.controller';
import { EtEntriesService } from './et-entries.service';

@Module({ controllers: [EtEntriesController], providers: [EtEntriesService] })
export class EtEntriesModule {}
