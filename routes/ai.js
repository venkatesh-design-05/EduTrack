const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { GoogleGenAI } = require('@google/genai');
const { readDb, writeDb, addActivityLog } = require('../lib/db');
const { auth } = require('../lib/security');
const { searchUniversities } = require('../lib/universities');
const { getMergedScholarships } = require('./scholarships');
const { UPLOAD_ROOT } = require('./documents');

const aiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 45,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many AI requests in a short window. Please wait a few minutes and try again.' }
});

function getLiveGeminiConfig() {
  let apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  let model = String(process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();
  if (!process.env.VERCEL) {
    try {
      const envPath = path.join(__dirname, '..', '.env');
      if (fs.existsSync(envPath)) {
        const parsed = dotenv.parse(fs.readFileSync(envPath, 'utf8'));
        if (parsed.GEMINI_API_KEY !== undefined) apiKey = String(parsed.GEMINI_API_KEY || '').trim();
        if (parsed.GEMINI_MODEL !== undefined && String(parsed.GEMINI_MODEL || '').trim()) {
          model = String(parsed.GEMINI_MODEL).trim();
        }
      }
    } catch {
      // keep startup env values if .env cannot be parsed
    }
  }
  return { apiKey, model };
}

function extractInteractionText(result) {
  if (!result) return '';
  if (typeof result.output_text === 'string' && result.output_text.trim()) {
    return result.output_text.trim();
  }
  if (Array.isArray(result.outputs)) {
    const texts = result.outputs
      .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
      .map((item) => item.text);
    if (texts.length) return texts.join('\n').trim();
  }
  if (typeof result.text === 'string' && result.text.trim()) {
    return result.text.trim();
  }
  return '';
}

function withTimeout(promise, ms = 25000) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Gemini request timed out.')), ms))
  ]);
}

async function runGemini(contents, { jsonMode = false } = {}) {
  const { apiKey, model: configuredModel } = getLiveGeminiConfig();
  if (!apiKey) {
    const err = new Error('GEMINI_KEY_MISSING');
    err.statusCode = 503;
    throw err;
  }

  const ai = new GoogleGenAI({ apiKey });
  const modelsToTry = Array.from(
    new Set([configuredModel, 'gemini-3-flash-preview', 'gemini-flash-latest', 'gemini-flash-lite-latest'].filter(Boolean))
  );

  let answer = '';
  let modelUsed = '';
  let lastError = null;

  if (ai.models?.generateContent) {
    for (const modelName of modelsToTry) {
      try {
        const reqOpts = { model: modelName, contents };
        if (jsonMode) {
          reqOpts.config = { responseMimeType: 'application/json' };
        }
        const genRes = await withTimeout(ai.models.generateContent(reqOpts), 22000);
        answer = extractInteractionText(genRes);
        if (answer) {
          modelUsed = modelName;
          break;
        }
      } catch (err) {
        lastError = err;
      }
    }
  }

  if (!answer && ai.interactions?.create && typeof contents === 'string') {
    for (const modelName of [configuredModel, 'gemini-3-flash-preview'].filter(Boolean)) {
      try {
        const result = await withTimeout(
          ai.interactions.create({ model: modelName, input: contents, store: false }),
          20000
        );
        answer = extractInteractionText(result);
        if (answer) {
          modelUsed = modelName;
          break;
        }
      } catch (err) {
        lastError = err;
      }
    }
  }

  if (!answer) {
    throw lastError || new Error('Gemini returned an empty response.');
  }
  return { text: answer, modelUsed };
}

function parseAiJson(rawText) {
  let clean = String(rawText || '').trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(clean);
  if (fenced) clean = fenced[1].trim();
  const firstBrace = clean.indexOf('{');
  const lastBrace = clean.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    clean = clean.slice(firstBrace, lastBrace + 1);
  }
  return JSON.parse(clean);
}

