const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const { readDb, writeDb, addAuditLog, addActivityLog } = require('../lib/db');
const { auth, teacherAccess, sameInstitution, getClientIp } = require('../lib/security');
const { createNotification } = require('../lib/notify');

const UPLOAD_ROOT =
  process.env.VERCEL === '1'
    ? path.join('/tmp', 'edutrack-uploads')
    : path.join(__dirname, '..', 'uploads');

const VALID_CATEGORIES = ['Resume', 'Transcript', 'Certificate', 'SOP', 'LOR', 'Identity', 'Test Score', 'Other'];
const VALID_DOC_STATUSES = ['Pending', 'Verified', 'Needs Revision'];

const ALLOWED_FILE_TYPES = {
  '.pdf': {
    mimes: ['application/pdf'],
    previewable: true,
    verifyMagic: (buf) => buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-'
  },
  '.png': {
    mimes: ['image/png'],
    previewable: true,
    verifyMagic: (buf) =>
      buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
  },
  '.jpg': {
    mimes: ['image/jpeg', 'image/jpg'],
    previewable: true,
    verifyMagic: (buf) => buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
  },
  '.jpeg': {
    mimes: ['image/jpeg', 'image/jpg'],
    previewable: true,
    verifyMagic: (buf) => buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
  },
  '.txt': {
    mimes: ['text/plain', 'application/octet-stream'],
    previewable: true,
    verifyMagic: (buf) => buf.length > 0 && !buf.includes(0x00)
  },
  '.docx': {
    mimes: [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/zip',
      'application/octet-stream'
    ],
    previewable: false,
    verifyMagic: (buf) =>
      buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04
  }
};

function sanitizeFileName(rawName) {
  const base = path.basename(String(rawName || 'document.pdf')).replace(/[^a-zA-Z0-9._ -]/g, '_');
  return base.slice(0, 120) || 'document';
}

function resolveSafeUploadPath(relPath) {
  const cleanRel = String(relPath || '').replace(/^[/\\]+/, '');
  const full = path.resolve(UPLOAD_ROOT, cleanRel);
  const rootResolved = path.resolve(UPLOAD_ROOT) + path.sep;
  if (!full.startsWith(rootResolved)) {
    throw new Error('Unsafe upload file path.');
  }
  return full;
}

function publicDocument(doc, owner) {
  return {
    id: doc.id,
    userId: doc.userId,
    studentName: owner?.name || doc.studentName || 'Student',
    studentEmail: owner?.email || '',
    institution: owner?.institution || doc.institution || '',
    title: doc.title,
    category: doc.category,
    applicationId: doc.applicationId || '',
    applicationLabel: doc.applicationLabel || '',
    notes: doc.notes || '',
    originalName: doc.originalName,
    mimeType: doc.mimeType,
    ext: doc.ext,
    sizeBytes: doc.sizeBytes,
    previewSupported: Boolean(ALLOWED_FILE_TYPES[doc.ext]?.previewable),
    status: doc.status || 'Pending',
    reviewerNotes: doc.reviewerNotes || '',
    reviewedByName: doc.reviewedByName || '',
    reviewedAt: doc.reviewedAt || null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt
  };
}

function canAccessDocument(reqUser, doc, owner) {
  if (reqUser.role === 'superadmin') return true;
  if (doc.userId === reqUser.id) return true;
  if (['teacher', 'admin'].includes(reqUser.role)) {
    return Boolean(owner && sameInstitution(owner.institution, reqUser.institution));
  }
  return false;
}

function decodeUploadedPayload(contentBase64, fallbackMime = '') {
  let str = String(contentBase64 || '').trim();
  let dataUrlMime = '';
  const dataPrefix = /^data:([^;]+);base64,(.+)$/i.exec(str);
  if (dataPrefix) {
    dataUrlMime = String(dataPrefix[1] || '').toLowerCase();
    str = dataPrefix[2];
  }
  if (!str) return { buffer: Buffer.alloc(0), detectedMime: fallbackMime };
  const cleanB64 = str.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]+$/.test(cleanB64)) {
    throw new Error('Invalid encoded file payload.');
  }
  const buffer = Buffer.from(cleanB64, 'base64');
  return { buffer, detectedMime: dataUrlMime || fallbackMime };
}

