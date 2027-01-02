import { boolean, index, integer, jsonb, pgTable, serial, timestamp, uniqueIndex, varchar } from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"

export const healthCheck = pgTable("health_check", {
	id: serial().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow(),
});

export const pollProfiles = pgTable("poll_profiles", {
	id: varchar("id", { length: 64 }).primaryKey(),
	nickname: varchar("nickname", { length: 20 }).notNull(),
	guestTokenHash: varchar("guest_token_hash", { length: 64 }).unique(),
	wechatOpenid: varchar("wechat_openid", { length: 128 }).unique(),
	avatarData: varchar("avatar_data", { length: 16384 }),
	avatarRevision: varchar("avatar_revision", { length: 36 }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
});

export const pollWechatSessions = pgTable("poll_wechat_sessions", {
	tokenHash: varchar("token_hash", { length: 64 }).primaryKey(),
	profileId: varchar("profile_id", { length: 64 }).notNull().references(() => pollProfiles.id, { onDelete: 'cascade' }),
	mergeChoices: jsonb("merge_choices"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
}, (table) => [index("poll_wechat_sessions_profile_idx").on(table.profileId)]).enableRLS();

export const polls = pgTable("polls", {
	id: varchar("id", { length: 36 }).primaryKey().default(sql`gen_random_uuid()`),
	code: varchar("code", { length: 6 }).notNull(),
	createRequestKey: varchar("create_request_key", { length: 64 }),
	title: varchar("title", { length: 32 }).notNull(),
	note: varchar("note", { length: 60 }).notNull().default(""),
	ownerId: varchar("owner_id", { length: 64 }).notNull().references(() => pollProfiles.id),
	isDemo: boolean("is_demo").notNull().default(false),
	candidateDates: jsonb("candidate_dates").notNull(),
	dateTags: jsonb("date_tags").notNull().default({}),
	editVersion: integer("edit_version").notNull().default(1),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
}, (table) => [
	uniqueIndex("polls_code_unique").on(table.code),
	uniqueIndex("polls_create_request_unique").on(table.createRequestKey),
	index("polls_owner_id_idx").on(table.ownerId),
	index("polls_is_demo_idx").on(table.isDemo),
	index("polls_created_at_idx").on(table.createdAt),
]);

export const pollMembers = pgTable("poll_members", {
	id: varchar("id", { length: 36 }).primaryKey().default(sql`gen_random_uuid()`),
	pollId: varchar("poll_id", { length: 36 }).notNull().references(() => polls.id, { onDelete: "cascade" }),
	memberId: varchar("member_id", { length: 64 }).notNull().references(() => pollProfiles.id),
	nickname: varchar("nickname", { length: 20 }).notNull(),
	answers: jsonb("answers").notNull().default({}),
	notes: jsonb("notes").notNull().default({}),
	answerVersion: integer("answer_version").notNull().default(0),
	answerSavedAt: timestamp("answer_saved_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
}, (table) => [
	uniqueIndex("poll_members_poll_member_unique").on(table.pollId, table.memberId),
	index("poll_members_poll_id_idx").on(table.pollId),
	index("poll_members_member_id_idx").on(table.memberId),
]);
