const express = require('express');
const mysql = require('mysql2');
const cors = require('cors');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
require('dotenv').config();


const app = express();
app.set('trust proxy', 1);
const PORT = process.env.PORT || 5001;
const FRONTEND_PORT = Number(process.env.FRONTEND_PORT || 4200);
const CASHIER_SIGNUP_CODE = String(process.env.CASHIER_SIGNUP_CODE || 'MHK-STAFF-2026').trim();
const ADMIN_SIGNUP_CODE = String(process.env.ADMIN_SIGNUP_CODE || 'MHK-ADMIN-2026').trim();
const MENU_IMAGE_DIRECTORY = path.join(__dirname, 'uploads', 'menu');
const FRONTEND_BUILD_DIRECTORY = path.join(__dirname, 'angular-frontend', 'dist', 'angular-frontend', 'browser');
const MENU_IMAGE_LIMIT_BYTES = 5 * 1024 * 1024;

function isAllowedFrontendOrigin(origin) {
 const localOrigins = new Set([
   `http://localhost:${FRONTEND_PORT}`,
   `http://127.0.0.1:${FRONTEND_PORT}`
 ]);
 return localOrigins.has(origin) || /^https:\/\/(?:[a-z0-9-]+\.)+pages\.dev$/i.test(origin);
}


// Middleware
app.use(cors({
 origin(origin, callback) {
   callback(null, !origin || isAllowedFrontendOrigin(origin));
 },
 credentials: true,
 methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
 allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Callback-Token'],
 optionsSuccessStatus: 204
}));
app.use(express.json({ limit: '8mb' }));
app.use(express.urlencoded({ extended: true }));
fs.mkdirSync(MENU_IMAGE_DIRECTORY, { recursive: true });
app.use('/uploads/menu', express.static(MENU_IMAGE_DIRECTORY));
app.use(express.static(path.join(__dirname, 'angular-frontend', 'public')));
app.use(express.static(FRONTEND_BUILD_DIRECTORY));


// MySQL Database Connection Pool
const databaseName = process.env.MYSQLDATABASE || process.env.DB_NAME || 'mr_hungry_kitchen';
const db = mysql.createPool({
 host: process.env.MYSQLHOST || process.env.DB_HOST || 'localhost',
 port: Number(process.env.MYSQLPORT || process.env.DB_PORT || 3306),
 user: process.env.MYSQLUSER || process.env.DB_USER || 'root',
 password: process.env.MYSQLPASSWORD || process.env.DB_PASSWORD || '',
 database: databaseName,
 waitForConnections: true,
 connectionLimit: 10,
 queueLimit: 0
});


const promiseDb = db.promise();
const AUDIT_GENESIS_HASH = '0'.repeat(64);


const VOUCHER_TIERS = {
 50: { points: 50, discount: 100, label: '₱100 Food Voucher' },
 100: { points: 100, discount: 200, label: '₱200 Food Voucher' },
 180: { points: 180, discount: 300, label: '₱300 Food Voucher' }
};


function calculateEarnedPoints(amountPaid) {
 const numeric = Number(amountPaid || 0);
 if (Number.isNaN(numeric) || numeric < 100) return 0;
 return Math.floor(numeric / 100) * 10;
}


function generateSystemPassword(length = 12) {
 const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789@#%!';
 const bytes = crypto.randomBytes(length);
 let password = '';
 for (let i = 0; i < length; i++) {
   password += chars[bytes[i] % chars.length];
 }
 return password;
}

function getAuditEntryHash(entry) {
 return crypto.createHash('sha256').update(JSON.stringify(entry)).digest('hex');
}

