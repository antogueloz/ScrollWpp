import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sales-bot-test-'));
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = tmpDir;
process.env.SQLITE_PATH = path.join(tmpDir, 'test.db');
process.env.DATA_ENCRYPTION_KEY = 'test-encryption-key-32-bytes-ok!';
process.env.WEBHOOK_SECRET = 'test-webhook-secret-16-chars';
process.env.SUPER_ADMIN_EMAIL = 'test-root@internal.local';
process.env.SUPER_ADMIN_PASSWORD = 'TestOnly_Secret_99x!';
