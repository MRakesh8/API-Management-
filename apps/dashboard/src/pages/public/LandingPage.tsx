import { useState } from 'react';
import {
  Activity,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Copy,
  Play,
  Sparkles,
  Terminal,
  Zap,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';

export function LandingPage() {
  const { requireAuthOrNavigate } = useAuth();
  const navigate = useNavigate();

  // Code Tab state
  const [activeCodeTab, setActiveCodeTab] = useState<'typescript' | 'python' | 'curl'>('typescript');
  const [copiedCode, setCopiedCode] = useState(false);

  // Interactive Routing Simulator State
  const [simulatedScenario, setSimulatedScenario] = useState<'normal' | 'openai_429' | 'provider_outage'>('normal');

  // FAQ Accordion State
  const [expandedFaq, setExpandedFaq] = useState<number | null>(0);

  const handleCreateProject = () => {
    requireAuthOrNavigate(
      {
        returnTo: '/projects?action=create',
        actionLabel: 'create a new NOVA Project',
      },
      () => navigate('/projects?action=create'),
    );
  };

  const codeSnippets = {
    typescript: `import OpenAI from 'openai';

// 1. Point standard OpenAI client to your NOVA Gateway
const client = new OpenAI({
  baseURL: 'https://gateway.nova-ai.io/v1',
  apiKey: process.env.NOVA_PROJECT_KEY, // 'nova_pk_live_...'
});

// 2. Gateway intelligently balances across OpenAI, Gemini & Groq
// with sub-millisecond automated failover if upstream trips a 429
const stream = await client.chat.completions.create({
  model: 'gpt-4o',
  messages: [{ role: 'user', content: 'Generate resilient architecture specs' }],
  stream: true,
});

for await (const chunk of stream) {
  process.stdout.write(chunk.choices[0]?.delta?.content || '');
}`,
    python: `from openai import OpenAI
import os

# Point any standard OpenAI SDK to NOVA Gateway
client = OpenAI(
    base_url="https://gateway.nova-ai.io/v1",
    api_key=os.environ.get("NOVA_PROJECT_KEY")
)

# Automated failover across healthy upstream credentials
response = client.chat.completions.create(
    model="gpt-4o",
    messages=[{"role": "user", "content": "Execute high-throughput batch task"}],
    temperature=0.3
)

print(response.choices[0].message.content)`,
    curl: `curl -X POST https://gateway.nova-ai.io/v1/chat/completions \\
  -H "Authorization: Bearer nova_pk_live_98a72fbc6102" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "gpt-4o",
    "messages": [{"role": "user", "content": "Analyze mission-critical telemetry"}],
    "temperature": 0.2,
    "stream": true
  }'`,
  };

  const handleCopyCode = () => {
    void navigator.clipboard.writeText(codeSnippets[activeCodeTab]);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  const faqs = [
    {
      q: 'How does NOVA handle upstream rate limits (HTTP 429)?',
      a: 'NOVA integrates real-time Redis circuit breakers. When an upstream provider returns a 429 Too Many Requests, the Gateway isolates that credential, marks it Degraded or Quarantined for a calibrated cooling window (e.g. 30 seconds), and immediately retries the request against the next eligible healthy credential in your group in under 2 milliseconds.',
    },
    {
      q: 'Are my provider API keys stored securely in the database?',
      a: 'Yes. NOVA enforces zero-leakage envelope encryption. Each provider secret is encrypted with an isolated Data Encryption Key (DEK) via AES-256-GCM, and wrapped with a Master Key (KEK). Secrets are decrypted strictly in memory at the gateway proxy layer and are never logged, never returned in plaintext, and never exposed in configuration exports.',
    },
    {
      q: 'Does NOVA add latency to streaming responses?',
      a: 'The gateway overhead is less than 0.8 milliseconds. Routing decisions are made using Redis Lua atomic operations. Once a provider connection is negotiated, the Server-Sent Events (SSE) stream is piped directly to your client with zero buffering or proxy token-reassembly delays.',
    },
    {
      q: 'Can I use native Google Gemini REST endpoints without conversion?',
      a: 'Yes! NOVA natively supports both the OpenAI wire specification (POST /v1/chat/completions) and the Gemini native REST specification (POST /v1beta/models/...:generateContent and :streamGenerateContent?alt=sse) using your single NOVA Project Key.',
    },
  ];

  return (
    <div className="space-y-28 py-4 sm:py-8">
      {/* Hero Section */}
      <section className="relative">
        {/* Subtle grid background texture */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 left-1/2 -z-10 h-[600px] w-full max-w-6xl -translate-x-1/2 bg-grid-subtle opacity-60 [mask-image:radial-gradient(ellipse_at_center,black_40%,transparent_80%)]"
        />

        <div className="mx-auto max-w-4xl text-center space-y-6">
          {/* Status Pill Badge */}
          <div className="inline-flex items-center gap-2 rounded-full border border-white/[0.1] bg-[#18201b]/90 px-3.5 py-1 text-xs text-slate-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
            </span>
            <span className="font-mono text-slate-200">NOVA Gateway v2.4</span>
            <span className="text-slate-600">&bull;</span>
            <span className="text-cyan-400 font-medium">Multi-Provider Intelligent Routing</span>
          </div>

          <h1 className="text-4xl font-extrabold tracking-tight text-[#E9EAD4] sm:text-6xl sm:leading-[1.12]">
            The Resilient AI Gateway for{' '}
            <span className="bg-gradient-to-r from-[#E9EAD4] via-[#C7C8B7] to-[#8A9A83] bg-clip-text text-transparent">
              Production Workloads
            </span>
          </h1>

          <p className="mx-auto max-w-2xl text-base leading-relaxed text-slate-400 sm:text-lg">
            Pool OpenAI, Gemini, and Groq credentials into fault-tolerant routing pools. Eliminate
            single-key rate limit outages with automated health telemetry and instant failover.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={handleCreateProject}
              data-testid="hero-create-project-btn"
              className="inline-flex items-center gap-2 rounded-xl bg-[#5B6E58] px-5 py-3 text-sm font-semibold text-[#E9EAD4] shadow-[0_0_20px_rgba(91,110,88,0.35)] border border-[#8A9A83]/30 transition-all hover:bg-[#6b8268] hover:shadow-[0_0_25px_rgba(91,110,88,0.5)] active:scale-[0.98]"
            >
              Get Started with a Project
              <ArrowRight className="h-4 w-4" />
            </button>

            <Link
              to="/explore"
              data-testid="hero-explore-btn"
              className="inline-flex items-center gap-2 rounded-xl border border-white/[0.1] bg-slate-900/80 px-5 py-3 text-sm font-semibold text-white transition hover:border-white/[0.2] hover:bg-slate-800/80"
            >
              <Compass className="h-4 w-4 text-cyan-400" />
              Live Gateway Dashboard
            </Link>

            <Link
              to="/docs"
              className="inline-flex items-center gap-1.5 rounded-xl border border-transparent px-4 py-3 text-sm font-medium text-slate-400 transition hover:text-white"
            >
              Documentation
              <ChevronRight className="h-4 w-4" />
            </Link>
          </div>
        </div>

        {/* Live Interactive Developer Preview Window */}
        <div className="mt-12 mx-auto max-w-5xl rounded-2xl border border-white/[0.1] bg-[#18201b] shadow-2xl overflow-hidden backdrop-blur-xl">
          {/* Window Chrome Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-white/[0.08] bg-[#161d19] px-4 py-2.5 gap-2">
            <div className="flex items-center gap-2">
              <div className="flex gap-1.5">
                <span className="h-3 w-3 rounded-full bg-rose-500/80" />
                <span className="h-3 w-3 rounded-full bg-amber-500/80" />
                <span className="h-3 w-3 rounded-full bg-emerald-500/80" />
              </div>
              <span className="ml-2 font-mono text-[11px] text-slate-400">
                gateway.nova-ai.io &bull; SSE Stream Active
              </span>
            </div>

            {/* Language Switcher Tabs */}
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1 rounded-lg bg-black/40 p-0.5 border border-white/[0.06]">
                <button
                  type="button"
                  onClick={() => setActiveCodeTab('typescript')}
                  className={`rounded px-2.5 py-1 text-xs font-mono transition ${
                    activeCodeTab === 'typescript'
                      ? 'bg-cyan-500/20 text-cyan-300 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  TypeScript
                </button>
                <button
                  type="button"
                  onClick={() => setActiveCodeTab('python')}
                  className={`rounded px-2.5 py-1 text-xs font-mono transition ${
                    activeCodeTab === 'python'
                      ? 'bg-cyan-500/20 text-cyan-300 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Python
                </button>
                <button
                  type="button"
                  onClick={() => setActiveCodeTab('curl')}
                  className={`rounded px-2.5 py-1 text-xs font-mono transition ${
                    activeCodeTab === 'curl'
                      ? 'bg-cyan-500/20 text-cyan-300 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  cURL
                </button>
              </div>

              <button
                type="button"
                onClick={handleCopyCode}
                className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-slate-900/60 px-2 py-1 text-xs text-slate-400 hover:text-white transition"
                title="Copy snippet"
              >
                {copiedCode ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    <span className="text-emerald-400">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Code Body & Simulated Live Telemetry */}
          <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.08]">
            {/* Code editor pane */}
            <div className="lg:col-span-8 p-5 bg-[#121815]">
              <pre className="font-mono text-xs leading-relaxed text-slate-300 overflow-x-auto selection:bg-cyan-500/30">
                <code>{codeSnippets[activeCodeTab]}</code>
              </pre>
            </div>

            {/* Live Gateway Telemetry Panel */}
            <div className="lg:col-span-4 p-5 bg-[#18201b] space-y-4">
              <div className="flex items-center justify-between text-xs font-medium text-slate-400">
                <span className="flex items-center gap-1.5 text-cyan-400 font-semibold">
                  <Activity className="h-3.5 w-3.5" /> Live Gateway Route
                </span>
                <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-400 border border-emerald-500/20 font-mono">
                  HTTP 200
                </span>
              </div>

              <div className="space-y-2.5 text-xs">
                <div className="rounded-xl border border-white/[0.08] bg-slate-900/50 p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-400">Selected Provider</span>
                    <span className="font-semibold text-white">Google Gemini Pro</span>
                  </div>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-400">Failover Engine</span>
                    <span className="text-emerald-400 font-mono">Healthy (Rank #1)</span>
                  </div>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-400">Circuit Breaker</span>
                    <span className="text-slate-300 font-mono">Closed &bull; 0 Fails</span>
                  </div>
                </div>

                <div className="rounded-xl border border-white/[0.08] bg-slate-900/50 p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-400">TTFT Latency</span>
                    <span className="text-cyan-300 font-mono font-medium">184 ms</span>
                  </div>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-400">Gateway Overhead</span>
                    <span className="text-emerald-400 font-mono font-medium">&lt; 0.8 ms</span>
                  </div>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-400">Envelope Decryption</span>
                    <span className="text-indigo-300 font-mono font-medium">AES-256-GCM</span>
                  </div>
                </div>
              </div>

              <div className="pt-1">
                <Link
                  to="/playground"
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-cyan-500/30 bg-cyan-500/10 py-2 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/20 transition"
                >
                  <Play className="h-3 w-3" /> Test in Interactive Playground
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Interactive Failover Simulator Showcase */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#18201b] p-6 sm:p-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold uppercase tracking-wider text-cyan-400">
              <Zap className="h-3.5 w-3.5" />
              Live Interactive Architecture Simulation
            </div>
            <h2 className="mt-1 text-2xl font-bold text-white tracking-tight">
              Watch Automated Failover Prevent Outages in Real Time
            </h2>
            <p className="mt-1 text-xs text-slate-400 max-w-xl">
              Toggle upstream scenarios below to see how NOVA's Redis circuit breaker and weighted router
              reroute traffic with zero client disruption.
            </p>
          </div>

          {/* Scenario Trigger Buttons */}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setSimulatedScenario('normal')}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                simulatedScenario === 'normal'
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-semibold'
                  : 'bg-slate-900/60 text-slate-400 border border-white/[0.08] hover:text-white'
              }`}
            >
              1. Normal Routing
            </button>
            <button
              type="button"
              onClick={() => setSimulatedScenario('openai_429')}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                simulatedScenario === 'openai_429'
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40 font-semibold'
                  : 'bg-slate-900/60 text-slate-400 border border-white/[0.08] hover:text-white'
              }`}
            >
              2. Simulate OpenAI 429 Limit
            </button>
            <button
              type="button"
              onClick={() => setSimulatedScenario('provider_outage')}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                simulatedScenario === 'provider_outage'
                  ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40 font-semibold'
                  : 'bg-slate-900/60 text-slate-400 border border-white/[0.08] hover:text-white'
              }`}
            >
              3. Simulate Multiple Outages
            </button>
          </div>
        </div>

        {/* Visual Flow Pipeline */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 pt-2">
          {/* Step 1: Inbound Client Request */}
          <div className="rounded-xl border border-white/[0.08] bg-[#161d19] p-4 space-y-2">
            <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
              Inbound Stream
            </div>
            <div className="text-sm font-semibold text-white flex items-center gap-1.5">
              <Terminal className="h-4 w-4 text-cyan-400" />
              Client SDK
            </div>
            <div className="text-xs font-mono text-cyan-300">
              POST /v1/chat/completions
            </div>
            <p className="text-[11px] text-slate-400">
              Single key: <code className="text-slate-300 font-mono">nova_pk_live_...</code>
            </p>
          </div>

          {/* Step 2: Gateway Health Scorer */}
          <div className="rounded-xl border border-white/[0.08] bg-[#161d19] p-4 space-y-2">
            <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
              Router &amp; Circuit
            </div>
            <div className="text-sm font-semibold text-white flex items-center gap-1.5">
              <Zap className="h-4 w-4 text-indigo-400" />
              NOVA Decision
            </div>
            <div className="text-xs font-mono text-emerald-400">
              Atomic Lua Check (&lt; 0.8ms)
            </div>
            <p className="text-[11px] text-slate-400">
              {simulatedScenario === 'normal' && 'OpenAI selected (Healthy, 98.4 score)'}
              {simulatedScenario === 'openai_429' && 'OpenAI isolated. Instant failover to Gemini Pro.'}
              {simulatedScenario === 'provider_outage' && 'OpenAI & Gemini quarantined. Routed to Groq.'}
            </p>
          </div>

          {/* Step 3: Upstream Provider Target */}
          <div
            className={`rounded-xl border p-4 space-y-2 transition-all ${
              simulatedScenario === 'normal'
                ? 'border-emerald-500/40 bg-emerald-950/20'
                : simulatedScenario === 'openai_429'
                ? 'border-cyan-500/40 bg-cyan-950/20'
                : 'border-amber-500/40 bg-amber-950/20'
            }`}
          >
            <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
              Active Upstream
            </div>
            <div className="text-sm font-semibold text-white flex items-center justify-between">
              <span>
                {simulatedScenario === 'normal' && 'OpenAI (Primary)'}
                {simulatedScenario === 'openai_429' && 'Google Gemini Pro (Failover #1)'}
                {simulatedScenario === 'provider_outage' && 'Groq Llama-3.3 (Failover #2)'}
              </span>
              <span className="relative flex h-2 w-2">
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
              </span>
            </div>
            <div className="text-xs font-mono text-slate-300">
              {simulatedScenario === 'normal' && 'Status: 200 OK • Latency: 168ms'}
              {simulatedScenario === 'openai_429' && 'Status: 200 OK • Failover latency: 1.2ms'}
              {simulatedScenario === 'provider_outage' && 'Status: 200 OK • Latency: 92ms'}
            </div>
          </div>

          {/* Step 4: Outcome to Client */}
          <div className="rounded-xl border border-emerald-500/30 bg-[#161d19] p-4 space-y-2">
            <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
              User Experience
            </div>
            <div className="text-sm font-semibold text-emerald-400 flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4" />
              Zero Downtime
            </div>
            <div className="text-xs font-mono text-slate-300">
              Streaming Intact
            </div>
            <p className="text-[11px] text-slate-400">
              Client never received a 429 or 503 error code.
            </p>
          </div>
        </div>
      </section>

      {/* Production Infrastructure Metrics */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-white/[0.08] bg-[#18201b] p-5">
          <div className="text-2xl font-bold text-white tracking-tight sm:text-3xl">&lt; 0.8 ms</div>
          <div className="mt-1 text-xs font-medium text-cyan-400">Gateway Latency Overhead</div>
          <p className="mt-2 text-xs text-slate-400">
            Redis Lua atomic selection runs in sub-millisecond memory time.
          </p>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[#18201b] p-5">
          <div className="text-2xl font-bold text-white tracking-tight sm:text-3xl">100%</div>
          <div className="mt-1 text-xs font-medium text-emerald-400">Zero-Secret Exposure</div>
          <p className="mt-2 text-xs text-slate-400">
            Encrypted DEKs with strict export sanitization and no secret logging.
          </p>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[#18201b] p-5">
          <div className="text-2xl font-bold text-white tracking-tight sm:text-3xl">99.995%</div>
          <div className="mt-1 text-xs font-medium text-indigo-400">Reliability Target</div>
          <p className="mt-2 text-xs text-slate-400">
            Automatic failover across multiple API groups when upstream rates cap.
          </p>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[#18201b] p-5">
          <div className="text-2xl font-bold text-white tracking-tight sm:text-3xl">Dual Wire</div>
          <div className="mt-1 text-xs font-medium text-amber-400">Native API Standards</div>
          <p className="mt-2 text-xs text-slate-400">
            OpenAI chat completions &amp; Gemini native generateContent protocols.
          </p>
        </div>
      </section>

      {/* Supported Upstream Providers Matrix */}
      <section className="space-y-6">
        <div>
          <h2 className="text-2xl font-bold text-white tracking-tight sm:text-3xl">
            Supported AI Model Providers
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Connect any number of upstream credentials per provider. NOVA unifies them into fault-tolerant pools.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-white/[0.08] bg-[#18201b] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-white">OpenAI</span>
              <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-400 font-mono">
                Healthy &bull; 99.8%
              </span>
            </div>
            <p className="text-xs text-slate-400">gpt-4o, gpt-4o-mini, o1, o3-mini</p>
            <div className="text-[11px] font-mono text-slate-500">
              Protocol: OpenAI Chat Completions
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#18201b] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-white">Google Gemini</span>
              <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-400 font-mono">
                Healthy &bull; 99.9%
              </span>
            </div>
            <p className="text-xs text-slate-400">gemini-1.5-pro, gemini-1.5-flash, gemini-2.0</p>
            <div className="text-[11px] font-mono text-slate-500">
              Protocol: Native REST + OpenAI Wire
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#18201b] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-white">Groq</span>
              <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-400 font-mono">
                Healthy &bull; 99.9%
              </span>
            </div>
            <p className="text-xs text-slate-400">llama-3.3-70b-versatile, mixtral-8x7b</p>
            <div className="text-[11px] font-mono text-slate-500">
              Protocol: High-speed LPU Inference
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#18201b] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-white">Anthropic (Claude)</span>
              <span className="rounded bg-indigo-500/10 px-1.5 py-0.5 text-[10px] text-indigo-400 font-mono">
                Supported
              </span>
            </div>
            <p className="text-xs text-slate-400">claude-3-5-sonnet, claude-3-haiku</p>
            <div className="text-[11px] font-mono text-slate-500">
              Protocol: Unified Gateway Proxy
            </div>
          </div>
        </div>
      </section>

      {/* Feature Comparison Matrix */}
      <section className="space-y-6">
        <div>
          <h2 className="text-2xl font-bold text-white tracking-tight sm:text-3xl">
            Why Top Engineering Teams Choose NOVA
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            A purpose-built AI Gateway vs standard direct API calls or generic HTTP proxies.
          </p>
        </div>

        <div className="overflow-x-auto rounded-2xl border border-white/[0.08] bg-[#18201b]">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] bg-[#161d19] text-slate-400 uppercase font-mono text-[11px]">
                <th className="py-3 px-4">Capability</th>
                <th className="py-3 px-4 text-cyan-400 font-bold">NOVA AI API HUB</th>
                <th className="py-3 px-4 text-slate-400">Direct Provider API</th>
                <th className="py-3 px-4 text-slate-400">Generic API Proxy</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-slate-300">
              <tr>
                <td className="py-3 px-4 font-medium text-white">Automated Rate Limit (429) Failover</td>
                <td className="py-3 px-4 text-emerald-400 font-semibold flex items-center gap-1.5">
                  <Check className="h-4 w-4" /> &lt; 2ms Instant
                </td>
                <td className="py-3 px-4 text-rose-400 font-mono">Throws 429 Error</td>
                <td className="py-3 px-4 text-slate-500 font-mono">Manual Scripts</td>
              </tr>
              <tr>
                <td className="py-3 px-4 font-medium text-white">Zero-Leakage Envelope Encryption</td>
                <td className="py-3 px-4 text-emerald-400 font-semibold flex items-center gap-1.5">
                  <Check className="h-4 w-4" /> AES-256-GCM + DEK/KEK
                </td>
                <td className="py-3 px-4 text-amber-400 font-mono">Plaintext in App Code</td>
                <td className="py-3 px-4 text-slate-500 font-mono">Config Variables</td>
              </tr>
              <tr>
                <td className="py-3 px-4 font-medium text-white">Streaming (SSE) Latency Overhead</td>
                <td className="py-3 px-4 text-emerald-400 font-semibold font-mono">&lt; 0.8 ms</td>
                <td className="py-3 px-4 text-slate-400 font-mono">0 ms (Direct)</td>
                <td className="py-3 px-4 text-slate-500 font-mono">15 - 50 ms</td>
              </tr>
              <tr>
                <td className="py-3 px-4 font-medium text-white">Zero-Secret Project Export &amp; Clone</td>
                <td className="py-3 px-4 text-emerald-400 font-semibold flex items-center gap-1.5">
                  <Check className="h-4 w-4" /> JSON &amp; CSV 1-Click
                </td>
                <td className="py-3 px-4 text-slate-500 font-mono">None</td>
                <td className="py-3 px-4 text-slate-500 font-mono">Exposes Raw Keys</td>
              </tr>
              <tr>
                <td className="py-3 px-4 font-medium text-white">Multi-Key Credential Pools</td>
                <td className="py-3 px-4 text-emerald-400 font-semibold flex items-center gap-1.5">
                  <Check className="h-4 w-4" /> Dynamic Priority &amp; Weights
                </td>
                <td className="py-3 px-4 text-rose-400 font-mono">Single Key Bottleneck</td>
                <td className="py-3 px-4 text-slate-500 font-mono">Basic Round-Robin</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Frequently Asked Questions Accordion */}
      <section className="space-y-6">
        <div>
          <h2 className="text-2xl font-bold text-white tracking-tight sm:text-3xl">
            Frequently Asked Questions
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Everything you need to know about integrating and scaling with NOVA AI API HUB.
          </p>
        </div>

        <div className="space-y-3">
          {faqs.map((faq, idx) => {
            const isOpen = expandedFaq === idx;
            return (
              <div
                key={faq.q}
                className="rounded-xl border border-white/[0.08] bg-[#18201b] overflow-hidden transition"
              >
                <button
                  type="button"
                  onClick={() => setExpandedFaq(isOpen ? null : idx)}
                  className="flex w-full items-center justify-between p-4 text-left text-sm font-semibold text-white hover:text-cyan-300 transition"
                >
                  <span>{faq.q}</span>
                  <ChevronDown
                    className={`h-4 w-4 text-slate-400 transition-transform duration-200 ${
                      isOpen ? 'rotate-180 text-cyan-400' : ''
                    }`}
                  />
                </button>
                {isOpen && (
                  <div className="border-t border-white/[0.06] bg-[#161d19] p-4 text-xs leading-relaxed text-slate-300">
                    {faq.a}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Final Launch Ready Call to Action */}
      <section className="rounded-3xl border border-cyan-500/30 bg-gradient-to-r from-[#18201b] via-slate-900 to-[#1e2721] p-8 sm:p-12 flex flex-col md:flex-row items-center justify-between gap-6 shadow-[0_0_40px_rgba(91, 110, 88,0.15)]">
        <div className="space-y-2 max-w-xl">
          <div className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-cyan-400">
            <Sparkles className="h-3.5 w-3.5" />
            Instant Production Deployment
          </div>
          <h3 className="text-xl font-bold text-white sm:text-2xl tracking-tight">
            Ready to deploy your high-reliability gateway?
          </h3>
          <p className="text-xs text-slate-400 leading-relaxed">
            Create a project, connect your first provider key into the encrypted vault, and issue a NOVA Project
            Key in under two minutes.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={handleCreateProject}
            className="inline-flex items-center gap-2 rounded-xl bg-[#5B6E58] px-5 py-3 text-sm font-semibold text-[#E9EAD4] shadow-[0_0_20px_rgba(91,110,88,0.35)] border border-[#8A9A83]/30 transition-all hover:bg-[#6b8268] hover:shadow-[0_0_25px_rgba(91,110,88,0.5)] active:scale-[0.98]"
          >
            Create First Project
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </section>
    </div>
  );
}
