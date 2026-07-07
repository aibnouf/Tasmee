// ------------------------------------------------
// 1. CONFIGURATION & STATE
// ------------------------------------------------
const QURAN_API_URL = 'https://api.alquran.cloud/v1/quran/ar';
const STORAGE_KEY = 'fullQuranData_v2';
const CACHE_EXPIRY = 7 * 24 * 60 * 60 * 1000; // 7 days

let quranVerses = []; // Flattened array: [{ surah, surahNum, verseNum, text, normText, length }]
let isQuranLoaded = false;
let recognition = null;
let isListening = false;

// DOM refs
const startBtn = document.getElementById('startBtn');
const stopBtn = document.getElementById('stopBtn');
const transcriptDiv = document.getElementById('transcript');
const statusDiv = document.getElementById('status');
const loadingBar = document.getElementById('loadingBar');
const resultBox = document.getElementById('resultBox');
const matchedVerseDiv = document.getElementById('matchedVerse');
const surahInfoDiv = document.getElementById('surahInfo');
const accPercentSpan = document.getElementById('accPercent');

// ------------------------------------------------
// 2. ARABIC NORMALIZATION (remove diacritics)
// ------------------------------------------------
function normalizeArabic(str) {
    return str
        .replace(/[\u064B-\u0652\u0670]/g, '') // Remove tashkeel
        .replace(/[أإآ]/g, 'ا') // Normalize Alef
        .replace(/ة/g, 'ه') // Ta marbuta
        .replace(/ـ/g, '') // Tatweel
        .replace(/\s+/g, ' ')
        .trim();
}

// ------------------------------------------------
// 3. LEVENSHTEIN DISTANCE (optimized)
// ------------------------------------------------
function levenshtein(a, b) {
    const lenA = a.length;
    const lenB = b.length;
    if (lenA === 0) return lenB;
    if (lenB === 0) return lenA;

    // Use the smaller string as the column to reduce memory
    const row = new Uint16Array(lenB + 1);
    for (let i = 0; i <= lenB; i++) row[i] = i;

    for (let i = 1; i <= lenA; i++) {
        let prev = i;
        const chA = a[i - 1];
        for (let j = 1; j <= lenB; j++) {
            const temp = row[j];
            const cost = (chA === b[j - 1]) ? 0 : 1;
            row[j] = Math.min(
                prev + 1,
                row[j] + 1,
                row[j - 1] + cost
            );
            prev = temp;
        }
        row[0] = i;
    }
    return row[lenB];
}

