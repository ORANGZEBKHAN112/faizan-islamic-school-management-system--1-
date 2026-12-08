import type { Express, NextFunction, Request, Response } from "express";
import type { ConnectionPool } from "mssql";
import sql from "mssql";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import multer from "multer";

type PermissionAction = "view" | "create";

type ChatDeps = {
  getPool: () => ConnectionPool | null;
  connectToDb: () => Promise<void>;
  requireChat: (action: PermissionAction) => (req: Request, res: Response, next: NextFunction) => void;
  sendServerError: (res: Response, err: unknown, context: string) => void;
};

const CHAT_DIR = path.join(process.cwd(), "data", "chat-uploads");
const MAX_FILE_BYTES = 15 * 1024 * 1024;
const MAX_BODY = 4000;

const ALLOWED_MIME: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "application/pdf": ".pdf",
  "text/plain": ".txt",
  "text/csv": ".csv",
  "application/zip": ".zip",
  "application/x-zip-compressed": ".zip",
  "application/msword": ".doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/vnd.ms-excel": ".xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/vnd.ms-powerpoint": ".ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
  "audio/mpeg": ".mp3",
  "audio/mp4": ".m4a",
  "audio/wav": ".wav",
  "audio/webm": ".weba",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
};

if (!fs.existsSync(CHAT_DIR)) {
  fs.mkdirSync(CHAT_DIR, { recursive: true });
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, CHAT_DIR),
    filename: (_req, file, cb) => {
      const ext = ALLOWED_MIME[file.mimetype] || ".bin";
      cb(null, `${crypto.randomUUID()}${ext}`);
    },
  }),
  limits: { fileSize: MAX_FILE_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_MIME[file.mimetype]) cb(null, true);
    else cb(new Error("This file type is not allowed"));
  },
});

function isSafeId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,50}$/.test(value);
}

function iso(value: unknown): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function pairKey(a: string, b: string): string {
  return [a, b].sort().join("|");
}

function likePattern(raw: string): string {
  const escaped = raw.replace(/[%_[\]]/g, (ch) => `[${ch}]`);
  return `%${escaped}%`;
}

