import React, { useState, useEffect, useRef, useCallback } from 'react';

// ── State machine ─────────────────────────────────────────────────────────────
const S = {
  IDLE: 'idle',
  RECORDING: 'recording',
  LOADING: 'loading_model',
  TRANSCRIBING: 'transcribing',
  COMPLETE: 'complete',
  ERROR: 'error',
};

// ── Audio helpers ─────────────────────────────────────────────────────────────
async function decodeAndResample(blob) {
  const ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
  const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
  const ch = buf.numberOfChannels;
  const len = buf.length;
  let mono = new Float32Array(len);
  for (let c = 0; c < ch; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < len; i++) mono[i] += d[i];
  }
  if (ch > 1) for (let i = 0; i < len; i++) mono[i] /= ch;
  if (buf.sampleRate === 16000) { await ctx.close(); return mono; }
  const off = new OfflineAudioContext(1, Math.ceil(len * 16000 / buf.sampleRate), 16000);
  const src = off.createBufferSource();
  const rb = off.createBuffer(1, len, buf.sampleRate);
  rb.getChannelData(0).set(mono);
  src.buffer = rb;
  src.connect(off.destination);
  src.start(0);
  const rendered = await off.startRendering();
  await ctx.close();
  return rendered.getChannelData(0);
}

function extractActionItems(text) {
  if (!text?.trim()) return [];
  const keywords = ['need to','should','must','will','going to','let\'s','make sure',
    'follow up','schedule','send','prepare','review','update','confirm','implement','create'];
  const labels = ['Critical','High','Medium','Standard'];
  const cats = ['Action Item','Decision','Follow-up'];
  return text.split(/[.!?]+/)
    .filter(s => s.trim().length > 10)
    .filter(s => keywords.some(k => s.toLowerCase().includes(k)))
    .slice(0, 8)
    .map((s, i) => ({
      id: i,
      text: s.trim().replace(/^\w/, c => c.toUpperCase()),
      priority: labels[Math.min(i, 3)],
      category: cats[i % 3],
    }));
}

// ── Sub-components ────────────────────────────────────────────────────────────

