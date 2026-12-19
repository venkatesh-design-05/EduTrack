const crypto = require('crypto');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { readDb, writeDb, addAuditLog, addActivityLog } = require('../lib/db');
const { auth, teacherAccess, sameInstitution, getClientIp } = require('../lib/security');
const { createNotification } = require('../lib/notify');

const VALID_TOPICS = ['Academic', 'Career Guidance', 'Project Collaboration', 'Admissions', 'Scholarships', 'General'];

const communityWriteLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Posting too fast. Please wait a few minutes before creating more posts or replies.' }
});

function sanitizeCommunityPost(post, viewerId) {
  const comments = Array.isArray(post.comments) ? post.comments.filter((c) => !c.hidden) : [];
  const helpfulUsers = Array.isArray(post.helpfulUsers) ? post.helpfulUsers : [];
  return {
    id: post.id,
    topic: post.topic,
    title: post.title,
    body: post.body,
    tags: Array.isArray(post.tags) ? post.tags : [],
    visibility: post.visibility === 'college' ? 'college' : 'global',
    institution: post.institution || '',
    authorId: post.authorId,
    authorName: post.authorName,
    authorRole: post.authorRole,
    helpfulCount: helpfulUsers.length,
    markedHelpful: viewerId ? helpfulUsers.includes(viewerId) : false,
    commentCount: comments.length,
    comments: comments.map((c) => ({
      id: c.id,
      authorId: c.authorId,
      authorName: c.authorName,
      authorRole: c.authorRole,
      text: c.text,
      createdAt: c.createdAt
    })),
    createdAt: post.createdAt,
    updatedAt: post.updatedAt
  };
}