function safeDownloadName(name: string): string {
  const base = path.basename(name || "file").replace(/[\r\n"]/g, "").trim();
  return (base || "file").slice(0, 180);
}

function previewFor(body: string, file?: Express.Multer.File): string {
  const text = body.trim();
  if (text) return text.slice(0, 180);
  if (!file) return "";
  if (file.mimetype.startsWith("image/")) return "[[photo]]";
  if (file.mimetype.startsWith("video/")) return "[[video]]";
  if (file.mimetype.startsWith("audio/")) return "[[audio]]";
  return `[[file:${safeDownloadName(file.originalname).slice(0, 80)}]]`;
}

function isUniqueViolation(err: unknown): boolean {
  const number = (err as { number?: number })?.number;
  return number === 2601 || number === 2627;
}

function unlinkQuiet(filePath: string | undefined) {
  if (!filePath) return;
  fs.promises.unlink(filePath).catch(() => undefined);
}

export async function ensureChatSchema(pool: ConnectionPool): Promise<void> {
  await pool.request().query(`
    IF OBJECT_ID('ChatConversations', 'U') IS NULL
    BEGIN
      CREATE TABLE ChatConversations (
        id NVARCHAR(50) NOT NULL PRIMARY KEY,
        pairKey NVARCHAR(110) NULL,
        createdOn DATETIME NOT NULL CONSTRAINT DF_ChatConversations_createdOn DEFAULT GETDATE(),
        lastMessageAt DATETIME NULL,
        lastMessagePreview NVARCHAR(300) NULL
      );
    END

    IF NOT EXISTS (
      SELECT 1 FROM sys.indexes
      WHERE name = 'UX_ChatConversations_pairKey' AND object_id = OBJECT_ID('ChatConversations')
    )
      CREATE UNIQUE INDEX UX_ChatConversations_pairKey
      ON ChatConversations(pairKey) WHERE pairKey IS NOT NULL;

    IF OBJECT_ID('ChatParticipants', 'U') IS NULL
    BEGIN
      CREATE TABLE ChatParticipants (
        conversationId NVARCHAR(50) NOT NULL,
        userId NVARCHAR(50) NOT NULL,
        lastReadAt DATETIME NULL,
        CONSTRAINT PK_ChatParticipants PRIMARY KEY (conversationId, userId)
      );
    END

    IF NOT EXISTS (
      SELECT 1 FROM sys.indexes
      WHERE name = 'IX_ChatParticipants_userId' AND object_id = OBJECT_ID('ChatParticipants')
    )
      CREATE INDEX IX_ChatParticipants_userId ON ChatParticipants(userId);

    IF OBJECT_ID('ChatMessages', 'U') IS NULL
    BEGIN
      CREATE TABLE ChatMessages (
        id NVARCHAR(50) NOT NULL PRIMARY KEY,
        conversationId NVARCHAR(50) NOT NULL,
        senderId NVARCHAR(50) NOT NULL,
        body NVARCHAR(MAX) NULL,
        createdOn DATETIME NOT NULL CONSTRAINT DF_ChatMessages_createdOn DEFAULT GETDATE()
      );
    END

    IF NOT EXISTS (
      SELECT 1 FROM sys.indexes
      WHERE name = 'IX_ChatMessages_conversation_created' AND object_id = OBJECT_ID('ChatMessages')
    )
      CREATE INDEX IX_ChatMessages_conversation_created ON ChatMessages(conversationId, createdOn);

    IF OBJECT_ID('ChatAttachments', 'U') IS NULL
    BEGIN
      CREATE TABLE ChatAttachments (
        id NVARCHAR(50) NOT NULL PRIMARY KEY,
        messageId NVARCHAR(50) NOT NULL,
        originalName NVARCHAR(255) NOT NULL,
        storedName NVARCHAR(255) NOT NULL,
        mimeType NVARCHAR(120) NOT NULL,
        fileSize INT NOT NULL
      );
    END

    IF NOT EXISTS (
      SELECT 1 FROM sys.indexes
      WHERE name = 'IX_ChatAttachments_messageId' AND object_id = OBJECT_ID('ChatAttachments')
    )
      CREATE INDEX IX_ChatAttachments_messageId ON ChatAttachments(messageId);
  `);
}

let schemaReady = false;

async function poolOf(deps: ChatDeps): Promise<ConnectionPool | null> {
  let pool = deps.getPool();
  if (!pool || !pool.connected) {
    await deps.connectToDb();
    pool = deps.getPool();
    schemaReady = false;
  }
  if (pool && !schemaReady) {
    await ensureChatSchema(pool);
    schemaReady = true;
  }
  return pool;
}

type Person = { id: string; fullName: string; username: string; role: string };

function mapPerson(row: Record<string, unknown>): Person {
  return {
    id: String(row.id ?? row.otherId ?? ""),
    fullName: String(row.fullName ?? row.otherName ?? ""),
    username: String(row.username ?? row.otherUsername ?? ""),
    role: String(row.role ?? row.otherRole ?? ""),
  };
}

async function loadConversation(pool: ConnectionPool, conversationId: string, userId: string) {
  const result = await pool.request()
    .input("id", sql.NVarChar(50), conversationId)
    .input("me", sql.NVarChar(50), userId)
    .query(`
      SELECT
        c.id,
        c.lastMessageAt,
        c.lastMessagePreview,
        other.id AS otherId,
        other.fullName AS otherName,
        other.username AS otherUsername,
        other.role AS otherRole,
        (
          SELECT COUNT(*)
          FROM ChatMessages m
          WHERE m.conversationId = c.id
            AND m.senderId <> @me
            AND (me.lastReadAt IS NULL OR m.createdOn > me.lastReadAt)
        ) AS unreadCount
      FROM ChatParticipants me
      INNER JOIN ChatConversations c ON c.id = me.conversationId
      OUTER APPLY (
        SELECT TOP 1 op.userId
        FROM ChatParticipants op
        WHERE op.conversationId = c.id AND op.userId <> @me
        ORDER BY op.userId
      ) otherPart
      INNER JOIN Users other ON other.id = otherPart.userId
      WHERE me.userId = @me AND c.id = @id
    `);
  const row = result.recordset[0] as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row.id),
    otherUser: mapPerson(row),
    lastMessagePreview: row.lastMessagePreview == null ? null : String(row.lastMessagePreview),
    lastMessageAt: iso(row.lastMessageAt),
    unreadCount: Number(row.unreadCount || 0),
  };
}