async function writeAdminAuditEvent(req, event) {
 const actorId = Number(req.body && req.body.audit_actor_id);
 if (!Number.isInteger(actorId) || actorId <= 0) return;

 const [users] = await promiseDb.query(
   'SELECT user_id, username, role FROM users WHERE user_id = ? LIMIT 1',
   [actorId]
 );
 const actor = users[0];
 const actorRole = String(actor && actor.role || '').toLowerCase();
 if (!actor || (actorRole !== 'admin' && actorRole !== 'owner')) return;

 const connection = await promiseDb.getConnection();
 let lockAcquired = false;
 try {
   const [lockRows] = await connection.query(
     'SELECT GET_LOCK(?, 10) AS acquired',
     ['mr_hungry_admin_audit_chain']
   );
   if (Number(lockRows[0].acquired) !== 1) {
     throw new Error('Could not acquire the audit log chain lock');
   }
   lockAcquired = true;

   const [latestRows] = await connection.query(
     'SELECT entry_hash FROM admin_audit_logs ORDER BY audit_id DESC LIMIT 1'
   );
   const previousHash = latestRows.length ? latestRows[0].entry_hash : AUDIT_GENESIS_HASH;
   const entry = {
     actor_user_id: Number(actor.user_id),
     actor_username: String(actor.username),
     actor_role: actorRole,
     action: event.action,
     entity_type: event.entity_type,
     entity_id: event.entity_id === undefined || event.entity_id === null ? null : String(event.entity_id),
     description: event.description,
     created_at: new Date().toISOString(),
     previous_hash: previousHash
   };
   const entryHash = getAuditEntryHash(entry);
   await connection.query(
     `INSERT INTO admin_audit_logs
       (actor_user_id, actor_username, actor_role, action, entity_type, entity_id, description, created_at, previous_hash, entry_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
     [
       entry.actor_user_id,
       entry.actor_username,
       entry.actor_role,
       entry.action,
       entry.entity_type,
       entry.entity_id,
       entry.description,
       entry.created_at,
       entry.previous_hash,
       entryHash
     ]
   );
 } finally {
   try {
     if (lockAcquired) {
       await connection.query('SELECT RELEASE_LOCK(?)', ['mr_hungry_admin_audit_chain']);
     }
   } finally {
     connection.release();
   }
 }
}

async function recordAdminAuditEvent(req, event) {
 try {
   await writeAdminAuditEvent(req, event);
 } catch (err) {
   throw new Error(`Audit log write failed after the change was applied: ${err.message}`);
 }
}


function hasRealXenditCredentials() {
 const secretKey = String(process.env.XENDIT_SECRET_KEY || '').trim();
 return Boolean(secretKey) && !secretKey.startsWith('YOUR_');
}


// Test Database Connection & Ensure Schema Columns/Tables Exist
db.getConnection(async (err, connection) => {
 if (err) {
   console.error('Database connection failed:', err.message);
   return;
 }
 console.log(`Connected to MySQL database: ${databaseName}`);
 connection.release();


 try {
   const [userCols] = await promiseDb.query('SHOW COLUMNS FROM users');
   const userColNames = userCols.map(c => c.Field);
   const roleColumn = userCols.find(c => c.Field === 'role');
   if (
     roleColumn &&
     /^enum\(/i.test(String(roleColumn.Type || '')) &&
     !String(roleColumn.Type).toLowerCase().includes("'admin'")
   ) {
     await promiseDb.query(
       "ALTER TABLE users MODIFY COLUMN role ENUM('customer','cashier','admin','owner') NOT NULL DEFAULT 'customer'"
     );
   }
   if (!userColNames.includes('points_balance')) {
     await promiseDb.query('ALTER TABLE users ADD COLUMN points_balance INT NOT NULL DEFAULT 0');
   }
   if (!userColNames.includes('must_change_password')) {
     await promiseDb.query('ALTER TABLE users ADD COLUMN must_change_password TINYINT(1) NOT NULL DEFAULT 0 AFTER role');
   }

   const [productCols] = await promiseDb.query('SHOW COLUMNS FROM products');
   if (!productCols.some(column => column.Field === 'image_url')) {
     await promiseDb.query('ALTER TABLE products ADD COLUMN image_url VARCHAR(512) NULL AFTER description');
   }


   const [orderCols] = await promiseDb.query('SHOW COLUMNS FROM orders');
   const orderColNames = orderCols.map(c => c.Field);
   if (!orderColNames.includes('subtotal_amount')) {
     await promiseDb.query('ALTER TABLE orders ADD COLUMN subtotal_amount DECIMAL(10,2) NULL AFTER user_id');
   }
   if (!orderColNames.includes('discount_amount')) {
     await promiseDb.query('ALTER TABLE orders ADD COLUMN discount_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00 AFTER subtotal_amount');
   }
   if (!orderColNames.includes('voucher_id')) {
     await promiseDb.query('ALTER TABLE orders ADD COLUMN voucher_id INT NULL AFTER discount_amount');
   }
   if (!orderColNames.includes('voucher_code')) {
     await promiseDb.query('ALTER TABLE orders ADD COLUMN voucher_code VARCHAR(32) NULL AFTER voucher_id');
   }
   if (!orderColNames.includes('items_json')) {
     await promiseDb.query('ALTER TABLE orders ADD COLUMN items_json LONGTEXT NULL AFTER total_amount');
   }
   if (!orderColNames.includes('points_earned')) {
     await promiseDb.query('ALTER TABLE orders ADD COLUMN points_earned INT NOT NULL DEFAULT 0 AFTER total_amount');
   }
   if (!orderColNames.includes('points_awarded')) {
     await promiseDb.query('ALTER TABLE orders ADD COLUMN points_awarded TINYINT(1) NOT NULL DEFAULT 0 AFTER points_earned');
   }
   if (!orderColNames.includes('is_archived')) {
     await promiseDb.query('ALTER TABLE orders ADD COLUMN is_archived TINYINT(1) NOT NULL DEFAULT 0 AFTER status');
   }
   if (!orderColNames.includes('payment_method')) {
     await promiseDb.query("ALTER TABLE orders ADD COLUMN payment_method VARCHAR(32) NOT NULL DEFAULT 'Cash' AFTER status");
   }
   if (!orderColNames.includes('payment_status')) {
     await promiseDb.query("ALTER TABLE orders ADD COLUMN payment_status VARCHAR(24) NOT NULL DEFAULT 'Unpaid' AFTER payment_method");
   }
   if (!orderColNames.includes('xendit_invoice_id')) {
     await promiseDb.query('ALTER TABLE orders ADD COLUMN xendit_invoice_id VARCHAR(64) NULL AFTER payment_status');
   }
   if (!orderColNames.includes('qr_scanned')) {
     await promiseDb.query('ALTER TABLE orders ADD COLUMN qr_scanned TINYINT(1) NOT NULL DEFAULT 0 AFTER qr_code_hash');
   }
   if (!orderColNames.includes('qr_scanned_at')) {
     await promiseDb.query('ALTER TABLE orders ADD COLUMN qr_scanned_at DATETIME NULL AFTER qr_scanned');
   }


   await promiseDb.query(`
     CREATE TABLE IF NOT EXISTS customer_vouchers (
       voucher_id INT AUTO_INCREMENT PRIMARY KEY,
       user_id INT NOT NULL,
       voucher_code VARCHAR(32) NOT NULL UNIQUE,
       points_cost INT NOT NULL,
       discount_value DECIMAL(10,2) NOT NULL,
       status ENUM('available', 'used') NOT NULL DEFAULT 'available',
       order_id INT NULL,
       claimed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
       used_at TIMESTAMP NULL,
       INDEX idx_vouchers_user (user_id)
     )
   `);

   await promiseDb.query(`
     CREATE TABLE IF NOT EXISTS admin_audit_logs (
       audit_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
       actor_user_id INT NOT NULL,
       actor_username VARCHAR(255) NOT NULL,
       actor_role VARCHAR(24) NOT NULL,
       action VARCHAR(100) NOT NULL,
       entity_type VARCHAR(40) NOT NULL,
       entity_id VARCHAR(64) NULL,
       description TEXT NOT NULL,
       created_at VARCHAR(30) NOT NULL,
       previous_hash CHAR(64) NOT NULL,
       entry_hash CHAR(64) NOT NULL,
       INDEX idx_admin_audit_created_at (created_at)
     )
   `);
 } catch (schemaErr) {
   console.error('Schema check warning:', schemaErr.message);
 }
});


function normalizeOptionsArray(optionsInput) {
 if (Array.isArray(optionsInput)) {
   return optionsInput.map(o => String(o).trim()).filter(Boolean);
 }
 if (typeof optionsInput === 'string' && optionsInput.trim()) {
   try {
     const parsed = JSON.parse(optionsInput);
     if (Array.isArray(parsed)) {
       return parsed.map(o => String(o).trim()).filter(Boolean);
     }
   } catch (_) {
     return optionsInput.split(',').map(o => o.trim()).filter(Boolean);
   }
 }
 return [];
}

function parseMenuImageData(imageData) {
 if (imageData === undefined || imageData === null || imageData === '') return null;
 if (typeof imageData !== 'string') {
   throw new Error('Dish picture must be a JPG, PNG, or WebP image.');
 }

 const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/i.exec(imageData);
 if (!match) {
   throw new Error('Dish picture must be a JPG, PNG, or WebP image.');
 }

 const mimeType = match[1].toLowerCase();
 const imageBuffer = Buffer.from(match[2], 'base64');
 if (imageBuffer.length === 0 || imageBuffer.length > MENU_IMAGE_LIMIT_BYTES) {
   throw new Error('Dish picture must be 5 MB or smaller.');
 }

 const isJpeg = mimeType === 'image/jpeg' &&
   imageBuffer.length >= 3 &&
   imageBuffer[0] === 0xff &&
   imageBuffer[1] === 0xd8 &&
   imageBuffer[2] === 0xff;
 const isPng = mimeType === 'image/png' &&
   imageBuffer.length >= 8 &&
   imageBuffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
 const isWebp = mimeType === 'image/webp' &&
   imageBuffer.length >= 12 &&
   imageBuffer.toString('ascii', 0, 4) === 'RIFF' &&
   imageBuffer.toString('ascii', 8, 12) === 'WEBP';

 if (!isJpeg && !isPng && !isWebp) {
   throw new Error('The selected file is not a valid JPG, PNG, or WebP image.');
 }

 return {
   buffer: imageBuffer,
   extension: mimeType === 'image/jpeg' ? 'jpg' : mimeType.slice('image/'.length)
 };
}


function hydrateOrderRow(row) {
 if (!row) return null;
 let items = [];
 if (row.items_json) {
   try {
     const parsed = JSON.parse(row.items_json);
     if (Array.isArray(parsed)) {
       items = parsed;
     }
   } catch (_) {
     items = [];
   }
 }
 const totalAmt = Number(row.total_amount || 0);
 const discountAmt = Number(row.discount_amount || 0);
 const subtotalAmt = row.subtotal_amount !== null && row.subtotal_amount !== undefined
   ? Number(row.subtotal_amount)
   : Number((totalAmt + discountAmt).toFixed(2));
 const earnedPts = Number(row.points_earned || 0) > 0
   ? Number(row.points_earned)
   : calculateEarnedPoints(totalAmt);


 return {
   ...row,
   subtotal_amount: subtotalAmt,
   discount_amount: discountAmt,
   total_amount: totalAmt,
   points_earned: earnedPts,
   points_awarded: Number(row.points_awarded) === 1 ? 1 : 0,
   is_archived: Number(row.is_archived) === 1 ? 1 : 0,
   payment_method: row.payment_method || 'Cash',
   payment_status: row.payment_status || 'Unpaid',
   xendit_invoice_id: row.xendit_invoice_id || null,
   qr_scanned: Number(row.qr_scanned) === 1 ? 1 : 0,
   qr_scanned_at: row.qr_scanned_at || null,
   items
 };
}


function normalizeOrderCode(rawCode) {
 const cleaned = String(rawCode || '')
   .toUpperCase()
   .replace(/[^A-Z0-9]/g, '');
 if (!cleaned) return '';
 const match = cleaned.match(/^([A-Z]+)(\d+)$/);
 if (match) {
   return `${match[1]} ${match[2]}`;
 }
 return cleaned;
}


async function generateUniqueOrderCode() {
 for (let i = 0; i < 20; i++) {
   const num = Math.floor(100 + Math.random() * 900);
   const code = `MHK ${num}`;
   const [existing] = await promiseDb.query(
     'SELECT order_id FROM orders WHERE qr_code_hash = ? LIMIT 1',
     [code]
   );
   if (existing.length === 0) {
     return code;
   }
 }
 return `MHK ${Date.now().toString().slice(-4)}`;
}


async function generateUniqueVoucherCode() {
 for (let i = 0; i < 20; i++) {
   const num = Math.floor(1000 + Math.random() * 9000);
   const code = `VCH-${num}`;
   const [existing] = await promiseDb.query(
     'SELECT voucher_id FROM customer_vouchers WHERE voucher_code = ? LIMIT 1',
     [code]
   );
   if (existing.length === 0) {
     return code;
   }
 }
 return `VCH-${Date.now().toString().slice(-5)}`;
}




// --- API ROUTES ---


// 1. Root Health Check
app.get('/', (req, res) => {
 res.send('Mr. Hungry Kitchen API is running...');
});

app.get('/api/admin/audit-log', async (req, res) => {
 const actorId = Number(req.query.user_id);
 if (!Number.isInteger(actorId) || actorId <= 0) {
   return res.status(401).json({ error: 'A valid admin account is required to view the audit log' });
 }

 try {
   const [users] = await promiseDb.query(
     'SELECT role FROM users WHERE user_id = ? LIMIT 1',
     [actorId]
   );
   const role = String(users[0] && users[0].role || '').toLowerCase();
   if (role !== 'admin' && role !== 'owner') {
     return res.status(403).json({ error: 'Only admin accounts can view the audit log' });
   }

   const [rows] = await promiseDb.query(
     `SELECT audit_id, actor_user_id, actor_username, actor_role, action, entity_type, entity_id,
             description, created_at, previous_hash, entry_hash
      FROM admin_audit_logs
      ORDER BY audit_id ASC`
   );
   let previousHash = AUDIT_GENESIS_HASH;
   let chainValid = true;
   for (const row of rows) {
     const entry = {
       actor_user_id: Number(row.actor_user_id),
       actor_username: String(row.actor_username),
       actor_role: String(row.actor_role),
       action: String(row.action),
       entity_type: String(row.entity_type),
       entity_id: row.entity_id === null ? null : String(row.entity_id),
       description: String(row.description),
       created_at: String(row.created_at),
       previous_hash: String(row.previous_hash)
     };
     if (entry.previous_hash !== previousHash || getAuditEntryHash(entry) !== String(row.entry_hash)) {
       chainValid = false;
       break;
     }
     previousHash = String(row.entry_hash);
   }

   return res.json({
     chain_valid: chainValid,
     total_entries: rows.length,
     entries: rows.slice(-100).reverse()
   });
 } catch (err) {
   console.error('GET /api/admin/audit-log error:', err);
   return res.status(500).json({ error: err.sqlMessage || 'Database error while fetching audit log' });
 }
});


// 2. Get All Products (Menu Items)
app.get('/api/products', async (req, res) => {
 try {
   const [results] = await promiseDb.query('SELECT * FROM products ORDER BY product_id ASC');
   const formatted = results.map(row => ({
     ...row,
     options: normalizeOptionsArray(row.options_json),
     option_limit: Number(row.option_limit) > 0 ? Number(row.option_limit) : 1
   }));
   return res.json(formatted);
 } catch (err) {
   console.error('GET /api/products error:', err);
   return res.status(500).json({ error: err.sqlMessage || 'Database error while fetching products' });
 }
});


// 2b. Toggle Product Availability (Staff Cashier & Admin)
app.patch('/api/products/:id/availability', async (req, res) => {
 const { id } = req.params;
 const isAvailable = req.body.is_available ? 1 : 0;
 try {
   const [products] = await promiseDb.query(
     'SELECT name, is_available FROM products WHERE product_id = ? LIMIT 1',
     [id]
   );
   if (products.length === 0) {
     return res.status(404).json({ error: 'Menu item not found' });
   }
   const [result] = await promiseDb.query(
     'UPDATE products SET is_available = ? WHERE product_id = ?',
     [isAvailable, id]
   );
   if (result.affectedRows === 0 && Number(products[0].is_available) !== isAvailable) {
     return res.status(404).json({ error: 'Menu item not found' });
   }
   if (Number(products[0].is_available) !== isAvailable) {
     await recordAdminAuditEvent(req, {
       action: 'Menu Item Availability Changed',
       entity_type: 'menu_item',
       entity_id: id,
       description: `Marked "${products[0].name}" ${isAvailable ? 'available' : 'unavailable'}.`
     });
   }
   return res.json({
     message: 'Availability updated',
     product_id: Number(id),
     is_available: isAvailable
   });
 } catch (err) {
   console.error('PATCH /api/products/:id/availability error:', err);
   return res.status(500).json({ error: err.sqlMessage || err.message || 'Database error while updating availability' });
 }
});


// 2c. Update Product Details / Price / Availability / Options (Admin)
app.patch('/api/products/:id', async (req, res) => {
 const { id } = req.params;
 const { name, category_name, description, price, is_available, options, option_limit } = req.body;
 const numericPrice = Number(price);
 if (!name || !String(name).trim() || Number.isNaN(numericPrice) || numericPrice < 0) {
   return res.status(400).json({ error: 'Valid item name and non-negative price are required' });
 }
 const availVal = is_available === undefined ? 1 : (is_available ? 1 : 0);
 const catVal = (category_name && String(category_name).trim()) || 'Main Dish';
 const descVal = description !== undefined ? String(description).trim() : '';
 const cleanOptions = normalizeOptionsArray(options);
 const optionsJson = cleanOptions.length > 0 ? JSON.stringify(cleanOptions) : null;
 const limitVal = Math.max(1, Number(option_limit) || 1);


 try {
   const [products] = await promiseDb.query(
     'SELECT name FROM products WHERE product_id = ? LIMIT 1',
     [id]
   );
   const [result] = await promiseDb.query(
     'UPDATE products SET name = ?, category_name = ?, description = ?, price = ?, is_available = ?, options_json = ?, option_limit = ? WHERE product_id = ?',
     [String(name).trim(), catVal, descVal, numericPrice.toFixed(2), availVal, optionsJson, limitVal, id]
   );
   if (result.affectedRows === 0) {
     return res.status(404).json({ error: 'Menu item not found' });
   }
   await recordAdminAuditEvent(req, {
     action: 'Menu Item Updated',
     entity_type: 'menu_item',
     entity_id: id,
     description: `Updated "${products[0].name}".`
   });
   return res.json({
     message: 'Menu item updated',
     product_id: Number(id),
     name: String(name).trim(),
     category_name: catVal,
     description: descVal,
     price: Number(numericPrice.toFixed(2)),
     is_available: availVal,
     options: cleanOptions,
     option_limit: limitVal
   });
 } catch (err) {
   console.error('PATCH /api/products/:id error:', err);
   return res.status(500).json({ error: err.sqlMessage || err.message || 'Database error while updating menu item' });
 }
});


// 2d. Add New Product (Admin)
app.post('/api/products', async (req, res) => {
 const { sku, name, category_name, description, price, stock_quantity, is_available, options, option_limit, image_data } = req.body;
 const numericPrice = Number(price);
 if (!name || !String(name).trim() || Number.isNaN(numericPrice) || numericPrice < 0) {
   return res.status(400).json({ error: 'Item name and valid price are required' });
 }
 let image;
 try {
   image = parseMenuImageData(image_data);
 } catch (err) {
   return res.status(400).json({ error: err.message });
 }
 const cleanSku = (sku && String(sku).trim()) || `MHK-${Date.now().toString().slice(-5)}`;
 const cleanCat = (category_name && String(category_name).trim()) || 'Main Dish';
 const cleanDesc = description ? String(description).trim() : 'Freshly prepared kitchen item';
 const cleanStock = Number.isNaN(Number(stock_quantity)) ? 50 : Math.max(0, Number(stock_quantity));
 const cleanAvail = is_available === 0 || is_available === false ? 0 : 1;
 const cleanOptions = normalizeOptionsArray(options);
 const optionsJson = cleanOptions.length > 0 ? JSON.stringify(cleanOptions) : null;
 const limitVal = Math.max(1, Number(option_limit) || 1);

 let savedImagePath = null;
 let productCreated = false;
 try {
   let imageUrl = null;
   if (image) {
     const fileName = `dish-${Date.now()}-${crypto.randomBytes(8).toString('hex')}.${image.extension}`;
     savedImagePath = path.join(MENU_IMAGE_DIRECTORY, fileName);
     await fs.promises.writeFile(savedImagePath, image.buffer, { flag: 'wx' });
     imageUrl = `/uploads/menu/${fileName}`;
   }

   const [result] = await promiseDb.query(
     'INSERT INTO products (sku, name, category_name, description, price, stock_quantity, is_available, options_json, option_limit, image_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
     [cleanSku, String(name).trim(), cleanCat, cleanDesc, numericPrice.toFixed(2), cleanStock, cleanAvail, optionsJson, limitVal, imageUrl]
   );
   productCreated = true;
   await recordAdminAuditEvent(req, {
     action: 'Menu Item Added',
     entity_type: 'menu_item',
     entity_id: result.insertId,
     description: `Added "${String(name).trim()}" to ${cleanCat}.`
   });
   return res.status(201).json({
     message: 'Menu item added',
     product_id: result.insertId,
     sku: cleanSku,
     name: String(name).trim(),
     category_name: cleanCat,
     description: cleanDesc,
     price: Number(numericPrice.toFixed(2)),
     stock_quantity: cleanStock,
     is_available: cleanAvail,
     options: cleanOptions,
     option_limit: limitVal,
     image_url: imageUrl
   });
 } catch (err) {
   if (savedImagePath && !productCreated) {
     try {
       await fs.promises.unlink(savedImagePath);
     } catch (cleanupErr) {
       if (cleanupErr.code !== 'ENOENT') {
         console.error('POST /api/products image cleanup error:', cleanupErr);
       }
     }
   }
   console.error('POST /api/products error:', err);
   return res.status(500).json({ error: err.sqlMessage || err.message || 'Database error while adding menu item' });
 }
});


// 2e. Delete a Product Permanently (Admin)
app.delete('/api/products/:id', async (req, res) => {
 const { id } = req.params;
 try {
   const [products] = await promiseDb.query(
     'SELECT name FROM products WHERE product_id = ? LIMIT 1',
     [id]
   );
   const [result] = await promiseDb.query('DELETE FROM products WHERE product_id = ?', [id]);
   if (result.affectedRows === 0) {
     return res.status(404).json({ error: 'Menu item not found' });
   }
   await recordAdminAuditEvent(req, {
     action: 'Menu Item Deleted',
     entity_type: 'menu_item',
     entity_id: id,
     description: `Deleted "${products[0].name}".`
   });
   return res.json({ message: 'Menu item deleted', product_id: Number(id) });
 } catch (err) {
   console.error('DELETE /api/products/:id error:', err);
   return res.status(500).json({ error: err.sqlMessage || err.message || 'Database error while deleting menu item' });
 }
});


// 3. Customer Registration (Email, Username, Password, Confirm Password -> role 'customer')
app.post('/api/register', async (req, res) => {
 const { email, username, password, confirmPassword } = req.body;
 if (!email || !username || !password || !confirmPassword) {
   return res.status(400).json({ error: 'Email, username, password, and confirm password are required' });
 }
 if (password !== confirmPassword) {
   return res.status(400).json({ error: 'Passwords do not match' });
 }
 try {
   const query = `
     INSERT INTO users (email, username, password, role, points_balance, must_change_password)
     VALUES (?, ?, ?, 'customer', 0, 0)
   `;
   const [result] = await promiseDb.query(query, [
     String(email).trim(),
     String(username).trim(),
     password
   ]);
   return res.status(201).json({
     message: 'User registered successfully',
     user: {
       id: result.insertId,
       user_id: result.insertId,
       email: String(email).trim(),
       username: String(username).trim(),
       role: 'customer',
       points_balance: 0
     }
   });
 } catch (err) {
   if (err.code === 'ER_DUP_ENTRY') {
     return res.status(400).json({ error: 'Email or username is already taken' });
   }
   console.error('POST /api/register error:', err);
   return res.status(500).json({ error: err.sqlMessage || 'Database error' });
 }
});


// 3b. Restricted Cashier / Admin Sign Up (Role-specific Access Code + System-Generated Password)
app.post('/api/staff/signup', async (req, res) => {
 const email = String(req.body.email || '').trim();
 const username = String(req.body.username || '').trim();
 const role = String(req.body.role || '').trim().toLowerCase();
 const accessCode = String(req.body.accessCode || '').trim();


 if (!email || !username || !accessCode) {
   return res.status(400).json({ error: 'Email, username, and restricted access code are required' });
 }
 if (role !== 'cashier' && role !== 'admin') {
   return res.status(400).json({ error: 'Role must be either cashier or admin' });
 }
 const requiredAccessCode = role === 'admin' ? ADMIN_SIGNUP_CODE : CASHIER_SIGNUP_CODE;
 if (accessCode !== requiredAccessCode) {
   return res.status(403).json({ error: `Invalid ${role} sign-up code` });
 }


 try {
   const [existing] = await promiseDb.query(
     `SELECT
        EXISTS(SELECT 1 FROM users WHERE email = ?) AS email_exists,
        EXISTS(SELECT 1 FROM users WHERE username = ?) AS username_exists`,
     [email, username]
   );
   if (existing[0].email_exists) {
     return res.status(409).json({ error: 'Email is already registered' });
   }
   if (existing[0].username_exists) {
     return res.status(409).json({ error: 'Username is already taken' });
   }


   const generatedPassword = generateSystemPassword(12);
   const [result] = await promiseDb.query(
     `INSERT INTO users (email, username, password, role, points_balance, must_change_password)
      VALUES (?, ?, ?, ?, 0, 1)`,
     [email, username, generatedPassword, role]
   );


   return res.status(201).json({
     message: `${role.toUpperCase()} account created with system-generated password`,
     generatedPassword,
     user: {
       id: result.insertId,
       user_id: result.insertId,
       email,
       username,
       role,
       points_balance: 0,
       must_change_password: 1
     }
   });
 } catch (err) {
   if (err.code === 'ER_DUP_ENTRY') {
     return res.status(409).json({ error: 'Email or username is already taken' });
   }
   console.error('POST /api/staff/signup error:', err);
   return res.status(500).json({ error: err.sqlMessage || 'Database error while creating staff/admin account' });
 }
});


// 4. User Login (Username or Email + Password)
app.post('/api/login', async (req, res) => {
 const { identifier, email, password } = req.body;
 const loginValue = identifier || email;
 if (!loginValue || !password) {
   return res.status(400).json({ error: 'Username/email and password are required' });
 }
 try {
   const query = `
     SELECT user_id, username, email, role, points_balance, must_change_password
     FROM users
     WHERE (username = ? OR email = ?) AND password = ?
   `;
   const [results] = await promiseDb.query(query, [
     String(loginValue).trim(),
     String(loginValue).trim(),
     password
   ]);
   if (results.length === 0) {
     return res.status(401).json({ error: 'Invalid username/email or password' });
   }
   const u = results[0];
   return res.json({
     message: 'Login successful',
     user: {
       id: u.user_id,
       user_id: u.user_id,
       username: u.username,
       email: u.email,
       role: u.role,
       points_balance: Number(u.points_balance || 0),
       must_change_password: Number(u.must_change_password) === 1 ? 1 : 0
     }
   });
 } catch (err) {
   console.error('POST /api/login error:', err);
   return res.status(500).json({ error: err.sqlMessage || 'Database error' });
 }
});


// 4a-1. Require newly created staff/admin accounts to replace their generated password
app.post('/api/staff/change-password', async (req, res) => {
 const userId = Number(req.body.user_id);
 const currentPassword = String(req.body.current_password || '');
 const newPassword = String(req.body.new_password || '');
 const confirmPassword = String(req.body.confirm_password || '');

 if (!Number.isInteger(userId) || userId <= 0 || !currentPassword || !newPassword || !confirmPassword) {
   return res.status(400).json({ error: 'User ID, current password, new password, and confirmation are required' });
 }
 if (newPassword.length < 8) {
   return res.status(400).json({ error: 'New password must be at least 8 characters long' });
 }
 if (newPassword !== confirmPassword) {
   return res.status(400).json({ error: 'New password and confirmation do not match' });
 }
 if (newPassword === currentPassword) {
   return res.status(400).json({ error: 'Choose a password different from the generated password' });
 }

 try {
   const [users] = await promiseDb.query(
     `SELECT user_id, role
      FROM users
      WHERE user_id = ? AND password = ? AND must_change_password = 1
        AND LOWER(role) IN ('admin', 'owner', 'cashier')
      LIMIT 1`,
     [userId, currentPassword]
   );
   if (users.length === 0) {
     return res.status(401).json({ error: 'Could not verify the temporary staff password' });
   }

   const [result] = await promiseDb.query(
     'UPDATE users SET password = ?, must_change_password = 0 WHERE user_id = ? AND must_change_password = 1',
     [newPassword, userId]
   );
   if (result.affectedRows !== 1) {
     return res.status(409).json({ error: 'Password change is no longer required for this account' });
   }

   return res.json({ message: 'Password changed successfully', must_change_password: 0 });
 } catch (err) {
   console.error('POST /api/staff/change-password error:', err);
   return res.status(500).json({ error: err.sqlMessage || 'Database error while changing staff password' });
 }
});


// 4b. Customer Loyalty Points & Vouchers Overview
app.get('/api/users/:id/loyalty', async (req, res) => {
 const userId = Number(req.params.id);
 if (!Number.isInteger(userId) || userId <= 0) {
   return res.status(400).json({ error: 'Valid user ID is required' });
 }


 try {
   const [userRows] = await promiseDb.query(
     'SELECT user_id, username, points_balance FROM users WHERE user_id = ? LIMIT 1',
     [userId]
   );
   if (userRows.length === 0) {
     return res.status(404).json({ error: 'User not found' });
   }


   const [vouchers] = await promiseDb.query(
     `SELECT voucher_id, user_id, voucher_code, points_cost, discount_value, status, order_id, claimed_at, used_at
      FROM customer_vouchers
      WHERE user_id = ?
      ORDER BY FIELD(status, 'available', 'used'), claimed_at DESC, voucher_id DESC`,
     [userId]
   );


   return res.json({
     user_id: userId,
     username: userRows[0].username,
     points_balance: Number(userRows[0].points_balance || 0),
     tiers: Object.values(VOUCHER_TIERS),
     vouchers: vouchers.map(v => ({
       ...v,
       points_cost: Number(v.points_cost),
       discount_value: Number(v.discount_value)
     }))
   });
 } catch (err) {
   console.error('GET /api/users/:id/loyalty error:', err);
   return res.status(500).json({ error: err.sqlMessage || 'Database error while fetching points' });
 }
});


// 4c. Claim Voucher Using Loyalty Points (Non-Refundable Once Claimed)
app.post('/api/vouchers/claim', async (req, res) => {
 const userId = Number(req.body.user_id);
 const pointsCost = Number(req.body.points_cost);
 const tier = VOUCHER_TIERS[pointsCost];


 if (!Number.isInteger(userId) || userId <= 0) {
   return res.status(400).json({ error: 'Valid customer user_id is required' });
 }
 if (!tier) {
   return res.status(400).json({ error: 'Invalid voucher tier selected' });
 }


 const conn = await promiseDb.getConnection();
 try {
   await conn.beginTransaction();
   const [userRows] = await conn.query(
     'SELECT user_id, points_balance FROM users WHERE user_id = ? FOR UPDATE',
     [userId]
   );
   if (userRows.length === 0) {
     await conn.rollback();
     return res.status(404).json({ error: 'Customer account not found' });
   }


   const currentBalance = Number(userRows[0].points_balance || 0);
   if (currentBalance < tier.points) {
     await conn.rollback();
     return res.status(400).json({
       error: `Insufficient points. You need ${tier.points} points (current balance: ${currentBalance}).`
     });
   }


   const newBalance = currentBalance - tier.points;
   await conn.query('UPDATE users SET points_balance = ? WHERE user_id = ?', [newBalance, userId]);


   const voucherCode = await generateUniqueVoucherCode();
   const [insertRes] = await conn.query(
     `INSERT INTO customer_vouchers (user_id, voucher_code, points_cost, discount_value, status)
      VALUES (?, ?, ?, ?, 'available')`,
     [userId, voucherCode, tier.points, tier.discount.toFixed(2)]
   );


   await conn.commit();
   return res.status(201).json({
     message: `${tier.label} claimed! Saved to My Vouchers.`,
     points_balance: newBalance,
     voucher: {
       voucher_id: insertRes.insertId,
       user_id: userId,
       voucher_code: voucherCode,
       points_cost: tier.points,
       discount_value: tier.discount,
       status: 'available'
     }
   });
 } catch (err) {
   await conn.rollback();
   console.error('POST /api/vouchers/claim error:', err);
   return res.status(500).json({ error: err.sqlMessage || 'Database error while claiming voucher' });
 } finally {
   conn.release();
 }
});


// 5. Place Order -> Generates Unique "MHK XXX" Code + Optional Voucher Discount + Saves Items JSON
app.post('/api/orders', async (req, res) => {
 const { user_id, total_amount, status, items, voucher_id, payment_method, payment_status } = req.body;
 const numericUserId = Number(user_id);
 const subtotalAmount = Number(total_amount);


 if (!Number.isInteger(numericUserId) || numericUserId <= 0) {
   return res.status(400).json({ error: 'A valid logged-in customer user_id is required to place an order' });
 }
 if (Number.isNaN(subtotalAmount) || subtotalAmount < 0) {
   return res.status(400).json({ error: 'Valid total_amount is required' });
 }


 const orderStatus = status || 'Pending';
 const cleanPaymentMethod = payment_method === 'Online' ? 'Online' : 'Cash';
 const cleanPaymentStatus = payment_status === 'Paid' ? 'Paid' : 'Pending';
 const cleanItems = Array.isArray(items) ? items : [];
 const itemsJson = JSON.stringify(cleanItems);
 const requestedVoucherId = voucher_id ? Number(voucher_id) : null;


 const conn = await promiseDb.getConnection();
 try {
   await conn.beginTransaction();


   let appliedVoucher = null;
   let discountAmount = 0;


   if (requestedVoucherId && Number.isInteger(requestedVoucherId) && requestedVoucherId > 0) {
     const [vRows] = await conn.query(
       `SELECT voucher_id, user_id, voucher_code, discount_value, status
        FROM customer_vouchers
        WHERE voucher_id = ? AND user_id = ?
        FOR UPDATE`,
       [requestedVoucherId, numericUserId]
     );
     if (vRows.length === 0) {
       await conn.rollback();
       return res.status(400).json({ error: 'Selected voucher was not found for your account' });
     }
     if (vRows[0].status !== 'available') {
       await conn.rollback();
       return res.status(400).json({ error: 'Selected voucher has already been used' });
     }
     appliedVoucher = vRows[0];
     discountAmount = Math.min(subtotalAmount, Number(appliedVoucher.discount_value || 0));
   }


   const finalPayableAmount = Math.max(0, Number((subtotalAmount - discountAmount).toFixed(2)));
   const pointsToEarn = calculateEarnedPoints(finalPayableAmount);
   const orderCode = await generateUniqueOrderCode();


   const query = `
     INSERT INTO orders (
       user_id, subtotal_amount, discount_amount, voucher_id, voucher_code,
       total_amount, points_earned, points_awarded, items_json,
       status, payment_method, payment_status, is_archived, qr_code_hash, qr_scanned
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 0, ?, 0)
   `;
   const [result] = await conn.query(query, [
     numericUserId,
     subtotalAmount.toFixed(2),
     discountAmount.toFixed(2),
     appliedVoucher ? appliedVoucher.voucher_id : null,
     appliedVoucher ? appliedVoucher.voucher_code : null,
     finalPayableAmount.toFixed(2),
     pointsToEarn,
     itemsJson,
     orderStatus,
     cleanPaymentMethod,
     cleanPaymentStatus,
     orderCode
   ]);


   if (appliedVoucher) {
     await conn.query(
       `UPDATE customer_vouchers
        SET status = 'used', order_id = ?, used_at = NOW()
        WHERE voucher_id = ?`,
       [result.insertId, appliedVoucher.voucher_id]
     );
   }


   await conn.commit();


   const [createdRows] = await promiseDb.query(
     `SELECT o.*, u.username
      FROM orders o
      LEFT JOIN users u ON o.user_id = u.user_id
      WHERE o.order_id = ? LIMIT 1`,
     [result.insertId]
   );


   const hydrated = hydrateOrderRow(createdRows[0]) || {
     order_id: result.insertId,
     user_id: numericUserId,
     subtotal_amount: subtotalAmount,
     discount_amount: discountAmount,
     voucher_id: appliedVoucher ? appliedVoucher.voucher_id : null,
     voucher_code: appliedVoucher ? appliedVoucher.voucher_code : null,
     total_amount: finalPayableAmount,
     points_earned: pointsToEarn,
     points_awarded: 0,
     status: orderStatus,
     payment_method: cleanPaymentMethod,
     payment_status: cleanPaymentStatus,
     is_archived: 0,
     qr_code_hash: orderCode,
     qr_scanned: 0,
     items: cleanItems
   };


   return res.status(201).json({
     message: 'Order placed successfully',
     orderId: result.insertId,
     orderCode,
     order: hydrated
   });
 } catch (err) {
   await conn.rollback();
   console.error('POST /api/orders error:', err);
   return res.status(500).json({ error: err.sqlMessage || 'Database error while creating order' });
 } finally {
   conn.release();
 }
});


// 5a-2. Xendit Online Payment (GCash / Maya) - Create Invoice
app.post('/api/payments/xendit/init', async (req, res) => {
 const { order_id, user_id, email, amount, description, qr_code_hash } = req.body;
 const numericOrderId = Number(order_id);
 const numericAmount = Number(amount);


 if (!Number.isInteger(numericOrderId) || numericOrderId <= 0) {
   return res.status(400).json({ error: 'Valid order_id is required for Xendit payment' });
 }
 if (Number.isNaN(numericAmount) || numericAmount <= 0) {
   return res.status(400).json({ error: 'Online payment amount must be greater than ₱0.00' });
 }


 try {
   const [orderRows] = await promiseDb.query(
     `SELECT o.*, u.email AS user_email
      FROM orders o
      LEFT JOIN users u ON o.user_id = u.user_id
      WHERE o.order_id = ? LIMIT 1`,
     [numericOrderId]
   );
   if (orderRows.length === 0) {
     return res.status(404).json({ error: 'Order not found' });
   }


   const order = orderRows[0];
   if (user_id && Number(order.user_id) !== Number(user_id)) {
     return res.status(403).json({ error: 'Order does not belong to this user' });
   }


   const orderCode = String(qr_code_hash || order.qr_code_hash || `MHK ${numericOrderId}`).trim();
   const customerEmail = String(email || order.user_email || 'customer@mrhungrykitchen.local').trim();
   const formattedAmount = numericAmount.toFixed(2);
   const externalId = `MHK-${numericOrderId}-${Date.now().toString().slice(-6)}`;
   const descText = String(description || `Mr. Hungry Kitchen Order ${orderCode}`).replace(/:/g, ' ');


   const requestOrigin = String(req.headers.origin || '').trim();
   const frontendReturnUrl = (
     process.env.FRONTEND_RETURN_URL ||
     (isAllowedFrontendOrigin(requestOrigin) && requestOrigin) ||
     `http://localhost:${FRONTEND_PORT}`
   ).replace(/\/+$/, '');


   await promiseDb.query(
   "UPDATE orders SET payment_method = 'Online', payment_status = 'Pending', xendit_invoice_id = ?, qr_scanned = 0, qr_scanned_at = NULL WHERE order_id = ?",
     [externalId, numericOrderId]
   );


   if (!hasRealXenditCredentials()) {
     const sandboxGatewayUrl =
       `${req.protocol}://${req.get('host')}/api/payments/xendit/mock-gateway` +
       `?external_id=${encodeURIComponent(externalId)}` +
       `&order_id=${encodeURIComponent(numericOrderId)}` +
       `&code=${encodeURIComponent(orderCode)}` +
       `&amount=${encodeURIComponent(formattedAmount)}` +
       `&return_url=${encodeURIComponent(frontendReturnUrl)}`;


     return res.json({
        mode: 'xendit-sandbox-simulator',
        external_id: externalId,
        refno: externalId,
        payment_url: sandboxGatewayUrl
     });
   }
 const secretKey = String(process.env.XENDIT_SECRET_KEY).trim();
 const successUrl = `${frontendReturnUrl}/?xendit_status=Paid&xendit_refno=${encodeURIComponent(externalId)}&xendit_code=${encodeURIComponent(orderCode)}`;
 const failureUrl = `${frontendReturnUrl}/?xendit_status=Failed&xendit_refno=${encodeURIComponent(externalId)}&xendit_code=${encodeURIComponent(orderCode)}`;
 const invoiceResponse = await fetch('https://api.xendit.co/v2/invoices', {
   method: 'POST',
   headers: {
      Authorization: `Basic ${Buffer.from(`${secretKey}:`).toString('base64')}`,
      'Content-Type': 'application/json'
   },
   body: JSON.stringify({
      external_id: externalId,
      amount: numericAmount,
      payer_email: customerEmail,
      description: descText,
      currency: 'PHP',
      invoice_duration: 86400,
      payment_methods: ['GCASH', 'PAYMAYA'],
      success_redirect_url: successUrl,
      failure_redirect_url: failureUrl
   })
 });
 const invoice = await invoiceResponse.json();
 if (!invoiceResponse.ok) {
   console.error('Xendit create invoice error:', invoice);
   return res.status(502).json({ error: invoice.message || 'Failed to create Xendit invoice' });
 }
 await promiseDb.query(
   'UPDATE orders SET xendit_invoice_id = ? WHERE order_id = ?',
   [invoice.id || externalId, numericOrderId]
 );
 return res.json({
   mode: 'xendit-test',
   external_id: externalId,
   refno: invoice.id || externalId,
   payment_url: invoice.invoice_url
 });
 } catch (err) {
   console.error('POST /api/payments/xendit/init error:', err);
   return res.status(500).json({ error: err.sqlMessage || 'Failed to initialize Xendit payment' });
 }
});