function createDocumentsRouter() {
  const router = express.Router();

  router.get('/api/documents', auth, (req, res) => {
    const db = readDb();
    const usersById = new Map(db.users.map((u) => [u.id, u]));
    const docs = Array.isArray(db.documents) ? db.documents : [];

    let filtered;
    if (req.user.role === 'superadmin') {
      filtered = docs;
    } else if (['teacher', 'admin'].includes(req.user.role)) {
      filtered = docs.filter((d) => {
        const owner = usersById.get(d.userId);
        return owner && sameInstitution(owner.institution, req.user.institution);
      });
    } else {
      filtered = docs.filter((d) => d.userId === req.user.id);
    }

    const categoryFilter = String(req.query.category || 'all').trim();
    const statusFilter = String(req.query.status || 'all').trim();
    const studentId = String(req.query.studentId || '').trim();
    const q = String(req.query.q || '').trim().toLowerCase();

    if (categoryFilter && categoryFilter !== 'all') {
      filtered = filtered.filter((d) => d.category === categoryFilter);
    }
    if (statusFilter && statusFilter !== 'all') {
      filtered = filtered.filter((d) => (d.status || 'Pending') === statusFilter);
    }
    if (studentId) {
      filtered = filtered.filter((d) => d.userId === studentId);
    }
    if (q) {
      filtered = filtered.filter((d) => {
        const owner = usersById.get(d.userId);
        return [d.title, d.originalName, d.category, d.applicationLabel, d.notes, owner?.name, owner?.email]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q));
      });
    }

    res.json({
      maxUploadMb: Math.min(10, Math.max(1, Number(db.platformSettings?.maxUploadMb || 5))),
      categories: VALID_CATEGORIES,
      documents: filtered.map((d) => publicDocument(d, usersById.get(d.userId)))
    });
  });

  router.post('/api/documents', auth, (req, res) => {
    if (req.user.role === 'superadmin') {
      return res.status(403).json({ error: 'Super Admin accounts supervise the platform and do not upload student files.' });
    }

    const db = readDb();
    const maxMb = Math.min(10, Math.max(1, Number(db.platformSettings?.maxUploadMb || 5)));
    const maxBytes = maxMb * 1024 * 1024;

    const title = String(req.body.title || '').trim().slice(0, 140);
    const category = String(req.body.category || 'Other').trim();
    const rawFileName = String(req.body.fileName || '').trim();
    const rawMime = String(req.body.mimeType || '').trim().toLowerCase();
    const notes = String(req.body.notes || '').trim().slice(0, 400);
    const applicationId = String(req.body.applicationId || '').trim().slice(0, 80);

    if (title.length < 2) {
      return res.status(400).json({ error: 'Document title is required (at least 2 characters).' });
    }
    if (!VALID_CATEGORIES.includes(category)) {
      return res.status(400).json({ error: `Invalid category. Allowed: ${VALID_CATEGORIES.join(', ')}` });
    }
    if (!rawFileName) {
      return res.status(400).json({ error: 'Please select a file to upload.' });
    }

    const originalName = sanitizeFileName(rawFileName);
    const ext = path.extname(originalName).toLowerCase();
    const spec = ALLOWED_FILE_TYPES[ext];
    if (!spec) {
      return res.status(400).json({ error: 'Unsupported file type. Allowed formats: PDF, PNG, JPG, TXT, DOCX.' });
    }

    let decoded;
    try {
      decoded = decodeUploadedPayload(req.body.contentBase64, rawMime);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }

    const { buffer, detectedMime } = decoded;
    if (!buffer.length) {
      return res.status(400).json({ error: 'Uploaded file is empty.' });
    }
    if (buffer.length > maxBytes) {
      return res.status(413).json({ error: `File exceeds the ${maxMb} MB maximum upload limit.` });
    }
    if (detectedMime && !spec.mimes.includes(detectedMime)) {
      return res.status(400).json({ error: `MIME type (${detectedMime}) does not match file extension (${ext}).` });
    }
    if (!spec.verifyMagic(buffer)) {
      return res.status(400).json({ error: `File contents do not match valid ${ext.toUpperCase()} binary signature.` });
    }

    let linkedApp = null;
    if (applicationId) {
      linkedApp = db.applications.find((a) => a.id === applicationId && a.userId === req.user.id);
      if (!linkedApp) {
        return res.status(400).json({ error: 'Selected application was not found in your account.' });
      }
    }

    const docId = crypto.randomUUID();
    const safeUserDir = String(req.user.id).replace(/[^a-zA-Z0-9_-]/g, '');
    const relPath = path.join(safeUserDir, `${docId}${ext}`);
    const fullPath = resolveSafeUploadPath(relPath);

    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, buffer);

    const fileHash = crypto.createHash('sha256').update(buffer).digest('hex');
    const canonicalMime = spec.mimes[0];
    const now = new Date().toISOString();

    const docRecord = {
      id: docId,
      userId: req.user.id,
      studentName: req.user.name,
      institution: req.user.institution || '',
      title,
      category,
      applicationId: linkedApp ? linkedApp.id : '',
      applicationLabel: linkedApp ? `${linkedApp.university} — ${linkedApp.course}` : '',
      notes,
      originalName,
      storedRelPath: relPath,
      mimeType: canonicalMime,
      ext,
      sizeBytes: buffer.length,
      sha256: fileHash,
      status: 'Pending',
      reviewerNotes: '',
      reviewedById: '',
      reviewedByName: '',
      reviewedAt: null,
      createdAt: now,
      updatedAt: now
    };

    if (!Array.isArray(db.documents)) db.documents = [];
    db.documents.unshift(docRecord);

    addActivityLog(db, {
      userId: req.user.id,
      type: 'document',
      title: `Uploaded ${category}: ${title}`,
      detail: `${originalName} (${Math.max(1, Math.round(buffer.length / 1024))} KB)`
    });
    addAuditLog(db, {
      actorId: req.user.id,
      actorName: req.user.name,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'document_uploaded',
      targetType: 'document',
      targetId: docId,
      institution: req.user.institution || '',
      details: `Uploaded ${category} "${title}" (${originalName})`,
      ip: getClientIp(req),
      severity: 'info'
    });
    writeDb(db);

    res.status(201).json(publicDocument(docRecord, req.user));
  });

  router.get('/api/documents/:id/file', auth, (req, res) => {
    const db = readDb();
    const doc = (db.documents || []).find((d) => d.id === req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found.' });

    const owner = db.users.find((u) => u.id === doc.userId);
    if (!canAccessDocument(req.user, doc, owner)) {
      return res.status(403).json({ error: 'You do not have permission to access this private student document.' });
    }

    let fullPath;
    try {
      fullPath = resolveSafeUploadPath(doc.storedRelPath);
    } catch {
      return res.status(400).json({ error: 'Invalid stored document reference.' });
    }
    if (!fs.existsSync(fullPath)) {
      return res.status(404).json({ error: 'Document file missing from storage.' });
    }

    const wantInline = String(req.query.inline || '') === '1' && Boolean(ALLOWED_FILE_TYPES[doc.ext]?.previewable);
    const disposition = wantInline ? 'inline' : 'attachment';
    const safeName = sanitizeFileName(doc.originalName);

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline';");
    res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `${disposition}; filename="${safeName}"`);
    return res.sendFile(fullPath);
  });

  router.patch('/api/documents/:id', auth, (req, res) => {
    const db = readDb();
    const doc = (db.documents || []).find((d) => d.id === req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found.' });
    if (doc.userId !== req.user.id) {
      return res.status(403).json({ error: 'Only the document owner can edit its metadata.' });
    }

    if (req.body.title !== undefined) {
      const title = String(req.body.title).trim().slice(0, 140);
      if (title.length < 2) return res.status(400).json({ error: 'Document title is required.' });
      doc.title = title;
    }
    if (req.body.category !== undefined) {
      const category = String(req.body.category).trim();
      if (!VALID_CATEGORIES.includes(category)) {
        return res.status(400).json({ error: `Invalid category. Allowed: ${VALID_CATEGORIES.join(', ')}` });
      }
      doc.category = category;
    }
    if (req.body.notes !== undefined) {
      doc.notes = String(req.body.notes).trim().slice(0, 400);
    }
    if (req.body.applicationId !== undefined) {
      const appId = String(req.body.applicationId || '').trim().slice(0, 80);
      if (!appId) {
        doc.applicationId = '';
        doc.applicationLabel = '';
      } else {
        const linkedApp = db.applications.find((a) => a.id === appId && a.userId === req.user.id);
        if (!linkedApp) return res.status(400).json({ error: 'Linked application not found.' });
        doc.applicationId = linkedApp.id;
        doc.applicationLabel = `${linkedApp.university} — ${linkedApp.course}`;
      }
    }

    doc.updatedAt = new Date().toISOString();
    writeDb(db);
    res.json(publicDocument(doc, req.user));
  });

  router.patch('/api/documents/:id/verify', auth, teacherAccess, (req, res) => {
    const db = readDb();
    const doc = (db.documents || []).find((d) => d.id === req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found.' });

    const owner = db.users.find((u) => u.id === doc.userId);
    if (['teacher', 'admin'].includes(req.user.role) && (!owner || !sameInstitution(owner.institution, req.user.institution))) {
      return res.status(403).json({ error: 'You can only verify documents for students in your own college.' });
    }

    const nextStatus = String(req.body.status || '').trim();
    if (!VALID_DOC_STATUSES.includes(nextStatus)) {
      return res.status(400).json({ error: `Invalid verification status. Allowed: ${VALID_DOC_STATUSES.join(', ')}` });
    }

    const reviewerNotes = String(req.body.reviewerNotes || '').trim().slice(0, 500);
    doc.status = nextStatus;
    doc.reviewerNotes = reviewerNotes;
    doc.reviewedById = req.user.id;
    doc.reviewedByName = req.user.name;
    doc.reviewedAt = new Date().toISOString();
    doc.updatedAt = new Date().toISOString();

    if (owner) {
      addActivityLog(db, {
        userId: owner.id,
        type: 'document',
        title: `Document "${doc.title}" marked ${nextStatus}`,
        detail: reviewerNotes || `Reviewed by ${req.user.name}`
      });
      if (req.user.id !== owner.id) {
        createNotification(db, {
          user: owner,
          type: 'document',
          title: `Document ${nextStatus}: ${doc.title}`,
          message: `${req.user.name} marked your ${doc.category} as ${nextStatus}.${reviewerNotes ? ` Feedback: ${reviewerNotes}` : ''}`,
          linkPage: 'documents',
          emailPrefKey: 'emailAppUpdates'
        });
      }
    }

    addAuditLog(db, {
      actorId: req.user.id,
      actorName: req.user.name,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: `document_${nextStatus.toLowerCase().replace(/\s+/g, '_')}`,
      targetType: 'document',
      targetId: doc.id,
      institution: owner?.institution || req.user.institution || '',
      details: `Marked "${doc.title}" as ${nextStatus}${reviewerNotes ? `: ${reviewerNotes}` : ''}`,
      ip: getClientIp(req),
      severity: nextStatus === 'Needs Revision' ? 'warn' : 'info'
    });

    writeDb(db);
    res.json(publicDocument(doc, owner));
  });

  router.delete('/api/documents/:id', auth, (req, res) => {
    const db = readDb();
    const docs = Array.isArray(db.documents) ? db.documents : [];
    const idx = docs.findIndex((d) => d.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Document not found.' });

    const doc = docs[idx];
    const owner = db.users.find((u) => u.id === doc.userId);
    const isOwner = doc.userId === req.user.id;
    const isCollegeAdmin = req.user.role === 'admin' && owner && sameInstitution(owner.institution, req.user.institution);
    const isSuper = req.user.role === 'superadmin';

    if (!isOwner && !isCollegeAdmin && !isSuper) {
      return res.status(403).json({ error: 'Not authorized to delete this document.' });
    }

    try {
      const fullPath = resolveSafeUploadPath(doc.storedRelPath);
      if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
    } catch {
      // ignore missing file on cleanup
    }

    db.documents.splice(idx, 1);
    addAuditLog(db, {
      actorId: req.user.id,
      actorName: req.user.name,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'document_deleted',
      targetType: 'document',
      targetId: doc.id,
      institution: owner?.institution || req.user.institution || '',
      details: `Deleted document "${doc.title}" (${doc.originalName})`,
      ip: getClientIp(req),
      severity: !isOwner ? 'warn' : 'info'
    });
    writeDb(db);
    res.json({ ok: true });
  });

  return router;
}

module.exports = {
  createDocumentsRouter,
  UPLOAD_ROOT,
  VALID_CATEGORIES,
  VALID_DOC_STATUSES
};