async function isMember(pool: ConnectionPool, conversationId: string, userId: string): Promise<boolean> {
  const result = await pool.request()
    .input("conversationId", sql.NVarChar(50), conversationId)
    .input("userId", sql.NVarChar(50), userId)
    .query(`
      SELECT 1 AS ok
      FROM ChatParticipants
      WHERE conversationId = @conversationId AND userId = @userId
    `);
  return result.recordset.length > 0;
}

type AttachmentRow = {
  id: string;
  messageId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
};

async function attachmentsFor(pool: ConnectionPool, messageIds: string[]): Promise<Map<string, AttachmentRow[]>> {
  const grouped = new Map<string, AttachmentRow[]>();
  if (messageIds.length === 0) return grouped;
  const request = pool.request();
  const names = messageIds.map((id, index) => {
    request.input(`m${index}`, sql.NVarChar(50), id);
    return `@m${index}`;
  });
  const result = await request.query(`
    SELECT id, messageId, originalName, mimeType, fileSize
    FROM ChatAttachments
    WHERE messageId IN (${names.join(", ")})
  `);
  for (const row of result.recordset as Array<Record<string, unknown>>) {
    const messageId = String(row.messageId);
    const list = grouped.get(messageId) ?? [];
    list.push({
      id: String(row.id),
      messageId,
      fileName: String(row.originalName),
      mimeType: String(row.mimeType),
      fileSize: Number(row.fileSize || 0),
    });
    grouped.set(messageId, list);
  }
  return grouped;
}

function mapMessage(row: Record<string, unknown>, attachments: AttachmentRow[]) {
  return {
    id: String(row.id),
    conversationId: String(row.conversationId),
    senderId: String(row.senderId),
    body: row.body == null ? "" : String(row.body),
    createdOn: iso(row.createdOn) ?? new Date().toISOString(),
    attachments,
  };
}

function chatUpload(req: Request, res: Response, next: NextFunction) {
  upload.single("file")(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    const multerErr = err as { code?: string; message?: string };
    const message = multerErr.code === "LIMIT_FILE_SIZE"
      ? "File must be 15 MB or smaller"
      : multerErr.message || "Upload failed";
    res.status(400).json({ message });
  });
}

