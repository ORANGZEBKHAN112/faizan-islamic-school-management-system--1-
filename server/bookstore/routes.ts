import type { Express, Request, Response, NextFunction } from "express";
import type { ConnectionPool } from "mssql";
import crypto from "crypto";
import sql from "mssql";
import { availableStock, postInventoryMovement } from "./ledger.js";
import { BookPricingError, assertValidSessionLabel, listBookPricesForSession, resolveBookPricesForSession } from "./pricing.js";
import {
  computeEnrollmentDemand,
  createStockReservation,
  assertCourseCounterSaleBlocked,
  executeBookSale,
  quotePackForStore,
  releaseStockReservation,
  resolveStudentForSale,
} from "./salesLogic.js";
import { ensureBookCatalog, ensureBookstoreSchema, seedBookstoreStores } from "./schema.js";
import { registerCourseSellingRoutes } from "./courseRoutes.js";
import { adjustClassBalance, adjustClassExtra } from "./courseFlow.js";
import {
  approveBookReturn,
  BookstoreFlowError,
  buildReceipt,
  buildReconciliation,
  cancelBookSale,
  completeRefund,
  createBookReturn,
  createRefund,
  getSaleDetail,
  postBookReturn,
  submitBookReturn,
} from "./returnsLogic.js";

type PermissionAction = "view" | "create" | "update" | "delete";

type AuthUserRow = {
  id: string;
  username: string;
  role: string;
  campusId: string | null;
  campusIds: string[];
};

export type BookstoreRouteDeps = {
  getPool: () => ConnectionPool | null;
  connectToDb: () => Promise<void>;
  loadAuthUser: (req: Request) => Promise<AuthUserRow | null>;
  requireBookstore: (action: PermissionAction) => (req: Request, res: Response, next: NextFunction) => void;
  sendServerError: (res: Response, err: unknown, message: string) => void;
  isSuperAdminRole: (role: string | null | undefined) => boolean;
  canApplyBookstoreDiscount: (req: Request) => Promise<boolean>;
};

function pricingErrorResponse(res: Response, err: unknown) {
  if (err instanceof BookPricingError) {
    return res.status(err.code === "MISSING_PRICE" ? 422 : 400).json({ message: err.message, code: err.code, details: err.details });
  }
  return null;
}

function parsePage(req: Request) {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
  return { page, limit, offset: (page - 1) * limit };
}

