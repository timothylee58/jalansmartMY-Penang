import { relations } from 'drizzle-orm';
import {
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const dispatchLogs = pgTable('dispatch_logs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  scenario: text('scenario').notNull(),
  stationKey: text('station_key').notNull(),
  waterLevelM: doublePrecision('water_level_m').notNull(),
  dangerThresholdM: doublePrecision('danger_threshold_m').notNull(),
  impactedBusIds: jsonb('impacted_bus_ids').$type<string[]>().notNull().default([]),
  advisoryEn: text('advisory_en').notNull(),
  advisoryBm: text('advisory_bm').notNull(),
  summary: text('summary').notNull(),
  operatorNote: text('operator_note'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const stationWatchlists = pgTable(
  'station_watchlists',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    stationKey: text('station_key').notNull(),
    customAlertLevelM: doublePrecision('custom_alert_level_m').notNull(),
    notes: text('notes'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('station_watchlists_user_station_idx').on(table.userId, table.stationKey),
  ],
);

export const stationThresholds = pgTable(
  'station_thresholds',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    stationKey: text('station_key').notNull(),
    dangerThresholdM: doublePrecision('danger_threshold_m').notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('station_thresholds_user_station_idx').on(table.userId, table.stationKey),
  ],
);

export const usersRelations = relations(users, ({ many }) => ({
  dispatchLogs: many(dispatchLogs),
  stationWatchlists: many(stationWatchlists),
  stationThresholds: many(stationThresholds),
}));

export const dispatchLogsRelations = relations(dispatchLogs, ({ one }) => ({
  operator: one(users, {
    fields: [dispatchLogs.userId],
    references: [users.id],
  }),
}));

export const stationWatchlistsRelations = relations(stationWatchlists, ({ one }) => ({
  operator: one(users, {
    fields: [stationWatchlists.userId],
    references: [users.id],
  }),
}));

export const stationThresholdsRelations = relations(stationThresholds, ({ one }) => ({
  operator: one(users, {
    fields: [stationThresholds.userId],
    references: [users.id],
  }),
}));
