const CURATED_UNIVERSITIES = [
  {
    id: 'mit-us',
    name: 'Massachusetts Institute of Technology',
    country: 'United States',
    city: 'Cambridge, MA',
    website: 'https://www.mit.edu/',
    type: 'Private Research',
    highlights: 'World-leading institution in engineering, computer science, AI, and physical sciences.',
    courses: ['BSc Computer Science & Engineering', 'MSc Electrical Engineering & CS', 'MBA Sloan', 'MEng Artificial Intelligence', 'PhD Data, Systems & Society']
  },
  {
    id: 'stanford-us',
    name: 'Stanford University',
    country: 'United States',
    city: 'Stanford, CA',
    website: 'https://www.stanford.edu/',
    type: 'Private Research',
    highlights: 'Located in Silicon Valley with premier programs in computing, entrepreneurship, and bioengineering.',
    courses: ['MS Computer Science', 'MS Data Science', 'BS Symbolic Systems', 'MBA Graduate School of Business', 'MS Bioengineering']
  },
  {
    id: 'harvard-us',
    name: 'Harvard University',
    country: 'United States',
    city: 'Cambridge, MA',
    website: 'https://www.harvard.edu/',
    type: 'Private Ivy League',
    highlights: 'Renowned across arts, sciences, medicine, public policy, law, and business.',
    courses: ['BA Economics', 'MS Data Science', 'Master in Public Policy', 'MBA', 'PhD Biological Sciences']
  },
  {
    id: 'cmu-us',
    name: 'Carnegie Mellon University',
    country: 'United States',
    city: 'Pittsburgh, PA',
    website: 'https://www.cmu.edu/',
    type: 'Private Research',
    highlights: 'Top-ranked globally for robotics, machine learning, cybersecurity, and software engineering.',
    courses: ['MS Machine Learning', 'MS Software Engineering', 'MS Robotics', 'BS Computer Science', 'MISM Information Systems']
  },
  {
    id: 'ucb-us',
    name: 'University of California, Berkeley',
    country: 'United States',
    city: 'Berkeley, CA',
    website: 'https://www.berkeley.edu/',
    type: 'Public Research',
    highlights: 'Premier public research university with top programs in EECS, data science, and Haas business.',
    courses: ['BS Electrical Engineering & CS', 'Master of Information and Data Science', 'MEng Mechanical Engineering', 'MBA Haas']
  },
  {
    id: 'oxford-uk',
    name: 'University of Oxford',
    country: 'United Kingdom',
    city: 'Oxford',
    website: 'https://www.ox.ac.uk/',
    type: 'Public Collegiate',
    highlights: 'Historic collegiate university offering tutorial-based undergraduate and graduate research degrees.',
    courses: ['MSc Computer Science', 'MSc Social Data Science', 'BA Philosophy, Politics & Economics', 'MSc Financial Economics', 'DPhil Engineering Science']
  },
  {
    id: 'cambridge-uk',
    name: 'University of Cambridge',
    country: 'United Kingdom',
    city: 'Cambridge',
    website: 'https://www.cam.ac.uk/',
    type: 'Public Collegiate',
    highlights: 'Global center for natural sciences, engineering, mathematics, and technology innovation.',
    courses: ['MPhil Machine Learning & Machine Intelligence', 'MEng Engineering', 'BA Natural Sciences', 'MPhil Advanced Computer Science', 'MBA Judge Business School']
  },
  {
    id: 'imperial-uk',
    name: 'Imperial College London',
    country: 'United Kingdom',
    city: 'London',
    website: 'https://www.imperial.ac.uk/',
    type: 'Public STEM',
    highlights: 'Focused exclusively on science, engineering, medicine, and business in central London.',
    courses: ['MSc Computing (AI & ML)', 'MSc Business Analytics', 'MEng Aeronautical Engineering', 'MSc Financial Technology']
  },
  {
    id: 'ucl-uk',
    name: 'University College London',
    country: 'United Kingdom',
    city: 'London',
    website: 'https://www.ucl.ac.uk/',
    type: 'Public Research',
    highlights: 'Multidisciplinary London powerhouse strong in AI, architecture, economics, and biomedical sciences.',
    courses: ['MSc Data Science & Machine Learning', 'BSc Computer Science', 'MSc Urban Design', 'MSc Computational Finance']
  },
  {
    id: 'edinburgh-uk',
    name: 'University of Edinburgh',
    country: 'United Kingdom',
    city: 'Edinburgh',
    website: 'https://www.ed.ac.uk/',
    type: 'Public Research',
    highlights: 'Home to one of Europe’s largest informatics and AI research hubs.',
    courses: ['MSc Artificial Intelligence', 'MSc Data Science', 'BSc Informatics', 'MSc Cyber Security, Privacy & Trust']
  },
  {
    id: 'utoronto-ca',
    name: 'University of Toronto',
    country: 'Canada',
    city: 'Toronto, ON',
    website: 'https://www.utoronto.ca/',
    type: 'Public Research',
    highlights: 'Canada’s top research university and pioneer in deep learning and biomedical research.',
    courses: ['MScAC Applied Computing', 'BSc Computer Science', 'MEng Industrial Engineering', 'MBA Rotman', 'MSc Biostatistics']
  },
  {
    id: 'ubc-ca',
    name: 'University of British Columbia',
    country: 'Canada',
    city: 'Vancouver, BC',
    website: 'https://www.ubc.ca/',
    type: 'Public Research',
    highlights: 'Scenic coastal campus known for sustainability, computer science, forestry, and commerce.',
    courses: ['Master of Data Science', 'BSc Computer Science', 'MEng Clean Energy Engineering', 'BCom Sauder']
  },
  {
    id: 'waterloo-ca',
    name: 'University of Waterloo',
    country: 'Canada',
    city: 'Waterloo, ON',
    website: 'https://uwaterloo.ca/',
    type: 'Public Research',
    highlights: 'Famous for co-operative education programs and deep industry ties in software and engineering.',
    courses: ['BCS Computer Science (Co-op)', 'MMath Data Science', 'BEng Software Engineering', 'MEng Electrical & Computer Engineering']
  },
  {
    id: 'mcgill-ca',
    name: 'McGill University',
    country: 'Canada',
    city: 'Montreal, QC',
    website: 'https://www.mcgill.ca/',
    type: 'Public Research',
    highlights: 'Internationally diverse research university in Montreal excelling in medicine, AI, and law.',
    courses: ['MSc Computer Science', 'BEng Software Engineering', 'BSc Neuroscience', 'MBA Desautels']
  },
  {
    id: 'tum-de',
    name: 'Technical University of Munich',
    country: 'Germany',
    city: 'Munich',
    website: 'https://www.tum.de/en/',
    type: 'Public Technical',
    highlights: 'Germany’s leading technical university with low/no tuition for most public programs and strong industry ties.',
    courses: ['MSc Informatics', 'MSc Data Engineering & Analytics', 'MSc Robotics, Cognition, Intelligence', 'MSc Management & Technology']
  },
  {
    id: 'rwth-de',
    name: 'RWTH Aachen University',
    country: 'Germany',
    city: 'Aachen',
    website: 'https://www.rwth-aachen.de/',
    type: 'Public Technical',
    highlights: 'Renowned for mechanical, automotive, electrical engineering, and computer science.',
    courses: ['MSc Data Science', 'MSc Computer Science', 'MSc Automotive Engineering', 'MSc Production Systems Engineering']
  },
  {
    id: 'lmu-de',
    name: 'LMU Munich',
    country: 'Germany',
    city: 'Munich',
    website: 'https://www.lmu.de/en/',
    type: 'Public Research',
    highlights: 'Top comprehensive German university strong in sciences, economics, humanities, and data science.',
    courses: ['MSc Data Science', 'MSc Statistics & Data Science', 'MSc Economics', 'MSc Neurosciences']
  },
  {
    id: 'unimelb-au',
    name: 'University of Melbourne',
    country: 'Australia',
    city: 'Melbourne, VIC',
    website: 'https://www.unimelb.edu.au/',
    type: 'Public Research',
    highlights: 'Australia’s leading comprehensive university with strong post-study work opportunities.',
    courses: ['Master of Data Science', 'Master of Information Technology', 'Bachelor of Science', 'Master of Engineering']
  },
  {
    id: 'unsw-au',
    name: 'UNSW Sydney',
    country: 'Australia',
    city: 'Sydney, NSW',
    website: 'https://www.unsw.edu.au/',
    type: 'Public Research',
    highlights: 'Known for engineering, solar energy, cybersecurity, and business.',
    courses: ['Master of Information Technology', 'BEng Software Engineering', 'Master of Data Science & Decisions', 'Master of Finance']
  },
  {
    id: 'usyd-au',
    name: 'University of Sydney',
    country: 'Australia',
    city: 'Sydney, NSW',
    website: 'https://www.sydney.edu.au/',
    type: 'Public Research',
    highlights: 'Historic Australian university excelling in health sciences, computing, and commerce.',
    courses: ['Master of Computer Science', 'Master of Data Science', 'Bachelor of Advanced Computing', 'Master of Commerce']
  },
  {
    id: 'anu-au',
    name: 'Australian National University',
    country: 'Australia',
    city: 'Canberra, ACT',
    website: 'https://www.anu.edu.au/',
    type: 'Public Research',
    highlights: 'Research-intensive national university strong in computing, policy, and astronomy.',
    courses: ['Master of Computing', 'Master of Machine Learning & Computer Vision', 'Bachelor of Advanced Computing (Hons)', 'Master of Public Policy']
  },
  {
    id: 'nus-sg',
    name: 'National University of Singapore',
    country: 'Singapore',
    city: 'Singapore',
    website: 'https://nus.edu.sg/',
    type: 'Public Research',
    highlights: 'Asia’s premier university with world-class programs in computing, business, and engineering.',
    courses: ['MSc Computer Science', 'MSc Data Science & Machine Learning', 'BComp Computer Science', 'MBA NUS Business School']
  },
  {
    id: 'ntu-sg',
    name: 'Nanyang Technological University',
    country: 'Singapore',
    city: 'Singapore',
    website: 'https://www.ntu.edu.sg/',
    type: 'Public Research',
    highlights: 'Global leader in AI, materials science, robotics, and smart-campus innovation.',
    courses: ['MSc Artificial Intelligence', 'MSc Data Science', 'BEng Computer Science', 'MSc Cyber Security']
  },
  {
    id: 'eth-ch',
    name: 'ETH Zurich',
    country: 'Switzerland',
    city: 'Zurich',
    website: 'https://ethz.ch/en.html',
    type: 'Public Technical',
    highlights: 'Continental Europe’s top STEM university with modest tuition and world-class research.',
    courses: ['MSc Computer Science', 'MSc Data Science', 'MSc Robotics, Systems & Control', 'MSc Quantitative Finance']
  },
  {
    id: 'epfl-ch',
    name: 'EPFL (École Polytechnique Fédérale de Lausanne)',
    country: 'Switzerland',
    city: 'Lausanne',
    website: 'https://www.epfl.ch/en/',
    type: 'Public Technical',
    highlights: 'Leading European engineering and life sciences institute on Lake Geneva.',
    courses: ['MSc Data Science', 'MSc Computer Science', 'MSc Cyber Security', 'MSc Life Sciences Engineering']
  },
  {
    id: 'tudelft-nl',
    name: 'Delft University of Technology (TU Delft)',
    country: 'Netherlands',
    city: 'Delft',
    website: 'https://www.tudelft.nl/en/',
    type: 'Public Technical',
    highlights: 'Top Dutch engineering university known for aerospace, CS, and sustainable architecture.',
    courses: ['MSc Computer Science', 'MSc Aerospace Engineering', 'MSc Data Science & AI Technology', 'MSc Embedded Systems']
  },
  {
    id: 'uva-nl',
    name: 'University of Amsterdam',
    country: 'Netherlands',
    city: 'Amsterdam',
    website: 'https://www.uva.nl/en',
    type: 'Public Research',
    highlights: 'Vibrant international university with strong English-taught AI, business, and media programs.',
    courses: ['MSc Artificial Intelligence', 'MSc Data Science', 'BSc Econometrics & Data Science', 'MSc Business Administration']
  },
  {
    id: 'tcd-ie',
    name: 'Trinity College Dublin',
    country: 'Ireland',
    city: 'Dublin',
    website: 'https://www.tcd.ie/',
    type: 'Public Research',
    highlights: 'Ireland’s oldest university located near major European tech headquarters.',
    courses: ['MSc Computer Science (Data Science)', 'MSc Intelligent Systems', 'BA Computer Science', 'MSc Finance']
  },
  {
    id: 'ucd-ie',
    name: 'University College Dublin',
    country: 'Ireland',
    city: 'Dublin',
    website: 'https://www.ucd.ie/',
    type: 'Public Research',
    highlights: 'Largest university in Ireland offering strong graduate pathways in computing and business.',
    courses: ['MSc Computer Science (Negotiated Learning)', 'MSc Data & Computational Science', 'MSc Business Analytics', 'BSc Computer Science']
  },
  {
    id: 'iitb-in',
    name: 'Indian Institute of Technology Bombay',
    country: 'India',
    city: 'Mumbai',
    website: 'https://www.iitb.ac.in/',
    type: 'Public Technical',
    highlights: 'Premier Indian institute of technology recognized globally for computer science, engineering, and design.',
    courses: ['BTech Computer Science & Engineering', 'MTech Artificial Intelligence & Data Science', 'MDes Interaction Design', 'MBA SJMSOM']
  },
  {
    id: 'iisc-in',
    name: 'Indian Institute of Science (IISc)',
    country: 'India',
    city: 'Bengaluru',
    website: 'https://iisc.ac.in/',
    type: 'Public Research',
    highlights: 'India’s top-ranked scientific and engineering research institute.',
    courses: ['MTech Artificial Intelligence', 'MTech Computational & Data Science', 'BSc (Research)', 'PhD Computer Science & Automation']
  },
  {
    id: 'utokyo-jp',
    name: 'The University of Tokyo',
    country: 'Japan',
    city: 'Tokyo',
    website: 'https://www.u-tokyo.ac.jp/en/',
    type: 'Public Research',
    highlights: 'Japan’s leading research university offering English-track graduate engineering and policy programs.',
    courses: ['MEng Information Science & Technology', 'MSc Creative Informatics', 'Master of Public Policy', 'PhD Robotics']
  },
  {
    id: 'kth-se',
    name: 'KTH Royal Institute of Technology',
    country: 'Sweden',
    city: 'Stockholm',
    website: 'https://www.kth.se/en',
    type: 'Public Technical',
    highlights: 'Scandinavia’s largest technical university focused on sustainability, ICT, and engineering.',
    courses: ['MSc Machine Learning', 'MSc Computer Science', 'MSc Sustainable Energy Engineering', 'MSc Software Engineering of Distributed Systems']
  },
  {
    id: 'kaist-kr',
    name: 'KAIST',
    country: 'South Korea',
    city: 'Daejeon',
    website: 'https://www.kaist.ac.kr/en/',
    type: 'Public Research',
    highlights: 'Korea’s premier science and technology university with strong English-language STEM instruction.',
    courses: ['MS School of Computing', 'MS AI Graduate School', 'BS Computer Science', 'MS Robotics']
  },
  {
    id: 'psl-fr',
    name: 'Université PSL',
    country: 'France',
    city: 'Paris',
    website: 'https://psl.eu/en',
    type: 'Public Collegiate',
    highlights: 'Top French research federation uniting Mines Paris, Dauphine, and ENS.',
    courses: ['MSc AI, Systems & Data', 'Master Quantitative Economics', 'Engineering Cycle Mines Paris', 'PhD Computer Science']
  }
];

