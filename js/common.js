import { evaluatePassage } from './diff.js';

export const LANGUAGE_LABELS = { eng: 'English', mar: 'Marathi', hin: 'Hindi' };
export const SPEEDS_BY_LANGUAGE = { eng: [30, 40, 50, 60], mar: [30, 40], hin: [30, 40] };
export const SUBJECT_OPTIONS = [
  { code: 'eng-30', language: 'eng', speed: 30, label: 'English 30 WPM' },
  { code: 'eng-40', language: 'eng', speed: 40, label: 'English 40 WPM' },
  { code: 'eng-50', language: 'eng', speed: 50, label: 'English 50 WPM' },
  { code: 'eng-60', language: 'eng', speed: 60, label: 'English 60 WPM' },
  { code: 'mar-30', language: 'mar', speed: 30, label: 'Marathi 30 WPM' },
  { code: 'mar-40', language: 'mar', speed: 40, label: 'Marathi 40 WPM' },
  { code: 'hin-30', language: 'hin', speed: 30, label: 'Hindi 30 WPM' },
  { code: 'hin-40', language: 'hin', speed: 40, label: 'Hindi 40 WPM' }
];
const ALL_SUBJECTS = SUBJECT_OPTIONS.map((s) => s.code);
const VALID_SUBJECT_SET = new Set(ALL_SUBJECTS);
const VALID_LANGS = new Set(['eng', 'mar', 'hin']);
const VALID_SPEEDS = new Set([30, 40, 50, 60]);

export function formatSubjectLabel(code) {
  const found = SUBJECT_OPTIONS.find((s) => s.code === code);
  return found ? found.label : code;
}

function normalizeSubjects(input) {
  if (!Array.isArray(input)) return [];
  const out = [];
  for (const item of input) {
    const code = String(item || '').trim().toLowerCase();
    if (VALID_SUBJECT_SET.has(code) && !out.includes(code)) out.push(code);
  }
  return out;
}

function parseSubjects(raw) {
  const clean = normalizeSubjects(raw);
  return clean.length > 0 ? clean : [...ALL_SUBJECTS];
}

export function formatTime(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mins = String(Math.floor(s / 60)).padStart(2, '0');
  const secs = String(s % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const KEYS = {
  PASSAGES: 'gcctbc_static_passages_v1',
  ATTEMPTS: 'gcctbc_static_attempts_v1',
  PORTAL: 'gcctbc_static_portal_v1',
  INSTITUTES: 'gcctbc_static_institutes_v1',
  STUDENTS: 'gcctbc_static_students_v1',
  STUDENT_SESSION: 'gcctbc_static_student_session_v1',
  ADMIN_CREDS: 'gcctbc_static_admin_creds_v3',
  ADMIN_SESSION: 'gcctbc_static_session_v1',
  CLOUD_CFG: 'gcctbc_static_cloud_cfg_v1',
  CLOUD_VERSION: 'gcctbc_static_cloud_ver_v1',
  CLOUD_DIRTY: 'gcctbc_static_cloud_dirty_v1'
};

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(str)));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function getAdminCreds() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEYS.ADMIN_CREDS) || 'null');
    if (raw && raw.username && raw.passwordHash) return raw;
  } catch {}
  return { username: 'admin', passwordHash: '394c8ea20bddc78c864a28591d7d07b5b5c4233a4548d91e66d7351fdd682878' };
}

function saveAdminCreds(c) {
  localStorage.setItem(KEYS.ADMIN_CREDS, JSON.stringify(c));
}

function getCloudConfig() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEYS.CLOUD_CFG) || 'null');
    if (raw && typeof raw === 'object') {
      return {
        token: String(raw.token || ''),
        primaryRepo: String(raw.primaryRepo || 'blacknsk22-png/blacknsk22-png.github.io'),
        primaryBranch: String(raw.primaryBranch || 'main'),
        mirrorRepo: String(raw.mirrorRepo || 'blacknsk22-png/gcc-tbc-typing-app'),
        mirrorBranch: String(raw.mirrorBranch || 'gh-pages'),
        autoPublish: raw.autoPublish === undefined ? true : Boolean(raw.autoPublish),
        lastPublishedAt: String(raw.lastPublishedAt || '')
      };
    }
  } catch {}
  return {
    token: '',
    primaryRepo: 'blacknsk22-png/blacknsk22-png.github.io',
    primaryBranch: 'main',
    mirrorRepo: 'blacknsk22-png/gcc-tbc-typing-app',
    mirrorBranch: 'gh-pages',
    autoPublish: true,
    lastPublishedAt: ''
  };
}

function saveCloudConfig(cfg) {
  localStorage.setItem(KEYS.CLOUD_CFG, JSON.stringify(cfg));
}

function countWords(text) {
  const clean = String(text ?? '').trim();
  return clean ? clean.split(/\s+/).length : 0;
}