function handleGeminiError(res, err) {
  if (err?.message === 'GEMINI_KEY_MISSING' || err?.statusCode === 503) {
    return res.status(503).json({
      error: 'Gemini AI is not configured yet. Add a valid GEMINI_API_KEY in .env and try again.'
    });
  }
  console.error('Gemini API error:', err?.message || err);
  const msg = String(err?.message || '');
  if (/ACCESS_TOKEN_TYPE_UNSUPPORTED/i.test(msg)) {
    return res.status(502).json({
      error:
        'Google rejected GEMINI_API_KEY (ACCESS_TOKEN_TYPE_UNSUPPORTED). Restrict the key to "Generative Language API" or create a fresh key at aistudio.google.com/apikey in .env.'
    });
  }
  if (/reported as leaked|leaked/i.test(msg)) {
    return res.status(502).json({
      error: 'Google blocked this GEMINI_API_KEY because it was flagged as leaked. Create a fresh key in .env.'
    });
  }
  if (/API key|API_KEY_INVALID|unauthorized|permission|UNAUTHENTICATED/i.test(msg)) {
    return res.status(502).json({
      error: 'Gemini API key appears invalid or lacks access. Check GEMINI_API_KEY and GEMINI_MODEL in .env.'
    });
  }
  if (/quota|429|rate limit|resource exhausted/i.test(msg)) {
    return res.status(429).json({
      error: 'Gemini AI rate limit or quota exceeded. Please wait a moment and try again.'
    });
  }
  return res.status(502).json({
    error: 'Gemini AI is currently unavailable. Verify your GEMINI_API_KEY, GEMINI_MODEL, and network access.'
  });
}

function buildStudentContextSummary(db, user) {
  const userApps = (db.applications || []).filter((a) => a.userId === user.id).slice(0, 12);
  const userDocs = (db.documents || []).filter((d) => d.userId === user.id);
  const parts = [
    `Name: ${user.name || 'Student'}`,
    `Current College/Institution: ${user.institution || 'Not specified'}`,
    `Country of Residence: ${user.residenceCountry || 'Not specified'}`,
    `Target Degree: ${user.targetDegree || 'Not specified'}`,
    `Target Field: ${user.targetField || 'Not specified'}`,
    `Preferred Countries: ${user.preferredCountries || 'Flexible'}`,
    `GPA / Score: ${user.gpa || 'Not specified'}`,
    `Skills: ${(user.skills || []).join(', ') || 'Not listed'}`,
    `Interests: ${(user.interests || []).join(', ') || 'Not listed'}`,
    `Achievements: ${(user.achievements || []).join(', ') || 'Not listed'}`,
    `Career Goals: ${user.careerGoals || 'Not specified'}`,
    `Academic Bio: ${user.bio || 'Not provided'}`
  ];
  if (Array.isArray(user.educationHistory) && user.educationHistory.length) {
    parts.push(
      `Education History: ${user.educationHistory
        .map((e) => `${e.level} (${e.boardOrUniversity}, ${e.year || 'N/A'}, score: ${e.score || 'N/A'})`)
        .join('; ')}`
    );
  }
  if (userApps.length) {
    parts.push(
      `Tracked Applications: ${userApps
        .map((a) => `${a.university} (${a.course}, ${a.country} - ${a.status})`)
        .join('; ')}`
    );
  }
  if (userDocs.length) {
    parts.push(`Uploaded Documents (${userDocs.length}): ${userDocs.map((d) => `${d.category}: ${d.title} [${d.status}]`).join('; ')}`);
  }
  return parts.join('\n');
}

function logAiActivity(db, user, toolTitle, detail) {
  if (user.role !== 'student') return;
  addActivityLog(db, { userId: user.id, type: 'ai', title: toolTitle, detail });
  writeDb(db);
}

