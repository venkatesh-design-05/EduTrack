#!/usr/bin/env node
/**
 * Helper script to promote/change an existing user's role or create a verified user.
 * Usage:
 *   node scripts/manage-role.js user@gmail.com superadmin
 *   node scripts/manage-role.js user@gmail.com admin
 *   node scripts/manage-role.js user@gmail.com teacher
 *   node scripts/manage-role.js --create superadmin@gmail.com superadmin "Super Admin" "StrongPass1"
 */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { VALID_ROLES, readDb, writeDb } = require('../lib/db');

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.log('Usage:');
    console.log('  node scripts/manage-role.js <email> <student|teacher|admin|superadmin>');
    console.log('  node scripts/manage-role.js --create <email> <student|teacher|admin|superadmin> "<Full Name>" "<Password>"');
    process.exit(1);
  }

  if (args[0] === '--create') {
    const [, rawEmail, rawRole, name, password] = args;
    const email = String(rawEmail || '').trim().toLowerCase();
    const role = rawRole === 'staff' ? 'teacher' : String(rawRole || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || !VALID_ROLES.includes(role) || !name || !password || password.length < 8) {
      console.error('Invalid arguments. Enter a valid email, password >= 8 chars, and role (student, teacher, admin, or superadmin).');
      process.exit(1);
    }
    const db = readDb();
    if (db.users.some((u) => u.email === email)) {
      console.error(`User ${email} already exists. Run without --create to change their role.`);
      process.exit(1);
    }
    db.users.push({
      id: crypto.randomUUID(),
      name: String(name).trim(),
      email,
      passwordHash: await bcrypt.hash(password, 12),
      role,
      approvalStatus: 'approved',
      institution: role === 'admin' ? 'Partner College' : '',
      verified: true,
      emailVerified: true,
      active: true,
      provider: 'email',
      createdAt: new Date().toISOString(),
      lastLoginAt: null
    });
    writeDb(db);
    console.log(`Created verified ${role} account for ${email}.`);
    return;
  }

  const email = String(args[0] || '').trim().toLowerCase();
  const role = args[1] === 'staff' ? 'teacher' : String(args[1] || '').trim().toLowerCase();
  if (!email || !VALID_ROLES.includes(role)) {
    console.error(`Role must be one of: ${VALID_ROLES.join(', ')}`);
    process.exit(1);
  }

  const db = readDb();
  const user = db.users.find((u) => u.email === email);
  if (!user) {
    console.error(`No user found with email: ${email}`);
    console.error('Register first in the web app, or use --create.');
    process.exit(1);
  }

  user.role = role;
  user.approvalStatus = 'approved';
  user.verified = true;
  user.active = true;
  writeDb(db);
  console.log(`Updated ${user.name} (${user.email}) to role: ${role}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