let cloudSyncPromise = null;
async function syncFromCloudOnce(force = false) {
  if (typeof window === 'undefined') return;
  if (!force && cloudSyncPromise) return cloudSyncPromise;

  const runner = (async () => {
    try {
      const hasDirty = localStorage.getItem(KEYS.CLOUD_DIRTY) === '1';
      if (hasDirty) return;

      const stateRes = await fetch(`cloud-state.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!stateRes.ok) return;
      const state = await stateRes.json();
      const remoteVer = Number(state.version || 0);
      const localVer = Number(localStorage.getItem(KEYS.CLOUD_VERSION) || 0);
      const missingCore =
        !localStorage.getItem(KEYS.PASSAGES) ||
        !localStorage.getItem(KEYS.STUDENTS) ||
        !localStorage.getItem(KEYS.INSTITUTES);

      if (!force && remoteVer <= localVer && !missingCore) return;

      const bust = remoteVer || Date.now();
      const [pRes, iRes, sRes, portRes] = await Promise.all([
        fetch(`passages.json?v=${bust}`, { cache: 'no-store' }).catch(() => null),
        fetch(`institutes.json?v=${bust}`, { cache: 'no-store' }).catch(() => null),
        fetch(`students.json?v=${bust}`, { cache: 'no-store' }).catch(() => null),
        fetch(`portal.json?v=${bust}`, { cache: 'no-store' }).catch(() => null)
      ]);
      if (pRes && pRes.ok) localStorage.setItem(KEYS.PASSAGES, JSON.stringify(await pRes.json()));
      if (iRes && iRes.ok) localStorage.setItem(KEYS.INSTITUTES, JSON.stringify(await iRes.json()));
      if (sRes && sRes.ok) localStorage.setItem(KEYS.STUDENTS, JSON.stringify(await sRes.json()));
      if (portRes && portRes.ok) localStorage.setItem(KEYS.PORTAL, JSON.stringify(await portRes.json()));
      if (remoteVer > 0) localStorage.setItem(KEYS.CLOUD_VERSION, String(remoteVer));
    } catch {
      // Offline / network error: continue smoothly with cached localStorage
    }
  })();

  if (!force) cloudSyncPromise = runner;
  return runner;
}

async function ensureInstitutesLoaded() {
  await syncFromCloudOnce();
  const existing = localStorage.getItem(KEYS.INSTITUTES);
  if (existing) {
    try {
      const parsed = JSON.parse(existing);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {}
  }
  const res = await fetch(`institutes.json?t=${Date.now()}`, { cache: 'no-store' });
  const data = await res.json();
  localStorage.setItem(KEYS.INSTITUTES, JSON.stringify(data));
  return data;
}

function getDefaultStudentsSeed() {
  const now = new Date().toISOString();
  return [
    { id: 1, studentId: 'SAMARTH101', fullName: 'Demo Student (Samarth)', instituteId: 'SAMARTH', passwordSha256: '8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92', practiceMinutes: 7, subjects: [...ALL_SUBJECTS], isActive: 1, createdAt: now },
    { id: 2, studentId: 'SUMIT101', fullName: 'Demo Student (Sumit)', instituteId: 'SUMIT', passwordSha256: '8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92', practiceMinutes: 7, subjects: [...ALL_SUBJECTS], isActive: 1, createdAt: now }
  ];
}

async function ensureStudentsLoaded() {
  await syncFromCloudOnce();
  const existing = localStorage.getItem(KEYS.STUDENTS);
  if (existing) {
    try {
      const parsed = JSON.parse(existing);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {}
  }
  try {
    const res = await fetch(`students.json?t=${Date.now()}`, { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) {
        localStorage.setItem(KEYS.STUDENTS, JSON.stringify(data));
        return data;
      }
    }
  } catch {}
  const seeded = getDefaultStudentsSeed();
  localStorage.setItem(KEYS.STUDENTS, JSON.stringify(seeded));
  return seeded;
}

function getStudentsSync() {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEYS.STUDENTS) || 'null');
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  } catch {}
  const seeded = getDefaultStudentsSeed();
  localStorage.setItem(KEYS.STUDENTS, JSON.stringify(seeded));
  return seeded;
}

function saveStudents(list) {
  localStorage.setItem(KEYS.STUDENTS, JSON.stringify(list));
}

async function getStudentSessionObj() {
  const sid = localStorage.getItem(KEYS.STUDENT_SESSION);
  if (!sid) return null;
  const students = await ensureStudentsLoaded();
  const stu = students.find((s) => s.studentId === sid && s.isActive);
  if (!stu) {
    localStorage.removeItem(KEYS.STUDENT_SESSION);
    return null;
  }
  const insts = await ensureInstitutesLoaded();
  const inst = insts.find((i) => i.id === stu.instituteId) || insts[0];
  return {
    studentId: stu.studentId,
    fullName: stu.fullName,
    instituteId: stu.instituteId,
    practiceMinutes: Number(stu.practiceMinutes) || 7,
    subjects: parseSubjects(stu.subjects),
    instituteName: inst?.name || stu.instituteId,
    instituteAddress: inst?.address || '',
    institutePhoto: inst?.photoData || ''
  };
}

async function ensurePassagesLoaded() {
  await syncFromCloudOnce();
  const existing = localStorage.getItem(KEYS.PASSAGES);
  if (existing) {
    try {
      const parsed = JSON.parse(existing);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {}
  }
  const res = await fetch(`passages.json?t=${Date.now()}`, { cache: 'no-store' });
  const data = await res.json();
  localStorage.setItem(KEYS.PASSAGES, JSON.stringify(data));
  return data;
}

function savePassages(list) {
  localStorage.setItem(KEYS.PASSAGES, JSON.stringify(list));
}

function getAttempts() {
  try {
    return JSON.parse(localStorage.getItem(KEYS.ATTEMPTS) || '[]');
  } catch {
    return [];
  }
}

function saveAttempts(list) {
  localStorage.setItem(KEYS.ATTEMPTS, JSON.stringify(list));
}

function computePortalState(raw) {
  const manualOnline = raw?.manualOnline !== undefined ? Boolean(raw.manualOnline) : raw?.online === undefined ? true : Boolean(raw.online);
  const durationMinutes = Math.max(0, Number(raw?.durationMinutes || 0) || 0);
  const onlineUntil = raw?.onlineUntil ? String(raw.onlineUntil) : null;
  const untilMs = onlineUntil ? Date.parse(onlineUntil) : NaN;
  let effectiveOnline = manualOnline;
  let remainingSeconds = 0;
  if (manualOnline && onlineUntil && Number.isFinite(untilMs)) {
    const diffMs = untilMs - Date.now();
    if (diffMs <= 0) {
      effectiveOnline = false;
    } else {
      remainingSeconds = Math.ceil(diffMs / 1000);
    }
  }
  return {
    online: effectiveOnline,
    manualOnline,
    durationMinutes,
    onlineUntil,
    remainingSeconds,
    message: String(raw?.message || '').trim() || 'Practice Portal is currently turned OFF by SURAJ PRAJAPATI. Please check back later.'
  };
}

function getPortal() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEYS.PORTAL) || 'null');
    return computePortalState(raw || {});
  } catch {
    return computePortalState({});
  }
}

async function ghApiJson(token, endpoint, options = {}) {
  const res = await fetch(`https://api.github.com${endpoint}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {})
    }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) throw new Error('GitHub Token galat ya expire ho gaya hai.');
    throw new Error(data.message || `GitHub API Error (${res.status})`);
  }
  return data;
}

async function pushFilesToGithubRepo(token, repoFull, branch, filesMap, commitMessage) {
  const cleanRepo = String(repoFull || '').trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '');
  const cleanBranch = String(branch || '').trim();
  if (!cleanRepo || !cleanBranch) return false;

  const ref = await ghApiJson(token, `/repos/${cleanRepo}/git/ref/heads/${encodeURIComponent(cleanBranch)}`);
  const parentCommitSha = ref.object.sha;
  const parentCommit = await ghApiJson(token, `/repos/${cleanRepo}/git/commits/${parentCommitSha}`);
  const baseTreeSha = parentCommit.tree.sha;

  const tree = Object.entries(filesMap).map(([filePath, content]) => ({
    path: filePath,
    mode: '100644',
    type: 'blob',
    content
  }));
  const newTree = await ghApiJson(token, `/repos/${cleanRepo}/git/trees`, {
    method: 'POST',
    body: JSON.stringify({ base_tree: baseTreeSha, tree })
  });
  const newCommit = await ghApiJson(token, `/repos/${cleanRepo}/git/commits`, {
    method: 'POST',
    body: JSON.stringify({
      message: commitMessage,
      tree: newTree.sha,
      parents: [parentCommitSha]
    })
  });
  await ghApiJson(token, `/repos/${cleanRepo}/git/refs/heads/${encodeURIComponent(cleanBranch)}`, {
    method: 'PATCH',
    body: JSON.stringify({ sha: newCommit.sha, force: false })
  });
  return true;
}

async function sanitizeStudentsForCloud(students) {
  const out = [];
  for (const s of students || []) {
    const { password, ...rest } = s;
    const passwordSha256 = rest.passwordSha256 || (password ? await sha256Hex(password) : '');
    out.push({ ...rest, passwordSha256 });
  }
  return out;
}

