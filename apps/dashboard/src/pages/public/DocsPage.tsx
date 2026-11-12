import { useState } from 'react';
import { BookOpen, KeyRound, ShieldCheck } from 'lucide-react';

export function DocsPage() {
  const [tab, setTab] = useState<'openai' | 'gemini' | 'auth'>('openai');

  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <div>
        <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-cyan-400">
          <BookOpen className="h-4 w-4" />
          Public Documentation
        </div>
        <h1 className="mt-2 text-3xl font-bold text-white">NOVA AI API HUB Integration Guide</h1>
        <p className="mt-2 text-sm text-slate-300">
          Integrate your applications using one NOVA Project API Key against either our
          OpenAI-compatible or Gemini-native gateway endpoints—completely independent of Google
          browser login sessions.
        </p>
      </div>

      <div className="flex gap-2 border-b border-slate-800 pb-3">
        <button
          type="button"
          onClick={() => setTab('openai')}
          className={`rounded-lg px-3.5 py-2 text-sm font-medium ${
            tab === 'openai' ? 'bg-cyan-500/15 text-cyan-300' : 'text-slate-400 hover:text-white'
          }`}
        >
          OpenAI-Compatible API
        </button>
        <button
          type="button"
          onClick={() => setTab('gemini')}
          className={`rounded-lg px-3.5 py-2 text-sm font-medium ${
            tab === 'gemini' ? 'bg-cyan-500/15 text-cyan-300' : 'text-slate-400 hover:text-white'
          }`}
        >
          Gemini-Native API
        </button>
        <button
          type="button"
          onClick={() => setTab('auth')}
          className={`rounded-lg px-3.5 py-2 text-sm font-medium ${
            tab === 'auth' ? 'bg-cyan-500/15 text-cyan-300' : 'text-slate-400 hover:text-white'
          }`}
        >
          Auth &amp; Key Verification
        </button>
      </div>

      {tab === 'openai' && (
        <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-6">
          <h2 className="text-lg font-semibold text-white">
            OpenAI SDK / REST Compatibility (Routing arrives in Phase 3)
          </h2>
          <p className="text-sm text-slate-300">
            Point any OpenAI-compatible client to the NOVA Gateway base URL and pass your{' '}
            <code className="text-cyan-300">nova_pk_live_...</code> Project API Key as the Bearer
            token:
          </p>
          <pre className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950 p-4 text-xs text-slate-200">
{`curl -X POST https://gateway.nova.example/v1/chat/completions \\
  -H "Authorization: Bearer nova_pk_live_YOUR_PROJECT_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "gemini-2.5-flash",
    "messages": [{"role": "user", "content": "Hello NOVA!"}],
    "stream": false
  }'`}
          </pre>
        </div>
      )}

      {tab === 'gemini' && (
        <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-6">
          <h2 className="text-lg font-semibold text-white">
            Gemini-Native REST Interface (Routing arrives in Phase 3)
          </h2>
          <p className="text-sm text-slate-300">
            Call <code className="text-cyan-300">:generateContent</code> or{' '}
            <code className="text-cyan-300">:streamGenerateContent?alt=sse</code> using{' '}
            <code className="text-cyan-300">x-goog-api-key</code> with your NOVA Project Key:
          </p>
          <pre className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950 p-4 text-xs text-slate-200">
{`curl -X POST "https://gateway.nova.example/v1beta/models/gemini-2.5-flash:generateContent" \\
  -H "x-goog-api-key: nova_pk_live_YOUR_PROJECT_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "contents": [{"parts": [{"text": "Summarize hybrid routing"}]}]
  }'`}
          </pre>
        </div>
      )}

      {tab === 'auth' && (
        <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-6">
          <div className="flex items-center gap-2 text-white">
            <KeyRound className="h-5 w-5 text-cyan-400" />
            <h2 className="text-lg font-semibold">
              Phase 1 Live Endpoint: Verify NOVA Project Key Auth
            </h2>
          </div>
          <p className="text-sm text-slate-300">
            Test your Project API Key directly against the Gateway without any browser cookie or
            Google Login session:
          </p>
          <pre className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950 p-4 text-xs text-slate-200">
{`curl http://localhost:4100/v1/auth-check \\
  -H "Authorization: Bearer nova_pk_live_YOUR_PROJECT_KEY"`}
          </pre>
          <div className="flex items-start gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-3 text-xs text-emerald-200">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            Website authentication (Google OAuth + HttpOnly session cookies) and Gateway API
            authorization (HMAC-SHA256 hashed NOVA Project Keys) are completely decoupled.
          </div>
        </div>
      )}
    </div>
  );
}