function createCommunityRouter() {
  const router = express.Router();

  router.get('/api/community', auth, (req, res) => {
    const db = readDb();
    const posts = Array.isArray(db.communityPosts) ? db.communityPosts : [];
    const topic = String(req.query.topic || 'all').trim();
    const scope = String(req.query.scope || 'all').trim();
    const q = String(req.query.q || '').trim().toLowerCase();

    let visible = posts.filter((p) => {
      if (p.hidden) return false;
      if (p.visibility === 'college') {
        if (req.user.role === 'superadmin') return true;
        return Boolean(p.institution && sameInstitution(p.institution, req.user.institution));
      }
      return true;
    });

    if (scope === 'college' && req.user.institution) {
      visible = visible.filter((p) => p.institution && sameInstitution(p.institution, req.user.institution));
    }
    if (topic && topic !== 'all') {
      visible = visible.filter((p) => p.topic === topic);
    }
    if (q) {
      visible = visible.filter((p) =>
        [p.title, p.body, p.topic, p.authorName, p.institution, ...(p.tags || [])]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q))
      );
    }

    res.json({
      topics: VALID_TOPICS,
      posts: visible.slice(0, 60).map((p) => sanitizeCommunityPost(p, req.user.id))
    });
  });

  router.post('/api/community', auth, communityWriteLimiter, (req, res) => {
    const title = String(req.body.title || '').trim().slice(0, 140);
    const body = String(req.body.body || '').trim().slice(0, 2500);
    const topic = VALID_TOPICS.includes(String(req.body.topic || '').trim())
      ? String(req.body.topic).trim()
      : 'General';
    const visibility = req.body.visibility === 'college' && req.user.institution ? 'college' : 'global';
    const rawTags = Array.isArray(req.body.tags)
      ? req.body.tags
      : String(req.body.tags || '').split(',');
    const tags = rawTags
      .map((t) => String(t || '').trim().slice(0, 32))
      .filter((t) => t.length >= 2)
      .slice(0, 6);

    if (title.length < 4 || body.length < 10) {
      return res.status(400).json({ error: 'Post title (4+ chars) and discussion body (10+ chars) are required.' });
    }

    const db = readDb();
    if (!Array.isArray(db.communityPosts)) db.communityPosts = [];

    const now = new Date().toISOString();
    const post = {
      id: crypto.randomUUID(),
      topic,
      title,
      body,
      tags,
      visibility,
      institution: req.user.institution || '',
      authorId: req.user.id,
      authorName: req.user.name,
      authorRole: req.user.role,
      helpfulUsers: [],
      comments: [],
      hidden: false,
      createdAt: now,
      updatedAt: now
    };

    db.communityPosts.unshift(post);
    if (req.user.role === 'student') {
      addActivityLog(db, {
        userId: req.user.id,
        type: 'community',
        title: `Posted in Community: ${title}`,
        detail: `${topic} (${visibility})`
      });
    }
    writeDb(db);

    res.status(201).json(sanitizeCommunityPost(post, req.user.id));
  });

  router.post('/api/community/:id/comments', auth, communityWriteLimiter, (req, res) => {
    const db = readDb();
    const post = (db.communityPosts || []).find((p) => p.id === req.params.id && !p.hidden);
    if (!post) return res.status(404).json({ error: 'Discussion post not found.' });

    if (post.visibility === 'college' && req.user.role !== 'superadmin' && !sameInstitution(post.institution, req.user.institution)) {
      return res.status(403).json({ error: 'This discussion is scoped to a specific college.' });
    }

    const text = String(req.body.text || '').trim().slice(0, 1200);
    if (text.length < 2) return res.status(400).json({ error: 'Reply cannot be empty.' });

    if (!Array.isArray(post.comments)) post.comments = [];
    const comment = {
      id: crypto.randomUUID(),
      authorId: req.user.id,
      authorName: req.user.name,
      authorRole: req.user.role,
      text,
      hidden: false,
      createdAt: new Date().toISOString()
    };
    post.comments.push(comment);
    post.updatedAt = new Date().toISOString();

    if (post.authorId !== req.user.id) {
      const postAuthor = db.users.find((u) => u.id === post.authorId);
      if (postAuthor) {
        createNotification(db, {
          user: postAuthor,
          type: 'platform',
          title: `New reply on "${post.title.slice(0, 50)}"`,
          message: `${req.user.name}: ${text.slice(0, 140)}`,
          linkPage: 'community'
        });
      }
    }

    writeDb(db);
    res.status(201).json(sanitizeCommunityPost(post, req.user.id));
  });

  router.post('/api/community/:id/helpful', auth, (req, res) => {
    const db = readDb();
    const post = (db.communityPosts || []).find((p) => p.id === req.params.id && !p.hidden);
    if (!post) return res.status(404).json({ error: 'Discussion post not found.' });
    if (!Array.isArray(post.helpfulUsers)) post.helpfulUsers = [];

    const idx = post.helpfulUsers.indexOf(req.user.id);
    if (idx === -1) post.helpfulUsers.push(req.user.id);
    else post.helpfulUsers.splice(idx, 1);

    writeDb(db);
    res.json({
      helpfulCount: post.helpfulUsers.length,
      markedHelpful: post.helpfulUsers.includes(req.user.id)
    });
  });

  router.post('/api/community/:id/report', auth, communityWriteLimiter, (req, res) => {
    const db = readDb();
    const post = (db.communityPosts || []).find((p) => p.id === req.params.id && !p.hidden);
    if (!post) return res.status(404).json({ error: 'Discussion post not found.' });

    const reason = String(req.body.reason || '').trim().slice(0, 400);
    if (reason.length < 4) {
      return res.status(400).json({ error: 'Please explain why you are reporting this post (4+ chars).' });
    }

    if (!Array.isArray(db.communityReports)) db.communityReports = [];
    const existingPending = db.communityReports.find(
      (r) => r.postId === post.id && r.reporterId === req.user.id && r.status === 'pending'
    );
    if (existingPending) {
      return res.status(400).json({ error: 'You already submitted a pending report for this post.' });
    }

    const report = {
      id: crypto.randomUUID(),
      postId: post.id,
      postTitle: post.title,
      postAuthorName: post.authorName,
      postInstitution: post.institution || '',
      reporterId: req.user.id,
      reporterName: req.user.name,
      reason,
      status: 'pending',
      resolutionNote: '',
      resolvedBy: '',
      createdAt: new Date().toISOString()
    };

    db.communityReports.unshift(report);
    addAuditLog(db, {
      actorId: req.user.id,
      actorName: req.user.name,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'community_post_reported',
      targetType: 'community_post',
      targetId: post.id,
      institution: post.institution || '',
      details: `Reported "${post.title}": ${reason}`,
      ip: getClientIp(req),
      severity: 'warn'
    });
    writeDb(db);

    res.status(201).json({ message: 'Report submitted for faculty & admin review.', report });
  });

  router.get('/api/community/reports', auth, teacherAccess, (req, res) => {
    const db = readDb();
    const allReports = Array.isArray(db.communityReports) ? db.communityReports : [];
    const scoped = allReports.filter((r) => {
      if (req.user.role === 'superadmin') return true;
      if (!r.postInstitution) return false;
      return sameInstitution(r.postInstitution, req.user.institution);
    });
    res.json(scoped);
  });

  router.patch('/api/community/reports/:id/resolve', auth, teacherAccess, (req, res) => {
    const db = readDb();
    const report = (db.communityReports || []).find((r) => r.id === req.params.id);
    if (!report) return res.status(404).json({ error: 'Report not found.' });

    if (req.user.role !== 'superadmin' && (!report.postInstitution || !sameInstitution(report.postInstitution, req.user.institution))) {
      return res.status(403).json({ error: 'You can only moderate posts from your own college.' });
    }

    const decision = String(req.body.decision || '').trim();
    if (!['hide', 'dismiss'].includes(decision)) {
      return res.status(400).json({ error: 'Decision must be "hide" or "dismiss".' });
    }

    report.status = decision === 'hide' ? 'removed' : 'dismissed';
    report.resolutionNote = String(req.body.note || '').trim().slice(0, 300);
    report.resolvedBy = req.user.name;
    report.resolvedAt = new Date().toISOString();

    if (decision === 'hide') {
      const post = (db.communityPosts || []).find((p) => p.id === report.postId);
      if (post) {
        post.hidden = true;
        post.moderatedBy = req.user.name;
        post.updatedAt = new Date().toISOString();
      }
    }

    addAuditLog(db, {
      actorId: req.user.id,
      actorName: req.user.name,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: `community_report_${decision}`,
      targetType: 'community_post',
      targetId: report.postId,
      institution: report.postInstitution || req.user.institution || '',
      details: `${decision === 'hide' ? 'Removed post' : 'Dismissed report'} "${report.postTitle}"`,
      ip: getClientIp(req),
      severity: decision === 'hide' ? 'warn' : 'info'
    });

    writeDb(db);
    res.json(report);
  });

  router.delete('/api/community/:id', auth, (req, res) => {
    const db = readDb();
    const post = (db.communityPosts || []).find((p) => p.id === req.params.id && !p.hidden);
    if (!post) return res.status(404).json({ error: 'Post not found.' });

    const isAuthor = post.authorId === req.user.id;
    const isCollegeModerator =
      ['teacher', 'admin'].includes(req.user.role) &&
      post.institution &&
      sameInstitution(post.institution, req.user.institution);
    const isSuper = req.user.role === 'superadmin';

    if (!isAuthor && !isCollegeModerator && !isSuper) {
      return res.status(403).json({ error: 'Not authorized to remove this discussion post.' });
    }

    post.hidden = true;
    post.moderatedBy = req.user.name;
    post.updatedAt = new Date().toISOString();

    addAuditLog(db, {
      actorId: req.user.id,
      actorName: req.user.name,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'community_post_deleted',
      targetType: 'community_post',
      targetId: post.id,
      institution: post.institution || '',
      details: `Removed post "${post.title}"`,
      ip: getClientIp(req),
      severity: isAuthor ? 'info' : 'warn'
    });
    writeDb(db);
    res.json({ ok: true });
  });

  return router;
}

module.exports = {
  createCommunityRouter,
  VALID_TOPICS
};