let activePublishPromise = null;
async function publishSnapshotToGithub() {
  if (activePublishPromise) return activePublishPromise;

  activePublishPromise = (async () => {
    const cfg = getCloudConfig();
    if (!cfg.token) throw new Error('GitHub Token save karein tabhi online publish hoga.');

    const passages = await ensurePassagesLoaded();
    const institutes = await ensureInstitutesLoaded();
    const rawStudents = await ensureStudentsLoaded();
    const students = await sanitizeStudentsForCloud(rawStudents);
    saveStudents(students);
    const portal = getPortal();

    const version = Date.now();
    const updatedAt = new Date(version).toISOString();
    const cloudStateObj = {
      version,
      updatedAt,
      passagesCount: passages.length,
      studentsCount: students.length
    };

    const filesMap = {
      'passages.json': JSON.stringify(passages, null, 2),
      'institutes.json': JSON.stringify(institutes, null, 2),
      'students.json': JSON.stringify(students, null, 2),
      'portal.json': JSON.stringify(portal, null, 2),
      'cloud-state.json': JSON.stringify(cloudStateObj, null, 2)
    };

    const msg = `Sync Passages/Students via Admin Panel (${passages.length} passages)`;
    await pushFilesToGithubRepo(cfg.token, cfg.primaryRepo, cfg.primaryBranch, filesMap, msg);
    if (cfg.mirrorRepo && cfg.mirrorBranch) {
      await pushFilesToGithubRepo(cfg.token, cfg.mirrorRepo, cfg.mirrorBranch, filesMap, msg).catch(() => false);
    }

    cfg.lastPublishedAt = updatedAt;
    saveCloudConfig(cfg);
    localStorage.setItem(KEYS.CLOUD_VERSION, String(version));
    localStorage.removeItem(KEYS.CLOUD_DIRTY);
    return cloudStateObj;
  })();

  try {
    return await activePublishPromise;
  } finally {
    activePublishPromise = null;
  }
}

async function markDirtyAndMaybeAutoPublish() {
  localStorage.setItem(KEYS.CLOUD_DIRTY, '1');
  const cfg = getCloudConfig();
  if (!cfg.token || !cfg.autoPublish) return false;
  try {
    await publishSnapshotToGithub();
    return true;
  } catch {
    return false;
  }
}

if (typeof window !== 'undefined') {
  if (navigator.storage && typeof navigator.storage.persist === 'function') {
    navigator.storage.persist().catch(() => {});
  }
  if (localStorage.getItem('gcctbc_static_admin_creds_v1') || localStorage.getItem('gcctbc_static_admin_creds_v2')) {
    localStorage.removeItem('gcctbc_static_admin_creds_v1');
    localStorage.removeItem('gcctbc_static_admin_creds_v2');
    localStorage.removeItem('gcctbc_static_session_v1');
  }
  const page = window.location.pathname.split('/').pop() || 'index.html';
  if (['', 'index.html', 'practice.html', 'result.html'].includes(page)) {
    const portal = getPortal();
    if (!portal.online) {
      window.location.replace('offline.html');
    }
  }
}