const { searchGlobalInstitutions, normalizeType } = require('./institutions');

const remoteCache = new Map();
const CACHE_TTL_MS = 10 * 60 * 1000;
const LAST_VERIFIED_DATE = '2026-12';

const PUBLIC_LOW_FEE_COUNTRIES = new Set(['Germany', 'Norway', 'Finland', 'Austria', 'France']);

function enrichUniversity(raw) {
  const country = String(raw.country || 'International').trim();
  const type = normalizeType(raw.type || '', raw.name || '');
  const courses = Array.isArray(raw.courses) && raw.courses.length
    ? raw.courses
    : ['Undergraduate Programmes', 'Postgraduate / Master’s Programmes', 'Research & Doctoral Degrees'];
  const specializations = Array.isArray(raw.specializations) && raw.specializations.length
    ? raw.specializations
    : courses.slice(0, 5);

  let tuitionTier = raw.tuitionTier || 'Verify on Official Website';
  let tuitionNote = raw.tuitionNote || '';
  if (!tuitionNote) {
    if (PUBLIC_LOW_FEE_COUNTRIES.has(country) && String(type).toLowerCase().includes('public')) {
      tuitionTier = 'Public / Low Tuition Region';
      tuitionNote = `Public institutions in ${country} typically offer low administrative fees or reduced tuition depending on residency/region. Verify exact international fees on the official website.`;
    } else {
      tuitionNote = 'Tuition varies by programme, degree level, and residency. Check the official university fees page.';
    }
  }

  return {
    ...raw,
    country,
    state: String(raw.state || '').trim(),
    city: String(raw.city || '').trim(),
    type,
    courses,
    specializations,
    tuitionTier,
    tuitionNote,
    eligibilityNote:
      raw.eligibilityNote ||
      'Verify minimum GPA, prerequisite subjects, and English/standardized test cutoffs on the official admissions portal.',
    scholarshipNote:
      raw.scholarshipNote ||
      'Check institutional financial aid pages and the EduTrack Scholarship Directory for matching government/international awards.',
    deadlineNote:
      raw.deadlineNote ||
      'Intake cycles and application deadlines vary by course; verify on official admissions website.',
    lastVerifiedAt: raw.lastVerifiedAt || LAST_VERIFIED_DATE
  };
}