export function registerChatRoutes(app: Express, deps: ChatDeps): void {
  app.get("/api/chat/unread", deps.requireChat("view"), async (req, res) => {
    try {
      const pool = await poolOf(deps);
      if (!pool || !req.auth) return res.status(503).json({ message: "Database connection not available" });
      const result = await pool.request()
        .input("me", sql.NVarChar(50), req.auth.id)
        .query(`
          SELECT COUNT(*) AS cnt
          FROM ChatMessages m
          INNER JOIN ChatParticipants me ON me.conversationId = m.conversationId AND me.userId = @me
          WHERE m.senderId <> @me
            AND (me.lastReadAt IS NULL OR m.createdOn > me.lastReadAt)
        `);
      res.json({ count: Number(result.recordset[0]?.cnt || 0) });
    } catch (err) {
      deps.sendServerError(res, err, "Error counting chat unread");
    }
  });

  app.get("/api/chat/people", deps.requireChat("view"), async (req, res) => {
    try {
      const pool = await poolOf(deps);
      if (!pool || !req.auth) return res.status(503).json({ message: "Database connection not available" });
      const q = String(req.query.q || "").trim().slice(0, 80);
      const student = String(req.auth.role || "").trim().toLowerCase() === "student";
      const staffOnly = student || q.length === 0;
      const result = await pool.request()
        .input("me", sql.NVarChar(50), req.auth.id)
        .input("like", sql.NVarChar(200), likePattern(q))
        .input("staffOnly", sql.Bit, staffOnly ? 1 : 0)
        .input("hasQuery", sql.Bit, q ? 1 : 0)
        .query(`
          SELECT TOP 40 id, fullName, username, role
          FROM Users
          WHERE id <> @me
            AND ISNULL(isActive, 1) = 1
            AND (@staffOnly = 0 OR LOWER(LTRIM(RTRIM(role))) <> 'student')
            AND (
              @hasQuery = 0
              OR fullName LIKE @like
              OR username LIKE @like
            )
          ORDER BY fullName
        `);
      res.json((result.recordset as Array<Record<string, unknown>>).map(mapPerson));
    } catch (err) {
      deps.sendServerError(res, err, "Error searching chat people");
    }
  });

  app.get("/api/chat/conversations", deps.requireChat("view"), async (req, res) => {
    try {
      const pool = await poolOf(deps);
      if (!pool || !req.auth) return res.status(503).json({ message: "Database connection not available" });
      const result = await pool.request()
        .input("me", sql.NVarChar(50), req.auth.id)
        .query(`
          SELECT
            c.id,
            c.lastMessageAt,
            c.lastMessagePreview,
            other.id AS otherId,
            other.fullName AS otherName,
            other.username AS otherUsername,
            other.role AS otherRole,
            (
              SELECT COUNT(*)
              FROM ChatMessages m
              WHERE m.conversationId = c.id
                AND m.senderId <> @me
                AND (me.lastReadAt IS NULL OR m.createdOn > me.lastReadAt)
            ) AS unreadCount
          FROM ChatParticipants me
          INNER JOIN ChatConversations c ON c.id = me.conversationId
          OUTER APPLY (
            SELECT TOP 1 op.userId
            FROM ChatParticipants op
            WHERE op.conversationId = c.id AND op.userId <> @me
            ORDER BY op.userId
          ) otherPart
          INNER JOIN Users other ON other.id = otherPart.userId
          WHERE me.userId = @me
          ORDER BY ISNULL(c.lastMessageAt, c.createdOn) DESC
        `);
      res.json((result.recordset as Array<Record<string, unknown>>).map((row) => ({
        id: String(row.id),
        otherUser: mapPerson(row),
        lastMessagePreview: row.lastMessagePreview == null ? null : String(row.lastMessagePreview),
        lastMessageAt: iso(row.lastMessageAt),
        unreadCount: Number(row.unreadCount || 0),
      })));
    } catch (err) {
      deps.sendServerError(res, err, "Error listing chats");
    }
  });

  app.post("/api/chat/conversations", deps.requireChat("create"), async (req, res) => {
    try {
      const pool = await poolOf(deps);
      if (!pool || !req.auth) return res.status(503).json({ message: "Database connection not available" });
      const otherId = req.body?.userId;
      if (!isSafeId(otherId)) return res.status(400).json({ message: "Choose a person to message" });
      if (otherId === req.auth.id) return res.status(400).json({ message: "You cannot message yourself" });

      const other = await pool.request()
        .input("id", sql.NVarChar(50), otherId)
        .query(`
          SELECT id, fullName, username, role
          FROM Users
          WHERE id = @id AND ISNULL(isActive, 1) = 1
        `);
      const otherRow = other.recordset[0] as Record<string, unknown> | undefined;
      if (!otherRow) return res.status(404).json({ message: "That person is not available" });

      const meIsStudent = String(req.auth.role || "").trim().toLowerCase() === "student";
      const otherIsStudent = String(otherRow.role || "").trim().toLowerCase() === "student";
      if (meIsStudent && otherIsStudent) {
        return res.status(403).json({ message: "Students can message school staff only" });
      }

      const key = pairKey(req.auth.id, otherId);
      const existing = await pool.request()
        .input("pairKey", sql.NVarChar(110), key)
        .query("SELECT id FROM ChatConversations WHERE pairKey = @pairKey");
      let conversationId = existing.recordset[0]?.id as string | undefined;

      if (!conversationId) {
        conversationId = crypto.randomUUID();
        const transaction = new sql.Transaction(pool);
        await transaction.begin();
        try {
          await new sql.Request(transaction)
            .input("id", sql.NVarChar(50), conversationId)
            .input("pairKey", sql.NVarChar(110), key)
            .query(`
              INSERT INTO ChatConversations (id, pairKey, createdOn)
              VALUES (@id, @pairKey, GETDATE())
            `);
          await new sql.Request(transaction)
            .input("conversationId", sql.NVarChar(50), conversationId)
            .input("me", sql.NVarChar(50), req.auth.id)
            .input("other", sql.NVarChar(50), otherId)
            .query(`
              INSERT INTO ChatParticipants (conversationId, userId) VALUES (@conversationId, @me);
              INSERT INTO ChatParticipants (conversationId, userId) VALUES (@conversationId, @other);
            `);
          await transaction.commit();
        } catch (err) {
          await transaction.rollback();
          if (!isUniqueViolation(err)) throw err;
          const again = await pool.request()
            .input("pairKey", sql.NVarChar(110), key)
            .query("SELECT id FROM ChatConversations WHERE pairKey = @pairKey");
          conversationId = again.recordset[0]?.id as string | undefined;
          if (!conversationId) throw err;
        }
      }

      const conversation = await loadConversation(pool, conversationId, req.auth.id);
      if (!conversation) return res.status(500).json({ message: "Chat could not be opened" });
      res.json(conversation);
    } catch (err) {
      deps.sendServerError(res, err, "Error opening chat");
    }
  });

  app.get("/api/chat/conversations/:id/messages", deps.requireChat("view"), async (req, res) => {
    try {
      const pool = await poolOf(deps);
      if (!pool || !req.auth) return res.status(503).json({ message: "Database connection not available" });
      const conversationId = String(req.params.id || "");
      if (!isSafeId(conversationId)) return res.status(404).json({ message: "Conversation not found" });
      if (!(await isMember(pool, conversationId, req.auth.id))) {
        return res.status(404).json({ message: "Conversation not found" });
      }

      const afterRaw = String(req.query.after || "").trim();
      const parsedAfter = afterRaw ? new Date(afterRaw) : null;
      if (parsedAfter && Number.isNaN(parsedAfter.getTime())) {
        return res.status(400).json({ message: "Invalid cursor" });
      }
      // Overlap the cursor so SQL datetime rounding cannot skip a message.
      const after = parsedAfter ? new Date(parsedAfter.getTime() - 2000) : null;

      const request = pool.request()
        .input("conversationId", sql.NVarChar(50), conversationId)
        .input("after", sql.DateTime, after);
      const result = after
        ? await request.query(`
            SELECT TOP 100 id, conversationId, senderId, body, createdOn
            FROM ChatMessages
            WHERE conversationId = @conversationId AND createdOn >= @after
            ORDER BY createdOn ASC
          `)
        : await request.query(`
            SELECT id, conversationId, senderId, body, createdOn
            FROM (
              SELECT TOP 80 id, conversationId, senderId, body, createdOn
              FROM ChatMessages
              WHERE conversationId = @conversationId
              ORDER BY createdOn DESC
            ) recent
            ORDER BY createdOn ASC
          `);

      const rows = result.recordset as Array<Record<string, unknown>>;
      const attachments = await attachmentsFor(pool, rows.map((row) => String(row.id)));
      const read = await pool.request()
        .input("conversationId", sql.NVarChar(50), conversationId)
        .input("me", sql.NVarChar(50), req.auth.id)
        .query(`
          SELECT TOP 1 lastReadAt
          FROM ChatParticipants
          WHERE conversationId = @conversationId AND userId <> @me
        `);

      res.json({
        messages: rows.map((row) => mapMessage(row, attachments.get(String(row.id)) ?? [])),
        otherLastReadAt: iso(read.recordset[0]?.lastReadAt),
      });
    } catch (err) {
      deps.sendServerError(res, err, "Error loading messages");
    }
  });

  app.post("/api/chat/conversations/:id/read", deps.requireChat("view"), async (req, res) => {
    try {
      const pool = await poolOf(deps);
      if (!pool || !req.auth) return res.status(503).json({ message: "Database connection not available" });
      const conversationId = String(req.params.id || "");
      if (!isSafeId(conversationId)) return res.status(404).json({ message: "Conversation not found" });
      const updated = await pool.request()
        .input("conversationId", sql.NVarChar(50), conversationId)
        .input("me", sql.NVarChar(50), req.auth.id)
        .query(`
          UPDATE ChatParticipants
          SET lastReadAt = GETDATE()
          WHERE conversationId = @conversationId AND userId = @me
        `);
      if (!updated.rowsAffected[0]) return res.status(404).json({ message: "Conversation not found" });
      res.json({ ok: true });
    } catch (err) {
      deps.sendServerError(res, err, "Error marking chat read");
    }
  });

  app.post(
    "/api/chat/conversations/:id/messages",
    deps.requireChat("create"),
    async (req, res, next) => {
      try {
        const pool = await poolOf(deps);
        if (!pool || !req.auth) return res.status(503).json({ message: "Database connection not available" });
        const conversationId = String(req.params.id || "");
        if (!isSafeId(conversationId) || !(await isMember(pool, conversationId, req.auth.id))) {
          return res.status(404).json({ message: "Conversation not found" });
        }
        next();
      } catch (err) {
        next(err);
      }
    },
    chatUpload,
    async (req, res) => {
      const file = req.file;
      try {
        const pool = await poolOf(deps);
        if (!pool || !req.auth) {
          unlinkQuiet(file?.path);
          return res.status(503).json({ message: "Database connection not available" });
        }
        const conversationId = String(req.params.id || "");
        const body = String(req.body?.body || "").trim().slice(0, MAX_BODY);
        if (!body && !file) {
          return res.status(400).json({ message: "Write a message or attach a file" });
        }
        if (file && !ALLOWED_MIME[file.mimetype]) {
          unlinkQuiet(file.path);
          return res.status(400).json({ message: "This file type is not allowed" });
        }

        const messageId = crypto.randomUUID();
        const attachmentId = file ? crypto.randomUUID() : null;
        const preview = previewFor(body, file);
        const transaction = new sql.Transaction(pool);
        await transaction.begin();
        try {
          await new sql.Request(transaction)
            .input("id", sql.NVarChar(50), messageId)
            .input("conversationId", sql.NVarChar(50), conversationId)
            .input("senderId", sql.NVarChar(50), req.auth.id)
            .input("body", sql.NVarChar(sql.MAX), body)
            .query(`
              INSERT INTO ChatMessages (id, conversationId, senderId, body, createdOn)
              VALUES (@id, @conversationId, @senderId, @body, GETDATE())
            `);
          if (file && attachmentId) {
            await new sql.Request(transaction)
              .input("id", sql.NVarChar(50), attachmentId)
              .input("messageId", sql.NVarChar(50), messageId)
              .input("originalName", sql.NVarChar(255), safeDownloadName(file.originalname))
              .input("storedName", sql.NVarChar(255), file.filename)
              .input("mimeType", sql.NVarChar(120), file.mimetype)
              .input("fileSize", sql.Int, file.size)
              .query(`
                INSERT INTO ChatAttachments (id, messageId, originalName, storedName, mimeType, fileSize)
                VALUES (@id, @messageId, @originalName, @storedName, @mimeType, @fileSize)
              `);
          }
          await new sql.Request(transaction)
            .input("id", sql.NVarChar(50), conversationId)
            .input("preview", sql.NVarChar(300), preview)
            .query(`
              UPDATE ChatConversations
              SET lastMessageAt = GETDATE(), lastMessagePreview = @preview
              WHERE id = @id
            `);
          await new sql.Request(transaction)
            .input("conversationId", sql.NVarChar(50), conversationId)
            .input("me", sql.NVarChar(50), req.auth.id)
            .query(`
              UPDATE ChatParticipants
              SET lastReadAt = GETDATE()
              WHERE conversationId = @conversationId AND userId = @me
            `);
          await transaction.commit();
        } catch (err) {
          await transaction.rollback();
          unlinkQuiet(file?.path);
          throw err;
        }

        const saved = await pool.request()
          .input("id", sql.NVarChar(50), messageId)
          .query(`
            SELECT id, conversationId, senderId, body, createdOn
            FROM ChatMessages
            WHERE id = @id
          `);
        const row = saved.recordset[0] as Record<string, unknown>;
        const attachments = file && attachmentId
          ? [{
              id: attachmentId,
              messageId,
              fileName: safeDownloadName(file.originalname),
              mimeType: file.mimetype,
              fileSize: file.size,
            }]
          : [];
        res.status(201).json(mapMessage(row, attachments));
      } catch (err) {
        unlinkQuiet(file?.path);
        deps.sendServerError(res, err, "Error sending chat message");
      }
    }
  );

  app.get("/api/chat/attachments/:id", deps.requireChat("view"), async (req, res) => {
    try {
      const pool = await poolOf(deps);
      if (!pool || !req.auth) return res.status(503).json({ message: "Database connection not available" });
      const id = String(req.params.id || "");
      if (!isSafeId(id)) return res.status(404).json({ message: "File not found" });

      const result = await pool.request()
        .input("id", sql.NVarChar(50), id)
        .input("me", sql.NVarChar(50), req.auth.id)
        .query(`
          SELECT a.originalName, a.storedName, a.mimeType
          FROM ChatAttachments a
          INNER JOIN ChatMessages m ON m.id = a.messageId
          INNER JOIN ChatParticipants p ON p.conversationId = m.conversationId AND p.userId = @me
          WHERE a.id = @id
        `);
      const row = result.recordset[0] as { originalName?: string; storedName?: string; mimeType?: string } | undefined;
      if (!row?.storedName || !/^[a-f0-9-]{36}\.[a-z0-9]{1,8}$/i.test(row.storedName)) {
        return res.status(404).json({ message: "File not found" });
      }

      const full = path.resolve(CHAT_DIR, row.storedName);
      const relative = path.relative(CHAT_DIR, full);
      if (relative.startsWith("..") || path.isAbsolute(relative) || !fs.existsSync(full)) {
        return res.status(404).json({ message: "File not found" });
      }

      const mime = ALLOWED_MIME[String(row.mimeType)] ? String(row.mimeType) : "application/octet-stream";
      const inline = mime.startsWith("image/") || mime.startsWith("audio/") || mime.startsWith("video/") || mime === "application/pdf";
      const downloadName = safeDownloadName(String(row.originalName || "file"));
      res.setHeader("Content-Type", mime);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "private, max-age=3600");
      res.setHeader(
        "Content-Disposition",
        `${inline ? "inline" : "attachment"}; filename="${downloadName}"; filename*=UTF-8''${encodeURIComponent(downloadName)}`
      );
      fs.createReadStream(full).pipe(res);
    } catch (err) {
      deps.sendServerError(res, err, "Error downloading chat attachment");
    }
  });
}
