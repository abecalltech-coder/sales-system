import { Module } from '@nestjs/common';
import { DealsController } from './deals.controller';
import { DealsService } from './deals.service';
import { DealAutoTasksService } from './deal-auto-tasks.service';
import { DealSyncService } from './deal-sync.service';

@Module({
  controllers: [DealsController],
  providers: [DealsService, DealAutoTasksService, DealSyncService],
  exports: [DealSyncService],
})
export class DealsModule {}
