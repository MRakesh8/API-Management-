import { useState } from 'react';
import { BookOpen, Check, Copy, Cpu, KeyRound, Layers, ShieldCheck, Terminal } from 'lucide-react';

export function DocsPage() {
  const [tab, setTab] = useState<'openai' | 'gemini' | 'catalog' | 'auth'>('openai');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const gatewayOrigin =
    typeof window !== 'undefined' && window.location.origin
      ? window.location.origin
      : 'https://api-management-two.vercel.app';

  const copyText = (code: string, id: string) => {
    void navigator.clipboard.writeText(code);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="mx-auto max-w-5xl space-y-8 py-2">
      <div className="border-b border-[#DADCE0] pb-6">
        <div className="inline-flex items-center gap-2 text-[11px] font-mono font-semibold uppercase tracking-wider text-[#1A73E8]">
          <BookOpen className="h-3.5 w-3.5" />
          Developer Documentation &amp; Reference
        </div>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-900">NOVA AI API HUB Integration Guide</h1>
        <p className="mt-2 text-xs leading-relaxed text-slate-600">
          Route AI requests through NOVA using your single NOVA Project API Key. Compatible with OpenAI client SDKs, Gemini-native REST clients, and cURL with real-time SSE streaming.
        </p>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-[#DADCE0] pb-3">
        <button
          type="button"
          onClick={() => setTab('openai')}
          className={`flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors ${
            tab === 'openai' ? 'bg-[#E8F0FE] text-[#1A73E8] font-semibold' : 'text-[#5F6368] hover:text-[#202124]'
          }`}
        >
          <Terminal className="h-4 w-4" />
          OpenAI SDK / REST
        </button>
        <button
          type="button"
          onClick={() => setTab('gemini')}
          className={`flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors ${
            tab === 'gemini' ? 'bg-[#E8F0FE] text-[#1A73E8] font-semibold' : 'text-[#5F6368] hover:text-[#202124]'
          }`}
        >
          <Cpu className="h-4 w-4" />
          Gemini-Native REST
        </button>
        <button
          type="button"
          onClick={() => setTab('catalog')}
          className={`flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors ${
            tab === 'catalog' ? 'bg-[#E8F0FE] text-[#1A73E8] font-semibold' : 'text-[#5F6368] hover:text-[#202124]'
          }`}
        >
          <Layers className="h-4 w-4" />
          Model Catalog
        </button>
        <button
          type="button"
          onClick={() => setTab('auth')}
          className={`flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors ${
            tab === 'auth' ? 'bg-[#E8F0FE] text-[#1A73E8] font-semibold' : 'text-[#5F6368] hover:text-[#202124]'
          }`}
        >
          <KeyRound className="h-4 w-4" />
          Auth &amp; Security
        </button>
      </div>

      {tab === 'openai' && (
        <div className="space-y-6">
          <div className="rounded-2xl border border-[#DADCE0] bg-[#FFFFFF] p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">
              OpenAI-Compatible Chat Completions (<code className="text-[#1A73E8] font-mono text-xs">POST /v1/chat/completions</code>)
            </h2>
            <p className="text-xs text-slate-600">
              Point any OpenAI SDK or HTTP client directly to the NOVA Gateway endpoint. Target OpenAI, Groq, or Gemini models seamlessly using standard OpenAI payload structure.
            </p>

            <div className="flex items-center justify-between pt-2">
              <h3 className="text-[10px] font-mono font-semibold uppercase tracking-wider text-slate-600">cURL Example</h3>
              <button
                type="button"
                onClick={() => copyText(`curl -X POST ${gatewayOrigin}/v1/chat/completions \\\n  -H "Authorization: Bearer nova_pk_live_YOUR_PROJECT_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{\n    "model": "auto",\n    "messages": [\n      {"role": "system", "content": "You are a concise engineering assistant."},\n      {"role": "user", "content": "What is zero-leakage envelope encryption?"}\n    ],\n    "temperature": 0.7,\n    "stream": false\n  }'`, 'curl')}
                className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-600 hover:text-[#1A73E8] transition"
              >
                {copiedId === 'curl' ? <Check className="h-3.5 w-3.5 text-[#1E8E3E]" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedId === 'curl' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <pre className="overflow-x-auto rounded-xl border border-[#DADCE0] bg-[#161520] p-4 text-xs font-mono text-slate-200">
{`curl -X POST ${gatewayOrigin}/v1/chat/completions \\
  -H "Authorization: Bearer nova_pk_live_YOUR_PROJECT_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "auto",
    "messages": [
      {"role": "system", "content": "You are a concise engineering assistant."},
      {"role": "user", "content": "What is zero-leakage envelope encryption?"}
    ],
    "temperature": 0.7,
    "stream": false
  }'`}
            </pre>

            <div className="flex items-center justify-between pt-2">
              <h3 className="text-[10px] font-mono font-semibold uppercase tracking-wider text-slate-600">Python OpenAI SDK Drop-in</h3>
              <button
                type="button"
                onClick={() => copyText(`from openai import OpenAI\n\nclient = OpenAI(\n    base_url="${gatewayOrigin}/v1",\n    api_key="nova_pk_live_YOUR_PROJECT_KEY"\n)\n\nresponse = client.chat.completions.create(\n    model="auto",\n    messages=[{"role": "user", "content": "Explain vector clock concurrency."}],\n    temperature=0.5\n)\n\nprint(response.choices[0].message.content)`, 'py')}
                className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-600 hover:text-[#1A73E8] transition"
              >
                {copiedId === 'py' ? <Check className="h-3.5 w-3.5 text-[#1E8E3E]" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedId === 'py' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <pre className="overflow-x-auto rounded-xl border border-[#DADCE0] bg-[#161520] p-4 text-xs font-mono text-slate-200">
{`from openai import OpenAI

client = OpenAI(
    base_url="${gatewayOrigin}/v1",
    api_key="nova_pk_live_YOUR_PROJECT_KEY"
)

response = client.chat.completions.create(
    model="auto",
    messages=[{"role": "user", "content": "Explain vector clock concurrency."}],
    temperature=0.5
)

print(response.choices[0].message.content)`}
            </pre>
          </div>
        </div>
      )}

      {tab === 'gemini' && (
        <div className="space-y-6">
          <div className="rounded-2xl border border-[#DADCE0] bg-[#FFFFFF] p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">
              Gemini-Native REST Interface
            </h2>
            <p className="text-xs text-slate-600">
              NOVA provides native support for Gemini clients via <code className="text-[#1A73E8] font-mono text-xs">:generateContent</code> and <code className="text-[#1A73E8] font-mono text-xs">:streamGenerateContent?alt=sse</code>. Authenticate via either <code className="text-[#1A73E8] font-mono text-xs">x-goog-api-key</code> or standard <code className="text-[#1A73E8] font-mono text-xs">Authorization: Bearer</code> header.
            </p>

            <h3 className="text-[10px] font-mono font-semibold uppercase tracking-wider text-slate-600">Standard Generation</h3>
            <pre className="overflow-x-auto rounded-xl border border-[#DADCE0] bg-[#161520] p-4 text-xs font-mono text-slate-200">
{`curl -X POST "${gatewayOrigin}/v1beta/models/gemini-3.5-flash-lite:generateContent" \\
  -H "x-goog-api-key: nova_pk_live_YOUR_PROJECT_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "contents": [
      {
        "role": "user",
        "parts": [{"text": "Summarize the benefits of API gateway caching."}]
      }
    ],
    "generationConfig": {
      "temperature": 0.4,
      "maxOutputTokens": 500
    }
  }'`}
            </pre>
          </div>
        </div>
      )}

      {tab === 'catalog' && (
        <div className="space-y-6">
          <div className="rounded-2xl border border-[#DADCE0] bg-[#FFFFFF] p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">
              Model Catalog &amp; Discovery (<code className="text-[#1A73E8] font-mono text-xs">GET /v1/models</code>)
            </h2>
            <p className="text-xs text-slate-600">
              Query the models supported across your project's configured provider credentials. Compatible with standard OpenAI <code className="text-[#1A73E8] font-mono text-xs">/v1/models</code> listing.
            </p>

            <pre className="overflow-x-auto rounded-xl border border-[#DADCE0] bg-[#161520] p-4 text-xs font-mono text-slate-200">
{`curl ${gatewayOrigin}/v1/models \\
  -H "Authorization: Bearer nova_pk_live_YOUR_PROJECT_KEY"`}
            </pre>
          </div>
        </div>
      )}

      {tab === 'auth' && (
        <div className="space-y-6">
          <div className="rounded-2xl border border-[#DADCE0] bg-[#FFFFFF] p-6 space-y-4">
            <div className="flex items-center gap-2 text-slate-900">
              <KeyRound className="h-5 w-5 text-[#1A73E8]" />
              <h2 className="text-base font-semibold">Dual-Plane Security &amp; Authorization</h2>
            </div>
            <p className="text-xs text-slate-600">
              NOVA strictly separates the Control Plane from the Data Plane:
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-[#DADCE0] bg-[#F8F9FA] p-4 space-y-2">
                <div className="text-[10px] font-mono font-semibold uppercase tracking-wider text-[#1A73E8]">Control Plane (Dashboard)</div>
                <p className="text-xs text-slate-600">
                  Secured by Google OAuth session cookies with strict SameSite, HttpOnly, and anti-CSRF protection. Manages projects, vaults, credentials, and API groups.
                </p>
              </div>
              <div className="rounded-xl border border-[#DADCE0] bg-[#F8F9FA] p-4 space-y-2">
                <div className="text-[10px] font-mono font-semibold uppercase tracking-wider text-[#1E8E3E]">Data Plane (AI Gateway)</div>
                <p className="text-xs text-slate-600">
                  Stateless authentication via <code className="text-[#1E8E3E] font-mono">nova_pk_live_...</code> project keys hashed using HMAC-SHA256. Zero cookies, zero browser state.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-2 rounded-xl border border-[#CEEAD6] bg-[#E6F4EA] p-3.5 text-xs text-emerald-900">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#1E8E3E]" />
              <span>
                <strong>Zero Credential Leakage:</strong> Decrypted provider keys are held in volatile memory only during execution, wiped immediately after use, and never logged, sent in response headers, or returned to clients.
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
