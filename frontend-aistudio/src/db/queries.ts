import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from './index.ts';
import { dispatchLogs, stationThresholds, stationWatchlists, users } from './schema.ts';

export async function getOrCreateUser(uid: string, email: string, displayName?: string | null) {
  try {
    const result = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName: displayName ?? null,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          displayName: displayName ?? null,
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Database query failed (getOrCreateUser):', error);
    throw new Error('Unable to synchronize user profile. Please try again later.', { cause: error });
  }
}

export interface CreateDispatchLogInput {
  userId: number;
  scenario: string;
  stationKey: string;
  waterLevelM: number;
  dangerThresholdM: number;
  impactedBusIds: string[];
  advisoryEn: string;
  advisoryBm: string;
  summary: string;
  operatorNote?: string | null;
}

export async function listDispatchLogsByUser(userId: number) {
  try {
    return await db
      .select()
      .from(dispatchLogs)
      .where(eq(dispatchLogs.userId, userId))
      .orderBy(desc(dispatchLogs.createdAt))
      .limit(50);
  } catch (error) {
    console.error('Database query failed (listDispatchLogsByUser):', error);
    throw new Error('Unable to load dispatch logs. Please try again later.', { cause: error });
  }
}

export async function getIncidentScenarioSummaryByUser(userId: number) {
  try {
    return await db
      .select({
        scenario: dispatchLogs.scenario,
        count: sql<number>`count(*)::int`,
      })
      .from(dispatchLogs)
      .where(eq(dispatchLogs.userId, userId))
      .groupBy(dispatchLogs.scenario);
  } catch (error) {
    console.error('Database query failed (getIncidentScenarioSummaryByUser):', error);
    throw new Error('Unable to load incident scenario summary. Please try again later.', {
      cause: error,
    });
  }
}

export async function createDispatchLog(input: CreateDispatchLogInput) {
  try {
    const result = await db
      .insert(dispatchLogs)
      .values({
        userId: input.userId,
        scenario: input.scenario,
        stationKey: input.stationKey,
        waterLevelM: input.waterLevelM,
        dangerThresholdM: input.dangerThresholdM,
        impactedBusIds: input.impactedBusIds,
        advisoryEn: input.advisoryEn,
        advisoryBm: input.advisoryBm,
        summary: input.summary,
        operatorNote: input.operatorNote ?? null,
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Database query failed (createDispatchLog):', error);
    throw new Error('Unable to save dispatch log. Please try again later.', { cause: error });
  }
}

export async function deleteDispatchLogByOwner(id: number, userId: number) {
  try {
    const result = await db
      .delete(dispatchLogs)
      .where(and(eq(dispatchLogs.id, id), eq(dispatchLogs.userId, userId)))
      .returning({ id: dispatchLogs.id });

    return result[0] ?? null;
  } catch (error) {
    console.error('Database query failed (deleteDispatchLogByOwner):', error);
    throw new Error('Unable to delete dispatch log. Please try again later.', { cause: error });
  }
}

export async function listStationWatchlistsByUser(userId: number) {
  try {
    return await db
      .select()
      .from(stationWatchlists)
      .where(eq(stationWatchlists.userId, userId))
      .orderBy(desc(stationWatchlists.updatedAt));
  } catch (error) {
    console.error('Database query failed (listStationWatchlistsByUser):', error);
    throw new Error('Unable to load station watchlists. Please try again later.', { cause: error });
  }
}

export async function upsertStationWatchlist(
  userId: number,
  stationKey: string,
  customAlertLevelM: number,
  notes?: string | null,
) {
  try {
    const result = await db
      .insert(stationWatchlists)
      .values({
        userId,
        stationKey,
        customAlertLevelM,
        notes: notes ?? null,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [stationWatchlists.userId, stationWatchlists.stationKey],
        set: {
          customAlertLevelM,
          notes: notes ?? null,
          updatedAt: new Date(),
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Database query failed (upsertStationWatchlist):', error);
    throw new Error('Unable to save station alert threshold. Please try again later.', {
      cause: error,
    });
  }
}

export async function listStationThresholdsByUser(userId: number) {
  try {
    return await db
      .select()
      .from(stationThresholds)
      .where(eq(stationThresholds.userId, userId))
      .orderBy(desc(stationThresholds.updatedAt));
  } catch (error) {
    console.error('Database query failed (listStationThresholdsByUser):', error);
    throw new Error('Unable to load station danger thresholds. Please try again later.', {
      cause: error,
    });
  }
}

export async function upsertStationThreshold(
  userId: number,
  stationKey: string,
  dangerThresholdM: number,
) {
  try {
    const result = await db
      .insert(stationThresholds)
      .values({
        userId,
        stationKey,
        dangerThresholdM,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [stationThresholds.userId, stationThresholds.stationKey],
        set: {
          dangerThresholdM,
          updatedAt: new Date(),
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Database query failed (upsertStationThreshold):', error);
    throw new Error('Unable to persist station danger threshold. Please try again later.', {
      cause: error,
    });
  }
}

export async function deleteStationThresholdByUser(userId: number, stationKey: string) {
  try {
    const result = await db
      .delete(stationThresholds)
      .where(
        and(eq(stationThresholds.userId, userId), eq(stationThresholds.stationKey, stationKey)),
      )
      .returning({ stationKey: stationThresholds.stationKey });

    return result[0] ?? null;
  } catch (error) {
    console.error('Database query failed (deleteStationThresholdByUser):', error);
    throw new Error('Unable to reset station danger threshold. Please try again later.', {
      cause: error,
    });
  }
}