function matchesFilters(uni, { q = '', country = '', state = '', city = '', type = '', course = '', tuitionTier = '' }) {
  const query = String(q || '').trim().toLowerCase();
  const countryFilter = String(country || '').trim().toLowerCase();
  const stateFilter = String(state || '').trim().toLowerCase();
  const cityFilter = String(city || '').trim().toLowerCase();
  const typeFilter = String(type || '').trim().toLowerCase();
  const courseFilter = String(course || '').trim().toLowerCase();
  const tierFilter = String(tuitionTier || '').trim().toLowerCase();

  if (countryFilter && countryFilter !== 'all' && !String(uni.country || '').toLowerCase().includes(countryFilter)) {
    return false;
  }
  if (stateFilter && !String(uni.state || '').toLowerCase().includes(stateFilter)) {
    return false;
  }
  if (cityFilter && !String(uni.city || '').toLowerCase().includes(cityFilter)) {
    return false;
  }
  if (typeFilter && typeFilter !== 'all' && !String(uni.type || '').toLowerCase().includes(typeFilter)) {
    return false;
  }
  if (tierFilter && tierFilter !== 'all' && !String(uni.tuitionTier || '').toLowerCase().includes(tierFilter)) {
    return false;
  }
  if (courseFilter) {
    const courseHay = [...(uni.courses || []), ...(uni.specializations || []), uni.highlights || ''].join(' ').toLowerCase();
    if (!courseHay.includes(courseFilter)) return false;
  }
  if (!query) return true;

  const haystack = [
    uni.name,
    uni.country,
    uni.state,
    uni.city,
    uni.type,
    uni.highlights,
    ...(uni.courses || []),
    ...(uni.specializations || [])
  ]
    .join(' ')
    .toLowerCase();

  return haystack.includes(query);
}

