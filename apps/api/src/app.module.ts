import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import { ServeStaticModule } from '@nestjs/serve-static';
import { join } from 'path';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { RolesModule } from './roles/roles.module';
import { OrganizationsModule } from './organizations/organizations.module';
import { HealthController } from './health.controller';
import { TossCasesModule } from './toss-cases/toss-cases.module';
import { AppointmentsModule } from './appointments/appointments.module';
import { AppointmentReportsModule } from './appointment-reports/appointment-reports.module';
import { VisitsModule } from './visits/visits.module';
import { ContractsModule } from './contracts/contracts.module';
import { MastersModule } from './masters/masters.module';
import { StatusMasterModule } from './status-master/status-master.module';
import { CustomFieldsModule } from './custom-fields/custom-fields.module';
import { AutomationRulesModule } from './automation-rules/automation-rules.module';
import { RealtimeModule } from './realtime/realtime.module';
import { SummarySheetsModule } from './summary-sheets/summary-sheets.module';
import { AuditLogsModule } from './audit-logs/audit-logs.module';
import { SystemSettingsModule } from './system-settings/system-settings.module';
import { CommentsModule } from './comments/comments.module';
import { PushNotificationsModule } from './push-notifications/push-notifications.module';
import { RemindersModule } from './reminders/reminders.module';
import { GoogleFormsModule } from './integrations/google-forms/google-forms.module';
import { GoogleCalendarModule } from './integrations/google-calendar/google-calendar.module';
import { PreferencesModule } from './preferences/preferences.module';
import { TossFormModule } from './toss-form/toss-form.module';
import { MonthlySummaryModule } from './monthly-summary/monthly-summary.module';
import { PersonalStatsModule } from './personal-stats/personal-stats.module';
import { MonthlyRolloverModule } from './monthly-rollover/monthly-rollover.module';
import { DealsModule } from './deals/deals.module';
import { EtEntriesModule } from './et-entries/et-entries.module';
import { MatchingModule } from './matching/matching.module';
import { CustomReportsModule } from './custom-reports/custom-reports.module';
import { CellStylesModule } from './cell-styles/cell-styles.module';
import { ChatModule } from './chat/chat.module';
import { ApplicationSheetsModule } from './application-sheets/application-sheets.module';
import { DepartmentSummaryModule } from './department-summary/department-summary.module';
import { TasksModule } from './tasks/tasks.module';
import { MemosModule } from './memos/memos.module';
import { WorkRulesModule } from './work-rules/work-rules.module';
import { SeatChartModule } from './seat-chart/seat-chart.module';
import { CloseReportsModule } from './close-reports/close-reports.module';
import { CbCasesModule } from './cb-cases/cb-cases.module';
import { HpProjectsModule } from './hp-projects/hp-projects.module';
import { NoteImagesModule } from './note-images/note-images.module';
import { TalkScriptsModule } from './talk-scripts/talk-scripts.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot([
      { name: 'default', ttl: 60_000, limit: 120 },
      { name: 'auth', ttl: 60_000, limit: 10 },
    ]),
    // フロントエンド(Vite build成果物)を同一サービスから配信する(初期段階はWeb/APIを同居させる方針、architecture.md参照)。
    // Cookie認証がクロスオリジンにならないよう、当面はWeb/APIを同一オリジンでホストする。
    ServeStaticModule.forRoot({
      rootPath: join(__dirname, '..', 'web-dist'),
      exclude: ['/api/(.*)', '/socket.io/(.*)', '/health'],
    }),
    RealtimeModule,
    PrismaModule,
    AuthModule,
    UsersModule,
    RolesModule,
    OrganizationsModule,
    TossCasesModule,
    AppointmentsModule,
    AppointmentReportsModule,
    VisitsModule,
    ContractsModule,
    MastersModule,
    StatusMasterModule,
    CustomFieldsModule,
    AutomationRulesModule,
    SummarySheetsModule,
    MonthlySummaryModule,
    PersonalStatsModule,
    MonthlyRolloverModule,
    DealsModule,
    EtEntriesModule,
    MatchingModule,
    CustomReportsModule,
    CellStylesModule,
    ChatModule,
    ApplicationSheetsModule,
    DepartmentSummaryModule,
    TasksModule,
    MemosModule,
    WorkRulesModule,
    SeatChartModule,
    CloseReportsModule,
    CbCasesModule,
    HpProjectsModule,
    NoteImagesModule,
    TalkScriptsModule,
    PreferencesModule,
    TossFormModule,
    AuditLogsModule,
    SystemSettingsModule,
    CommentsModule,
    PushNotificationsModule,
    RemindersModule,
    GoogleFormsModule,
    GoogleCalendarModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