function Header({ isOffline }) {
  return (
    <header className="w-full border-b border-gray-700/50 bg-gray-900/80 backdrop-blur-md sticky top-0 z-50">
      <div className="max-w-6xl mx-auto px-6 py-3 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-purple-700 flex items-center justify-center text-lg shadow-lg shadow-indigo-500/30">
            🎙
          </div>
          <div>
            <h1 className="text-base font-bold tracking-tight text-white">ShadowScribe</h1>
            <p className="text-[9px] uppercase tracking-widest text-gray-500">Zero-Trust Local Transcription</p>
          </div>
        </div>

        <div className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold border ${
          isOffline
            ? 'bg-emerald-950/60 border-emerald-500/30 text-emerald-300'
            : 'bg-amber-950/60 border-amber-500/30 text-amber-300'
        }`}>
          <span>{isOffline ? '✈️' : '🌐'}</span>
          <span>{isOffline ? 'AIRPLANE MODE — Zero Data Leakage' : 'ONLINE — Network Detected'}</span>
          <span className={`w-2 h-2 rounded-full ${isOffline ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'}`} />
        </div>

        <div className="flex gap-2 text-[10px] text-gray-500 uppercase tracking-wider">
          <span className="px-2 py-1 bg-gray-800 rounded border border-gray-700">⚡ WebGPU</span>
          <span className="px-2 py-1 bg-gray-800 rounded border border-gray-700">🔒 E2E Local</span>
        </div>
      </div>
    </header>
  );
}

function RecordButton({ state, onClick, duration }) {
  const cfgMap = {
    [S.IDLE]:        { grad: 'from-indigo-500 to-purple-700', icon: '🎙', label: 'Start Recording', sub: 'Tap to begin capture', ping: false, disabled: false },
    [S.RECORDING]:   { grad: 'from-red-500 to-red-700',      icon: '⏹', label: `Recording… ${duration}s`, sub: 'Click to stop', ping: true,  disabled: false },
    [S.LOADING]:     { grad: 'from-amber-500 to-orange-600', icon: '⏳', label: 'Caching Model',    sub: 'Downloading to browser…', ping: false, disabled: true  },
    [S.TRANSCRIBING]:{ grad: 'from-indigo-500 to-indigo-700',icon: '🧠', label: 'Inferencing',      sub: 'AI running on-device…',   ping: false, disabled: true  },
    [S.COMPLETE]:    { grad: 'from-emerald-500 to-emerald-700',icon:'✅', label: 'Complete',          sub: 'Click to record again',   ping: false, disabled: false },
    [S.ERROR]:       { grad: 'from-red-700 to-red-900',      icon: '⚠️', label: 'Error',             sub: 'Click to retry',          ping: false, disabled: false },
  };
  const c = cfgMap[state] || cfgMap[S.IDLE];
  return (
    <div className="flex flex-col items-center gap-4">
      <button
        onClick={onClick}
        disabled={c.disabled}
        className={`relative w-24 h-24 rounded-full bg-gradient-to-br ${c.grad} shadow-2xl text-4xl
          flex items-center justify-center transition-all duration-300
          ${c.disabled ? 'opacity-60 cursor-not-allowed' : 'hover:scale-105 active:scale-95 cursor-pointer'}`}
      >
        {c.ping && <span className="absolute inset-0 rounded-full bg-red-500/30 animate-ping" />}
        {c.icon}
      </button>
      <div className="text-center">
        <p className="text-sm font-semibold text-white">{c.label}</p>
        <p className="text-xs text-gray-500">{c.sub}</p>
      </div>
    </div>
  );
}

function ProgressBar({ pct, msg }) {
  return (
    <div className="w-full max-w-sm mx-auto">
      <div className="flex justify-between text-xs mb-1.5">
        <span className="text-gray-400">{msg}</span>
        <span className="text-indigo-400 font-bold">{pct}%</span>
      </div>
      <div className="h-2 bg-gray-800 rounded-full overflow-hidden border border-gray-700/50">
        <div className="h-full bg-gradient-to-r from-indigo-500 to-purple-500 rounded-full transition-all duration-300"
          style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function AudioPlayer({ url }) {
  if (!url) return null;
  return (
    <div className="w-full max-w-sm mx-auto bg-gray-800/50 rounded-xl p-4 border border-gray-700/50">
      <p className="text-xs text-gray-400 mb-2 uppercase tracking-wider">🔊 Playback — local blob</p>
      <audio controls src={url} className="w-full h-10 rounded-lg"
        style={{ filter: 'invert(1) hue-rotate(180deg) brightness(0.7)' }} />
    </div>
  );
}

function StatsBar({ inferenceTime, audioLength, device }) {
  if (!inferenceTime) return null;
  return (
    <div className="flex gap-5 text-[11px] text-gray-400 px-4 py-2 bg-gray-800/30 rounded-lg border border-gray-700/30">
      <span>⏱ Inference: <strong className="text-white">{inferenceTime}s</strong></span>
      <span className="w-px bg-gray-700" />
      <span>🎙 Audio: <strong className="text-white">{audioLength}s</strong></span>
      <span className="w-px bg-gray-700" />
      <span>💻 Device: <strong className="text-white uppercase">{device || 'WASM'}</strong></span>
    </div>
  );
}

function TranscriptionPane({ text, processing }) {
  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-gray-700/50">
        <span className="w-2 h-2 rounded-full bg-indigo-500 animate-pulse inline-block" />
        <h3 className="text-xs font-bold uppercase tracking-wider text-white">Raw Transcription</h3>
      </div>
      <div className="flex-1 overflow-y-auto p-4 text-sm text-gray-200 leading-relaxed">
        {processing ? (
          <div className="flex flex-col items-center justify-center h-full gap-3 text-gray-500">
            <div className="flex gap-1">
              {[0,150,300].map(d => (
                <div key={d} className="w-2 h-2 bg-indigo-500 rounded-full animate-bounce"
                  style={{ animationDelay: `${d}ms` }} />
              ))}
            </div>
            <p className="text-xs">Processing through Whisper…</p>
          </div>
        ) : text ? (
          <p className="whitespace-pre-wrap font-mono">{text}</p>
        ) : (
          <div className="flex flex-col items-center justify-center h-full text-gray-600 text-xs">
            <span className="text-3xl mb-2">📄</span>
            Transcription will appear here
          </div>
        )}
      </div>
    </div>
  );
}

function CloudSummarizingLoader() {
  return (
    <div className="flex flex-col items-center justify-center h-full gap-5">
      {/* Orbital spinner */}
      <div className="relative w-14 h-14">
        <div className="absolute inset-0 rounded-full border-2 border-indigo-500/20" />
        <div
          className="absolute inset-0 rounded-full border-2 border-transparent border-t-indigo-400"
          style={{ animation: 'spin 1s linear infinite' }}
        />
        <div
          className="absolute inset-2 rounded-full border-2 border-transparent border-t-purple-400"
          style={{ animation: 'spin 0.7s linear infinite reverse' }}
        />
        <div className="absolute inset-0 flex items-center justify-center text-lg">✨</div>
      </div>

      {/* Label */}
      <div className="text-center space-y-1">
        <p className="text-xs font-semibold text-indigo-300 tracking-wide">Cloud AI Summarizing…</p>
        <p className="text-[10px] text-gray-500">GPT-4o mini · structured JSON extraction</p>
      </div>

      {/* Skeleton shimmer cards */}
      <div className="w-full px-4 space-y-2.5">
        {[0.9, 0.7, 0.8].map((w, i) => (
          <div
            key={i}
            className="h-14 rounded-lg bg-gradient-to-r from-gray-800/60 via-indigo-900/20 to-gray-800/60"
            style={{
              backgroundSize: '200% 100%',
              animation: `shimmer 1.6s ease-in-out ${i * 0.2}s infinite`,
              width: `${w * 100}%`,
            }}
          />
        ))}
      </div>

      <style>{`
        @keyframes shimmer {
          0%   { background-position: 200% 0; }
          100% { background-position: -200% 0; }
        }
        @keyframes spin {
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
}

function ActionItemsPane({ items, isSummarizing }) {
  const colors = {
    Critical: 'border-red-500/40 bg-red-500/5 text-red-300',
    High:     'border-amber-500/40 bg-amber-500/5 text-amber-300',
    Medium:   'border-indigo-500/40 bg-indigo-500/5 text-indigo-300',
    Standard: 'border-gray-600/40 bg-gray-500/5 text-gray-300',
  };
  const catIcon = { 'Action Item': '⚡', Decision: '✅', 'Follow-up': '📋' };

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-gray-700/50">
        <span
          className={`w-2 h-2 rounded-full inline-block ${
            isSummarizing ? 'bg-indigo-400 animate-ping' : 'bg-emerald-500 animate-pulse'
          }`}
        />
        <h3 className="text-xs font-bold uppercase tracking-wider text-white">Action Items &amp; Minutes</h3>
        {isSummarizing && (
          <span className="ml-auto text-[10px] bg-indigo-500/20 text-indigo-300 px-2 py-0.5 rounded-full font-bold animate-pulse">
            ✨ AI
          </span>
        )}
        {!isSummarizing && items.length > 0 && (
          <span className="ml-auto text-[10px] bg-indigo-500/20 text-indigo-300 px-2 py-0.5 rounded-full font-bold">
            {items.length}
          </span>
        )}
      </div>
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {isSummarizing ? (
          <CloudSummarizingLoader />
        ) : items.length > 0 ? items.map((item, i) => (
          <div key={item.id} className={`p-3 rounded-lg border ${colors[item.priority]} transition-all hover:scale-[1.01]`}>
            <div className="flex items-start gap-2">
              <span className="mt-0.5">{catIcon[item.category] || '📝'}</span>
              <div className="flex-1 min-w-0">
                <div className="flex gap-2 mb-1 text-[9px] uppercase tracking-wider font-bold opacity-60">
                  <span>{item.category}</span>
                  <span>·</span>
                  <span>{item.priority}</span>
                </div>
                <p className="text-xs leading-relaxed">{item.text}</p>
              </div>
              <span className="text-[10px] text-gray-600 font-mono">#{i + 1}</span>
            </div>
          </div>
        )) : (
          <div className="flex flex-col items-center justify-center h-full text-gray-600 text-xs">
            <span className="text-3xl mb-2">📋</span>
            Strategic items extracted post-transcription
          </div>
        )}
      </div>
    </div>
  );
}

// ── File Drop Zone ───────────────────────────────────────────────────────────
function FileDropZone({ onFile, disabled }) {
  const [dragging, setDragging] = React.useState(false);
  const inputRef = React.useRef(null);

  const accept = '.mp3,.wav,.m4a,.webm,.mp4,audio/*,video/*';

  const handleDrop = (e) => {
    e.preventDefault();
    setDragging(false);
    if (disabled) return;
    const file = e.dataTransfer.files?.[0];
    if (file) onFile(file);
  };

  const handleChange = (e) => {
    const file = e.target.files?.[0];
    if (file) onFile(file);
    e.target.value = '';
  };

  return (
    <div
      onDragOver={(e) => { e.preventDefault(); if (!disabled) setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      onClick={() => !disabled && inputRef.current?.click()}
      className={`w-full max-w-sm mx-auto flex flex-col items-center justify-center gap-2
        border-2 border-dashed rounded-xl px-6 py-5 cursor-pointer
        transition-all duration-200 select-none
        ${
          disabled
            ? 'border-gray-700/30 bg-gray-900/20 opacity-40 cursor-not-allowed'
            : dragging
            ? 'border-indigo-400 bg-indigo-500/10 scale-[1.02]'
            : 'border-gray-600/50 bg-gray-800/20 hover:border-indigo-500/60 hover:bg-indigo-500/5'
        }`}
    >
      <span className="text-2xl">{dragging ? '📂' : '📁'}</span>
      <div className="text-center">
        <p className="text-xs font-semibold text-gray-300">Drop audio / video file</p>
        <p className="text-[10px] text-gray-600 mt-0.5">MP3 · WAV · M4A · WebM · MP4</p>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={handleChange}
      />
    </div>
  );
}

// ── Main App ──────────────────────────────────────────────────────────────────
export default function App() {
  const [state, setState]           = useState(S.IDLE);
  const [isOffline, setIsOffline]   = useState(!navigator.onLine);
  const [transcript, setTranscript] = useState('');
  const [items, setItems]           = useState([]);
  const [audioURL, setAudioURL]     = useState(null);
  const [progress, setProgress]     = useState(0);
  const [progMsg, setProgMsg]       = useState('');
  const [infTime, setInfTime]       = useState(null);
  const [audLen, setAudLen]         = useState(null);
  const [device, setDevice]         = useState(null);
  const [duration, setDuration]     = useState(0);
  const [error, setError]           = useState('');
  const [fileName, setFileName]     = useState(null);
  const [isSummarizing, setIsSummarizing] = useState(false);

  const workerRef    = useRef(null);
  const recorderRef  = useRef(null);
  const chunksRef    = useRef([]);
  const timerRef     = useRef(null);

  // ── Cloud LLM Summarization ──────────────────────────────────────────────────
  const fetchCloudSummary = useCallback(async (rawText) => {
    const apiKey = import.meta.env.VITE_LLM_API_KEY;
    if (!apiKey || apiKey === 'your_api_key_here' || !rawText?.trim()) return;

    setIsSummarizing(true);
    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content:
                'You are an expert meeting analyst. Given a raw meeting transcript, return a JSON object with the following structure:\n' +
                '{\n' +
                '  "items": [\n' +
                '    { "id": 0, "text": "<concise action description>", "priority": "Critical|High|Medium|Standard", "category": "Action Item|Decision|Follow-up" }\n' +
                '  ]\n' +
                '}\n' +
                'Extract up to 8 items. Be concise, professional, and prioritize accurately.',
            },
            {
              role: 'user',
              content: `Meeting transcript:\n\n${rawText.trim()}`,
            },
          ],
          max_tokens: 800,
          temperature: 0.2,
        }),
      });

      if (!res.ok) throw new Error(`API ${res.status}: ${res.statusText}`);

      const json = await res.json();
      const parsed = JSON.parse(json.choices?.[0]?.message?.content || '{}');
      if (Array.isArray(parsed.items) && parsed.items.length > 0) {
        setItems(parsed.items.map((it, idx) => ({ ...it, id: idx })));
      }
    } catch (err) {
      console.warn('[ShadowScribe] Cloud summary failed, keeping local extraction:', err.message);
      // Silently fall back — local extractActionItems result is already set
    } finally {
      setIsSummarizing(false);
    }
  }, []);

  // Network
  useEffect(() => {
    const on = () => setIsOffline(false);
    const off = () => setIsOffline(true);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  // Worker
  useEffect(() => {
    const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      const { type, ...d } = data;
      if (type === 'status') {
        if (d.status === 'loading')      { setState(S.LOADING); setProgMsg(d.message); }
        if (d.status === 'ready')        { if (d.device) setDevice(d.device); }
        if (d.status === 'transcribing') { setState(S.TRANSCRIBING); setProgMsg(d.message); }
        if (d.status === 'complete')     { setState(S.COMPLETE); }
      } else if (type === 'download-progress') {
        setProgress(d.progress || 0);
        setProgMsg(d.message || `Downloading… ${d.progress}%`);
      } else if (type === 'transcription-result') {
        const text = d.result?.text || d.result || '';
        setTranscript(text);
        // Seed with local extraction immediately; cloud summary will overwrite if available
        setItems(extractActionItems(text));
        setInfTime(d.inferenceTime);
        setAudLen(d.audioLength);
        setState(S.COMPLETE);
        // Kick off cloud summarization in parallel (non-blocking)
        fetchCloudSummary(text);
      } else if (type === 'error') {
        setError(d.error);
        setState(S.ERROR);
      }
    };
    worker.onerror = (e) => { setError(`Worker: ${e.message}`); setState(S.ERROR); };
    workerRef.current = worker;
    return () => worker.terminate();
  }, []);

  // Recording timer
  useEffect(() => {
    if (state === S.RECORDING) {
      setDuration(0);
      timerRef.current = setInterval(() => setDuration(p => p + 1), 1000);
    } else {
      clearInterval(timerRef.current);
    }
    return () => clearInterval(timerRef.current);
  }, [state]);

  const startRecording = useCallback(async () => {
    try {
      setError(''); setTranscript(''); setItems([]);
      setAudioURL(null); setInfTime(null); setAudLen(null); setProgress(0);
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, sampleRate: 16000, echoCancellation: true, noiseSuppression: true } });
      chunksRef.current = [];
      const rec = new MediaRecorder(stream, {
        mimeType: MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm',
      });
      rec.ondataavailable = e => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      rec.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());
        const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
        setAudioURL(URL.createObjectURL(blob));
        setState(S.LOADING);
        setProgMsg('Preparing audio…');
        try {
          const f32 = await decodeAndResample(blob);
          workerRef.current.postMessage({ type: 'transcribe', audio: f32 }, [f32.buffer]);
        } catch (err) {
          setError(`Audio processing: ${err.message}`); setState(S.ERROR);
        }
      };
      rec.start(1000);
      recorderRef.current = rec;
      setState(S.RECORDING);
    } catch (err) {
      setError(`Mic denied: ${err.message}`); setState(S.ERROR);
    }
  }, []);

  const stopRecording = useCallback(() => {
    if (recorderRef.current?.state !== 'inactive') recorderRef.current.stop();
  }, []);

  const handleClick = useCallback(() => {
    if ([S.IDLE, S.COMPLETE, S.ERROR].includes(state)) startRecording();
    else if (state === S.RECORDING) stopRecording();
  }, [state, startRecording, stopRecording]);

  const handleFile = useCallback(async (file) => {
    try {
      setError(''); setTranscript(''); setItems([]);
      setAudioURL(null); setInfTime(null); setAudLen(null); setProgress(0);
      setFileName(file.name);
      setState(S.LOADING);
      setProgMsg(`Decoding "${file.name}"…`);
      const f32 = await decodeAndResample(file);
      const url = URL.createObjectURL(file);
      setAudioURL(url);
      workerRef.current.postMessage({ type: 'transcribe', audio: f32 }, [f32.buffer]);
    } catch (err) {
      setError(`File processing: ${err.message}`);
      setState(S.ERROR);
      setFileName(null);
    }
  }, []);

  return (
    <div className="min-h-screen flex flex-col bg-gray-950 text-white">
      <Header isOffline={isOffline} />

      <main className="flex-1 flex flex-col max-w-6xl mx-auto w-full px-4 py-6 gap-6">
        {/* Control row */}
        <section className="flex flex-col items-center gap-4 py-4">
          <div className="flex flex-col sm:flex-row items-center gap-6 w-full justify-center">
            <RecordButton state={state} onClick={handleClick} duration={duration} />
            <div className="hidden sm:block w-px h-20 bg-gray-700/50" />
            <FileDropZone
              onFile={handleFile}
              disabled={state === S.LOADING || state === S.TRANSCRIBING || state === S.RECORDING}
            />
          </div>
          {fileName && state !== S.IDLE && (
            <p className="text-[11px] text-indigo-400 bg-indigo-500/10 border border-indigo-500/20 rounded-full px-3 py-1">
              📎 {fileName}
            </p>
          )}
          {state === S.LOADING && <ProgressBar pct={progress} msg={progMsg} />}
          {state === S.TRANSCRIBING && (
            <p className="text-sm text-indigo-400 animate-pulse">{progMsg || 'Running local inference…'}</p>
          )}
          {error && (
            <div className="max-w-sm w-full bg-red-950/50 border border-red-500/30 rounded-lg p-3 text-xs text-red-300 font-mono">
              {error}
            </div>
          )}
          <AudioPlayer url={audioURL} />
          <StatsBar inferenceTime={infTime} audioLength={audLen} device={device} />
        </section>

        {/* Dual pane */}
        <section className="flex-1 grid grid-cols-1 lg:grid-cols-2 gap-4 min-h-[380px]">
          <div className="bg-gray-900/60 rounded-2xl border border-gray-700/40 overflow-hidden shadow-xl">
            <TranscriptionPane text={transcript} processing={state === S.TRANSCRIBING} />
          </div>
          <div className="bg-gray-900/60 rounded-2xl border border-gray-700/40 overflow-hidden shadow-xl">
            <ActionItemsPane items={items} isSummarizing={isSummarizing} />
          </div>
        </section>

        <footer className="text-center py-3 border-t border-gray-800/50 text-[10px] text-gray-600 uppercase tracking-widest">
          ShadowScribe v1.1 · Local Whisper WebGPU · Cloud Summary via GPT-4o mini · @huggingface/transformers v3
        </footer>
      </main>
    </div>
  );
}