async function fetchHipoUniversities(q, country) {
  const query = String(q || '').trim();
  const countryFilter = String(country || '').trim();
  if (query.length < 2 && (!countryFilter || countryFilter.toLowerCase() === 'all')) {
    return [];
  }

  const key = `${query.toLowerCase()}|${countryFilter.toLowerCase()}`;
  const cached = remoteCache.get(key);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.items;
  }

  const params = new URLSearchParams();
  if (query) params.set('name', query);
  if (countryFilter && countryFilter.toLowerCase() !== 'all') {
    params.set('country', countryFilter);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(`https://universities.hipolabs.com/search?${params.toString()}`, {
      signal: controller.signal
    });
    if (!res.ok) return [];
    const data = await res.json();
    if (!Array.isArray(data)) return [];
    const items = data.slice(0, 30).map((u, idx) =>
      enrichUniversity({
        id: `hipo-${Buffer.from(`${u.name}|${u.country}`).toString('base64url').slice(0, 18)}-${idx}`,
        name: u.name,
        country: u.country || 'International',
        city: u['state-province'] || '',
        state: u['state-province'] || '',
        website: Array.isArray(u.web_pages) && u.web_pages[0] ? u.web_pages[0] : '',
        type: 'University',
        highlights: 'Verified listing from the international Hipo universities directory. Visit the official website for programme, fee, and deadline details.',
        source: 'Hipo'
      })
    );
    if (items.length > 0) remoteCache.set(key, { ts: Date.now(), items });
    return items;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function searchUniversities({
  q = '',
  country = '',
  state = '',
  city = '',
  type = '',
  course = '',
  tuitionTier = '',
  storedInstitutions = [],
  includeRemote = true
} = {}) {
  const filters = { q, country, state, city, type, course, tuitionTier };

  const storedMatches = (storedInstitutions || [])
    .filter((i) => i && i.approved !== false)
    .map((i) =>
      enrichUniversity({
        id: i.id,
        name: i.name,
        country: i.country || 'International',
        state: i.state || '',
        city: i.city || '',
        website: i.website || '',
        type: i.type || 'Higher Education Institution',
        highlights: `Institution directory record (${i.source || 'EduTrack Verified'}).`,
        courses: Array.isArray(i.courses) ? i.courses : undefined,
        source: i.source || 'EduTrack Directory'
      })
    )
    .filter((u) => matchesFilters(u, filters));

  const curatedMatches = CURATED_UNIVERSITIES.map((u) =>
    enrichUniversity({
      ...u,
      source: 'EduTrack Curated'
    })
  ).filter((u) => matchesFilters(u, filters));

  const remoteTasks = [];
  const effectiveQuery = String(q || city || state || '').trim();
  if (includeRemote) {
    if (String(q).trim().length >= 2 || (country && country !== 'all')) {
      remoteTasks.push(fetchHipoUniversities(q, country));
    } else {
      remoteTasks.push(Promise.resolve([]));
    }
    if (effectiveQuery.length >= 3) {
      remoteTasks.push(
        searchGlobalInstitutions({ q: effectiveQuery, page: 1, limit: 15, storedInstitutions: [] }).then((r) =>
          (r.items || []).map((item) =>
            enrichUniversity({
              id: item.id,
              name: item.name,
              country: item.country || 'International',
              state: item.state || '',
              city: item.city || '',
              website: item.website || '',
              type: item.type || 'Higher Education Institution',
              highlights: `Verified international institution record (${item.source}). Visit the official website for admissions and fees.`,
              source: item.source
            })
          )
        )
      );
    } else {
      remoteTasks.push(Promise.resolve([]));
    }
  }

  const [hipoRes, globalRes] = remoteTasks.length
    ? await Promise.allSettled(remoteTasks)
    : [
        { status: 'fulfilled', value: [] },
        { status: 'fulfilled', value: [] }
      ];

  const seenNames = new Set();
  const merged = [];
  const addIfNew = (item) => {
    const key = `${String(item.name || '').toLowerCase()}|${String(item.country || '').toLowerCase()}`;
    if (!item.name || seenNames.has(key)) return;
    if (!matchesFilters(item, filters)) return;
    seenNames.add(key);
    merged.push(item);
  };

  curatedMatches.forEach(addIfNew);
  storedMatches.forEach(addIfNew);
  if (globalRes.status === 'fulfilled') globalRes.value.forEach(addIfNew);
  if (hipoRes.status === 'fulfilled') hipoRes.value.forEach(addIfNew);

  return merged.slice(0, 50);
}

function getCountries() {
  const extra = ['Austria', 'Belgium', 'China', 'Denmark', 'Finland', 'India', 'Italy', 'Malaysia', 'New Zealand', 'Norway', 'Spain'];
  const set = new Set([...CURATED_UNIVERSITIES.map((u) => u.country), ...extra]);
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

module.exports = {
  CURATED_UNIVERSITIES,
  enrichUniversity,
  searchUniversities,
  getCountries
};
