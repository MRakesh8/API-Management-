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

  const [activeCodeTab, setActiveCodeTab] = useState<'typescript' | 'python' | 'curl'>('typescript');
  const [copiedCode, setCopiedCode] = useState(false);
  const [simulatedScenario, setSimulatedScenario] = useState<'normal' | 'openai_429' | 'provider_outage'>('normal');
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
    <div className="space-y-20 py-4 sm:py-10">
      {/* Hero Section */}
      <section className="relative">
        <div className="mx-auto max-w-4xl text-center space-y-6">
          {/* Google-style Status Chip */}
          <div className="inline-flex items-center gap-2 rounded-full border border-[#DADCE0] bg-white px-4 py-1.5 text-xs shadow-2xs">
            <span className="relative flex h-2 w-2">
              <span className="relative inline-flex h-2 w-2 rounded-full bg-[#34A853]" />
            </span>
            <span className="font-mono font-medium text-[#3C4043]">NOVA Gateway v2.4</span>
            <span className="text-[#DADCE0]">|</span>
            <span className="font-medium text-[#1A73E8]">Multi-Provider Intelligent Routing</span>
          </div>

          <h1 className="font-display text-4xl font-bold tracking-tight text-[#202124] sm:text-6xl sm:leading-[1.1]">
            The resilient AI gateway for{' '}
            <span className="text-[#1A73E8]">production workloads</span>
          </h1>

          <p className="mx-auto max-w-2xl text-base leading-relaxed text-[#5F6368] sm:text-lg">
            Pool OpenAI, Gemini, and Groq credentials into fault-tolerant routing pools. Eliminate
            single-key rate limit outages with automated health telemetry and instant failover.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={handleCreateProject}
              data-testid="hero-create-project-btn"
              className="inline-flex items-center gap-2 rounded-full bg-[#1A73E8] px-6 py-3 text-sm font-medium text-white shadow-xs transition-colors hover:bg-[#1765CC] active:scale-[0.99]"
            >
              Get started with a project
              <ArrowRight className="h-4 w-4" />
            </button>

            <Link
              to="/explore"
              data-testid="hero-explore-btn"
              className="inline-flex items-center gap-2 rounded-full border border-[#DADCE0] bg-white px-6 py-3 text-sm font-medium text-[#1A73E8] transition-colors hover:bg-[#F8F9FA] hover:border-[#AECBFA]"
            >
              <Compass className="h-4 w-4" />
              Live Gateway Dashboard
            </Link>

            <Link
              to="/docs"
              className="inline-flex items-center gap-1 rounded-full px-4 py-3 text-sm font-medium text-[#5F6368] transition-colors hover:bg-[#F1F3F4] hover:text-[#202124]"
            >
              Documentation
              <ChevronRight className="h-4 w-4" />
            </Link>
          </div>
        </div>

        {/* Live Interactive Developer Preview Window */}
        <div className="mt-12 mx-auto max-w-5xl rounded-2xl border border-[#DADCE0] bg-white shadow-sm overflow-hidden">
          {/* Window Chrome Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-[#3C4043] bg-[#202124] px-4 py-3 gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#EA4335]" />
                <span className="h-2.5 w-2.5 rounded-full bg-[#FBBC04]" />
                <span className="h-2.5 w-2.5 rounded-full bg-[#34A853]" />
              </div>
              <span className="ml-2 font-mono text-[11px] text-[#9AA0A6]">
                gateway.nova-ai.io &bull; SSE Stream Active
              </span>
            </div>

            {/* Language Switcher Tabs */}
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1 rounded-lg bg-[#303134] p-0.5 border border-[#3C4043]">
                {(['typescript', 'python', 'curl'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setActiveCodeTab(tab)}
                    className={`rounded-md px-2.5 py-1 text-xs font-mono transition-colors ${
                      activeCodeTab === tab
                        ? 'bg-[#1A73E8] text-white font-medium'
                        : 'text-[#BDC1C6] hover:text-white'
                    }`}
                  >
                    {tab === 'typescript' ? 'TypeScript' : tab === 'python' ? 'Python' : 'cURL'}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={handleCopyCode}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#3C4043] bg-[#303134] px-2.5 py-1 text-xs text-[#E8EAED] hover:bg-[#3C4043] transition-colors"
                title="Copy snippet"
              >
                {copiedCode ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#81C995]" />
                    <span className="text-[#81C995]">Copied</span>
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
          <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[#DADCE0]">
            {/* Code editor pane */}
            <div className="lg:col-span-8 p-5 bg-[#202124]">
              <pre className="font-mono text-xs leading-relaxed text-[#E8EAED] overflow-x-auto selection:bg-[#1A73E8]/40">
                <code>{codeSnippets[activeCodeTab]}</code>
              </pre>
            </div>

            {/* Live Gateway Telemetry Panel */}
            <div className="lg:col-span-4 p-5 bg-white space-y-4">
              <div className="flex items-center justify-between text-xs font-medium">
                <span className="flex items-center gap-1.5 text-[#1A73E8] font-semibold">
                  <Activity className="h-4 w-4" /> Live Gateway Route
                </span>
                <span className="rounded-full bg-[#E6F4EA] px-2.5 py-0.5 text-[11px] text-[#1E8E3E] font-mono font-medium">
                  HTTP 200
                </span>
              </div>

              <div className="space-y-3 text-xs">
                <div className="rounded-xl border border-[#E8EAED] bg-[#F8F9FA] p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#5F6368]">Selected Provider</span>
                    <span className="font-semibold text-[#202124]">Google Gemini Pro</span>
                  </div>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#5F6368]">Failover Engine</span>
                    <span className="text-[#1E8E3E] font-mono font-medium">Healthy (Rank #1)</span>
                  </div>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#5F6368]">Circuit Breaker</span>
                    <span className="text-[#3C4043] font-mono">Closed &bull; 0 Fails</span>
                  </div>
                </div>

                <div className="rounded-xl border border-[#E8EAED] bg-[#F8F9FA] p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#5F6368]">TTFT Latency</span>
                    <span className="text-[#1A73E8] font-mono font-medium">184 ms</span>
                  </div>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#5F6368]">Gateway Overhead</span>
                    <span className="text-[#1E8E3E] font-mono font-medium">&lt; 0.8 ms</span>
                  </div>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#5F6368]">Envelope Decryption</span>
                    <span className="text-[#3C4043] font-mono font-medium">AES-256-GCM</span>
                  </div>
                </div>
              </div>

              <div className="pt-1">
                <Link
                  to="/playground"
                  className="flex w-full items-center justify-center gap-2 rounded-full bg-[#E8F0FE] py-2.5 text-xs font-semibold text-[#1967D2] hover:bg-[#D2E3FC] transition-colors"
                >
                  <Play className="h-3.5 w-3.5" /> Test in Interactive Playground
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Interactive Failover Simulator Showcase */}
      <section className="rounded-2xl border border-[#DADCE0] bg-white p-6 sm:p-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#1A73E8]">
              <Zap className="h-3.5 w-3.5" />
              Live Architecture Simulation
            </div>
            <h2 className="mt-1 font-display text-2xl font-bold text-[#202124] tracking-tight">
              Watch automated failover prevent outages in real time
            </h2>
            <p className="mt-1 text-xs text-[#5F6368] max-w-xl">
              Toggle upstream scenarios below to see how NOVA&apos;s Redis circuit breaker and weighted router
              reroute traffic with zero client disruption.
            </p>
          </div>

          {/* Scenario Trigger Pills */}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setSimulatedScenario('normal')}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
                simulatedScenario === 'normal'
                  ? 'bg-[#E6F4EA] text-[#1E8E3E] border border-[#CEEAD6] font-semibold'
                  : 'bg-[#F1F3F4] text-[#3C4043] border border-transparent hover:bg-[#E8EAED]'
              }`}
            >
              1. Normal Routing
            </button>
            <button
              type="button"
              onClick={() => setSimulatedScenario('openai_429')}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
                simulatedScenario === 'openai_429'
                  ? 'bg-[#FEF7E0] text-[#B06000] border border-[#FEEFC3] font-semibold'
                  : 'bg-[#F1F3F4] text-[#3C4043] border border-transparent hover:bg-[#E8EAED]'
              }`}
            >
              2. Simulate OpenAI 429
            </button>
            <button
              type="button"
              onClick={() => setSimulatedScenario('provider_outage')}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
                simulatedScenario === 'provider_outage'
                  ? 'bg-[#FCE8E6] text-[#D93025] border border-[#FAD2CF] font-semibold'
                  : 'bg-[#F1F3F4] text-[#3C4043] border border-transparent hover:bg-[#E8EAED]'
              }`}
            >
              3. Multiple Outages
            </button>
          </div>
        </div>

        {/* Visual Flow Pipeline */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 pt-2">
          <div className="rounded-xl border border-[#DADCE0] bg-[#F8F9FA] p-4 space-y-2">
            <div className="text-[10px] font-mono uppercase tracking-wider text-[#5F6368]">
              Inbound Stream
            </div>
            <div className="text-sm font-semibold text-[#202124] flex items-center gap-1.5">
              <Terminal className="h-4 w-4 text-[#1A73E8]" />
              Client SDK
            </div>
            <div className="text-xs font-mono text-[#1A73E8]">
              POST /v1/chat/completions
            </div>
            <p className="text-[11px] text-[#5F6368]">
              Single key:{' '}
              <code className="text-[#1967D2] bg-[#E8F0FE] px-1.5 py-0.5 rounded font-mono font-medium">
                nova_pk_live_...
              </code>
            </p>
          </div>

          <div className="rounded-xl border border-[#DADCE0] bg-[#F8F9FA] p-4 space-y-2">
            <div className="text-[10px] font-mono uppercase tracking-wider text-[#5F6368]">
              Router &amp; Circuit
            </div>
            <div className="text-sm font-semibold text-[#202124] flex items-center gap-1.5">
              <Zap className="h-4 w-4 text-[#1A73E8]" />
              NOVA Decision
            </div>
            <div className="text-xs font-mono text-[#1E8E3E] font-semibold">
              Atomic Lua Check (&lt; 0.8ms)
            </div>
            <p className="text-[11px] text-[#5F6368]">
              {simulatedScenario === 'normal' && 'OpenAI selected (Healthy, 98.4 score)'}
              {simulatedScenario === 'openai_429' && 'OpenAI isolated. Instant failover to Gemini Pro.'}
              {simulatedScenario === 'provider_outage' && 'OpenAI & Gemini quarantined. Routed to Groq.'}
            </p>
          </div>

          <div
            className={`rounded-xl border p-4 space-y-2 transition-colors ${
              simulatedScenario === 'normal'
                ? 'border-[#CEEAD6] bg-[#E6F4EA]'
                : simulatedScenario === 'openai_429'
                ? 'border-[#D2E3FC] bg-[#E8F0FE]'
                : 'border-[#FEEFC3] bg-[#FEF7E0]'
            }`}
          >
            <div className="text-[10px] font-mono uppercase tracking-wider text-[#5F6368]">
              Active Upstream
            </div>
            <div className="text-sm font-semibold text-[#202124] flex items-center justify-between">
              <span>
                {simulatedScenario === 'normal' && 'OpenAI (Primary)'}
                {simulatedScenario === 'openai_429' && 'Google Gemini Pro (Failover #1)'}
                {simulatedScenario === 'provider_outage' && 'Groq Llama-3.3 (Failover #2)'}
              </span>
              <span className="inline-flex h-2 w-2 rounded-full bg-[#34A853]" />
            </div>
            <div className="text-xs font-mono text-[#3C4043] font-medium">
              {simulatedScenario === 'normal' && 'Status: 200 OK • Latency: 168ms'}
              {simulatedScenario === 'openai_429' && 'Status: 200 OK • Failover latency: 1.2ms'}
              {simulatedScenario === 'provider_outage' && 'Status: 200 OK • Latency: 92ms'}
            </div>
          </div>

          <div className="rounded-xl border border-[#CEEAD6] bg-[#E6F4EA] p-4 space-y-2">
            <div className="text-[10px] font-mono uppercase tracking-wider text-[#1E8E3E]">
              User Experience
            </div>
            <div className="text-sm font-semibold text-[#137333] flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-[#1E8E3E]" />
              Zero Downtime
            </div>
            <div className="text-xs font-mono text-[#1E8E3E] font-semibold">
              Streaming Intact
            </div>
            <p className="text-[11px] text-[#3C4043]">
              Client never received a 429 or 503 error code.
            </p>
          </div>
        </div>
      </section>

      {/* Production Infrastructure Metrics */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-[#DADCE0] bg-white p-5">
          <div className="font-display text-2xl font-bold text-[#202124] tracking-tight sm:text-3xl">&lt; 0.8 ms</div>
          <div className="mt-1 text-xs font-semibold text-[#1A73E8]">Gateway Latency Overhead</div>
          <p className="mt-2 text-xs text-[#5F6368]">
            Redis Lua atomic selection runs in sub-millisecond memory time.
          </p>
        </div>

        <div className="rounded-2xl border border-[#DADCE0] bg-white p-5">
          <div className="font-display text-2xl font-bold text-[#202124] tracking-tight sm:text-3xl">100%</div>
          <div className="mt-1 text-xs font-semibold text-[#1E8E3E]">Zero-Secret Exposure</div>
          <p className="mt-2 text-xs text-[#5F6368]">
            Encrypted DEKs with strict export sanitization and no secret logging.
          </p>
        </div>

        <div className="rounded-2xl border border-[#DADCE0] bg-white p-5">
          <div className="font-display text-2xl font-bold text-[#202124] tracking-tight sm:text-3xl">99.995%</div>
          <div className="mt-1 text-xs font-semibold text-[#1A73E8]">Reliability Target</div>
          <p className="mt-2 text-xs text-[#5F6368]">
            Automatic failover across multiple API groups when upstream rates cap.
          </p>
        </div>

        <div className="rounded-2xl border border-[#DADCE0] bg-white p-5">
          <div className="font-display text-2xl font-bold text-[#202124] tracking-tight sm:text-3xl">Dual Wire</div>
          <div className="mt-1 text-xs font-semibold text-[#E37400]">Native API Standards</div>
          <p className="mt-2 text-xs text-[#5F6368]">
            OpenAI chat completions &amp; Gemini native generateContent protocols.
          </p>
        </div>
      </section>

      {/* Supported Upstream Providers Matrix */}
      <section className="space-y-6">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#202124] tracking-tight sm:text-3xl">
            Supported AI model providers
          </h2>
          <p className="mt-1 text-sm text-[#5F6368]">
            Connect any number of upstream credentials per provider. NOVA unifies them into fault-tolerant pools.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-[#DADCE0] bg-white p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[#202124]">OpenAI</span>
              <span className="rounded-full bg-[#E6F4EA] px-2.5 py-0.5 text-[11px] text-[#1E8E3E] font-mono font-medium">
                Healthy &bull; 99.8%
              </span>
            </div>
            <p className="text-xs text-[#5F6368]">gpt-4o, gpt-4o-mini, o1, o3-mini</p>
            <div className="text-[11px] font-mono text-[#80868B]">
              Protocol: OpenAI Chat Completions
            </div>
          </div>

          <div className="rounded-2xl border border-[#DADCE0] bg-white p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[#202124]">Google Gemini</span>
              <span className="rounded-full bg-[#E6F4EA] px-2.5 py-0.5 text-[11px] text-[#1E8E3E] font-mono font-medium">
                Healthy &bull; 99.9%
              </span>
            </div>
            <p className="text-xs text-[#5F6368]">gemini-1.5-pro, gemini-1.5-flash, gemini-2.0</p>
            <div className="text-[11px] font-mono text-[#80868B]">
              Protocol: Native REST + OpenAI Wire
            </div>
          </div>

          <div className="rounded-2xl border border-[#DADCE0] bg-white p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[#202124]">Groq</span>
              <span className="rounded-full bg-[#E6F4EA] px-2.5 py-0.5 text-[11px] text-[#1E8E3E] font-mono font-medium">
                Healthy &bull; 99.9%
              </span>
            </div>
            <p className="text-xs text-[#5F6368]">llama-3.3-70b-versatile, mixtral-8x7b</p>
            <div className="text-[11px] font-mono text-[#80868B]">
              Protocol: High-speed LPU Inference
            </div>
          </div>

          <div className="rounded-2xl border border-[#DADCE0] bg-white p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[#202124]">Anthropic (Claude)</span>
              <span className="rounded-full bg-[#E8F0FE] px-2.5 py-0.5 text-[11px] text-[#1967D2] font-mono font-medium">
                Supported
              </span>
            </div>
            <p className="text-xs text-[#5F6368]">claude-3-5-sonnet, claude-3-haiku</p>
            <div className="text-[11px] font-mono text-[#80868B]">
              Protocol: Unified Gateway Proxy
            </div>
          </div>
        </div>
      </section>

      {/* Feature Comparison Matrix */}
      <section className="space-y-6">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#202124] tracking-tight sm:text-3xl">
            Why engineering teams choose NOVA
          </h2>
          <p className="mt-1 text-sm text-[#5F6368]">
            A purpose-built AI Gateway vs standard direct API calls or generic HTTP proxies.
          </p>
        </div>

        <div className="overflow-x-auto rounded-2xl border border-[#DADCE0] bg-white">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#DADCE0] bg-[#F8F9FA] text-[#5F6368] uppercase font-mono text-[11px]">
                <th className="py-3.5 px-5">Capability</th>
                <th className="py-3.5 px-5 text-[#1A73E8] font-bold">NOVA AI API HUB</th>
                <th className="py-3.5 px-5">Direct Provider API</th>
                <th className="py-3.5 px-5">Generic API Proxy</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E8EAED] text-[#3C4043]">
              <tr>
                <td className="py-3.5 px-5 font-medium text-[#202124]">Automated Rate Limit (429) Failover</td>
                <td className="py-3.5 px-5 text-[#1E8E3E] font-semibold flex items-center gap-1.5">
                  <Check className="h-4 w-4" /> &lt; 2ms Instant
                </td>
                <td className="py-3.5 px-5 text-[#D93025] font-mono">Throws 429 Error</td>
                <td className="py-3.5 px-5 text-[#5F6368] font-mono">Manual Scripts</td>
              </tr>
              <tr>
                <td className="py-3.5 px-5 font-medium text-[#202124]">Zero-Leakage Envelope Encryption</td>
                <td className="py-3.5 px-5 text-[#1E8E3E] font-semibold flex items-center gap-1.5">
                  <Check className="h-4 w-4" /> AES-256-GCM + DEK/KEK
                </td>
                <td className="py-3.5 px-5 text-[#E37400] font-mono">Plaintext in App Code</td>
                <td className="py-3.5 px-5 text-[#5F6368] font-mono">Config Variables</td>
              </tr>
              <tr>
                <td className="py-3.5 px-5 font-medium text-[#202124]">Streaming (SSE) Latency Overhead</td>
                <td className="py-3.5 px-5 text-[#1E8E3E] font-semibold font-mono">&lt; 0.8 ms</td>
                <td className="py-3.5 px-5 text-[#5F6368] font-mono">0 ms (Direct)</td>
                <td className="py-3.5 px-5 text-[#5F6368] font-mono">15 - 50 ms</td>
              </tr>
              <tr>
                <td className="py-3.5 px-5 font-medium text-[#202124]">Zero-Secret Project Export &amp; Clone</td>
                <td className="py-3.5 px-5 text-[#1E8E3E] font-semibold flex items-center gap-1.5">
                  <Check className="h-4 w-4" /> JSON &amp; CSV 1-Click
                </td>
                <td className="py-3.5 px-5 text-[#5F6368] font-mono">None</td>
                <td className="py-3.5 px-5 text-[#5F6368] font-mono">Exposes Raw Keys</td>
              </tr>
              <tr>
                <td className="py-3.5 px-5 font-medium text-[#202124]">Multi-Key Credential Pools</td>
                <td className="py-3.5 px-5 text-[#1E8E3E] font-semibold flex items-center gap-1.5">
                  <Check className="h-4 w-4" /> Dynamic Priority &amp; Weights
                </td>
                <td className="py-3.5 px-5 text-[#D93025] font-mono">Single Key Bottleneck</td>
                <td className="py-3.5 px-5 text-[#5F6368] font-mono">Basic Round-Robin</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Frequently Asked Questions Accordion */}
      <section className="space-y-6">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#202124] tracking-tight sm:text-3xl">
            Frequently asked questions
          </h2>
          <p className="mt-1 text-sm text-[#5F6368]">
            Everything you need to know about integrating and scaling with NOVA AI API HUB.
          </p>
        </div>

        <div className="space-y-3">
          {faqs.map((faq, idx) => {
            const isOpen = expandedFaq === idx;
            return (
              <div
                key={faq.q}
                className="rounded-2xl border border-[#DADCE0] bg-white overflow-hidden transition-colors"
              >
                <button
                  type="button"
                  onClick={() => setExpandedFaq(isOpen ? null : idx)}
                  className="flex w-full items-center justify-between p-5 text-left text-sm font-semibold text-[#202124] hover:bg-[#F8F9FA] transition-colors"
                >
                  <span>{faq.q}</span>
                  <ChevronDown
                    className={`h-4 w-4 text-[#5F6368] transition-transform duration-200 ${
                      isOpen ? 'rotate-180 text-[#1A73E8]' : ''
                    }`}
                  />
                </button>
                {isOpen && (
                  <div className="border-t border-[#E8EAED] bg-[#F8F9FA] px-5 py-4 text-xs leading-relaxed text-[#3C4043]">
                    {faq.a}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Final Launch Ready Call to Action */}
      <section className="rounded-3xl border border-[#D2E3FC] bg-[#E8F0FE] p-8 sm:p-12 flex flex-col md:flex-row items-center justify-between gap-6">
        <div className="space-y-2 max-w-xl">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1967D2]">
            <Sparkles className="h-4 w-4" />
            Instant Production Deployment
          </div>
          <h3 className="font-display text-xl font-bold text-[#202124] sm:text-2xl tracking-tight">
            Ready to deploy your high-reliability gateway?
          </h3>
          <p className="text-xs text-[#3C4043] leading-relaxed">
            Create a project, connect your first provider key into the encrypted vault, and issue a NOVA Project
            Key in under two minutes.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={handleCreateProject}
            className="inline-flex items-center gap-2 rounded-full bg-[#1A73E8] px-6 py-3 text-sm font-medium text-white shadow-xs transition-colors hover:bg-[#1765CC] active:scale-[0.99]"
          >
            Create First Project
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </section>
    </div>
  );
}