function createAiRouter() {
  const router = express.Router();

  // 1. AI Admission Assistant (preserved multi-turn chat)
  router.post('/api/chat', auth, aiLimiter, async (req, res) => {
    try {
      const message = String(req.body.message || '').trim();
      if (!message || message.length > 5000) {
        return res.status(400).json({ error: 'Please enter a message under 5,000 characters.' });
      }

      const db = readDb();
      const contextStr = buildStudentContextSummary(db, req.user);
      const history = Array.isArray(req.body.history)
        ? req.body.history
            .slice(-6)
            .filter((h) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.text === 'string')
            .map((h) => `${h.role === 'user' ? 'Student' : 'EduTrack AI'}: ${h.text.slice(0, 1200)}`)
            .join('\n')
        : '';

      const systemPrompt = [
        'You are EduTrack AI, a practical higher-education admission and career advisor.',
        'Help with university discovery, course fit, SOP/LOR preparation, application checklists, scholarships, and study plans.',
        'Be clear, structured, and concise. Never invent exact tuition fees, acceptance probabilities, or unverified deadlines; tell the student to verify on official university portals.',
        `Student profile:\n${contextStr}`
      ].join('\n\n');

      const fullPrompt = [systemPrompt, history ? `Recent conversation:\n${history}` : '', `Student question: ${message}`]
        .filter(Boolean)
        .join('\n\n');

      const { text, modelUsed } = await runGemini(fullPrompt);
      res.json({ answer: text, modelUsed });
    } catch (err) {
      return handleGeminiError(res, err);
    }
  });

  // 2. AI Career Counsellor
  router.post('/api/ai/career-counsellor', auth, aiLimiter, async (req, res) => {
    try {
      const db = readDb();
      const focusNote = String(req.body.focus || '').trim().slice(0, 500);
      const workPreference = String(req.body.workPreference || 'Balanced research & industry').trim().slice(0, 120);
      const profileStr = buildStudentContextSummary(db, req.user);

      const prompt = `You are EduTrack AI Career Counsellor. Based on the student's background below, return a JSON object matching EXACTLY this schema:
{
  "summary": "2-3 sentences synthesizing their academic fit",
  "recommendedPaths": [
    {
      "title": "Career Track Name",
      "fitScore": 88,
      "fitReason": "Specific reason referencing their skills/education",
      "suitableDegrees": ["MSc ...", "MEng ..."],
      "keySkillsToBuild": ["Skill 1", "Skill 2", "Skill 3"],
      "targetRoles": ["Role 1", "Role 2"]
    }
  ],
  "nextSteps": ["Actionable step 1", "Actionable step 2", "Actionable step 3"]
}
Provide 3-4 distinct recommendedPaths. Do not invent salary guarantees.

Preference: ${workPreference}
Student focus / question: ${focusNote || 'Recommend best higher-education specializations and career tracks.'}

Student Profile:
${profileStr}`;

      const { text, modelUsed } = await runGemini(prompt, { jsonMode: true });
      let structured = null;
      try {
        structured = parseAiJson(text);
      } catch {
        structured = { summary: text, recommendedPaths: [], nextSteps: [] };
      }

      logAiActivity(db, req.user, 'Ran AI Career Counsellor', focusNote || workPreference);
      res.json({ result: structured, modelUsed });
    } catch (err) {
      return handleGeminiError(res, err);
    }
  });

  // 3. AI University Recommendation
  router.post('/api/ai/university-recommend', auth, aiLimiter, async (req, res) => {
    try {
      const db = readDb();
      const targetCountry = String(req.body.country || req.user.preferredCountries || 'all').trim();
      const targetCourse = String(req.body.course || req.user.targetField || '').trim();
      const budgetNote = String(req.body.budgetNote || '').trim().slice(0, 200);
      const profileStr = buildStudentContextSummary(db, req.user);

      const catalogCandidates = await searchUniversities({
        q: targetCourse.split(',')[0] || '',
        country: targetCountry.split(',')[0] || 'all',
        limit: 24
      });
      const fallbackCandidates =
        catalogCandidates.length >= 6
          ? catalogCandidates
          : await searchUniversities({ country: 'all', limit: 24 });

      const candidateSummary = fallbackCandidates.slice(0, 22).map((u) => ({
        name: u.name,
        city: u.city,
        country: u.country,
        type: u.type,
        website: u.website,
        courses: (u.courses || []).slice(0, 5),
        highlights: u.highlights
      }));

      const prompt = `You are EduTrack AI University Advisor. Select the best-matched universities from the provided catalog (and suggest up to 2 verified alternative public/notable universities if needed, marking website empty if not in catalog).
NEVER fabricate tuition numbers or exact cutoffs — state "Verify on official website" when budget/fees are discussed.
Return ONLY valid JSON:
{
  "strategyNote": "Portfolio balance guidance across ambitious, target, and safe options",
  "recommendations": [
    {
      "name": "University Name",
      "country": "Country",
      "city": "City",
      "website": "https://...",
      "matchTier": "Target",
      "fitReason": "Why this fits their degree/skills/preferences",
      "suggestedProgramme": "Relevant course name"
    }
  ]
}
Include 4-6 items covering Ambitious, Target, and Safe tiers where possible.

Requested country/region: ${targetCountry}
Requested course/field: ${targetCourse || 'Aligned to profile'}
Budget / scholarship preference: ${budgetNote || 'Standard merit/need consideration'}

Student Profile:
${profileStr}

Available Verified Catalog:
${JSON.stringify(candidateSummary)}`;

      const { text, modelUsed } = await runGemini(prompt, { jsonMode: true });
      let structured = null;
      try {
        structured = parseAiJson(text);
      } catch {
        structured = { strategyNote: text, recommendations: [] };
      }

      logAiActivity(db, req.user, 'Generated AI University Recommendations', targetCourse || targetCountry);
      res.json({ result: structured, modelUsed });
    } catch (err) {
      return handleGeminiError(res, err);
    }
  });

  // 4. AI Resume Analyzer (supports Vault document OR pasted text)
  router.post('/api/ai/resume-analyze', auth, aiLimiter, async (req, res) => {
    try {
      const db = readDb();
      const targetRole = String(req.body.targetRole || req.user.targetField || 'Higher Education & Graduate Roles').trim().slice(0, 140);
      const docId = String(req.body.documentId || '').trim();
      const pastedText = String(req.body.resumeText || '').trim().slice(0, 18000);

      let contentsPayload = null;
      let analyzedSource = 'Pasted resume text';

      const jsonInstruction = `You are EduTrack AI Resume & Academic CV Reviewer. Evaluate this resume honestly for "${targetRole}" admissions/placements.
Return ONLY valid JSON:
{
  "overallScore": 75,
  "scoreExplanation": "Clear breakdown referencing strengths and gaps found in the actual resume",
  "detectedSkills": ["Skill 1", "Skill 2"],
  "strengths": ["Concrete strength 1", "Strength 2"],
  "missingSkills": ["Missing skill or evidence gap 1", "Gap 2"],
  "sectionFeedback": [
    { "section": "Education & Projects", "advice": "Actionable improvement tip" }
  ],
  "actionItems": ["Concrete rewrite/update step 1", "Step 2"]
}`;

      if (docId) {
        const doc = (db.documents || []).find((d) => d.id === docId);
        if (!doc) return res.status(404).json({ error: 'Selected vault document was not found.' });
        if (doc.userId !== req.user.id && req.user.role !== 'superadmin') {
          return res.status(403).json({ error: 'You can only analyze your own uploaded documents.' });
        }
        const fullPath = path.resolve(UPLOAD_ROOT, String(doc.storedRelPath || '').replace(/^[/\\]+/, ''));
        if (!fullPath.startsWith(path.resolve(UPLOAD_ROOT) + path.sep) || !fs.existsSync(fullPath)) {
          return res.status(404).json({ error: 'Stored document file was not found on disk.' });
        }

        analyzedSource = `${doc.title} (${doc.originalName})`;
        if (doc.ext === '.txt') {
          const fileText = fs.readFileSync(fullPath, 'utf8').slice(0, 18000);
          contentsPayload = `${jsonInstruction}\n\nResume Text:\n${fileText}`;
        } else if (['.pdf', '.png', '.jpg', '.jpeg'].includes(doc.ext)) {
          const buf = fs.readFileSync(fullPath);
          if (buf.length > 6 * 1024 * 1024) {
            return res.status(400).json({ error: 'Please select a resume file under 6 MB or paste resume text.' });
          }
          contentsPayload = [
            jsonInstruction,
            { inlineData: { data: buf.toString('base64'), mimeType: doc.mimeType || 'application/pdf' } }
          ];
        } else {
          return res.status(400).json({
            error: 'Direct AI scanning supports PDF, TXT, PNG, and JPG vault files. For DOCX, please export to PDF or paste the resume text.'
          });
        }
      } else if (pastedText.length >= 40) {
        contentsPayload = `${jsonInstruction}\n\nResume Text:\n${pastedText}`;
      } else {
        return res.status(400).json({ error: 'Select a PDF/TXT resume from your Document Vault or paste at least 40 characters of resume text.' });
      }

      const { text, modelUsed } = await runGemini(contentsPayload, { jsonMode: true });
      let structured = null;
      try {
        structured = parseAiJson(text);
      } catch {
        structured = {
          overallScore: null,
          scoreExplanation: text,
          detectedSkills: [],
          strengths: [],
          missingSkills: [],
          sectionFeedback: [],
          actionItems: []
        };
      }

      logAiActivity(db, req.user, 'Analyzed Resume with AI', `${analyzedSource} (${targetRole})`);
      res.json({ source: analyzedSource, result: structured, modelUsed });
    } catch (err) {
      return handleGeminiError(res, err);
    }
  });

  // 5. AI Scholarship Finder (strictly grounded against verified db + seed catalog)
  router.post('/api/ai/scholarship-match', auth, aiLimiter, async (req, res) => {
    try {
      const db = readDb();
      const profileStr = buildStudentContextSummary(db, req.user);
      const needNote = String(req.body.needNote || '').trim().slice(0, 300);
      const catalog = getMergedScholarships(db).map((s) => ({
        id: s.id,
        title: s.title,
        provider: s.provider,
        category: s.category,
        country: s.country,
        degreeLevels: s.degreeLevels,
        eligibility: s.eligibility,
        fundingSummary: s.fundingSummary,
        typicalCycle: s.typicalCycle,
        officialUrl: s.officialUrl,
        lastVerifiedAt: s.lastVerifiedAt
      }));

      const prompt = `You are EduTrack AI Scholarship Advisor. Match the student ONLY against scholarships in the Verified Catalog below. Never invent scholarships or stipend figures outside the catalog.
Return ONLY valid JSON:
{
  "overview": "Summary of eligibility outlook",
  "matches": [
    {
      "id": "exact catalog id",
      "fitLevel": "Strong Match",
      "whyEligible": "Specific explanation citing student profile and eligibility",
      "missingOrWatchouts": "Any gaps like work experience, nomination, or transcripts"
    }
  ],
  "preparationTips": ["Tip 1", "Tip 2"]
}
Return 3-6 top matches from the catalog.

Extra student preferences/context: ${needNote || 'Best financial & merit fit'}

Student Profile:
${profileStr}

Verified Scholarship Catalog:
${JSON.stringify(catalog)}`;

      const { text, modelUsed } = await runGemini(prompt, { jsonMode: true });
      let structured = null;
      const byId = new Map(catalog.map((s) => [s.id, s]));
      try {
        structured = parseAiJson(text);
        if (Array.isArray(structured.matches)) {
          structured.matches = structured.matches
            .map((m) => {
              const verified = byId.get(m.id);
              if (!verified) return null;
              return { ...m, scholarship: verified };
            })
            .filter(Boolean);
        }
      } catch {
        structured = { overview: text, matches: [], preparationTips: [] };
      }

      logAiActivity(db, req.user, 'Matched Scholarships with AI', needNote || req.user.targetDegree || 'Verified catalog');
      res.json({ result: structured, modelUsed });
    } catch (err) {
      return handleGeminiError(res, err);
    }
  });

  // 6. AI Career Roadmap Generator
  router.post('/api/ai/roadmap', auth, aiLimiter, async (req, res) => {
    try {
      const db = readDb();
      const goal = String(req.body.goal || req.user.careerGoals || req.user.targetField || 'Higher Education & Career Launch').trim().slice(0, 240);
      const timeframe = String(req.body.timeframe || '12 Months').trim().slice(0, 60);
      const profileStr = buildStudentContextSummary(db, req.user);

      const prompt = `You are EduTrack AI Career Roadmap Planner. Create a realistic milestone-by-milestone roadmap for the student.
Return ONLY valid JSON:
{
  "roadmapTitle": "Personalized Roadmap Title",
  "summary": "Brief strategic framing",
  "milestones": [
    {
      "phase": "Phase 1: Foundations & Profile Building",
      "timeline": "Months 1-3",
      "focus": "Primary objective",
      "skills": ["Skill 1", "Skill 2"],
      "projects": ["Project idea 1"],
      "certifications": ["Relevant certification/exam"],
      "deliverables": ["Tangible checkpoint 1"]
    }
  ]
}
Include 4 sequential phases spanning "${timeframe}".

Goal: ${goal}
Timeframe: ${timeframe}

Student Profile:
${profileStr}`;

      const { text, modelUsed } = await runGemini(prompt, { jsonMode: true });
      let structured = null;
      try {
        structured = parseAiJson(text);
      } catch {
        structured = { roadmapTitle: goal, summary: text, milestones: [] };
      }

      logAiActivity(db, req.user, 'Generated AI Career Roadmap', `${goal} (${timeframe})`);
      res.json({ result: structured, modelUsed });
    } catch (err) {
      return handleGeminiError(res, err);
    }
  });

  // 7. AI Student Profile Analyzer
  router.post('/api/ai/profile-analyze', auth, aiLimiter, async (req, res) => {
    try {
      const db = readDb();
      const profileStr = buildStudentContextSummary(db, req.user);

      const prompt = `You are EduTrack AI Profile Auditor. Analyze this student's readiness for higher education admissions and career applications.
Return ONLY valid JSON:
{
  "readinessScore": 72,
  "readinessSummary": "Honest assessment based solely on completed profile, applications, and uploaded documents",
  "academicStrengths": ["Strength 1", "Strength 2"],
  "improvementAreas": ["Gap 1 (e.g. missing test scores, sparse project details)", "Gap 2"],
  "priorityActions": ["High-impact action 1", "Action 2", "Action 3"],
  "facultyTalkPoints": ["Suggested topic to discuss with college mentor/teacher"]
}

Student Data:
${profileStr}`;

      const { text, modelUsed } = await runGemini(prompt, { jsonMode: true });
      let structured = null;
      try {
        structured = parseAiJson(text);
      } catch {
        structured = {
          readinessScore: null,
          readinessSummary: text,
          academicStrengths: [],
          improvementAreas: [],
          priorityActions: [],
          facultyTalkPoints: []
        };
      }

      logAiActivity(db, req.user, 'Ran AI Student Profile Analyzer', 'Evaluated academic readiness');
      res.json({ result: structured, modelUsed });
    } catch (err) {
      return handleGeminiError(res, err);
    }
  });

  return router;
}

module.exports = {
  createAiRouter,
  getLiveGeminiConfig,
  parseAiJson
};
