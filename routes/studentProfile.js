const express = require('express');
const { readDb, writeDb, addActivityLog } = require('../lib/db');
const { auth, safeWebsiteUrl, publicUser } = require('../lib/security');

function escHtml(v) {
  return String(v || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function createStudentProfileRouter() {
  const router = express.Router();

  router.post('/api/profile/recently-viewed', auth, (req, res) => {
    if (req.user.role === 'superadmin') {
      return res.json({ recentlyViewed: [] });
    }
    const name = String(req.body.name || '').trim().slice(0, 140);
    if (!name) return res.status(400).json({ error: 'University name is required.' });

    const db = readDb();
    const user = db.users.find((u) => u.id === req.user.id);
    if (!user) return res.status(404).json({ error: 'User not found.' });

    const country = String(req.body.country || '').trim().slice(0, 80) || 'International';
    const entry = {
      id: String(req.body.id || '').trim().slice(0, 80),
      name,
      country,
      city: String(req.body.city || '').trim().slice(0, 80),
      type: String(req.body.type || '').trim().slice(0, 60),
      website: safeWebsiteUrl(req.body.website),
      highlights: String(req.body.highlights || '').trim().slice(0, 300),
      courses: Array.isArray(req.body.courses) ? req.body.courses.slice(0, 8).map((c) => String(c).slice(0, 80)) : [],
      viewedAt: new Date().toISOString()
    };

    const existing = Array.isArray(user.recentlyViewed) ? user.recentlyViewed : [];
    const filtered = existing.filter(
      (x) => !(String(x.name || '').toLowerCase() === name.toLowerCase() && String(x.country || '').toLowerCase() === country.toLowerCase())
    );
    user.recentlyViewed = [entry, ...filtered].slice(0, 10);

    addActivityLog(db, {
      userId: user.id,
      type: 'explore',
      title: `Viewed ${name}`,
      detail: [entry.city, entry.country].filter(Boolean).join(', ')
    });

    writeDb(db);
    res.json({ recentlyViewed: user.recentlyViewed });
  });

  router.get('/api/student/activity', auth, (req, res) => {
    const db = readDb();
    const limit = Math.min(50, Math.max(5, Number(req.query.limit || 20)));
    const items = (db.activityLogs || []).filter((a) => a.userId === req.user.id).slice(0, limit);
    res.json({ activity: items });
  });

  router.get('/api/student/overview', auth, (req, res) => {
    const db = readDb();
    const user = db.users.find((u) => u.id === req.user.id);
    if (!user) return res.status(404).json({ error: 'User not found.' });

    const apps = db.applications.filter((a) => a.userId === req.user.id);
    const favs = db.favourites.filter((f) => f.userId === req.user.id);
    const docs = (db.documents || []).filter((d) => d.userId === req.user.id);
    const unreadNotifications = (db.notifications || []).filter((n) => n.userId === req.user.id && !n.read).length;

    const todayStr = new Date().toISOString().slice(0, 10);
    const upcomingDeadlines = apps
      .filter((a) => a.deadline)
      .map((a) => {
        const diffMs = new Date(`${a.deadline}T23:59:59`).getTime() - Date.now();
        const daysLeft = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
        return {
          id: a.id,
          university: a.university,
          course: a.course,
          status: a.status,
          deadline: a.deadline,
          daysLeft,
          overdue: a.deadline < todayStr
        };
      })
      .sort((a, b) => a.deadline.localeCompare(b.deadline))
      .slice(0, 8);

    const activity = (db.activityLogs || []).filter((a) => a.userId === req.user.id).slice(0, 15);
    const pub = publicUser(user);

    res.json({
      profileCompletion: pub.profileCompletion,
      recentlyViewed: pub.recentlyViewed,
      upcomingDeadlines,
      activity,
      counts: {
        applications: apps.length,
        favourites: favs.length,
        documents: docs.length,
        unreadNotifications
      }
    });
  });

  router.get('/api/student/report', auth, (req, res) => {
    const db = readDb();
    const user = db.users.find((u) => u.id === req.user.id);
    if (!user) return res.status(404).json({ error: 'User not found.' });

    const pub = publicUser(user);
    const apps = db.applications.filter((a) => a.userId === req.user.id);
    const favs = db.favourites.filter((f) => f.userId === req.user.id);
    const docs = (db.documents || []).filter((d) => d.userId === req.user.id);
    const activity = (db.activityLogs || []).filter((a) => a.userId === req.user.id).slice(0, 20);
    const generatedAt = new Date().toISOString();

    if (String(req.query.format || 'html').toLowerCase() === 'json') {
      res.setHeader('Content-Disposition', 'attachment; filename="edutrack-progress-report.json"');
      return res.json({ generatedAt, student: pub, applications: apps, favourites: favs, documents: docs, activity });
    }

    const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>EduTrack Progress Report - ${escHtml(pub.name)}</title>
<style>
  body{font-family:Segoe UI,Arial,sans-serif;background:#0a0a0d;color:#f8fafc;margin:0;padding:32px;line-height:1.5}
  .wrap{max-width:860px;margin:0 auto;background:#121216;border:1px solid rgba(249,115,22,.4);border-radius:16px;padding:28px}
  h1,h2{margin:0 0 8px} h1{color:#fb923c} h2{font-size:16px;color:#fb923c;margin-top:22px;border-bottom:1px solid rgba(255,255,255,.1);padding-bottom:6px}
  .meta{color:#a1a1aa;font-size:13px;margin-bottom:16px}
  .grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
  .box{background:#18181f;border:1px solid rgba(255,255,255,.08);border-radius:10px;padding:10px 12px;font-size:13px}
  table{width:100%;border-collapse:collapse;margin-top:8px;font-size:13px}
  th,td{border:1px solid rgba(255,255,255,.1);padding:8px 10px;text-align:left} th{background:#18181f;color:#fdba74}
  .tag{display:inline-block;background:rgba(249,115,22,.16);color:#fdba74;padding:2px 8px;border-radius:999px;font-size:12px;margin:2px}
  @media print{body{background:#fff;color:#111}.wrap{background:#fff;border-color:#ccc}.box,th{background:#f8fafc;color:#111}h1,h2{color:#ea580c}}
</style></head><body><div class="wrap">
  <h1>EduTrack Student Progress Report</h1>
  <div class="meta">Generated: ${escHtml(new Date(generatedAt).toLocaleString())} · Profile Completion: <b>${pub.profileCompletion.percent}%</b></div>
  <div class="grid">
    <div class="box"><b>Student:</b> ${escHtml(pub.name)} (${escHtml(pub.email)})</div>
    <div class="box"><b>Institution:</b> ${escHtml(pub.institution || 'Not set')}</div>
    <div class="box"><b>Target Degree &amp; Field:</b> ${escHtml([pub.targetDegree, pub.targetField].filter(Boolean).join(' · ') || 'Not set')}</div>
    <div class="box"><b>GPA / Budget:</b> ${escHtml([pub.gpa, pub.budgetRange].filter(Boolean).join(' · ') || 'Not set')}</div>
  </div>
  <h2>Skills, Interests &amp; Career Goals</h2>
  <p><b>Career Goals:</b> ${escHtml(pub.careerGoals || pub.bio || 'Not added yet')}</p>
  <p><b>Skills:</b> ${pub.skills.length ? pub.skills.map((s) => `<span class="tag">${escHtml(s)}</span>`).join('') : 'None listed'}</p>
  <p><b>Interests:</b> ${pub.interests.length ? pub.interests.map((s) => `<span class="tag">${escHtml(s)}</span>`).join('') : 'None listed'}</p>
  <p><b>Achievements:</b> ${pub.achievements.length ? pub.achievements.map((s) => `<span class="tag">${escHtml(s)}</span>`).join('') : 'None listed'}</p>
  <h2>Educational Background (${pub.educationHistory.length})</h2>
  ${pub.educationHistory.length ? `<table><tr><th>Level</th><th>Institution</th><th>Field</th><th>Year</th><th>Score</th></tr>${pub.educationHistory.map((e) => `<tr><td>${escHtml(e.level)}</td><td>${escHtml(e.institution)}</td><td>${escHtml(e.field)}</td><td>${escHtml(e.year)}</td><td>${escHtml(e.score)}</td></tr>`).join('')}</table>` : '<p>No academic history entries added yet.</p>'}
  <h2>Applications (${apps.length})</h2>
  ${apps.length ? `<table><tr><th>University</th><th>Course</th><th>Country</th><th>Stage</th><th>Deadline</th></tr>${apps.map((a) => `<tr><td>${escHtml(a.university)}</td><td>${escHtml(a.course)}</td><td>${escHtml(a.country)}</td><td>${escHtml(a.status)}</td><td>${escHtml(a.deadline || '—')}</td></tr>`).join('')}</table>` : '<p>No applications tracked yet.</p>'}
  <h2>Saved Universities (${favs.length})</h2>
  ${favs.length ? `<ul>${favs.map((f) => `<li><b>${escHtml(f.name)}</b> — ${escHtml([f.city, f.country].filter(Boolean).join(', '))}</li>`).join('')}</ul>` : '<p>No saved universities.</p>'}
  <h2>Recent Activity (${activity.length})</h2>
  ${activity.length ? `<ul>${activity.slice(0, 12).map((a) => `<li><b>${escHtml(a.title)}</b> (${escHtml(new Date(a.createdAt).toLocaleString())})</li>`).join('')}</ul>` : '<p>No recorded activity yet.</p>'}
</div></body></html>`;

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="edutrack-progress-report.html"');
    res.send(html);
  });

  return router;
}

module.exports = { createStudentProfileRouter };
