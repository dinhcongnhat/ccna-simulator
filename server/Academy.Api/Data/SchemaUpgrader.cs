using Microsoft.EntityFrameworkCore;

namespace Academy.Api.Data;

/// <summary>
/// The API creates its schema with <c>EnsureCreated</c>, which never alters a database that
/// already exists. This upgrader brings an existing PostgreSQL database up to the current model
/// with idempotent DDL (ADD COLUMN / CREATE TABLE / CREATE INDEX IF NOT EXISTS), so a deployment
/// that started on an older build keeps its data. New databases get everything from EnsureCreated
/// and every statement here is a no-op for them.
/// </summary>
public static class SchemaUpgrader
{
    private static readonly string[] Statements =
    [
        // --- Users: OAuth, terms acceptance, account state -------------------------------
        """ALTER TABLE "Users" ADD COLUMN IF NOT EXISTS "GoogleSubject" character varying(64) NULL""",
        """ALTER TABLE "Users" ADD COLUMN IF NOT EXISTS "AvatarUrl" character varying(512) NULL""",
        """ALTER TABLE "Users" ADD COLUMN IF NOT EXISTS "EmailVerified" boolean NOT NULL DEFAULT FALSE""",
        """ALTER TABLE "Users" ADD COLUMN IF NOT EXISTS "IsActive" boolean NOT NULL DEFAULT TRUE""",
        """ALTER TABLE "Users" ADD COLUMN IF NOT EXISTS "TermsVersion" character varying(32) NULL""",
        """ALTER TABLE "Users" ADD COLUMN IF NOT EXISTS "TermsAcceptedAtUtc" timestamp with time zone NULL""",
        """ALTER TABLE "Users" ADD COLUMN IF NOT EXISTS "LastLoginAtUtc" timestamp with time zone NULL""",
        """CREATE UNIQUE INDEX IF NOT EXISTS "IX_Users_GoogleSubject" ON "Users" ("GoogleSubject")""",

        """ALTER TABLE "Users" ADD COLUMN IF NOT EXISTS "SecurityStamp" uuid NOT NULL DEFAULT gen_random_uuid()""",
        """
        CREATE TABLE IF NOT EXISTS "OAuthGrants" (
            "Id" character varying(128) NOT NULL PRIMARY KEY,
            "Verifier" text NOT NULL,
            "ReturnTo" text NOT NULL,
            "UserId" uuid NULL,
            "SecurityStamp" uuid NULL,
            "ExpiresAtUtc" timestamp with time zone NOT NULL
        )
        """,
        """CREATE INDEX IF NOT EXISTS "IX_OAuthGrants_ExpiresAtUtc" ON "OAuthGrants" ("ExpiresAtUtc")""",

        // --- Password reset tokens -----------------------------------------------------
        """
        CREATE TABLE IF NOT EXISTS "PasswordResetTokens" (
            "Id" uuid NOT NULL PRIMARY KEY,
            "UserId" uuid NOT NULL,
            "TokenHash" character varying(128) NOT NULL,
            "CreatedAtUtc" timestamp with time zone NOT NULL,
            "ExpiresAtUtc" timestamp with time zone NOT NULL,
            "UsedAtUtc" timestamp with time zone NULL
        )
        """,
        """CREATE UNIQUE INDEX IF NOT EXISTS "IX_PasswordResetTokens_TokenHash" ON "PasswordResetTokens" ("TokenHash")""",

        // --- My Lab --------------------------------------------------------------------
        """
        CREATE TABLE IF NOT EXISTS "UserLabs" (
            "Id" uuid NOT NULL PRIMARY KEY,
            "OwnerUserId" uuid NOT NULL,
            "Title" character varying(160) NOT NULL,
            "Description" character varying(2000) NOT NULL,
            "Tags" character varying(400) NOT NULL,
            "DefinitionJson" text NOT NULL,
            "DeviceCount" integer NOT NULL,
            "LinkCount" integer NOT NULL,
            "Revision" integer NOT NULL,
            "CreatedAtUtc" timestamp with time zone NOT NULL,
            "UpdatedAtUtc" timestamp with time zone NOT NULL,
            "LastOpenedAtUtc" timestamp with time zone NULL
        )
        """,
        """CREATE INDEX IF NOT EXISTS "IX_UserLabs_OwnerUserId_UpdatedAtUtc" ON "UserLabs" ("OwnerUserId", "UpdatedAtUtc")""",
        """
        CREATE TABLE IF NOT EXISTS "UserLabVersions" (
            "Id" uuid NOT NULL PRIMARY KEY,
            "UserLabId" uuid NOT NULL,
            "Revision" integer NOT NULL,
            "Note" character varying(200) NOT NULL,
            "DefinitionJson" text NOT NULL,
            "DeviceCount" integer NOT NULL,
            "LinkCount" integer NOT NULL,
            "CreatedAtUtc" timestamp with time zone NOT NULL
        )
        """,
        """CREATE UNIQUE INDEX IF NOT EXISTS "IX_UserLabVersions_UserLabId_Revision" ON "UserLabVersions" ("UserLabId", "Revision")""",
        """
        CREATE TABLE IF NOT EXISTS "UserLabActivities" (
            "Id" uuid NOT NULL PRIMARY KEY,
            "UserLabId" uuid NOT NULL,
            "Kind" character varying(32) NOT NULL,
            "Summary" character varying(400) NOT NULL,
            "CreatedAtUtc" timestamp with time zone NOT NULL
        )
        """,
        """CREATE INDEX IF NOT EXISTS "IX_UserLabActivities_UserLabId_CreatedAtUtc" ON "UserLabActivities" ("UserLabId", "CreatedAtUtc")""",
        """
        CREATE TABLE IF NOT EXISTS "StudyMarks" (
            "UserId" uuid NOT NULL REFERENCES "Users" ("Id") ON DELETE CASCADE,
            "Kind" character varying(12) NOT NULL,
            "Resource" character varying(256) NOT NULL,
            "Position" integer NOT NULL, "Furthest" integer NOT NULL, "Completed" boolean NOT NULL,
            "UpdatedAtUtc" timestamp with time zone NOT NULL, PRIMARY KEY ("UserId","Kind","Resource")
        )
        """,
        """ALTER TABLE "StudyMarks" ADD COLUMN IF NOT EXISTS "Bookmarked" boolean NOT NULL DEFAULT FALSE""",
        """ALTER TABLE "StudyMarks" ADD COLUMN IF NOT EXISTS "QuizScore" integer NULL""",
        """ALTER TABLE "ExamAttempts" ADD COLUMN IF NOT EXISTS "PaperTitle" character varying(120) NULL""",
        """
        CREATE TABLE IF NOT EXISTS "ExamPapers" (
            "Id" uuid PRIMARY KEY,
            "Title" character varying(120) NOT NULL,
            "Minutes" integer NOT NULL,
            "Published" boolean NOT NULL,
            "ItemKeysJson" text NOT NULL,
            "Revision" integer NOT NULL,
            "UpdatedAtUtc" timestamp with time zone NOT NULL
        )
        """,

        // --- Nori: turns a day on the key of the site ------------------------------------
        """
        CREATE TABLE IF NOT EXISTS "AiDailyUsage" (
            "Subject" character varying(80) NOT NULL,
            "Day" date NOT NULL,
            "Count" integer NOT NULL,
            PRIMARY KEY ("Subject", "Day")
        )
        """,

        // --- Administration: settings, content of the site, traffic -----------------------
        """ALTER TABLE "Users" ADD COLUMN IF NOT EXISTS "AiDailyLimit" integer NULL""",
        """ALTER TABLE "Questions" ADD COLUMN IF NOT EXISTS "InPractice" boolean NOT NULL DEFAULT FALSE""",
        """CREATE INDEX IF NOT EXISTS "IX_AuditEvents_EntityId_CreatedAtUtc" ON "AuditEvents" ("EntityId", "CreatedAtUtc")""",
        """CREATE INDEX IF NOT EXISTS "IX_AuditEvents_CreatedAtUtc" ON "AuditEvents" ("CreatedAtUtc")""",
        """
        CREATE TABLE IF NOT EXISTS "SiteSettings" (
            "Name" character varying(64) NOT NULL PRIMARY KEY,
            "Value" text NOT NULL,
            "UpdatedAtUtc" timestamp with time zone NOT NULL
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS "SiteLabs" (
            "Id" character varying(96) NOT NULL PRIMARY KEY,
            "DefinitionJson" text NOT NULL,
            "Published" boolean NOT NULL,
            "DeviceCount" integer NOT NULL,
            "Revision" integer NOT NULL,
            "AuthorEmail" character varying(160) NOT NULL,
            "CreatedAtUtc" timestamp with time zone NOT NULL,
            "UpdatedAtUtc" timestamp with time zone NOT NULL
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS "ContentChanges" (
            "Kind" character varying(16) NOT NULL,
            "Key" character varying(128) NOT NULL,
            "Hidden" boolean NOT NULL,
            "TitleVi" character varying(200) NOT NULL,
            "TitleEn" character varying(200) NOT NULL,
            PRIMARY KEY ("Kind", "Key")
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS "SiteDocuments" (
            "Id" uuid NOT NULL PRIMARY KEY,
            "TitleVi" character varying(200) NOT NULL,
            "TitleEn" character varying(200) NOT NULL,
            "Term" integer NOT NULL,
            "Pages" integer NOT NULL,
            "Published" boolean NOT NULL,
            "Size" integer NOT NULL,
            "Content" bytea NOT NULL,
            "UpdatedAtUtc" timestamp with time zone NOT NULL
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS "DailyCounts" (
            "Day" date NOT NULL,
            "Kind" character varying(16) NOT NULL,
            "Key" character varying(100) NOT NULL,
            "Count" bigint NOT NULL,
            PRIMARY KEY ("Day", "Kind", "Key")
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS "DailyVisitors" (
            "Day" date NOT NULL,
            "Hash" character varying(64) NOT NULL,
            PRIMARY KEY ("Day", "Hash")
        )
        """,

        // --- Many accounts and exams: one person's exams, the latest, and those that run out ------
        """CREATE INDEX IF NOT EXISTS "IX_ExamAttempts_OwnerUserId_StartedAtUtc" ON "ExamAttempts" ("OwnerUserId", "StartedAtUtc")""",
        """CREATE INDEX IF NOT EXISTS "IX_ExamAttempts_StartedAtUtc" ON "ExamAttempts" ("StartedAtUtc")""",
        """CREATE INDEX IF NOT EXISTS "IX_ExamAttempts_ExpiresAtUtc" ON "ExamAttempts" ("ExpiresAtUtc") WHERE "Status" = 'in_progress'""",
        """CREATE INDEX IF NOT EXISTS "IX_Users_CreatedAtUtc" ON "Users" ("CreatedAtUtc")""",
    ];

    public static async Task UpgradeAsync(AcademyDbContext db, ILogger logger, CancellationToken ct = default)
    {
        if (!db.Database.IsNpgsql()) return;
        foreach (var sql in Statements)
        {
            await db.Database.ExecuteSqlRawAsync(sql, ct);
        }
        logger.LogInformation("Schema upgrade check complete ({Count} idempotent statements).", Statements.Length);
    }
}