function mapBook(row: Record<string, unknown>) {
  const active = row.is_active;
  return {
    id: row.id,
    title: row.title,
    isbn: row.isbn,
    barcode: row.barcode,
    publisher: row.publisher,
    edition: row.edition,
    subject: row.subject,
    description: row.description,
    unitOfMeasure: row.unit_of_measure,
    imageUrl: row.image_url,
    isActive: active === true || active === 1 || active === "1",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function duplicateBookMessage(
  pool: ConnectionPool,
  isbn: string | null,
  barcode: string | null
): Promise<string> {
  if (isbn) {
    const r = await pool.request().input("isbn", sql.NVarChar(32), isbn).query(`
      SELECT TOP 1 title, is_active FROM BookCatalog WHERE isbn = @isbn
    `);
    const row = r.recordset[0] as { title?: string; is_active?: boolean | number } | undefined;
    if (row?.title) {
      const inactive = row.is_active === 0 || row.is_active === false;
      return inactive
        ? `ISBN already used by inactive book "${row.title}" — clear search or ask admin to reactivate.`
        : `ISBN already used by "${row.title}".`;
    }
  }
  if (barcode) {
    const r = await pool.request().input("barcode", sql.NVarChar(64), barcode).query(`
      SELECT TOP 1 title FROM BookCatalog WHERE barcode = @barcode
    `);
    const title = (r.recordset[0] as { title?: string } | undefined)?.title;
    if (title) return `Barcode already used by "${title}".`;
  }
  return "ISBN or barcode already exists in the catalog.";
}

async function ensureBookstoreReady(pool: ConnectionPool): Promise<void> {
  await ensureBookstoreSchema(pool);
  await seedBookstoreStores(pool);
}

function emptyToNull(value: unknown): string | null {
  if (value == null) return null;
  const s = String(value).trim();
  return s === "" ? null : s;
}

async function respondBookstoreWriteError(
  res: Response,
  err: unknown,
  sendServerError: BookstoreRouteDeps["sendServerError"],
  context: string,
  pool?: ConnectionPool | null,
  dup?: { isbn: string | null; barcode: string | null }
): Promise<void> {
  const msg = err instanceof Error ? err.message : String(err);
  if (/Invalid object name/i.test(msg)) {
    res.status(503).json({
      message: "Bookstore database tables are missing. Restart the server after deploy so schema patches can run.",
      code: "BOOKSTORE_SCHEMA_MISSING",
    });
    return;
  }
  if (/UX_BookCatalog/i.test(msg)) {
    let message = "ISBN or barcode already exists in the catalog.";
    if (pool && dup) {
      try {
        message = await duplicateBookMessage(pool, dup.isbn, dup.barcode);
      } catch {
        /* keep default */
      }
    }
    res.status(409).json({ message, code: "DUPLICATE_ISBN_OR_BARCODE" });
    return;
  }
  sendServerError(res, err, context);
}

async function assertStoreCampusAccess(
  authUser: AuthUserRow,
  storeId: string,
  pool: ConnectionPool,
  isSuperAdminRole: BookstoreRouteDeps["isSuperAdminRole"]
): Promise<{ ok: boolean; campusId: string | null }> {
  const r = await pool.request().input("id", storeId).query(`
    SELECT store_type, campus_id FROM BookstoreStores WHERE id = @id AND is_active = 1
  `);
  const row = r.recordset[0];
  if (!row) return { ok: false, campusId: null };
  if (row.store_type === "central") {
    return { ok: isSuperAdminRole(authUser.role) || authUser.role === "Admin", campusId: null };
  }
  const campusId = row.campus_id ? String(row.campus_id) : null;
  if (isSuperAdminRole(authUser.role) || authUser.role === "Admin") return { ok: true, campusId };
  if (campusId && authUser.campusIds.includes(campusId)) return { ok: true, campusId };
  return { ok: false, campusId };
}

function sendFlow(res: Response, err: unknown, sendServerError: BookstoreRouteDeps["sendServerError"], context: string) {
  if (err instanceof BookstoreFlowError) {
    res.status(err.status).json({ message: err.message, code: err.code });
    return;
  }
  sendServerError(res, err, context);
}

export function registerBookstoreRoutes(app: Express, deps: BookstoreRouteDeps): void {
  const { getPool, connectToDb, loadAuthUser, requireBookstore, sendServerError, isSuperAdminRole, canApplyBookstoreDiscount } = deps;
  const v = requireBookstore("view");
  const c = requireBookstore("create");
  const u = requireBookstore("update");

  app.get("/api/bookstore/dashboard", v, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });

      const campusId = req.query.campusId ? String(req.query.campusId) : null;
      let storeFilter = "";
      const request = pool.request();
      if (campusId && campusId !== "all") {
        request.input("campusId", campusId);
        storeFilter = `AND s.campus_id = @campusId`;
      } else if (!isSuperAdminRole(authUser.role) && authUser.role !== "Admin" && authUser.campusIds.length) {
        authUser.campusIds.forEach((id, i) => request.input(`c${i}`, id));
        storeFilter = `AND s.campus_id IN (${authUser.campusIds.map((_, i) => `@c${i}`).join(",")})`;
      }

      const sales = await request.query(`
        SELECT
          COUNT(*) AS saleCount,
          COALESCE(SUM(total), 0) AS grossSales,
          COALESCE(SUM(paid_amount), 0) AS collected,
          COALESCE(SUM(total - paid_amount), 0) AS outstanding
        FROM BookSales bs
        JOIN BookstoreStores s ON s.id = bs.store_id
        WHERE bs.status = 'posted' ${storeFilter.replace(/s\./g, "s.")}
      `);

      const inv = await pool.request().query(`
        SELECT
          COALESCE(SUM(b.on_hand), 0) AS onHand,
          COALESCE(SUM(b.in_transit), 0) AS inTransit,
          COALESCE(SUM(b.on_hand * b.avg_cost), 0) AS inventoryValue
        FROM BookInventoryBalances b
      `);

      const lowStock = await pool.request().query(`
        SELECT TOP 10 bc.title, b.on_hand AS onHand, s.name AS storeName
        FROM BookInventoryBalances b
        JOIN BookCatalog bc ON bc.id = b.book_id
        JOIN BookstoreStores s ON s.id = b.store_id
        WHERE b.on_hand > 0 AND b.on_hand <= 5 AND bc.is_active = 1
        ORDER BY b.on_hand ASC
      `);

      const pendingTransfers = await pool.request().query(`
        SELECT COUNT(*) AS cnt FROM BookStockTransfers
        WHERE status IN ('submitted', 'approved', 'dispatched')
      `);

      res.json({
        sales: sales.recordset[0],
        inventory: inv.recordset[0],
        lowStock: lowStock.recordset,
        pendingTransfers: pendingTransfers.recordset[0]?.cnt ?? 0,
      });
    } catch (err) {
      sendServerError(res, err, "Error loading bookstore dashboard");
    }
  });

  app.get("/api/bookstore/books", v, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      await ensureBookCatalog(pool);
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(1000, Math.max(1, Number(req.query.limit) || 500));
      const offset = (page - 1) * limit;
      const search = String(req.query.search || "").trim();
      const activeOnly = req.query.activeOnly !== "0";
      let where = "WHERE 1=1";
      if (activeOnly) where += " AND is_active = 1";
      if (search) {
        where += " AND (title LIKE @q OR isbn LIKE @q OR barcode LIKE @q OR publisher LIKE @q)";
      }
      const countReq = pool.request();
      const listReq = pool.request();
      if (search) {
        countReq.input("q", sql.NVarChar(200), `%${search}%`);
        listReq.input("q", sql.NVarChar(200), `%${search}%`);
      }
      const total = (await countReq.query(`SELECT COUNT(*) AS total FROM BookCatalog ${where}`)).recordset[0]?.total ?? 0;
      const rows = await listReq.query(`
        SELECT * FROM BookCatalog ${where}
        ORDER BY title ASC
        OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY
      `);
      res.json({ data: rows.recordset.map(mapBook), page, limit, total });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/Invalid object name/i.test(msg)) {
        return res.status(503).json({
          message: "Bookstore tables are not ready. Restart the server after deploy.",
          code: "BOOKSTORE_SCHEMA_MISSING",
        });
      }
      console.error("Error fetching books", err);
      return res.status(500).json({ message: msg || "Error fetching books" });
    }
  });

  app.post("/api/bookstore/books", c, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      await ensureBookCatalog(pool);
      const body = req.body || {};
      const title = String(body.title || "").trim();
      if (!title) return res.status(400).json({ message: "Title is required" });
      const isbn = emptyToNull(body.isbn);
      const barcode = emptyToNull(body.barcode);
      const id = crypto.randomUUID();
      await pool.request()
        .input("id", sql.NVarChar(50), id)
        .input("title", sql.NVarChar(300), title)
        .input("isbn", sql.NVarChar(32), isbn)
        .input("barcode", sql.NVarChar(64), barcode)
        .input("publisher", sql.NVarChar(200), emptyToNull(body.publisher))
        .input("edition", sql.NVarChar(80), emptyToNull(body.edition))
        .input("subject", sql.NVarChar(120), emptyToNull(body.subject))
        .input("description", sql.NVarChar(sql.MAX), emptyToNull(body.description))
        .input("unitOfMeasure", sql.NVarChar(30), String(body.unitOfMeasure || "Unit").trim() || "Unit")
        .input("imageUrl", sql.NVarChar(500), emptyToNull(body.imageUrl))
        .input("isActive", sql.Bit, body.isActive === false ? 0 : 1)
        .query(`
          INSERT INTO BookCatalog (
            id, title, isbn, barcode, publisher, edition, subject, description,
            unit_of_measure, image_url, is_active
          ) VALUES (
            @id, @title, @isbn, @barcode, @publisher, @edition, @subject, @description,
            @unitOfMeasure, @imageUrl, @isActive
          )
        `);
      res.status(201).json({ id, message: "Book created" });
    } catch (err: unknown) {
      const body = req.body || {};
      await respondBookstoreWriteError(res, err, sendServerError, "Error creating book", getPool(), {
        isbn: emptyToNull(body.isbn),
        barcode: emptyToNull(body.barcode),
      });
    }
  });

  app.put("/api/bookstore/books/:id", u, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const { id } = req.params;
      const body = req.body || {};
      await pool.request()
        .input("id", id)
        .input("title", String(body.title || "").trim())
        .input("isbn", body.isbn ?? null)
        .input("barcode", body.barcode ?? null)
        .input("publisher", body.publisher ?? null)
        .input("edition", body.edition ?? null)
        .input("subject", body.subject ?? null)
        .input("description", body.description ?? null)
        .input("unitOfMeasure", body.unitOfMeasure || "Unit")
        .input("imageUrl", body.imageUrl ?? null)
        .input("isActive", body.isActive === false ? 0 : 1)
        .query(`
          UPDATE BookCatalog SET
            title = @title, isbn = @isbn, barcode = @barcode, publisher = @publisher,
            edition = @edition, subject = @subject, description = @description,
            unit_of_measure = @unitOfMeasure, image_url = @imageUrl, is_active = @isActive,
            updated_at = SYSUTCDATETIME()
          WHERE id = @id
        `);
      res.json({ message: "Book updated" });
    } catch (err) {
      sendServerError(res, err, "Error updating book");
    }
  });

  app.post("/api/bookstore/book-prices", u, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      await ensureBookstoreReady(pool);
      const authUser = await loadAuthUser(req);
      const { bookId, academicSession, purchaseCost, sellingPrice } = req.body || {};
      if (!bookId || !academicSession) {
        return res.status(400).json({ message: "bookId and academicSession are required" });
      }
      let session: string;
      try {
        session = assertValidSessionLabel(String(academicSession));
      } catch (err) {
        const mapped = pricingErrorResponse(res, err);
        if (mapped) return mapped;
        throw err;
      }
      const id = crypto.randomUUID();
      await pool.request()
        .input("id", id)
        .input("bookId", bookId)
        .input("session", session)
        .input("purchaseCost", Number(purchaseCost) || 0)
        .input("sellingPrice", Number(sellingPrice) || 0)
        .input("createdBy", authUser?.id ?? null)
        .query(`
          MERGE BookPrices AS t
          USING (SELECT @bookId AS book_id, @session AS academic_session) AS s
          ON t.book_id = s.book_id AND t.academic_session = s.academic_session
          WHEN MATCHED THEN UPDATE SET
            purchase_cost = @purchaseCost, selling_price = @sellingPrice, effective_from = CAST(GETUTCDATE() AS DATE)
          WHEN NOT MATCHED THEN INSERT (id, book_id, academic_session, purchase_cost, selling_price, created_by)
            VALUES (@id, @bookId, @session, @purchaseCost, @sellingPrice, @createdBy);
        `);
      res.json({ message: "Price saved" });
    } catch (err) {
      sendServerError(res, err, "Error saving book price");
    }
  });

  app.get("/api/bookstore/stores", v, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const rows = await pool.request().query(`
        SELECT id, store_type AS storeType, campus_id AS campusId, name, is_active AS isActive
        FROM BookstoreStores WHERE is_active = 1 ORDER BY store_type, name
      `);
      let data: Array<{ storeType: string; campusId: string | null; id: string; name: string; isActive: boolean }> = [
        ...rows.recordset,
      ];
      if (!isSuperAdminRole(authUser.role) && authUser.role !== "Admin") {
        data = data.filter(
          (s: { storeType: string; campusId: string | null }) =>
            s.storeType === "central" ? false : s.campusId && authUser.campusIds.includes(String(s.campusId))
        );
      }
      res.json(data);
    } catch (err) {
      sendServerError(res, err, "Error fetching stores");
    }
  });

  app.get("/api/bookstore/inventory", v, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const storeId = req.query.storeId ? String(req.query.storeId) : null;
      if (!storeId) return res.status(400).json({ message: "storeId is required" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const access = await assertStoreCampusAccess(authUser, storeId, pool, isSuperAdminRole);
      if (!access.ok) return res.status(403).json({ message: "Forbidden for this store" });

      const rows = await pool.request().input("storeId", storeId).query(`
        SELECT b.book_id AS bookId, bc.title, b.on_hand AS onHand, b.reserved, b.in_transit AS inTransit,
               b.damaged, b.avg_cost AS avgCost
        FROM BookInventoryBalances b
        JOIN BookCatalog bc ON bc.id = b.book_id
        WHERE b.store_id = @storeId AND (b.on_hand <> 0 OR b.in_transit <> 0 OR b.reserved <> 0)
        ORDER BY bc.title
      `);
      res.json(
        rows.recordset.map((r: Record<string, unknown>) => ({
          ...r,
          available: availableStock(r as { onHand: number; reserved: number }),
        }))
      );
    } catch (err) {
      sendServerError(res, err, "Error fetching inventory");
    }
  });

  app.post("/api/bookstore/inventory/opening-stock", u, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { storeId, bookId, quantity, unitCost, reason } = req.body || {};
      const qty = Number(quantity);
      if (!storeId || !bookId || !(qty > 0)) {
        return res.status(400).json({ message: "storeId, bookId, and positive quantity required" });
      }
      const access = await assertStoreCampusAccess(authUser, storeId, pool, isSuperAdminRole);
      if (!access.ok) return res.status(403).json({ message: "Forbidden" });

      const docId = crypto.randomUUID();
      await postInventoryMovement(pool, {
        storeId,
        bookId,
        campusId: access.campusId,
        txnType: "opening_stock",
        qtyDelta: qty,
        unitCost: Number(unitCost) || 0,
        docType: "opening_stock",
        docId,
        reason: reason || "Opening stock",
        performedBy: authUser.id,
      });
      res.status(201).json({ message: "Opening stock posted", docId });
    } catch (err) {
      sendServerError(res, err, "Error posting opening stock");
    }
  });

  app.get("/api/bookstore/packs", v, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const campusId = req.query.campusId ? String(req.query.campusId) : null;
      const session = req.query.academicSession ? String(req.query.academicSession) : null;
      const request = pool.request();
      let where = "WHERE 1=1";
      if (campusId) {
        request.input("campusId", campusId);
        where += " AND p.campus_id = @campusId";
      }
      if (session) {
        request.input("session", session);
        where += " AND p.academic_session = @session";
      }
      const packs = await request.query(`
        SELECT p.*, c.class_name AS className, cp.campus_name AS campusName
        FROM BookPacks p
        LEFT JOIN Classes c ON c.id = p.class_id
        LEFT JOIN Campuses cp ON cp.id = p.campus_id
        ${where}
        ORDER BY p.academic_session DESC, p.name
      `);
      res.json(packs.recordset);
    } catch (err) {
      sendServerError(res, err, "Error fetching packs");
    }
  });

  app.post("/api/bookstore/packs", c, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const body = req.body || {};
      const { campusId, classId, academicSession, name, description, packDiscount, items } = body;
      if (!campusId || !classId || !academicSession || !name) {
        return res.status(400).json({ message: "campusId, classId, academicSession, and name are required" });
      }
      const packId = crypto.randomUUID();
      const tx = new sql.Transaction(pool);
      await tx.begin();
      try {
        await tx.request()
          .input("id", packId)
          .input("campusId", campusId)
          .input("classId", classId)
          .input("session", String(academicSession))
          .input("name", String(name))
          .input("description", description || null)
          .input("discount", Number(packDiscount) || 0)
          .query(`
            INSERT INTO BookPacks (id, campus_id, class_id, academic_session, name, description, pack_discount)
            VALUES (@id, @campusId, @classId, @session, @name, @description, @discount)
          `);
        for (const it of Array.isArray(items) ? items : []) {
          await tx.request()
            .input("id", crypto.randomUUID())
            .input("packId", packId)
            .input("bookId", it.bookId)
            .input("qty", Math.max(1, Number(it.quantity) || 1))
            .query(`
              INSERT INTO BookPackItems (id, pack_id, book_id, quantity) VALUES (@id, @packId, @bookId, @qty)
            `);
        }
        await tx.commit();
      } catch (e) {
        await tx.rollback();
        throw e;
      }
      res.status(201).json({ id: packId, message: "Pack created" });
    } catch (err) {
      sendServerError(res, err, "Error creating pack");
    }
  });

  app.post("/api/bookstore/packs/:id/copy", c, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const { id } = req.params;
      const newSession = String(req.body?.academicSession || "").trim();
      if (!newSession) return res.status(400).json({ message: "academicSession required" });
      const src = await pool.request().input("id", id).query(`SELECT * FROM BookPacks WHERE id = @id`);
      if (!src.recordset[0]) return res.status(404).json({ message: "Pack not found" });
      const s = src.recordset[0];
      const items = await pool.request().input("packId", id).query(`SELECT * FROM BookPackItems WHERE pack_id = @packId`);
      const newId = crypto.randomUUID();
      const tx = new sql.Transaction(pool);
      await tx.begin();
      try {
        await tx.request()
          .input("id", newId)
          .input("campusId", s.campus_id)
          .input("classId", s.class_id)
          .input("session", newSession)
          .input("name", `${s.name} (${newSession})`)
          .input("description", s.description)
          .input("discount", s.pack_discount)
          .input("copiedFrom", id)
          .query(`
            INSERT INTO BookPacks (id, campus_id, class_id, academic_session, name, description, pack_discount, copied_from_id)
            VALUES (@id, @campusId, @classId, @session, @name, @description, @discount, @copiedFrom)
          `);
        for (const it of items.recordset) {
          await tx.request()
            .input("id", crypto.randomUUID())
            .input("packId", newId)
            .input("bookId", it.book_id)
            .input("qty", it.quantity)
            .query(`INSERT INTO BookPackItems (id, pack_id, book_id, quantity) VALUES (@id, @packId, @bookId, @qty)`);
        }
        await tx.commit();
      } catch (e) {
        await tx.rollback();
        throw e;
      }
      res.status(201).json({ id: newId, message: "Pack copied to new session" });
    } catch (err) {
      sendServerError(res, err, "Error copying pack");
    }
  });

  app.get("/api/bookstore/prices", v, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const session = String(req.query.academicSession || "");
      const rawIds = String(req.query.bookIds || "").split(",").map((s) => s.trim()).filter(Boolean);
      const rows = await listBookPricesForSession(pool, session, rawIds.length ? rawIds : undefined);
      res.json(rows);
    } catch (err) {
      const pe = pricingErrorResponse(res, err);
      if (pe) return pe;
      sendServerError(res, err, "Error resolving prices");
    }
  });

  app.get("/api/bookstore/pos/student/:studentId", v, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const student = await resolveStudentForSale(pool, req.params.studentId);
      res.json(student);
    } catch (err) {
      sendServerError(res, err, "Error loading student POS context");
    }
  });

  app.get("/api/bookstore/packs/eligible", v, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const studentId = String(req.query.studentId || "");
      if (!studentId) return res.status(400).json({ message: "studentId required" });
      const student = await resolveStudentForSale(pool, studentId);
      const session = String(req.query.academicSession || student.academicSession);
      assertValidSessionLabel(session);
      const rows = await pool.request()
        .input("campusId", student.campusId)
        .input("classId", student.classId)
        .input("session", session)
        .query(`
          SELECT p.id, p.name, p.description, p.pack_discount AS packDiscount, p.academic_session AS academicSession
          FROM BookPacks p
          WHERE p.is_active = 1 AND p.campus_id = @campusId AND p.class_id = @classId AND p.academic_session = @session
          ORDER BY p.name
        `);
      res.json({ student, academicSession: session, packs: rows.recordset });
    } catch (err) {
      const pe = pricingErrorResponse(res, err);
      if (pe) return pe;
      sendServerError(res, err, "Error listing eligible packs");
    }
  });

  app.get("/api/bookstore/packs/:id/quote", v, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const studentId = String(req.query.studentId || "");
      const storeId = String(req.query.storeId || "");
      if (!studentId || !storeId) return res.status(400).json({ message: "studentId and storeId required" });
      const quote = await quotePackForStore(pool, {
        packId: req.params.id,
        studentId,
        storeId,
        academicSession: req.query.academicSession ? String(req.query.academicSession) : undefined,
      });
      res.json(quote);
    } catch (err) {
      const pe = pricingErrorResponse(res, err);
      if (pe) return pe;
      sendServerError(res, err, "Error quoting pack");
    }
  });

  app.get("/api/bookstore/demand", v, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const { campusId, classId, academicSession, packId } = req.query;
      if (!campusId || !classId || !academicSession || !packId) {
        return res.status(400).json({ message: "campusId, classId, academicSession, and packId required" });
      }
      const data = await computeEnrollmentDemand(pool, {
        campusId: String(campusId),
        classId: String(classId),
        academicSession: String(academicSession),
        packId: String(packId),
      });
      res.json(data);
    } catch (err) {
      sendServerError(res, err, "Error computing demand");
    }
  });

  app.get("/api/bookstore/packs/:id/items", v, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const session = String(req.query.academicSession || "");
      if (!session) return res.status(400).json({ message: "academicSession query parameter is required" });
      const items = await pool.request().input("packId", req.params.id).query(`
        SELECT i.id, i.book_id AS bookId, i.quantity, bc.title
        FROM BookPackItems i
        JOIN BookCatalog bc ON bc.id = i.book_id
        WHERE i.pack_id = @packId
      `);
      const bookIds = items.recordset.map((r: { bookId: string }) => String(r.bookId));
      const prices = new Map(
        (await listBookPricesForSession(pool, session, bookIds)).map((row) => [row.bookId, row])
      );
      res.json(
        items.recordset.map((r: { bookId: string; quantity: number; title: string; id: string }) => ({
          ...r,
          sellingPrice: prices.get(String(r.bookId))?.sellingPrice ?? null,
          purchaseCost: prices.get(String(r.bookId))?.purchaseCost ?? null,
        }))
      );
    } catch (err) {
      const pe = pricingErrorResponse(res, err);
      if (pe) return pe;
      sendServerError(res, err, "Error fetching pack items");
    }
  });

  app.post("/api/bookstore/sales/reserve", c, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const body = req.body || {};
      const { storeId, studentId, packId, academicSession, reservationKey, ttlMinutes } = body;
      if (!storeId) return res.status(400).json({ message: "storeId required" });

      const access = await assertStoreCampusAccess(authUser, storeId, pool, isSuperAdminRole);
      if (!access.ok) return res.status(403).json({ message: "Forbidden for store" });

      let lines: Array<{ bookId: string; quantity: number }> = [];
      let session = academicSession ? String(academicSession) : null;
      if (packId && studentId) {
        const student = await resolveStudentForSale(pool, String(studentId));
        session = assertValidSessionLabel(session || student.academicSession);
        const quote = await quotePackForStore(pool, {
          packId: String(packId),
          studentId: String(studentId),
          storeId,
          academicSession: session,
        });
        lines = quote.items.map((l) => ({ bookId: l.bookId, quantity: l.quantity }));
        if (!quote.allInStock) {
          return res.status(409).json({ message: "Insufficient stock for one or more pack items", items: quote.items });
        }
      } else if (Array.isArray(body.lines)) {
        lines = body.lines.map((l: { bookId: string; quantity: number }) => ({
          bookId: String(l.bookId),
          quantity: Number(l.quantity),
        }));
      } else {
        return res.status(400).json({ message: "packId+studentId or lines required" });
      }

      await assertCourseCounterSaleBlocked(pool, lines.map((line) => line.bookId));

      const result = await createStockReservation(pool, {
        storeId,
        studentId: studentId ? String(studentId) : null,
        academicSession: session,
        packId: packId ? String(packId) : null,
        lines,
        reservationKey: reservationKey ? String(reservationKey) : null,
        performedBy: authUser.id,
        ttlMinutes,
      });
      res.status(result.duplicate ? 200 : 201).json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/not permitted/i.test(msg)) return res.status(409).json({ message: msg });
      sendServerError(res, err, "Error creating reservation");
    }
  });

  app.post("/api/bookstore/sales/reserve/:id/release", u, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      await releaseStockReservation(pool, req.params.id);
      res.json({ message: "Reservation released" });
    } catch (err) {
      sendServerError(res, err, "Error releasing reservation");
    }
  });

  app.post("/api/bookstore/goods-receipts/:id/post", u, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const grnId = req.params.id;
      const idempotencyKey = String(req.headers["idempotency-key"] || req.body?.idempotencyKey || "").trim() || null;

      const grn = await pool.request().input("id", grnId).query(`SELECT * FROM BookGoodsReceipts WHERE id = @id`);
      const header = grn.recordset[0];
      if (!header) return res.status(404).json({ message: "GRN not found" });
      if (header.status === "posted") {
        return res.json({ message: "Already posted", id: grnId });
      }
      if (idempotencyKey && header.idempotency_key && header.idempotency_key !== idempotencyKey) {
        return res.status(409).json({ message: "Idempotency key mismatch" });
      }

      const items = await pool.request().input("grnId", grnId).query(`SELECT * FROM BookGoodsReceiptItems WHERE grn_id = @grnId`);
      const tx = new sql.Transaction(pool);
      await tx.begin();
      try {
        for (const it of items.recordset) {
          const qty = Number(it.qty_received) - Number(it.qty_damaged);
          if (qty > 0) {
            await postInventoryMovement(pool, {
              storeId: header.store_id,
              bookId: it.book_id,
              txnType: "grn_receipt",
              qtyDelta: qty,
              unitCost: Number(it.unit_cost) || 0,
              docType: "grn",
              docId: grnId,
              performedBy: authUser.id,
            }, tx);
          }
          if (Number(it.qty_damaged) > 0) {
            await postInventoryMovement(pool, {
              storeId: header.store_id,
              bookId: it.book_id,
              txnType: "grn_damaged",
              qtyDelta: 0,
              damagedDelta: Number(it.qty_damaged),
              docType: "grn",
              docId: grnId,
              affectOnHand: false,
              performedBy: authUser.id,
            }, tx);
          }
        }
        await tx.request()
          .input("id", grnId)
          .input("postedBy", authUser.id)
          .input("idempotencyKey", idempotencyKey)
          .query(`
            UPDATE BookGoodsReceipts SET status = 'posted', posted_at = SYSUTCDATETIME(), posted_by = @postedBy,
              idempotency_key = COALESCE(@idempotencyKey, idempotency_key)
            WHERE id = @id AND status <> 'posted'
          `);
        await tx.commit();
      } catch (e) {
        await tx.rollback();
        throw e;
      }
      res.json({ message: "GRN posted" });
    } catch (err) {
      sendServerError(res, err, "Error posting GRN");
    }
  });

  app.post("/api/bookstore/goods-receipts", c, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const body = req.body || {};
      const storeId = body.storeId || "store-central";
      const grnId = crypto.randomUUID();
      const tx = new sql.Transaction(pool);
      await tx.begin();
      try {
        await tx.request()
          .input("id", grnId)
          .input("poId", body.poId || null)
          .input("supplierId", body.supplierId || null)
          .input("storeId", storeId)
          .input("invoiceRef", body.invoiceRef || null)
          .input("receiptDate", body.receiptDate || new Date().toISOString().slice(0, 10))
          .input("notes", body.notes || null)
          .query(`
            INSERT INTO BookGoodsReceipts (id, po_id, supplier_id, store_id, invoice_ref, receipt_date, status, notes)
            VALUES (@id, @poId, @supplierId, @storeId, @invoiceRef, @receiptDate, 'draft', @notes)
          `);
        for (const it of Array.isArray(body.items) ? body.items : []) {
          await tx.request()
            .input("id", crypto.randomUUID())
            .input("grnId", grnId)
            .input("bookId", it.bookId)
            .input("qtyReceived", Number(it.qtyReceived) || 0)
            .input("qtyDamaged", Number(it.qtyDamaged) || 0)
            .input("unitCost", Number(it.unitCost) || 0)
            .query(`
              INSERT INTO BookGoodsReceiptItems (id, grn_id, book_id, qty_received, qty_damaged, unit_cost)
              VALUES (@id, @grnId, @bookId, @qtyReceived, @qtyDamaged, @unitCost)
            `);
        }
        await tx.commit();
      } catch (e) {
        await tx.rollback();
        throw e;
      }
      res.status(201).json({ id: grnId, message: "GRN created (draft). Post to update stock." });
    } catch (err) {
      sendServerError(res, err, "Error creating GRN");
    }
  });

  app.post("/api/bookstore/stock-transfers", c, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const authUser = await loadAuthUser(req);
      const body = req.body || {};
      const { fromStoreId, toStoreId, academicSession, notes, reason, items } = body;
      if (!fromStoreId || !toStoreId || fromStoreId === toStoreId) {
        return res.status(400).json({ message: "Valid fromStoreId and toStoreId required" });
      }
      const id = crypto.randomUUID();
      const tx = new sql.Transaction(pool);
      await tx.begin();
      try {
        await tx.request()
          .input("id", id)
          .input("fromStoreId", fromStoreId)
          .input("toStoreId", toStoreId)
          .input("session", academicSession || null)
          .input("notes", notes || null)
          .input("reason", reason || null)
          .input("createdBy", authUser?.id ?? null)
          .query(`
            INSERT INTO BookStockTransfers (id, from_store_id, to_store_id, academic_session, status, notes, reason, created_by)
            VALUES (@id, @fromStoreId, @toStoreId, @session, 'draft', @notes, @reason, @createdBy)
          `);
        for (const it of Array.isArray(items) ? items : []) {
          const qty = Number(it.qtyRequested) || 0;
          if (!(qty > 0)) throw new Error("Quantity must be greater than zero");
          if (!it.classId || !it.bookId) throw new Error("Class and title are required");
          await tx.request()
            .input("id", crypto.randomUUID())
            .input("transferId", id)
            .input("bookId", it.bookId)
            .input("classId", it.classId)
            .input("qty", qty)
            .query(`
              INSERT INTO BookStockTransferItems (id, transfer_id, book_id, class_id, qty_requested, qty_dispatched)
              VALUES (@id, @transferId, @bookId, @classId, @qty, @qty)
            `);
          const fromCampus = await tx.request().input("storeId", fromStoreId).query(`
            SELECT campus_id FROM BookstoreStores WHERE id = @storeId
          `);
          const fromCampusId = fromCampus.recordset[0]?.campus_id ? String(fromCampus.recordset[0].campus_id) : "";
          if (!fromCampusId) throw new Error("Source campus store is not set up");
          await adjustClassExtra(tx, fromCampusId, String(it.classId), String(it.bookId), -qty);
          await postInventoryMovement(pool, {
            storeId: fromStoreId,
            bookId: String(it.bookId),
            campusId: fromCampusId,
            txnType: "transfer_dispatch",
            qtyDelta: -qty,
            docType: "stock_transfer",
            docId: id,
            reason: reason || "Course shuffling",
            performedBy: authUser?.id,
          }, tx);
        }
        await tx.request().input("id", id).input("by", authUser?.id ?? null).query(`
          UPDATE BookStockTransfers
          SET status = 'dispatched', locked_from_extra = 1, dispatched_at = SYSUTCDATETIME(), dispatched_by = @by
          WHERE id = @id
        `);
        await tx.commit();
      } catch (e) {
        await tx.rollback();
        throw e;
      }
      res.status(201).json({ id, message: "Shuffle sent and locked" });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Error creating transfer";
      if (/extra|Insufficient stock|Class and title|Quantity/i.test(message)) {
        return res.status(409).json({ message });
      }
      sendServerError(res, err, "Error creating transfer");
    }
  });

  app.patch("/api/bookstore/stock-transfers/:id/status", u, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { status } = req.body || {};
      const id = req.params.id;
      const allowed = ["submitted", "approved", "dispatched", "received", "cancelled"];
      if (!allowed.includes(status)) return res.status(400).json({ message: "Invalid status" });

      const hdr = await pool.request().input("id", id).query(`SELECT * FROM BookStockTransfers WHERE id = @id`);
      const transfer = hdr.recordset[0];
      if (!transfer) return res.status(404).json({ message: "Transfer not found" });

      const items = await pool.request().input("id", id).query(`SELECT * FROM BookStockTransferItems WHERE transfer_id = @id`);

      if (status === "dispatched") {
        if (transfer.locked_from_extra === true || transfer.locked_from_extra === 1) {
          return res.status(409).json({ message: "This shuffle is already on the way" });
        }
        const fromCampus = await pool.request().input("storeId", transfer.from_store_id).query(`
          SELECT campus_id FROM BookstoreStores WHERE id = @storeId
        `);
        const fromCampusId = fromCampus.recordset[0]?.campus_id ? String(fromCampus.recordset[0].campus_id) : null;
        const tx = new sql.Transaction(pool);
        await tx.begin();
        try {
          for (const it of items.recordset) {
            const qty = Number(it.qty_requested);
            await postInventoryMovement(pool, {
              storeId: transfer.from_store_id,
              bookId: it.book_id,
              campusId: fromCampusId,
              txnType: "transfer_dispatch",
              qtyDelta: -qty,
              docType: "stock_transfer",
              docId: id,
              reason: transfer.reason || "Course shuffling",
              performedBy: authUser.id,
            }, tx);
            if (fromCampusId && it.class_id) {
              await adjustClassBalance(tx, fromCampusId, String(it.class_id), String(it.book_id), -qty, 0);
            }
            await postInventoryMovement(pool, {
              storeId: transfer.to_store_id,
              bookId: it.book_id,
              txnType: "transfer_in_transit",
              qtyDelta: 0,
              inTransitDelta: qty,
              docType: "stock_transfer",
              docId: id,
              affectOnHand: false,
              performedBy: authUser.id,
            }, tx);
            await tx.request()
              .input("itemId", it.id)
              .input("qty", qty)
              .query(`UPDATE BookStockTransferItems SET qty_dispatched = @qty WHERE id = @itemId`);
          }
          await tx.request().input("id", id).input("by", authUser.id).query(`
            UPDATE BookStockTransfers SET status = 'dispatched', dispatched_at = SYSUTCDATETIME(), dispatched_by = @by WHERE id = @id
          `);
          await tx.commit();
        } catch (e) {
          await tx.rollback();
          throw e;
        }
        return res.json({ message: "Transfer dispatched" });
      }

      if (status === "received") {
        const toCampus = await pool.request().input("storeId", transfer.to_store_id).query(`
          SELECT campus_id FROM BookstoreStores WHERE id = @storeId
        `);
        const toCampusId = toCampus.recordset[0]?.campus_id ? String(toCampus.recordset[0].campus_id) : null;
        const receivedByItem = new Map<string, { good: number; damaged: number; missing: number; comment: string | null }>();
        if (Array.isArray(req.body?.items)) {
          for (const line of req.body.items as Array<{ itemId?: string; qtyReceived?: number; qtyGood?: number; qtyDamaged?: number; qtyMissing?: number; comment?: string }>) {
            if (!line?.itemId) continue;
            const good = line.qtyGood != null ? Number(line.qtyGood) : Number(line.qtyReceived);
            receivedByItem.set(String(line.itemId), {
              good,
              damaged: Number(line.qtyDamaged || 0),
              missing: line.qtyMissing == null ? Number.NaN : Number(line.qtyMissing),
              comment: line.comment || null,
            });
          }
        }
        const locked = transfer.locked_from_extra === true || transfer.locked_from_extra === 1;
        const tx = new sql.Transaction(pool);
        await tx.begin();
        try {
          for (const it of items.recordset) {
            const dispatchedQty = Number(it.qty_dispatched || it.qty_requested);
            const entered = receivedByItem.get(String(it.id));
            const good = entered ? entered.good : dispatchedQty;
            const damaged = entered ? entered.damaged : 0;
            const missing = entered && Number.isFinite(entered.missing) ? entered.missing : dispatchedQty - good - damaged;
            if (good < 0 || damaged < 0 || missing < -0.0001) throw new Error("Received quantities cannot be negative");
            if (Math.abs(good + damaged + missing - dispatchedQty) > 0.001) {
              throw new Error("Good, damaged, and missing must add up to the shuffled quantity");
            }
            if (locked) {
              if (toCampusId && it.class_id && (good > 0 || damaged > 0)) {
                await adjustClassBalance(tx, toCampusId, String(it.class_id), String(it.book_id), good, damaged);
              }
              if (good > 0) {
                await postInventoryMovement(pool, {
                  storeId: transfer.to_store_id,
                  bookId: it.book_id,
                  campusId: toCampusId,
                  txnType: "transfer_receive",
                  qtyDelta: good,
                  docType: "stock_transfer",
                  docId: id,
                  reason: entered?.comment || transfer.reason || "Course shuffling",
                  performedBy: authUser.id,
                }, tx);
              }
            } else {
              await postInventoryMovement(pool, {
                storeId: transfer.to_store_id,
                bookId: it.book_id,
                campusId: toCampusId,
                txnType: "transfer_receive",
                qtyDelta: good,
                inTransitDelta: -dispatchedQty,
                docType: "stock_transfer",
                docId: id,
                reason: transfer.reason || "Course shuffling",
                performedBy: authUser.id,
              }, tx);
              if (toCampusId && it.class_id && good > 0) {
                await adjustClassBalance(tx, toCampusId, String(it.class_id), String(it.book_id), good, damaged);
              }
            }
            await tx.request()
              .input("itemId", it.id)
              .input("qty", good)
              .input("damaged", damaged)
              .input("missing", missing)
              .input("comment", entered?.comment || null)
              .query(`
                UPDATE BookStockTransferItems
                SET qty_received = @qty, qty_damaged = @damaged, qty_missing = @missing, comment = @comment
                WHERE id = @itemId
              `);
          }
          await tx.request().input("id", id).input("by", authUser.id).query(`
            UPDATE BookStockTransfers SET status = 'received', received_at = SYSUTCDATETIME(), received_by = @by WHERE id = @id
          `);
          await tx.commit();
        } catch (e) {
          await tx.rollback();
          throw e;
        }
        return res.json({ message: "Transfer received" });
      }

      if (status === "cancelled") {
        if (String(transfer.status) === "received") {
          return res.status(409).json({ message: "A received shuffle cannot be cancelled" });
        }
        const locked = transfer.locked_from_extra === true || transfer.locked_from_extra === 1;
        if (locked && String(transfer.status) === "dispatched") {
          const fromCampus = await pool.request().input("storeId", transfer.from_store_id).query(`
            SELECT campus_id FROM BookstoreStores WHERE id = @storeId
          `);
          const fromCampusId = fromCampus.recordset[0]?.campus_id ? String(fromCampus.recordset[0].campus_id) : "";
          const tx = new sql.Transaction(pool);
          await tx.begin();
          try {
            for (const it of items.recordset) {
              const qty = Number(it.qty_dispatched || it.qty_requested);
              if (fromCampusId && it.class_id) {
                await adjustClassExtra(tx, fromCampusId, String(it.class_id), String(it.book_id), qty);
              }
              await postInventoryMovement(pool, {
                storeId: transfer.from_store_id,
                bookId: it.book_id,
                campusId: fromCampusId || null,
                txnType: "transfer_cancel",
                qtyDelta: qty,
                docType: "stock_transfer",
                docId: id,
                reason: "Shuffle cancelled",
                performedBy: authUser.id,
              }, tx);
            }
            await tx.request().input("id", id).query(`UPDATE BookStockTransfers SET status = 'cancelled' WHERE id = @id`);
            await tx.commit();
          } catch (e) {
            await tx.rollback();
            throw e;
          }
          return res.json({ message: "Shuffle cancelled and extra stock restored" });
        }
        await pool.request().input("id", id).query(`UPDATE BookStockTransfers SET status = 'cancelled' WHERE id = @id`);
        return res.json({ message: "Transfer cancelled" });
      }

      if (status === "submitted") {
        await pool.request().input("id", id).query(`
          UPDATE BookStockTransfers SET status = 'submitted', submitted_at = SYSUTCDATETIME() WHERE id = @id
        `);
      } else if (status === "approved") {
        await pool.request().input("id", id).input("by", authUser.id).query(`
          UPDATE BookStockTransfers SET status = 'approved', approved_at = SYSUTCDATETIME(), approved_by = @by WHERE id = @id
        `);
      }
      res.json({ message: `Transfer ${status}` });
    } catch (err) {
      sendServerError(res, err, "Error updating transfer");
    }
  });

  app.get("/api/bookstore/stock-transfers", v, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const rows = await pool.request().query(`
        SELECT t.*, fs.name AS fromStoreName, ts.name AS toStoreName,
               fsc.campus_name AS sourceCampus, tsc.campus_name AS receivingCampus
        FROM BookStockTransfers t
        JOIN BookstoreStores fs ON fs.id = t.from_store_id
        JOIN BookstoreStores ts ON ts.id = t.to_store_id
        LEFT JOIN Campuses fsc ON fsc.id = fs.campus_id
        LEFT JOIN Campuses tsc ON tsc.id = ts.campus_id
        ORDER BY t.created_at DESC
      `);
      const items = await pool.request().query(`
        SELECT i.*, bc.title
        FROM BookStockTransferItems i
        JOIN BookCatalog bc ON bc.id = i.book_id
        ORDER BY bc.title
      `);
      res.json(rows.recordset.map((t) => ({
        ...t,
        items: items.recordset.filter((it) => it.transfer_id === t.id),
      })));
    } catch (err) {
      sendServerError(res, err, "Error listing transfers");
    }
  });

  app.post("/api/bookstore/sales", c, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });

      const body = req.body || {};
      const idempotencyKey = String(req.headers["idempotency-key"] || body.idempotencyKey || "").trim() || null;
      const { studentId, storeId, campusId, academicSession, items, packId, discount, payment, reservationId } = body;

      if (!studentId || !storeId || !campusId) {
        return res.status(400).json({ message: "studentId, storeId, and campusId required" });
      }
      if (!packId && (!Array.isArray(items) || items.length === 0)) {
        return res.status(400).json({ message: "packId or items required" });
      }

      const access = await assertStoreCampusAccess(authUser, storeId, pool, isSuperAdminRole);
      if (!access.ok) return res.status(403).json({ message: "Forbidden for store" });

      const allowDiscount = await canApplyBookstoreDiscount(req);
      const result = await executeBookSale(pool, {
        studentId: String(studentId),
        storeId: String(storeId),
        campusId: String(campusId),
        academicSession: academicSession ? String(academicSession) : undefined,
        packId: packId ? String(packId) : null,
        items: Array.isArray(items)
          ? items.map((it: { bookId: string; quantity: number }) => ({
              bookId: String(it.bookId),
              quantity: Number(it.quantity),
            }))
          : undefined,
        discount: Number(discount) || 0,
        payment,
        reservationId: reservationId ? String(reservationId) : null,
        idempotencyKey,
        allowDiscount,
        performedBy: authUser.id,
      });

      res.status(201).json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/Insufficient stock|Reservation|already purchased|not active|mismatch|not eligible|not permitted/i.test(msg)) {
        return res.status(409).json({ message: msg });
      }
      const pe = pricingErrorResponse(res, err);
      if (pe) return pe;
      sendServerError(res, err, "Error creating sale");
    }
  });

  app.get("/api/bookstore/sales", v, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const { page, limit, offset } = parsePage(req);
      const campusId = req.query.campusId ? String(req.query.campusId) : null;
      const request = pool.request();
      let where = "WHERE bs.status = 'posted'";
      if (campusId && campusId !== "all") {
        request.input("campusId", campusId);
        where += " AND bs.campus_id = @campusId";
      }
      const total = (await request.query(`SELECT COUNT(*) AS total FROM BookSales bs ${where}`)).recordset[0]?.total ?? 0;
      const rows = await request.query(`
        SELECT bs.*, s.student_name AS studentName, s.admission_no AS rollNumber
        FROM BookSales bs
        JOIN Students s ON s.id = bs.student_id
        ${where}
        ORDER BY bs.created_at DESC
        OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY
      `);
      res.json({ data: rows.recordset, page, limit, total });
    } catch (err) {
      sendServerError(res, err, "Error fetching sales");
    }
  });

  async function saleStoreAllowed(req: Request, pool: ConnectionPool, storeId: string) {
    const authUser = await loadAuthUser(req);
    if (!authUser) return { user: null as null, ok: false };
    const access = await assertStoreCampusAccess(authUser, storeId, pool, isSuperAdminRole);
    return { user: authUser, ok: access.ok };
  }

  app.get("/api/bookstore/sales/:id", v, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const detail = await getSaleDetail(pool, req.params.id);
      const gate = await saleStoreAllowed(req, pool, String(detail.sale.store_id));
      if (!gate.user) return res.status(401).json({ message: "Unauthorized" });
      if (!gate.ok) return res.status(403).json({ message: "Forbidden for store" });
      res.json(detail);
    } catch (err) {
      sendFlow(res, err, sendServerError, "Error loading sale");
    }
  });

  app.get("/api/bookstore/sales/:id/receipt", v, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const detail = await getSaleDetail(pool, req.params.id);
      const gate = await saleStoreAllowed(req, pool, String(detail.sale.store_id));
      if (!gate.user) return res.status(401).json({ message: "Unauthorized" });
      if (!gate.ok) return res.status(403).json({ message: "Forbidden for store" });
      res.json(await buildReceipt(pool, req.params.id));
    } catch (err) {
      sendFlow(res, err, sendServerError, "Error building receipt");
    }
  });

  app.post("/api/bookstore/sales/:id/cancel", u, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const detail = await getSaleDetail(pool, req.params.id);
      const gate = await saleStoreAllowed(req, pool, String(detail.sale.store_id));
      if (!gate.user) return res.status(401).json({ message: "Unauthorized" });
      if (!gate.ok) return res.status(403).json({ message: "Forbidden for store" });
      const result = await cancelBookSale(pool, req.params.id, String(req.body?.reason || ""), gate.user.id);
      res.json(result);
    } catch (err) {
      sendFlow(res, err, sendServerError, "Error cancelling sale");
    }
  });

  app.post("/api/bookstore/returns", c, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const body = req.body || {};
      const saleId = String(body.saleId || "");
      if (!saleId) return res.status(400).json({ message: "saleId is required" });
      const detail = await getSaleDetail(pool, saleId);
      const gate = await saleStoreAllowed(req, pool, String(detail.sale.store_id));
      if (!gate.user) return res.status(401).json({ message: "Unauthorized" });
      if (!gate.ok) return res.status(403).json({ message: "Forbidden for store" });
      const result = await createBookReturn(pool, {
        saleId,
        lines: Array.isArray(body.lines) ? body.lines : [],
        reason: String(body.reason || ""),
        idempotencyKey: String(req.headers["idempotency-key"] || body.idempotencyKey || "") || null,
        performedBy: gate.user.id,
      });
      res.status(201).json(result);
    } catch (err) {
      sendFlow(res, err, sendServerError, "Error creating return");
    }
  });

  app.post("/api/bookstore/returns/:id/submit", c, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const row = await pool.request().input("id", req.params.id).query(`SELECT store_id FROM BookReturns WHERE id = @id`);
      if (!row.recordset[0]) return res.status(404).json({ message: "Return not found" });
      const gate = await saleStoreAllowed(req, pool, String(row.recordset[0].store_id));
      if (!gate.user) return res.status(401).json({ message: "Unauthorized" });
      if (!gate.ok) return res.status(403).json({ message: "Forbidden for store" });
      res.json(await submitBookReturn(pool, req.params.id, gate.user.id));
    } catch (err) {
      sendFlow(res, err, sendServerError, "Error submitting return");
    }
  });

  app.post("/api/bookstore/returns/:id/approve", u, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const row = await pool.request().input("id", req.params.id).query(`SELECT store_id FROM BookReturns WHERE id = @id`);
      if (!row.recordset[0]) return res.status(404).json({ message: "Return not found" });
      const gate = await saleStoreAllowed(req, pool, String(row.recordset[0].store_id));
      if (!gate.user) return res.status(401).json({ message: "Unauthorized" });
      if (!gate.ok) return res.status(403).json({ message: "Forbidden for store" });
      res.json(await approveBookReturn(pool, req.params.id, gate.user.id));
    } catch (err) {
      sendFlow(res, err, sendServerError, "Error approving return");
    }
  });

  app.post("/api/bookstore/returns/:id/post", u, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const row = await pool.request().input("id", req.params.id).query(`SELECT store_id FROM BookReturns WHERE id = @id`);
      if (!row.recordset[0]) return res.status(404).json({ message: "Return not found" });
      const gate = await saleStoreAllowed(req, pool, String(row.recordset[0].store_id));
      if (!gate.user) return res.status(401).json({ message: "Unauthorized" });
      if (!gate.ok) return res.status(403).json({ message: "Forbidden for store" });
      res.json(await postBookReturn(pool, req.params.id, gate.user.id));
    } catch (err) {
      sendFlow(res, err, sendServerError, "Error posting return");
    }
  });

  app.post("/api/bookstore/refunds", c, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const body = req.body || {};
      const saleId = String(body.saleId || "");
      if (!saleId) return res.status(400).json({ message: "saleId is required" });
      const detail = await getSaleDetail(pool, saleId);
      const gate = await saleStoreAllowed(req, pool, String(detail.sale.store_id));
      if (!gate.user) return res.status(401).json({ message: "Unauthorized" });
      if (!gate.ok) return res.status(403).json({ message: "Forbidden for store" });
      const result = await createRefund(pool, {
        saleId,
        returnId: body.returnId ? String(body.returnId) : null,
        amount: Number(body.amount),
        method: String(body.method || "Cash"),
        idempotencyKey: String(req.headers["idempotency-key"] || body.idempotencyKey || "") || null,
        performedBy: gate.user.id,
      });
      res.status(201).json(result);
    } catch (err) {
      sendFlow(res, err, sendServerError, "Error creating refund");
    }
  });

  app.post("/api/bookstore/refunds/:id/complete", u, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const refund = await pool.request().input("id", req.params.id).query(`
        SELECT rf.id, bs.store_id FROM BookRefunds rf JOIN BookSales bs ON bs.id = rf.sale_id WHERE rf.id = @id
      `);
      if (!refund.recordset[0]) return res.status(404).json({ message: "Refund not found" });
      const access = await assertStoreCampusAccess(authUser, String(refund.recordset[0].store_id), pool, isSuperAdminRole);
      if (!access.ok) return res.status(403).json({ message: "Forbidden for store" });
      const result = await completeRefund(pool, req.params.id, req.body?.reference ? String(req.body.reference) : null, authUser.id);
      res.json(result);
    } catch (err) {
      sendFlow(res, err, sendServerError, "Error completing refund");
    }
  });

  app.get("/api/bookstore/reports/reconciliation", v, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const saleId = String(req.query.saleId || "");
      if (!saleId) return res.status(400).json({ message: "saleId is required" });
      const detail = await getSaleDetail(pool, saleId);
      const gate = await saleStoreAllowed(req, pool, String(detail.sale.store_id));
      if (!gate.user) return res.status(401).json({ message: "Unauthorized" });
      if (!gate.ok) return res.status(403).json({ message: "Forbidden for store" });
      res.json(await buildReconciliation(pool, saleId));
    } catch (err) {
      sendFlow(res, err, sendServerError, "Error building reconciliation");
    }
  });

  app.post("/api/bookstore/suppliers", c, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const body = req.body || {};
      const name = String(body.name || "").trim();
      if (!name) return res.status(400).json({ message: "Supplier name required" });
      const id = crypto.randomUUID();
      await pool.request()
        .input("id", id)
        .input("name", name)
        .input("contact", body.contactPerson || null)
        .input("phone", body.phone || null)
        .input("email", body.email || null)
        .input("address", body.address || null)
        .query(`
          INSERT INTO BookSuppliers (id, name, contact_person, phone, email, address)
          VALUES (@id, @name, @contact, @phone, @email, @address)
        `);
      res.status(201).json({ id });
    } catch (err) {
      sendServerError(res, err, "Error creating supplier");
    }
  });

  app.get("/api/bookstore/suppliers", v, async (_req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const rows = await pool.request().query(`SELECT * FROM BookSuppliers WHERE is_active = 1 ORDER BY name`);
      res.json(rows.recordset);
    } catch (err) {
      sendServerError(res, err, "Error fetching suppliers");
    }
  });

  app.get("/api/bookstore/reports/summary", v, async (req, res) => {
    try {
      if (!getPool()?.connected) await connectToDb();
      const pool = getPool();
      if (!pool) return res.status(503).json({ message: "Database unavailable" });
      const from = req.query.from ? String(req.query.from) : null;
      const to = req.query.to ? String(req.query.to) : null;
      const bind = () => {
        const r = pool.request();
        if (from) r.input("from", from);
        if (to) r.input("to", to);
        return r;
      };
      let dateFilter = "";
      if (from) dateFilter += " AND bs.created_at >= @from";
      if (to) dateFilter += " AND bs.created_at <= @to";
      const sales = await bind().query(`
        SELECT
          COUNT(*) AS orders,
          COALESCE(SUM(subtotal), 0) AS gross,
          COALESCE(SUM(discount), 0) AS discounts,
          COALESCE(SUM(total), 0) AS netSales,
          COALESCE(SUM(paid_amount), 0) AS collected,
          COALESCE(SUM(CASE WHEN total > paid_amount THEN total - paid_amount ELSE 0 END), 0) AS outstanding
        FROM BookSales bs         WHERE status = 'posted' ${dateFilter}
      `);
      const cogs = await bind().query(`
        SELECT COALESCE(SUM(si.quantity * si.unit_cost), 0) AS cogs
        FROM BookSaleItems si
        JOIN BookSales bs ON bs.id = si.sale_id
        WHERE bs.status = 'posted' ${dateFilter}
      `);
      const returns = await bind().query(`
        SELECT
          COALESCE(SUM(i.quantity * si.unit_price), 0) AS returnValue,
          COALESCE(SUM(i.restock_qty * si.unit_cost), 0) AS restockCost,
          COALESCE(SUM(CASE WHEN i.condition_code = 'damaged' THEN i.quantity ELSE 0 END), 0) AS damagedQty,
          COALESCE(SUM(i.restock_qty), 0) AS restockedQty
        FROM BookReturnItems i
        JOIN BookReturns r ON r.id = i.return_id AND r.status = 'posted'
        JOIN BookSaleItems si ON si.id = i.sale_item_id
        JOIN BookSales bs ON bs.id = r.sale_id
        WHERE 1=1 ${dateFilter}
      `);
      const refunds = await bind().query(`
        SELECT COALESCE(SUM(rf.amount), 0) AS refunded
        FROM BookRefunds rf
        JOIN BookSales bs ON bs.id = rf.sale_id
        WHERE rf.status = 'completed' ${dateFilter.replaceAll("bs.created_at", "rf.completed_at")}
      `);
      const gross = Number(sales.recordset[0]?.gross || 0);
      const discounts = Number(sales.recordset[0]?.discounts || 0);
      const netSales = Number(sales.recordset[0]?.netSales || 0);
      const returnValue = Number(returns.recordset[0]?.returnValue || 0);
      const cogsVal = Number(cogs.recordset[0]?.cogs || 0) - Number(returns.recordset[0]?.restockCost || 0);
      const refunded = Number(refunds.recordset[0]?.refunded || 0);
      res.json({
        ...sales.recordset[0],
        cogs: cogsVal,
        returnValue,
        refunded,
        damagedQty: Number(returns.recordset[0]?.damagedQty || 0),
        restockedQty: Number(returns.recordset[0]?.restockedQty || 0),
        netRevenue: netSales - returnValue,
        grossProfit: netSales - returnValue - cogsVal,
        formulas: {
          gross: "SUM(subtotal) of posted sales",
          discounts: "SUM(discount) of posted sales",
          netSales: "SUM(total) of posted sales = gross - discounts",
          returnValue: "SUM(posted return qty * original unit price). Not the same as cash refunds.",
          refunded: "SUM(completed refund amounts) only. Requested refunds are excluded.",
          netRevenue: "netSales - returnValue. Refunds are cash movement and are not subtracted again.",
          cogs: "SUM(sold qty * unit cost) - SUM(restocked qty * unit cost)",
          outstanding: "SUM(total - paid_amount) for posted sales where unpaid",
        },
        grossLegacy: gross,
        discounts,
      });
    } catch (err) {
      sendServerError(res, err, "Error generating report");
    }
  });

  registerCourseSellingRoutes(app, deps);
}