// 5a-3. Xendit Sandbox Simulator Page
app.get('/api/payments/xendit/mock-gateway', (req, res) => {
 const externalId = String(req.query.external_id || '');
 const orderId = String(req.query.order_id || '');
 const code = String(req.query.code || '');
 const amount = String(req.query.amount || '0.00');
 const returnUrl = String(
   req.query.return_url ||
   process.env.FRONTEND_RETURN_URL ||
   `http://localhost:${FRONTEND_PORT}`
 );
 const callbackBase = `${req.protocol}://${req.get('host')}/api/payments/xendit/return`;

 res.setHeader('Content-Type', 'text/html; charset=utf-8');
 return res.send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Xendit Test Checkout</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:linear-gradient(rgba(25,16,10,.58),rgba(25,16,10,.72)),url('/landing-fine-dining.jpg') center 54%/cover no-repeat fixed;color:#f8fafc;font-family:system-ui,sans-serif;padding:1rem}
.card{width:100%;max-width:420px;background:rgba(20,14,10,.88);backdrop-filter:blur(18px);border:1px solid rgba(216,179,106,.5);border-radius:16px;padding:1.5rem;box-shadow:0 24px 60px rgba(0,0,0,.65)}
.badge{display:inline-block;padding:4px 10px;border-radius:999px;background:rgba(216,179,106,.16);border:1px solid rgba(216,179,106,.35);color:#fde68a;font-size:12px;font-weight:700}
.card h1{font-family:Georgia,serif;letter-spacing:.04em}.meta{font-size:.85rem;color:#d6d3d1;line-height:1.5}.amt{font-size:1.75rem;font-weight:800;color:#fde68a;margin:1rem 0}.btns{display:flex;flex-direction:column;gap:.65rem}
a.btn{display:block;text-align:center;text-decoration:none;padding:.75rem;border-radius:10px;font-weight:700}.ok{background:#10b981;color:#052e16}.pend{background:#f59e0b;color:#1c1917}.fail{background:#ef4444;color:#fff}
</style></head><body><div class="card">
<span class="badge">Xendit Test Mode (GCash / Maya)</span><h1>Mr. Hungry Kitchen</h1>
<div class="meta">Order Code: <strong>${code}</strong> (#${orderId})<br/>External ID: <strong>${externalId}</strong></div>
<div class="amt">₱${Number(amount).toFixed(2)}</div><div class="btns">
<a class="btn ok" href="${callbackBase}?external_id=${encodeURIComponent(externalId)}&status=PAID&return_url=${encodeURIComponent(returnUrl)}">Complete Payment (Paid)</a>
<a class="btn pend" href="${callbackBase}?external_id=${encodeURIComponent(externalId)}&status=PENDING&return_url=${encodeURIComponent(returnUrl)}">Keep Pending</a>
<a class="btn fail" href="${callbackBase}?external_id=${encodeURIComponent(externalId)}&status=FAILED&return_url=${encodeURIComponent(returnUrl)}">Simulate Failed Payment</a>
</div></div></body></html>`);
});


async function processXenditStatusUpdate(params) {
 const externalId = String(params.external_id || params.xendit_external_id || '').trim();
 const invoiceId = String(params.id || params.invoice_id || params.xendit_refno || '').trim();
 const rawStatus = String(params.status || '').trim().toUpperCase();
 const mappedStatus = rawStatus === 'PAID' || rawStatus === 'SETTLED'
   ? 'Paid'
   : rawStatus === 'FAILED' || rawStatus === 'EXPIRED'
     ? 'Failed'
     : 'Pending';

 let orderId = null;
 const match = externalId.match(/^MHK-(\d+)-/);
 if (match) orderId = Number(match[1]);

 let rows = [];
 if (invoiceId) {
   const [byInvoice] = await promiseDb.query(
     'SELECT * FROM orders WHERE xendit_invoice_id = ? LIMIT 1',
     [invoiceId]
   );
   rows = byInvoice;
 }
 if (rows.length === 0 && externalId) {
   const [byExternal] = await promiseDb.query(
     'SELECT * FROM orders WHERE xendit_invoice_id = ? LIMIT 1',
     [externalId]
   );
   rows = byExternal;
 }
 if (rows.length === 0 && orderId) {
   const [byId] = await promiseDb.query(
     'SELECT * FROM orders WHERE order_id = ? LIMIT 1',
     [orderId]
   );
   rows = byId;
 }
 if (rows.length === 0) {
   return { mappedStatus, order: null, refno: invoiceId || externalId };
 }

 const order = rows[0];
 await promiseDb.query(
   "UPDATE orders SET payment_method = 'Online', payment_status = ?, xendit_invoice_id = ?, qr_scanned = 0, qr_scanned_at = NULL WHERE order_id = ?",
   [mappedStatus, invoiceId || externalId, order.order_id]
 );
 const [updatedRows] = await promiseDb.query(
   'SELECT * FROM orders WHERE order_id = ? LIMIT 1',
   [order.order_id]
 );
 return {
   mappedStatus,
   order: hydrateOrderRow(updatedRows[0]),
   refno: invoiceId || externalId
 };
}


app.get('/api/payments/xendit/return', async (req, res) => {
 const frontendReturnUrl = (
   String(
     req.query.return_url ||
     process.env.FRONTEND_RETURN_URL ||
     `http://localhost:${FRONTEND_PORT}`
   )
 ).trim();
 try {
   const { mappedStatus, order, refno } = await processXenditStatusUpdate(req.query);
   const redirectTarget = new URL(frontendReturnUrl);
   redirectTarget.searchParams.set('xendit_status', mappedStatus);
   if (refno) redirectTarget.searchParams.set('xendit_refno', refno);
   if (order && order.qr_code_hash) {
     redirectTarget.searchParams.set('xendit_code', order.qr_code_hash);
   }
   return res.redirect(302, redirectTarget.toString());
 } catch (err) {
   console.error('GET /api/payments/xendit/return error:', err);
   const redirectTarget = new URL(frontendReturnUrl);
   redirectTarget.searchParams.set('xendit_status', 'Failed');
   return res.redirect(302, redirectTarget.toString());
 }
});


app.post('/api/payments/xendit/webhook', async (req, res) => {
 const callbackToken = String(process.env.XENDIT_CALLBACK_TOKEN || '').trim();
 if (callbackToken) {
   const incomingToken = String(req.headers['x-callback-token'] || '').trim();
   if (incomingToken !== callbackToken) {
     return res.status(401).json({ error: 'Invalid Xendit callback token' });
   }
 }
 try {
   await processXenditStatusUpdate(req.body);
   return res.status(200).json({ received: true });
 } catch (err) {
   console.error('POST /api/payments/xendit/webhook error:', err);
   return res.status(500).json({ error: 'Failed to process Xendit webhook' });
 }
});


// 5b. Lookup Order by Code ("MHK 274") OR List Customer / Archived Orders
app.get('/api/orders', async (req, res) => {
 const { code, user_id, archived } = req.query;


 try {
   if (code) {
     const normalized = normalizeOrderCode(code);
     const compact = normalized.replace(/\s+/g, '');
     const numericPart = normalized.replace(/^[A-Z]+\s*/, '');


     let query = `
       SELECT o.*, u.username
       FROM orders o
       LEFT JOIN users u ON o.user_id = u.user_id
       WHERE UPPER(REPLACE(o.qr_code_hash, ' ', '')) = ?
     `;
     const params = [compact];


     if (/^\d+$/.test(numericPart) && compact === numericPart) {
       query += ' OR o.order_id = ?';
       params.push(Number(numericPart));
     }


     query += ' ORDER BY o.order_id DESC LIMIT 1';
     const [rows] = await promiseDb.query(query, params);
     if (rows.length === 0) {
       return res.status(404).json({ error: `No order found matching code "${code}"` });
     }
     const foundOrder = rows[0];
     return res.json({ order: hydrateOrderRow(foundOrder) });
   }


   if (user_id) {
     const numericUserId = Number(user_id);
     if (!Number.isInteger(numericUserId) || numericUserId <= 0) {
       return res.status(400).json({ error: 'Valid user_id is required' });
     }
     const [rows] = await promiseDb.query(
       `SELECT o.*, u.username
        FROM orders o
        LEFT JOIN users u ON o.user_id = u.user_id
        WHERE o.user_id = ?
        ORDER BY o.order_date DESC, o.order_id DESC`,
       [numericUserId]
     );
     return res.json(rows.map(hydrateOrderRow));
   }


   if (archived === '1' || archived === 'true') {
     const [rows] = await promiseDb.query(
       `SELECT o.*, u.username
        FROM orders o
        LEFT JOIN users u ON o.user_id = u.user_id
        WHERE o.is_archived = 1
        ORDER BY o.order_date DESC, o.order_id DESC`
     );
     return res.json(rows.map(hydrateOrderRow));
   }


   const [rows] = await promiseDb.query(
     `SELECT o.*, u.username
      FROM orders o
      LEFT JOIN users u ON o.user_id = u.user_id
      WHERE o.is_archived = 0
      ORDER BY o.order_date DESC, o.order_id DESC`
   );
   return res.json(rows.map(hydrateOrderRow));
 } catch (err) {
   console.error('GET /api/orders error:', err);
   return res.status(500).json({ error: err.sqlMessage || 'Database error while fetching orders' });
 }
});


// 5c. Archive / Restore Order (Awards Loyalty Points Once When Completed & Archived)
app.patch('/api/orders/:id/archive', async (req, res) => {
 const orderId = Number(req.params.id);
 const isArchived = req.body.is_archived ? 1 : 0;
 if (!Number.isInteger(orderId) || orderId <= 0) {
   return res.status(400).json({ error: 'Valid order ID is required' });
 }


 const conn = await promiseDb.getConnection();
 let transactionCommitted = false;
 try {
   await conn.beginTransaction();


   const [orderRows] = await conn.query(
     'SELECT * FROM orders WHERE order_id = ? FOR UPDATE',
     [orderId]
   );
   if (orderRows.length === 0) {
     await conn.rollback();
     return res.status(404).json({ error: 'Order not found' });
   }


   const order = orderRows[0];
   let awardedPointsNow = 0;


   if (isArchived === 1) {
     const earned = Number(order.points_earned || 0) > 0
       ? Number(order.points_earned)
       : calculateEarnedPoints(order.total_amount);


     const alreadyAwarded = Number(order.points_awarded) === 1;
     await conn.query(
       `UPDATE orders
        SET is_archived = 1,
            status = 'Completed',
            payment_status = CASE WHEN payment_status = 'Failed' THEN 'Failed' ELSE 'Paid' END,
            points_earned = ?,
             points_awarded = 1,
             qr_scanned = 1,
             qr_scanned_at = NOW()
        WHERE order_id = ?`,
       [earned, orderId]
     );


     if (!alreadyAwarded && earned > 0 && order.user_id) {
       await conn.query(
         'UPDATE users SET points_balance = points_balance + ? WHERE user_id = ?',
         [earned, order.user_id]
       );
       awardedPointsNow = earned;
     }
   } else {
     await conn.query(
       "UPDATE orders SET is_archived = 0, status = 'Pending', qr_scanned = 0, qr_scanned_at = NULL WHERE order_id = ?",
       [orderId]
     );
   }


   await conn.commit();
   transactionCommitted = true;

   await recordAdminAuditEvent(req, {
     action: isArchived ? 'Order Archived' : 'Order Restored',
     entity_type: 'order',
     entity_id: orderId,
     description: `${isArchived ? 'Archived' : 'Restored'} order #${orderId}.`
   });

   const [updatedRows] = await promiseDb.query(
     `SELECT o.*, u.username
      FROM orders o
      LEFT JOIN users u ON o.user_id = u.user_id
      WHERE o.order_id = ? LIMIT 1`,
     [orderId]
   );


   return res.json({
     message: isArchived ? 'Order completed & archived' : 'Order restored from archive',
     order_id: orderId,
     is_archived: isArchived,
     points_awarded_now: awardedPointsNow,
     order: hydrateOrderRow(updatedRows[0])
   });
 } catch (err) {
   if (!transactionCommitted) {
     await conn.rollback();
   }
   console.error('PATCH /api/orders/:id/archive error:', err);
   return res.status(500).json({ error: err.sqlMessage || err.message || 'Database error while updating order archive status' });
 } finally {
   conn.release();
 }
});


// 5d. Delete Order Permanently
app.delete('/api/orders/:id', async (req, res) => {
 const { id } = req.params;
 try {
   const [result] = await promiseDb.query('DELETE FROM orders WHERE order_id = ?', [id]);
   if (result.affectedRows === 0) {
     return res.status(404).json({ error: 'Order not found' });
   }
   await recordAdminAuditEvent(req, {
     action: 'Order Deleted',
     entity_type: 'order',
     entity_id: id,
     description: `Deleted order #${id}.`
   });
   return res.json({ message: 'Order deleted', order_id: Number(id) });
 } catch (err) {
   console.error('DELETE /api/orders/:id error:', err);
   return res.status(500).json({ error: err.sqlMessage || err.message || 'Database error while deleting order' });
 }
});


// 6. Create a Table Reservation (Requires Logged-In Customer Account)
app.post('/api/reservations', async (req, res) => {
 const { user_id, full_name, phone, reservation_date, reservation_time, guests, notes } = req.body;
 const numericUserId = Number(user_id);


 if (!Number.isInteger(numericUserId) || numericUserId <= 0) {
   return res.status(401).json({ error: 'You must be logged in to a customer account to make a reservation' });
 }


 if (!full_name || !reservation_date || !reservation_time || !guests) {
   return res.status(400).json({ error: 'Full name, phone, date, time, and guests are required' });
 }

 const reservationDateText = String(reservation_date).trim();
 const parsedReservationDate = new Date(`${reservationDateText}T00:00:00.000Z`);
 if (
   !/^\d{4}-\d{2}-\d{2}$/.test(reservationDateText) ||
   Number.isNaN(parsedReservationDate.getTime()) ||
   parsedReservationDate.toISOString().slice(0, 10) !== reservationDateText
 ) {
   return res.status(400).json({ error: 'Reservation date must be a valid date from today onward.' });
 }

 const manilaToday = new Intl.DateTimeFormat('en-CA', {
   timeZone: 'Asia/Manila',
   year: 'numeric',
   month: '2-digit',
   day: '2-digit'
 }).format(new Date());
 if (reservationDateText < manilaToday) {
   return res.status(400).json({ error: 'Reservation date cannot be in the past. Choose today or a future date.' });
 }

 const phoneDigits = String(phone || '').trim().replace(/-/g, '');
 if (!/^09\d{9}$/.test(phoneDigits)) {
   return res.status(400).json({
     error: 'There is something wrong with the phone number. Enter 11 digits in the format 09XX-XXX-XXXX.'
   });
 }
 const formattedPhone = `${phoneDigits.slice(0, 4)}-${phoneDigits.slice(4, 7)}-${phoneDigits.slice(7, 11)}`;

 const timeMatch = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(reservation_time));
 const reservationMinutes = timeMatch
   ? Number(timeMatch[1]) * 60 + Number(timeMatch[2])
   : -1;
 const reservationSeconds = timeMatch && timeMatch[3] ? Number(timeMatch[3]) : 0;
 if (!timeMatch || reservationSeconds !== 0 || reservationMinutes < 11 * 60 || reservationMinutes > 23 * 60) {
   return res.status(400).json({ error: 'Reservation time must be between 11:00 AM and 11:00 PM.' });
 }


 try {
   const [userRows] = await promiseDb.query(
     'SELECT user_id, role FROM users WHERE user_id = ? LIMIT 1',
     [numericUserId]
   );
   if (userRows.length === 0) {
     return res.status(401).json({ error: 'Customer account not found. Please log in again.' });
   }


   const query = `
     INSERT INTO reservations (user_id, full_name, phone, reservation_date, reservation_time, guests, notes, status, is_archived)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'Pending', 0)
   `;
   const [result] = await promiseDb.query(query, [
     numericUserId,
     String(full_name).trim(),
     formattedPhone,
     reservationDateText,
     reservation_time,
     Number(guests),
     notes ? String(notes).trim() : ''
   ]);
   return res.status(201).json({
     message: 'Reservation submitted',
     reservation_id: result.insertId,
     user_id: numericUserId
   });
 } catch (err) {
   console.error('POST /api/reservations error:', err);
   return res.status(500).json({ error: err.sqlMessage || 'Database error while saving reservation' });
 }
});


// 7. Get Reservations (Strict Privacy: Customer sees ONLY own; Staff/Admin see ALL)
app.get('/api/reservations', async (req, res) => {
 const { user_id, role, include_archived } = req.query;
 const normalizedRole = String(role || 'customer').toLowerCase();
 const isStaffOrAdmin = normalizedRole === 'cashier' || normalizedRole === 'owner' || normalizedRole === 'admin';


 try {
   let query = `
     SELECT r.*, DATE_FORMAT(r.reservation_date, '%Y-%m-%d') AS reservation_date_formatted, u.username
     FROM reservations r
     LEFT JOIN users u ON r.user_id = u.user_id
   `;
   const params = [];


   if (isStaffOrAdmin) {
     if (include_archived !== '1' && include_archived !== 'true') {
       query += ' WHERE r.is_archived = 0';
     }
     query += ' ORDER BY r.reservation_date ASC, r.reservation_time ASC';
   } else {
     const numericUserId = Number(user_id);
     if (!Number.isInteger(numericUserId) || numericUserId <= 0) {
       return res.status(401).json({ error: 'Valid logged-in customer user_id is required to view reservations' });
     }
     query += ' WHERE r.user_id = ? ORDER BY r.reservation_date DESC, r.reservation_time DESC';
     params.push(numericUserId);
   }


   const [results] = await promiseDb.query(query, params);
   return res.json(results.map(({ reservation_date_formatted, ...reservation }) => ({
     ...reservation,
     reservation_date: reservation_date_formatted
   })));
 } catch (err) {
   console.error('GET /api/reservations error:', err);
   return res.status(500).json({ error: err.sqlMessage || 'Database error while fetching reservations' });
 }
});


// 8. Accept or Reject a Reservation (Cashier / Admin)
app.patch('/api/reservations/:id/status', async (req, res) => {
 const { id } = req.params;
 const { status } = req.body;
 if (!['Pending', 'Accepted', 'Rejected'].includes(status)) {
   return res.status(400).json({ error: 'Invalid status value' });
 }
 try {
   const [reservations] = await promiseDb.query(
     'SELECT status FROM reservations WHERE reservation_id = ? LIMIT 1',
     [id]
   );
   if (reservations.length === 0) {
     return res.status(404).json({ error: 'Reservation not found' });
   }
   const [result] = await promiseDb.query(
     'UPDATE reservations SET status = ? WHERE reservation_id = ?',
     [status, id]
   );
   if (result.affectedRows === 0) {
     return res.status(404).json({ error: 'Reservation not found' });
   }
   if (String(reservations[0].status) !== status) {
     await recordAdminAuditEvent(req, {
       action: 'Reservation Status Changed',
       entity_type: 'reservation',
       entity_id: id,
       description: `Changed reservation #${id} from ${reservations[0].status} to ${status}.`
     });
   }
   return res.json({ message: `Reservation marked as ${status}`, reservation_id: Number(id), status });
 } catch (err) {
   console.error('PATCH /api/reservations/:id/status error:', err);
   return res.status(500).json({ error: err.sqlMessage || err.message || 'Database error while updating status' });
 }
});


// 9. Archive or Restore a Reservation (Cashier / Admin)
app.patch('/api/reservations/:id/archive', async (req, res) => {
 const { id } = req.params;
 const isArchived = req.body.is_archived ? 1 : 0;
 try {
   const [reservations] = await promiseDb.query(
     'SELECT is_archived FROM reservations WHERE reservation_id = ? LIMIT 1',
     [id]
   );
   if (reservations.length === 0) {
     return res.status(404).json({ error: 'Reservation not found' });
   }
   const [result] = await promiseDb.query(
     'UPDATE reservations SET is_archived = ? WHERE reservation_id = ?',
     [isArchived, id]
   );
   if (result.affectedRows === 0) {
     return res.status(404).json({ error: 'Reservation not found' });
   }
   if (Number(reservations[0].is_archived) !== isArchived) {
     await recordAdminAuditEvent(req, {
       action: isArchived ? 'Reservation Archived' : 'Reservation Restored',
       entity_type: 'reservation',
       entity_id: id,
       description: `${isArchived ? 'Archived' : 'Restored'} reservation #${id}.`
     });
   }
   return res.json({
     message: isArchived ? 'Reservation archived' : 'Reservation restored',
     reservation_id: Number(id),
     is_archived: isArchived
   });
 } catch (err) {
   console.error('PATCH /api/reservations/:id/archive error:', err);
   return res.status(500).json({ error: err.sqlMessage || err.message || 'Database error while archiving reservation' });
 }
});


// 10. Delete a Reservation Permanently (Cashier / Admin)
app.delete('/api/reservations/:id', async (req, res) => {
 const { id } = req.params;
 try {
   const [result] = await promiseDb.query('DELETE FROM reservations WHERE reservation_id = ?', [id]);
   if (result.affectedRows === 0) {
     return res.status(404).json({ error: 'Reservation not found' });
   }
   await recordAdminAuditEvent(req, {
     action: 'Reservation Deleted',
     entity_type: 'reservation',
     entity_id: id,
     description: `Deleted reservation #${id}.`
   });
   return res.json({ message: 'Reservation deleted', reservation_id: Number(id) });
 } catch (err) {
   console.error('DELETE /api/reservations/:id error:', err);
   return res.status(500).json({ error: err.sqlMessage || err.message || 'Database error while deleting reservation' });
 }
});


// Start Server
app.listen(PORT, '0.0.0.0', () => {
 console.log(`Server is running on http://localhost:${PORT}`);
});