// ------------------------------------------------
// 4. LOAD QURAN FROM API OR CACHE
// ------------------------------------------------
async function loadQuran() {
    loadingBar.textContent = '⏳ Loading the entire Quran from API...';

    // Check cache
    const cached = localStorage.getItem(STORAGE_KEY);
    if (cached) {
        try {
            const data = JSON.parse(cached);
            // Check expiry
            if (Date.now() - data.timestamp < CACHE_EXPIRY) {
                quranVerses = data.verses;
                isQuranLoaded = true;
                loadingBar.textContent = '✅ Quran loaded from cache! (Full 6,000+ verses)';
                loadingBar.classList.add('loaded');
                statusDiv.textContent = '🎤 Ready. Press "Start Reciting".';
                return;
            }
        } catch (e) { /* ignore */ }
    }

    // Fetch from API
    try {
        const response = await fetch(QURAN_API_URL);
        if (!response.ok) throw new Error('Network error');
        const json = await response.json();
        if (json.code !== 200) throw new Error('API error');

        const surahs = json.data.surahs;
        const verses = [];
        for (const surah of surahs) {
            const surahName = surah.name;
            const surahNum = surah.number;
            for (const ayah of surah.ayahs) {
                const text = ayah.text;
                const normText = normalizeArabic(text);
                verses.push({
                    surah: surahName,
                    surahNum: surahNum,
                    verseNum: ayah.number,
                    text: text,
                    normText: normText,
                    length: normText.length
                });
            }
        }

        quranVerses = verses;
        isQuranLoaded = true;

        // Save to cache
        localStorage.setItem(STORAGE_KEY, JSON.stringify({
            timestamp: Date.now(),
            verses: verses
        }));

        loadingBar.textContent = `✅ Quran loaded! (${verses.length} verses ready)`;
        loadingBar.classList.add('loaded');
        statusDiv.textContent = '🎤 Ready. Press "Start Reciting".';

    } catch (error) {
        console.error('Failed to load Quran:', error);
        loadingBar.textContent = '❌ Failed to load Quran. Using limited fallback data.';
        statusDiv.textContent = '⚠️ API error. Only a few demo verses available.';
        // Minimal fallback so the app doesn't crash
        quranVerses = [
            { surah: 'Al-Fatiha', surahNum: 1, verseNum: 1, text: 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ', normText: 'بسم الله الرحمن الرحيم', length: 19 },
            { surah: 'Al-Fatiha', surahNum: 1, verseNum: 2, text: 'الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ', normText: 'الحمد لله رب العالمين', length: 20 },
            { surah: 'Al-Ikhlas', surahNum: 112, verseNum: 1, text: 'قُلْ هُوَ اللَّهُ أَحَدٌ', normText: 'قل هو الله احد', length: 12 },
        ];
        isQuranLoaded = true;
    }
}

// ------------------------------------------------
// 5. FIND BEST MATCH (Full Quran optimized)
// ------------------------------------------------
function findBestMatch(spoken) {
    const normSpoken = normalizeArabic(spoken);
    if (!normSpoken || quranVerses.length === 0) return null;

    const spokenLen = normSpoken.length;
    // Threshold: if length differs by more than 35%, skip (prevents scanning wildly different verses)
    const lengthThreshold = Math.max(spokenLen * 0.35, 4);

    let best = null;
    let bestScore = Infinity;

    // Iterate over all verses (pre-normalized)
    for (const verse of quranVerses) {
        const lenDiff = Math.abs(verse.length - spokenLen);
        if (lenDiff > lengthThreshold) continue; // Fast pre-filter

        const dist = levenshtein(normSpoken, verse.normText);
        // Penalize length difference slightly to favor similar lengths
        const score = dist + (lenDiff * 0.2);

        if (score < bestScore) {
            bestScore = score;
            best = verse;
        }
    }

    // Threshold: if distance is too high, consider no match
    if (best && bestScore > Math.max(best.length * 0.6, 10)) {
        return null;
    }
    return best;
}

// ------------------------------------------------
// 6. HIGHLIGHT DIFFERENCES (Word-level)
// ------------------------------------------------
function highlightDifferences(original, spoken) {
    const origWords = original.split(/\s+/).filter(w => w);
    const spokenWords = spoken.split(/\s+/).filter(w => w);

    const normOrig = origWords.map(w => normalizeArabic(w));
    const normSpoken = spokenWords.map(w => normalizeArabic(w));

    const result = [];
    let i = 0, j = 0;

    while (i < origWords.length || j < spokenWords.length) {
        if (i < origWords.length && j < spokenWords.length) {
            if (normOrig[i] === normSpoken[j]) {
                result.push({ text: origWords[i], status: 'correct' });
                i++; j++;
            } else {
                // Try to see if the next spoken word matches the current original (missing word)
                if (j + 1 < spokenWords.length && normOrig[i] === normSpoken[j + 1]) {
                    result.push({ text: origWords[i], status: 'missing' });
                    i++;
                } else {
                    // Check closeness via Levenshtein for a single word
                    const dist = levenshtein(normOrig[i], normSpoken[j]);
                    if (dist <= 2) {
                        result.push({ text: origWords[i], status: 'correct' });
                    } else {
                        result.push({ text: origWords[i], status: 'incorrect' });
                    }
                    i++; j++;
                }
            }
        } else if (i < origWords.length) {
            result.push({ text: origWords[i], status: 'missing' });
            i++;
        } else {
            // Extra spoken words – ignore them (we only display original verse)
            j++;
        }
    }
    return result;
}

// ------------------------------------------------
// 7. PROCESS SPOKEN TEXT
// ------------------------------------------------
function processSpokenText(text) {
    if (!isQuranLoaded) {
        statusDiv.textContent = '⏳ Quran is still loading, please wait...';
        return;
    }

    statusDiv.textContent = '🔍 Searching the entire Quran...';
    const match = findBestMatch(text);

    if (!match) {
        statusDiv.textContent = '❌ No close match found in the entire Quran. Try a different verse.';
        resultBox.classList.remove('show');
        return;
    }

    statusDiv.textContent = `✅ Matched: Surah ${match.surahNum} (${match.surah}) · Verse ${match.verseNum}`;
    resultBox.classList.add('show');

    // Display Surah info
    surahInfoDiv.textContent = `Surah ${match.surahNum}: ${match.surah} · Ayah ${match.verseNum}`;

    // Highlight differences
    const highlighted = highlightDifferences(match.text, text);
    let html = '';
    let correctCount = 0;
    for (const w of highlighted) {
        if (w.status === 'correct') {
            html += `<span class="correct">${w.text}</span> `;
            correctCount++;
        } else if (w.status === 'incorrect') {
            html += `<span class="incorrect">${w.text}</span> `;
        } else if (w.status === 'missing') {
            html += `<span class="missing">${w.text}</span> `;
        }
    }
    matchedVerseDiv.innerHTML = html;

    // Accuracy
    const total = highlighted.length;
    const acc = total > 0 ? Math.round((correctCount / total) * 100) : 0;
    accPercentSpan.textContent = `${acc}%`;
}

// ------------------------------------------------
// 8. SPEECH RECOGNITION SETUP
// ------------------------------------------------
function initSpeech() {
    if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) {
        statusDiv.textContent = '❌ Browser does not support Speech Recognition. Use Chrome/Edge.';
        startBtn.disabled = true;
        return;
    }

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    recognition = new SpeechRecognition();
    recognition.lang = 'ar-SA';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
        isListening = true;
        startBtn.disabled = true;
        stopBtn.disabled = false;
        statusDiv.textContent = '🎤 Listening... Speak clearly.';
        resultBox.classList.remove('show');
        matchedVerseDiv.innerHTML = '';
        transcriptDiv.textContent = '...';
    };

    recognition.onerror = (event) => {
        console.error('Speech error:', event.error);
        if (event.error === 'not-allowed') {
            statusDiv.textContent = '🚫 Microphone access denied.';
        } else if (event.error === 'no-speech') {
            statusDiv.textContent = '🤐 No speech detected. Try again.';
        } else {
            statusDiv.textContent = `⚠️ Error: ${event.error}`;
        }
        resetUI();
    };

    recognition.onend = () => {
        if (isListening) {
            resetUI();
            statusDiv.textContent = '⏹ Stopped listening.';
        } else {
            resetUI();
        }
    };

    recognition.onresult = (event) => {
        let interim = '';
        let final = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
            const transcript = event.results[i][0].transcript;
            if (event.results[i].isFinal) {
                final += transcript;
            } else {
                interim += transcript;
            }
        }
        const displayText = final || interim || '...';
        transcriptDiv.textContent = displayText;

        if (final) {
            processSpokenText(final);
        }
    };
}

function resetUI() {
    isListening = false;
    startBtn.disabled = false;
    stopBtn.disabled = true;
    if (recognition) {
        try { recognition.stop(); } catch (e) { /* ignore */ }
    }
}

// ------------------------------------------------
// 9. EVENT LISTENERS & INIT
// ------------------------------------------------
startBtn.addEventListener('click', () => {
    if (!isQuranLoaded) {
        statusDiv.textContent = '⏳ Waiting for Quran to load...';
        return;
    }
    if (recognition) {
        try {
            recognition.start();
        } catch (e) {
            recognition.stop();
            setTimeout(() => recognition.start(), 300);
        }
    }
});

stopBtn.addEventListener('click', () => {
    if (recognition) {
        recognition.stop();
        isListening = false;
        statusDiv.textContent = '⏹ Stopped by user.';
        resetUI();
    }
});

// Start everything
(async function init() {
    await loadQuran();
    initSpeech();
    resetUI();
    if (isQuranLoaded) {
        statusDiv.textContent = '🎤 Ready. Press "Start Reciting" and speak any Ayah.';
    }
})();