let cloudApiUrlPromise = null;
async function getCloudApiUrl() {
  if (typeof window === 'undefined') return '';
  if (!cloudApiUrlPromise) {
    cloudApiUrlPromise = fetch(`cloud-api.json?t=${Date.now()}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => String(d?.apiUrl || '').trim().replace(/\/+$/, ''))
      .catch(() => '');
  }
  return cloudApiUrlPromise;
}

const TOKEN_KEYS = {
  ADMIN: 'gcctbc_worker_admin_token_v1',
  STUDENT: 'gcctbc_worker_student_token_v1'
};

export async function apiJson(url, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const u = new URL(url, 'http://localhost');
  const pathname = u.pathname;

  const cloudApiUrl = await getCloudApiUrl();
  if (cloudApiUrl) {
    const adminToken = localStorage.getItem(TOKEN_KEYS.ADMIN) || '';
    const studentToken = localStorage.getItem(TOKEN_KEYS.STUDENT) || '';
    const res = await fetch(`${cloudApiUrl}${u.pathname}${u.search}`, {
      ...options,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(adminToken ? { 'X-Admin-Token': adminToken } : {}),
        ...(studentToken ? { 'X-Student-Token': studentToken } : {}),
        ...(options.headers || {})
      }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 503 && data.portalOffline && typeof window !== 'undefined') {
        const page = window.location.pathname.split('/').pop() || 'index.html';
        if (['', 'index.html', 'practice.html', 'result.html'].includes(page)) {
          window.location.replace('offline.html');
        }
      }
      if (res.status === 403 && data.dailyLimitReached) {
        localStorage.removeItem(TOKEN_KEYS.STUDENT);
      }
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    if (method === 'POST' && pathname === '/api/admin/login' && data.adminToken) {
      localStorage.setItem(TOKEN_KEYS.ADMIN, data.adminToken);
    } else if (method === 'POST' && pathname === '/api/admin/logout') {
      localStorage.removeItem(TOKEN_KEYS.ADMIN);
    } else if (method === 'POST' && pathname === '/api/student/login' && data.studentToken) {
      localStorage.setItem(TOKEN_KEYS.STUDENT, data.studentToken);
    } else if (method === 'POST' && pathname === '/api/student/logout') {
      localStorage.removeItem(TOKEN_KEYS.STUDENT);
    } else if (pathname === '/api/portal-status' && data.online === false && typeof window !== 'undefined') {
      const page = window.location.pathname.split('/').pop() || 'index.html';
      if (['', 'index.html', 'practice.html', 'result.html'].includes(page)) {
        window.location.replace('offline.html');
      }
    }
    return data;
  }

  const body = options.body ? JSON.parse(options.body) : {};

  if (!pathname.startsWith('/api/admin/')) {
    await syncFromCloudOnce();
    if (typeof window !== 'undefined') {
  if (navigator.storage && typeof navigator.storage.persist === 'function') {
    navigator.storage.persist().catch(() => {});
  }
      const page = window.location.pathname.split('/').pop() || 'index.html';
      if (['', 'index.html', 'practice.html', 'result.html'].includes(page) && !getPortal().online) {
        window.location.replace('offline.html');
      }
    }
  }

  if (pathname === '/api/portal-status') return getPortal();

  if (pathname === '/api/institutes') {
    return { institutes: await ensureInstitutesLoaded() };
  }

  if (method === 'POST' && pathname === '/api/student/login') {
    const portalStatus = getPortal();
    if (!portalStatus.online) throw new Error(portalStatus.message);
    const instId = String(body.instituteId || '').trim().toUpperCase();
    const stuId = String(body.studentId || '').trim().toUpperCase();
    const pwd = String(body.password || '');
    const students = await ensureStudentsLoaded();
    const stu = students.find((s) => s.studentId.toUpperCase() === stuId && s.instituteId.toUpperCase() === instId);
    const candidateSha = await sha256Hex(pwd);
    const passOk = Boolean(
      stu &&
        ((stu.passwordSha256 && candidateSha === stu.passwordSha256) ||
          (stu.password !== undefined && stu.password === pwd))
    );
    if (!stu || !passOk) throw new Error('Invalid Institute, Student ID, or Password.');
    if (!stu.isActive) throw new Error('This student ID is blocked by Admin. Contact SURAJ PRAJAPATI.');
    localStorage.setItem(KEYS.STUDENT_SESSION, stu.studentId);
    return { ok: true, student: await getStudentSessionObj() };
  }

  if (method === 'POST' && pathname === '/api/student/logout') {
    localStorage.removeItem(KEYS.STUDENT_SESSION);
    return { ok: true };
  }

  if (pathname === '/api/student/me') {
    const student = await getStudentSessionObj();
    if (!student) throw new Error('Student login required.');
    return { authenticated: true, student };
  }

  if (method === 'POST' && pathname === '/api/student/ping') {
    const student = await getStudentSessionObj();
    if (!student) throw new Error('Student login required.');
    return { ok: true, access: { dailyAccessMinutes: Number(student.dailyAccessMinutes) || 0, remainingSeconds: null } };
  }

  if (pathname === '/api/stats') {
    const passages = await ensurePassagesLoaded();
    const attempts = getAttempts();
    return {
      passagesCount: passages.filter((p) => p.isActive).length,
      attemptsCount: attempts.length
    };
  }

  const isStudentProtected =
    pathname === '/api/passages' ||
    pathname === '/api/passages/random' ||
    pathname === '/api/attempts' ||
    /^\/api\/attempts\/\d+$/.test(pathname);
  let activeStudent = null;
  let isAdminSession = false;
  if (isStudentProtected) {
    if (!getPortal().online) throw new Error(getPortal().message);
    activeStudent = await getStudentSessionObj();
    isAdminSession = localStorage.getItem(KEYS.ADMIN_SESSION) === '1';
    if (!activeStudent && !isAdminSession) throw new Error('Student login required.');
  }
  const isStrictStudent = Boolean(activeStudent && !isAdminSession);
  const hasSubject = (lang, spd) =>
    !isStrictStudent || parseSubjects(activeStudent.subjects).includes(`${lang}-${spd}`);

  if (pathname === '/api/passages') {
    const passages = await ensurePassagesLoaded();
    const lang = u.searchParams.get('language');
    const speed = u.searchParams.get('speed');
    if (lang && speed && !hasSubject(lang, Number(speed))) {
      throw new Error('This subject is not assigned to your Student ID.');
    }
    return {
      passages: passages.filter((p) => {
        if (!p.isActive) return false;
        if (!hasSubject(p.language, p.speed)) return false;
        if (lang && p.language !== lang) return false;
        if (speed && Number(p.speed) !== Number(speed)) return false;
        return true;
      })
    };
  }

  if (pathname === '/api/passages/random') {
    const passages = await ensurePassagesLoaded();
    const lang = u.searchParams.get('language') || 'eng';
    const speed = Number(u.searchParams.get('speed') || 30);
    const passageId = u.searchParams.get('passageId');
    const excludeId = Number(u.searchParams.get('excludeId') || 0);
    if (!hasSubject(lang, speed)) throw new Error('This subject is not assigned to your Student ID.');
    let passage = null;
    if (passageId) {
      const candidate = passages.find((p) => p.id === Number(passageId) && p.isActive) || null;
      if (candidate && !hasSubject(candidate.language, candidate.speed)) {
        throw new Error('This passage subject is not assigned to your Student ID.');
      }
      passage = candidate;
    }
    if (!passage) {
      let pool = passages.filter((p) => p.isActive && p.language === lang && Number(p.speed) === speed);
      if (pool.length > 1 && excludeId) pool = pool.filter((p) => p.id !== excludeId);
      if (pool.length === 0) {
        pool = passages.filter((p) => p.isActive && p.language === lang && hasSubject(p.language, p.speed));
      }
      if (pool.length > 0) passage = pool[Math.floor(Math.random() * pool.length)];
    }
    if (!passage) throw new Error('No passage available for this selection yet.');
    return { passage };
  }

  if (method === 'POST' && pathname === '/api/attempts') {
    const passages = await ensurePassagesLoaded();
    const passage = passages.find((p) => p.id === Number(body.passageId));
    if (!passage) throw new Error('Passage not found.');
    if (!hasSubject(passage.language, passage.speed)) {
      throw new Error('This subject is not assigned to your Student ID.');
    }
    const stu = activeStudent;
    const elapsedSeconds = Math.max(0, Math.round(Number(body.elapsedSeconds || 0)));
    const evaluation = evaluatePassage(passage.content, body.typedText ?? '', 40, 1, elapsedSeconds);
    const attempts = getAttempts();
    const nextId = attempts.length ? Math.max(...attempts.map((a) => a.id)) + 1 : 1;
    const record = {
      id: nextId,
      passageId: passage.id,
      passageTitle: passage.title,
      studentId: stu ? stu.studentId : 'ADMIN',
      studentName: stu ? stu.fullName : 'Admin Preview',
      institute: stu ? stu.instituteId : 'SAMARTH',
      language: passage.language,
      speed: passage.speed,
      timed: body.timed === 'yes' ? 'yes' : 'no',
      elapsedSeconds,
      marks: evaluation.marks,
      totalMarks: evaluation.totalMarks,
      mistakes: evaluation.mistakes,
      grossWpm: evaluation.grossWpm,
      netWpm: evaluation.netWpm,
      accuracy: evaluation.accuracy,
      resultLabel: evaluation.resultLabel,
      typedText: String(body.typedText ?? ''),
      createdAt: new Date().toISOString()
    };
    attempts.unshift(record);
    saveAttempts(attempts.slice(0, 100));
    return { attemptId: nextId, passage, evaluation };
  }

  const attMatch = pathname.match(/^\/api\/attempts\/(\d+)$/);
  if (attMatch) {
    const attempts = getAttempts();
    const row = attempts.find((a) => a.id === Number(attMatch[1]));
    if (!row) throw new Error('Attempt not found.');
    const passages = await ensurePassagesLoaded();
    const passage = passages.find((p) => p.id === row.passageId);
    const questionText = passage ? passage.content : '';
    const evaluation = evaluatePassage(questionText, row.typedText, row.totalMarks, 1, row.elapsedSeconds);
    return { attempt: row, questionText, evaluation };
  }

  // Admin auth
  if (method === 'POST' && pathname === '/api/admin/login') {
    const creds = getAdminCreds();
    const candidateHash = await sha256Hex(body.password || '');
    if (body.username !== creds.username || candidateHash !== creds.passwordHash) {
      throw new Error('Invalid username or password.');
    }
    localStorage.setItem(KEYS.ADMIN_SESSION, '1');
    return { ok: true, username: creds.username, displayName: 'SURAJ PRAJAPATI' };
  }

  if (method === 'POST' && pathname === '/api/admin/logout') {
    localStorage.removeItem(KEYS.ADMIN_SESSION);
    return { ok: true };
  }

  if (pathname === '/api/admin/me') {
    if (localStorage.getItem(KEYS.ADMIN_SESSION) !== '1') throw new Error('Admin authentication required.');
    const creds = getAdminCreds();
    return { authenticated: true, username: creds.username, displayName: 'SURAJ PRAJAPATI' };
  }

  if (pathname.startsWith('/api/admin/')) {
    if (localStorage.getItem(KEYS.ADMIN_SESSION) !== '1') throw new Error('Admin authentication required.');

    if (method === 'GET' && pathname === '/api/admin/cloud-status') {
      const cfg = getCloudConfig();
      const t = cfg.token;
      return {
        mode: 'github',
        configured: Boolean(t && cfg.primaryRepo && cfg.primaryBranch),
        hasToken: Boolean(t),
        tokenPreview: t ? `${t.slice(0, 6)}...${t.slice(-4)}` : '',
        primaryRepo: cfg.primaryRepo,
        primaryBranch: cfg.primaryBranch,
        mirrorRepo: cfg.mirrorRepo,
        mirrorBranch: cfg.mirrorBranch,
        autoPublish: cfg.autoPublish,
        dirty: localStorage.getItem(KEYS.CLOUD_DIRTY) === '1',
        lastPublishedAt: cfg.lastPublishedAt
      };
    }

    if (method === 'POST' && pathname === '/api/admin/cloud-config') {
      const cur = getCloudConfig();
      const next = {
        token: String(body.token || '').trim() || cur.token,
        primaryRepo: String(body.primaryRepo || cur.primaryRepo).trim(),
        primaryBranch: String(body.primaryBranch || cur.primaryBranch).trim(),
        mirrorRepo: String(body.mirrorRepo ?? cur.mirrorRepo).trim(),
        mirrorBranch: String(body.mirrorBranch ?? cur.mirrorBranch).trim(),
        autoPublish: body.autoPublish === undefined ? cur.autoPublish : Boolean(body.autoPublish),
        lastPublishedAt: cur.lastPublishedAt
      };
      if (!next.token) throw new Error('GitHub Token enter karein.');
      const repoInfo = await ghApiJson(next.token, `/repos/${next.primaryRepo}`);
      if (repoInfo.permissions && repoInfo.permissions.push === false) {
        throw new Error('Is GitHub Token ke paas push/write permission nahi hai.');
      }
      saveCloudConfig(next);
      return { ok: true, message: `Connected to ${repoInfo.full_name}! Ab aap Online Publish kar sakte hain.` };
    }

    if (method === 'POST' && pathname === '/api/admin/cloud-publish') {
      const state = await publishSnapshotToGithub();
      return {
        ok: true,
        state,
        message: `Live publish complete (${state.passagesCount} passages, ${state.studentsCount} students)! ~30 sec mein sabhi online students ko dikhega.`
      };
    }

    if (method === 'GET' && pathname === '/api/admin/backup') {
      const [institutes, students, passages] = await Promise.all([
        ensureInstitutesLoaded(),
        ensureStudentsLoaded(),
        ensurePassagesLoaded()
      ]);
      return {
        format: 'gcctbc-typing-backup-v1',
        exportedAt: new Date().toISOString(),
        developer: 'SURAJ PRAJAPATI',
        portal: getPortal(),
        institutes,
        students,
        passages
      };
    }

    if (method === 'POST' && pathname === '/api/admin/restore') {
      const mode = body.mode === 'replace' ? 'replace' : 'merge';
      const backupObj = Array.isArray(body.backup) ? { passages: body.backup } : body.backup && typeof body.backup === 'object' ? body.backup : body;

      const rawPassages = Array.isArray(backupObj.passages) ? backupObj.passages : [];
      const rawStudents = Array.isArray(backupObj.students) ? backupObj.students : [];
      const rawInstitutes = Array.isArray(backupObj.institutes) ? backupObj.institutes : [];
      const rawPortal = backupObj.portal && typeof backupObj.portal === 'object' ? backupObj.portal : null;

      if (rawPassages.length === 0 && rawStudents.length === 0 && rawInstitutes.length === 0 && !rawPortal) {
        throw new Error('Backup file valid passages, students, ya institutes nahi rakhti.');
      }

      const now = new Date().toISOString();
      let restoredPassages = 0;
      let restoredStudents = 0;
      let restoredInstitutes = 0;

      if (rawInstitutes.length > 0) {
        const insts = await ensureInstitutesLoaded();
        for (const inst of rawInstitutes) {
          const id = String(inst?.id || '').trim().toUpperCase();
          const name = String(inst?.name || '').trim();
          const address = String(inst?.address || '').trim();
          if (!id || !name || !address) continue;
          const idx = insts.findIndex((i) => i.id === id);
          const item = { id, name, address, photoData: String(inst.photoData || ''), updatedAt: String(inst.updatedAt || now) };
          if (idx >= 0) insts[idx] = item;
          else insts.push(item);
          restoredInstitutes++;
        }
        localStorage.setItem(KEYS.INSTITUTES, JSON.stringify(insts));
      }

      if (rawPassages.length > 0) {
        let passages = mode === 'replace' ? [] : await ensurePassagesLoaded();
        let nextId = passages.length ? Math.max(...passages.map((p) => Number(p.id) || 0)) + 1 : 1;
        const existingKeys = new Set(passages.map((p) => `${p.title}::${p.language}::${p.speed}::${p.content}`));

        for (const rawP of rawPassages) {
          const title = String(rawP?.title || '').trim();
          const language = String(rawP?.language || '').trim().toLowerCase();
          const speed = Number(rawP?.speed);
          const content = String(rawP?.content || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
          if (!title || !VALID_LANGS.has(language) || !VALID_SPEEDS.has(speed) || !content.trim()) continue;
          const dedupeKey = `${title}::${language}::${speed}::${content}`;
          if (mode === 'merge' && existingKeys.has(dedupeKey)) continue;
          existingKeys.add(dedupeKey);
          passages.push({
            id: nextId++,
            title,
            language,
            speed,
            content,
            wordCount: countWords(content),
            isActive: rawP.isActive === undefined ? 1 : rawP.isActive ? 1 : 0,
            createdAt: String(rawP.createdAt || now),
            updatedAt: String(rawP.updatedAt || now)
          });
          restoredPassages++;
        }
        savePassages(passages);
      }

      if (rawStudents.length > 0) {
        let students = mode === 'replace' ? [] : await ensureStudentsLoaded();
        let nextStuId = students.length ? Math.max(...students.map((s) => Number(s.id) || 0)) + 1 : 1;
        for (const rawS of rawStudents) {
          const stuId = String(rawS?.studentId || '').trim().toUpperCase();
          const fullName = String(rawS?.fullName || '').trim();
          const instId = String(rawS?.instituteId || '').trim().toUpperCase();
          if (stuId.length < 3 || !fullName || !instId) continue;
          const subjects = normalizeSubjects(rawS.subjects);
          const finalSubjects = subjects.length > 0 ? subjects : ['eng-30'];
          const parsedMin = Math.round(Number(rawS.practiceMinutes ?? 7));
          const practiceMinutes = Number.isFinite(parsedMin) ? Math.min(180, Math.max(1, parsedMin)) : 7;
          const passwordSha256 =
            rawS.passwordSha256 ||
            (rawS.password ? await sha256Hex(rawS.password) : '8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92');
          const idx = students.findIndex((s) => s.studentId.toUpperCase() === stuId);
          const entry = {
            id: idx >= 0 ? students[idx].id : nextStuId++,
            studentId: stuId,
            fullName,
            instituteId: instId,
            passwordSha256,
            practiceMinutes,
            subjects: finalSubjects,
            isActive: rawS.isActive === undefined ? 1 : rawS.isActive ? 1 : 0,
            createdAt: String(rawS.createdAt || now)
          };
          if (idx >= 0) students[idx] = entry;
          else students.push(entry);
          restoredStudents++;
        }
        saveStudents(students);
      }

      if (rawPortal) {
        const pOnline = rawPortal.manualOnline !== undefined ? Boolean(rawPortal.manualOnline) : Boolean(rawPortal.online);
        const pDur = Math.max(0, Number(rawPortal.durationMinutes || 0) || 0);
        const pUntil = rawPortal.onlineUntil ? String(rawPortal.onlineUntil) : null;
        localStorage.setItem(
          KEYS.PORTAL,
          JSON.stringify({
            online: pOnline,
            manualOnline: pOnline,
            durationMinutes: pDur,
            onlineUntil: pUntil,
            message: String(rawPortal.message || '').trim() || 'Practice Portal is currently turned OFF by SURAJ PRAJAPATI.'
          })
        );
      }

      const cloudPublished = await markDirtyAndMaybeAutoPublish();
      return {
        ok: true,
        mode,
        cloudPublished,
        counts: { passages: restoredPassages, students: restoredStudents, institutes: restoredInstitutes }
      };
    }

    if (method === 'POST' && pathname === '/api/admin/portal-status') {
      const isOnline = Boolean(body.online);
      const rawDur = body.durationMinutes === undefined ? 0 : Math.round(Number(body.durationMinutes));
      const durationMinutes = Number.isFinite(rawDur) && rawDur > 0 ? Math.min(10080, rawDur) : 0;
      let onlineUntil = null;
      if (isOnline) {
        if (body.onlineUntil) {
          onlineUntil = String(body.onlineUntil);
        } else if (durationMinutes > 0) {
          onlineUntil = new Date(Date.now() + durationMinutes * 60 * 1000).toISOString();
        }
      }
      const stored = {
        online: isOnline,
        manualOnline: isOnline,
        durationMinutes,
        onlineUntil,
        message: String(body.message || '').trim() || 'Practice Portal is currently turned OFF by SURAJ PRAJAPATI. Please check back later.'
      };
      localStorage.setItem(KEYS.PORTAL, JSON.stringify(stored));
      const cloudPublished = await markDirtyAndMaybeAutoPublish();
      return { ...getPortal(), cloudPublished };
    }

    if (method === 'POST' && pathname === '/api/admin/change-password') {
      const creds = getAdminCreds();
      const curHash = await sha256Hex(body.currentPassword || '');
      if (curHash !== creds.passwordHash) throw new Error('Current password is incorrect.');
      const nextUser = String(body.newUsername || '').trim() || creds.username;
      const nextPwd = String(body.newPassword || '');
      if (nextUser.length < 3) throw new Error('New User ID must be at least 3 characters.');
      if (nextPwd && nextPwd.length < 4) throw new Error('New password must be at least 4 characters.');
      const nextHash = nextPwd ? await sha256Hex(nextPwd) : creds.passwordHash;
      saveAdminCreds({ username: nextUser, passwordHash: nextHash });
      return { ok: true, username: nextUser };
    }

    if (method === 'GET' && pathname === '/api/admin/institutes') {
      return { institutes: await ensureInstitutesLoaded() };
    }

    const instMatch = pathname.match(/^\/api\/admin\/institutes\/([A-Za-z0-9_-]+)$/);
    if (method === 'PUT' && instMatch) {
      const instId = instMatch[1].toUpperCase();
      const list = await ensureInstitutesLoaded();
      const idx = list.findIndex((i) => i.id === instId);
      if (idx === -1) throw new Error('Institute not found.');
      list[idx] = {
        ...list[idx],
        name: String(body.name ?? list[idx].name).trim(),
        address: String(body.address ?? list[idx].address).trim(),
        photoData: body.photoData !== undefined ? String(body.photoData) : list[idx].photoData,
        updatedAt: new Date().toISOString()
      };
      localStorage.setItem(KEYS.INSTITUTES, JSON.stringify(list));
      const cloudPublished = await markDirtyAndMaybeAutoPublish();
      return { institute: list[idx], cloudPublished };
    }

    if (method === 'GET' && pathname === '/api/admin/students') {
      const inst = (u.searchParams.get('instituteId') || '').toUpperCase();
      const q = (u.searchParams.get('q') || '').trim().toLowerCase();
      const list = (await ensureStudentsLoaded())
        .map((s) => ({
          ...s,
          practiceMinutes: Number(s.practiceMinutes) || 7,
          dailyAccessMinutes: Number(s.dailyAccessMinutes) || 0,
          subjects: parseSubjects(s.subjects)
        }))
        .filter((s) => {
          if (inst && s.instituteId !== inst) return false;
          if (q && !s.studentId.toLowerCase().includes(q) && !s.fullName.toLowerCase().includes(q)) return false;
          return true;
        });
      return { students: list };
    }

    if (method === 'POST' && pathname === '/api/admin/students') {
      const list = await ensureStudentsLoaded();
      const stuId = String(body.studentId || '').trim().toUpperCase();
      const fullName = String(body.fullName || '').trim();
      const instId = String(body.instituteId || '').trim().toUpperCase();
      const pwd = String(body.password || '');
      const subjects = normalizeSubjects(body.subjects);
      const practiceMinutes = Math.round(Number(body.practiceMinutes ?? 7));
      const dailyAccessMinutes = Math.max(0, Math.min(1440, Math.round(Number(body.dailyAccessMinutes ?? 0) || 0)));
      if (stuId.length < 3 || !fullName || pwd.length < 4) throw new Error('Valid Student ID, Name & Password required.');
      if (subjects.length === 0) throw new Error('Select at least one subject for this student.');
      if (!Number.isFinite(practiceMinutes) || practiceMinutes < 1 || practiceMinutes > 180) {
        throw new Error('Practice time must be between 1 and 180 minutes.');
      }
      if (list.some((s) => s.studentId.toUpperCase() === stuId)) throw new Error(`Student ID "${stuId}" already exists.`);
      const nextId = list.length ? Math.max(...list.map((s) => s.id)) + 1 : 1;
      const item = {
        id: nextId,
        studentId: stuId,
        fullName,
        instituteId: instId,
        passwordSha256: await sha256Hex(pwd),
        practiceMinutes,
        dailyAccessMinutes,
        subjects,
        isActive: body.isActive === undefined ? 1 : body.isActive ? 1 : 0,
        createdAt: new Date().toISOString()
      };
      list.unshift(item);
      saveStudents(list);
      const cloudPublished = await markDirtyAndMaybeAutoPublish();
      return { student: item, cloudPublished };
    }

    if (method === 'POST' && pathname === '/api/admin/students/bulk') {
      const list = await ensureStudentsLoaded();
      const items = Array.isArray(body.students) ? body.students : [];
      const mode = body.mode === 'update' ? 'update' : 'skip';
      let inserted = 0;
      let updated = 0;
      let skipped = 0;
      const errors = [];
      let nextId = list.length ? Math.max(...list.map((s) => s.id)) + 1 : 1;
      for (let idx = 0; idx < items.length; idx++) {
        const raw = items[idx] || {};
        const stuId = String(raw.studentId || '').trim().toUpperCase();
        const fullName = String(raw.fullName || '').trim();
        const instId = String(raw.instituteId || 'SAMARTH').trim().toUpperCase();
        const pwd = String(raw.password || '');
        const subjects = normalizeSubjects(raw.subjects);
        const dailyAccessMinutes = Math.max(0, Math.min(1440, Math.round(Number(raw.dailyAccessMinutes ?? 0) || 0)));
        if (stuId.length < 3 || !fullName || subjects.length === 0) {
          errors.push(`Row ${idx + 1}: Invalid student fields.`);
          continue;
        }
        const existingIdx = list.findIndex((s) => s.studentId.toUpperCase() === stuId);
        if (existingIdx !== -1) {
          if (mode !== 'update') { skipped++; continue; }
          list[existingIdx] = {
            ...list[existingIdx],
            fullName,
            instituteId: instId,
            passwordSha256: pwd.length >= 4 ? await sha256Hex(pwd) : list[existingIdx].passwordSha256,
            subjects,
            dailyAccessMinutes,
            isActive: raw.isActive === undefined ? 1 : raw.isActive ? 1 : 0
          };
          updated++;
          continue;
        }
        if (pwd.length < 4) { errors.push(`Row ${idx + 1} (${stuId}): Password min 4 chars.`); continue; }
        list.unshift({
          id: nextId++,
          studentId: stuId,
          fullName,
          instituteId: instId,
          passwordSha256: await sha256Hex(pwd),
          practiceMinutes: 7,
          dailyAccessMinutes,
          subjects,
          isActive: raw.isActive === undefined ? 1 : raw.isActive ? 1 : 0,
          createdAt: new Date().toISOString()
        });
        inserted++;
      }
      saveStudents(list);
      const cloudPublished = await markDirtyAndMaybeAutoPublish();
      return { ok: true, inserted, updated, skipped, errors, cloudPublished };
    }

    const stuMatch = pathname.match(/^\/api\/admin\/students\/(\d+)$/);
    if (stuMatch) {
      const id = Number(stuMatch[1]);
      const list = await ensureStudentsLoaded();
      const idx = list.findIndex((s) => s.id === id);
      if (idx === -1) throw new Error('Student not found.');
      if (method === 'PUT') {
        const subjects = body.subjects !== undefined ? normalizeSubjects(body.subjects) : parseSubjects(list[idx].subjects);
        const practiceMinutes = body.practiceMinutes !== undefined ? Math.round(Number(body.practiceMinutes)) : Number(list[idx].practiceMinutes) || 7;
        const dailyAccessMinutes = body.dailyAccessMinutes !== undefined ? Math.max(0, Math.min(1440, Math.round(Number(body.dailyAccessMinutes) || 0))) : Number(list[idx].dailyAccessMinutes) || 0;
        if (subjects.length === 0) throw new Error('Select at least one subject for this student.');
        if (!Number.isFinite(practiceMinutes) || practiceMinutes < 1 || practiceMinutes > 180) {
          throw new Error('Practice time must be between 1 and 180 minutes.');
        }
        const nextHash = body.password ? await sha256Hex(String(body.password)) : list[idx].passwordSha256 || (list[idx].password ? await sha256Hex(list[idx].password) : '8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92');
        list[idx] = {
          id: list[idx].id,
          studentId: list[idx].studentId,
          fullName: String(body.fullName ?? list[idx].fullName).trim(),
          instituteId: String(body.instituteId ?? list[idx].instituteId).trim().toUpperCase(),
          passwordSha256: nextHash,
          practiceMinutes,
          dailyAccessMinutes,
          subjects,
          isActive: body.isActive === undefined ? list[idx].isActive : body.isActive ? 1 : 0,
          createdAt: list[idx].createdAt
        };
        saveStudents(list);
        const cloudPublished = await markDirtyAndMaybeAutoPublish();
        return { student: list[idx], cloudPublished };
      }
      if (method === 'DELETE') {
        list.splice(idx, 1);
        saveStudents(list);
        const cloudPublished = await markDirtyAndMaybeAutoPublish();
        return { ok: true, cloudPublished };
      }
    }

    if (method === 'GET' && pathname === '/api/admin/passages') {
      const passages = await ensurePassagesLoaded();
      const q = (u.searchParams.get('q') || '').trim().toLowerCase();
      const lang = u.searchParams.get('language');
      const speed = u.searchParams.get('speed');
      return {
        passages: passages.filter((p) => {
          if (lang && p.language !== lang) return false;
          if (speed && Number(p.speed) !== Number(speed)) return false;
          if (q && !p.title.toLowerCase().includes(q) && !p.content.toLowerCase().includes(q)) return false;
          return true;
        })
      };
    }

    if (method === 'POST' && pathname === '/api/admin/passages') {
      const passages = await ensurePassagesLoaded();
      const nextId = passages.length ? Math.max(...passages.map((p) => p.id)) + 1 : 1;
      const now = new Date().toISOString();
      const item = {
        id: nextId,
        title: String(body.title || '').trim(),
        language: body.language,
        speed: Number(body.speed),
        content: String(body.content || ''),
        wordCount: countWords(body.content),
        isActive: body.isActive ? 1 : 0,
        createdAt: now,
        updatedAt: now
      };
      if (!item.title || !item.content.trim()) throw new Error('Title and content are required.');
      passages.unshift(item);
      savePassages(passages);
      const cloudPublished = await markDirtyAndMaybeAutoPublish();
      return { passage: item, cloudPublished };
    }

    if (method === 'POST' && pathname === '/api/admin/passages/bulk') {
      const passages = await ensurePassagesLoaded();
      let nextId = passages.length ? Math.max(...passages.map((p) => p.id)) + 1 : 1;
      const now = new Date().toISOString();
      let inserted = 0;
      for (const raw of body.passages || []) {
        if (!raw || !String(raw.title || '').trim() || !String(raw.content || '').trim()) continue;
        passages.unshift({
          id: nextId++,
          title: String(raw.title).trim(),
          language: raw.language || 'eng',
          speed: Number(raw.speed || 30),
          content: String(raw.content),
          wordCount: countWords(raw.content),
          isActive: raw.isActive === undefined ? 1 : raw.isActive ? 1 : 0,
          createdAt: now,
          updatedAt: now
        });
        inserted++;
      }
      savePassages(passages);
      const cloudPublished = await markDirtyAndMaybeAutoPublish();
      return { inserted, errors: [], cloudPublished };
    }

    const pMatch = pathname.match(/^\/api\/admin\/passages\/(\d+)$/);
    if (pMatch) {
      const id = Number(pMatch[1]);
      const passages = await ensurePassagesLoaded();
      const idx = passages.findIndex((p) => p.id === id);
      if (idx === -1) throw new Error('Passage not found.');
      if (method === 'PUT') {
        passages[idx] = {
          ...passages[idx],
          title: String(body.title || '').trim(),
          language: body.language,
          speed: Number(body.speed),
          content: String(body.content || ''),
          wordCount: countWords(body.content),
          isActive: body.isActive ? 1 : 0,
          updatedAt: new Date().toISOString()
        };
        savePassages(passages);
        const cloudPublished = await markDirtyAndMaybeAutoPublish();
        return { passage: passages[idx], cloudPublished };
      }
      if (method === 'DELETE') {
        passages.splice(idx, 1);
        savePassages(passages);
        const cloudPublished = await markDirtyAndMaybeAutoPublish();
        return { ok: true, cloudPublished };
      }
    }

    if (method === 'GET' && pathname === '/api/admin/attempts') {
      const inst = (u.searchParams.get('instituteId') || '').toUpperCase();
      return { attempts: getAttempts().filter((a) => !inst || a.institute === inst) };
    }

    if (method === 'GET' && pathname === '/api/admin/notifications') {
      return { notifications: [] };
    }
  }

  throw new Error(`Unsupported request: ${pathname}`);
}

export function formatInr(amount) {
  const num = Math.max(0, Math.round(Number(amount) || 0));
  return `₹${num.toLocaleString('en-IN')}`;
}

export function compressImageToDataUrl(file, maxDim = 240) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.84));
      };
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(file);
  });
}

export function buildOfficialReceiptHtml(student, institute = {}) {
  const fees = student.fees || {};
  const instName = institute.name || student.instituteName || student.instituteId || 'Typing Institute';
  const instAddr = institute.address || student.instituteAddress || '';
  const instLogo = institute.photoData || student.institutePhoto || '';
  const stuPhoto = student.photoData || '';
  const receiptDate = fees.receiptDate
    ? new Date(fees.receiptDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    : new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  const installments = Array.isArray(fees.installments) ? fees.installments : [];
  const rowsHtml =
    installments.length > 0
      ? installments
          .map(
            (inst) => `
          <tr>
            <td>Installment #${inst.installmentNo}</td>
            <td>${escapeHtml(new Date(inst.paidAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }))}</td>
            <td>${escapeHtml(inst.paymentMode || 'Cash')}</td>
            <td>${escapeHtml(inst.note || '-')}</td>
            <td style="text-align:right;font-weight:700;">${formatInr(inst.amount)}</td>
          </tr>
        `
          )
          .join('')
      : '<tr><td colspan="5" style="text-align:center;color:#64748b;">No installment records.</td></tr>';

  return `
    <div class="receipt-paper">
      <div class="receipt-header">
        <div style="display:flex;align-items:center;gap:12px;">
          ${instLogo ? `<img src="${escapeHtml(instLogo)}" alt="Institute Logo" style="width:58px;height:58px;border-radius:10px;object-fit:cover;border:1px solid #cbd5e1;" />` : ''}
          <div>
            <div style="font-size:18px;font-weight:800;color:#1e3a8a;">${escapeHtml(instName)}</div>
            <div style="font-size:12px;color:#475569;">${escapeHtml(instAddr)}</div>
            <div style="font-size:11px;color:#64748b;margin-top:2px;">OFFICIAL CLASS FEES RECEIPT • Developer by SURAJ PRAJAPATI</div>
          </div>
        </div>
        <div style="text-align:right;">
          <div class="receipt-badge-paid">PAID IN FULL</div>
          <div style="font-size:13px;font-weight:700;margin-top:6px;">Receipt No: <code>${escapeHtml(fees.receiptNumber || '-')}</code></div>
          <div style="font-size:12px;color:#475569;">Receipt Date: ${escapeHtml(receiptDate)}</div>
        </div>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;gap:14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;margin-bottom:14px;flex-wrap:wrap;">
        <div style="display:flex;align-items:center;gap:12px;">
          ${stuPhoto ? `<img src="${escapeHtml(stuPhoto)}" alt="Student Photo" style="width:56px;height:56px;border-radius:50%;object-fit:cover;border:2px solid #93c5fd;" />` : ''}
          <div>
            <div style="font-size:12px;color:#64748b;">Received with thanks from</div>
            <div style="font-size:16px;font-weight:800;">${escapeHtml(student.fullName)} <span style="font-size:13px;font-weight:600;color:#475569;">(${escapeHtml(student.studentId)})</span></div>
            <div style="font-size:12px;color:#475569;margin-top:2px;">Subjects: ${escapeHtml((student.subjects || []).map(formatSubjectLabel).join(', '))}</div>
          </div>
        </div>
        <div style="text-align:right;">
          <div style="font-size:12px;color:#64748b;">Total Fees Paid</div>
          <div style="font-size:22px;font-weight:800;color:#15803d;">${formatInr(fees.paidFees)}</div>
        </div>
      </div>

      <div class="result-table-wrap">
        <table class="table table-left" style="font-size:13px;">
          <thead>
            <tr>
              <th>Installment</th>
              <th>Date</th>
              <th>Mode</th>
              <th>Note</th>
              <th style="text-align:right;">Amount</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
            <tr style="background:#f8fafc;font-weight:700;">
              <td colspan="4" style="text-align:right;">Total Course Fees: ${formatInr(fees.totalFees)} &nbsp;|&nbsp; Remaining: ₹0 &nbsp;|&nbsp; Total Paid:</td>
              <td style="text-align:right;color:#15803d;">${formatInr(fees.paidFees)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:flex-end;margin-top:18px;font-size:12px;color:#475569;flex-wrap:wrap;gap:12px;">
        <div>Installments Recorded: <strong>${fees.installmentCount || installments.length}</strong> / ${fees.maxInstallments || 5}</div>
        <div style="text-align:right;">
          <div style="font-weight:700;color:#0f172a;">Authorized Signatory — ${escapeHtml(instName)}</div>
          <div>SURAJ PRAJAPATI • GCC-TBC Typing Institute Portal</div>
        </div>
      </div>
    </div>
  `;
}

export function downloadOfficialReceiptHtml(student, institute = {}) {
  const receiptNo = student.fees?.receiptNumber || student.studentId || 'receipt';
  const htmlDoc = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8" />
<title>Fees Receipt ${escapeHtml(receiptNo)}</title>
<style>
  body { font-family: Arial, sans-serif; margin: 24px; color: #0f172a; }
  .receipt-paper { border: 2px solid #1e3a8a; border-radius: 10px; padding: 20px; max-width: 780px; margin: 0 auto; }
  .receipt-header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #e2e8f0; padding-bottom: 14px; margin-bottom: 14px; }
  .receipt-badge-paid { display: inline-block; border: 2px solid #15803d; color: #15803d; background: #dcfce7; padding: 4px 12px; border-radius: 999px; font-weight: 800; font-size: 12px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
  th { background: #f1f5f9; }
</style></head><body>${buildOfficialReceiptHtml(student, institute)}</body></html>`;
  const blob = new Blob([htmlDoc], { type: 'text/html;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `Fees-Receipt-${receiptNo}.html`;
  a.click();
}
