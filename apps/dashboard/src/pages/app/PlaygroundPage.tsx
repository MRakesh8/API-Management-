import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  Clipboard,
  Code2,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  FolderGit2,
  Key,
  Loader2,
  Play,
  RotateCcw,
  Sliders,
  Sparkles,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useUiMode } from '../../context/UiModeContext';
import {
  cpApi,
  gwApi,
  type ApiGroupItem,
  type PlaygroundModelItem,
  type ProjectApiKeyItem,
  type ProjectItem,
  type ProviderCredentialItem,
} from '../../lib/api';

export function PlaygroundPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { authenticated, loading: authLoading } = useAuth();
  const { isSimple, isAdvanced } = useUiMode();

  // Project and Keys state
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [projectKeys, setProjectKeys] = useState<ProjectApiKeyItem[]>([]);
  const [credentials, setCredentials] = useState<ProviderCredentialItem[]>([]);
  const [selectedKeyId, setSelectedKeyId] = useState<string>('auto');
  const [playgroundToken, setPlaygroundToken] = useState<string>('');
  const [manualKey, setManualKey] = useState<string>('');
  const [isRewritingKey, setIsRewritingKey] = useState<boolean>(false);
  const [copiedActiveKey, setCopiedActiveKey] = useState<boolean>(false);
  const [showSecretKey, setShowSecretKey] = useState<boolean>(false);

  // Config State
  const [models, setModels] = useState<PlaygroundModelItem[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>('auto');
  const [autoResolvedModel, setAutoResolvedModel] = useState<string>('');
  const [groups, setGroups] = useState<ApiGroupItem[]>([]);
  const [selectedGroup, setSelectedGroup] = useState<string>('');
  const [temperature, setTemperature] = useState<number>(0.7);
  const [maxTokens, setMaxTokens] = useState<number>(1024);
  const [isStreaming, setIsStreaming] = useState<boolean>(true);
  const [creatingTestKey, setCreatingTestKey] = useState(false);
  const [systemPrompt, setSystemPrompt] = useState<string>(
    'You are a helpful and intelligent AI assistant powered by NOVA AI API HUB.',
  );
  const [userPrompt, setUserPrompt] = useState<string>(
    'Hello NOVA! Tell me about your gateway features in three concise bullet points.',
  );

  // Execution & Response State
  const [responseContent, setResponseContent] = useState<string>('');
  const [isExecuting, setIsExecuting] = useState<boolean>(false);
  const [executionError, setExecutionError] = useState<string | null>(null);
  const [executionMetadata, setExecutionMetadata] = useState<{
    durationMs: number;
    tokens?: { prompt: number; completion: number; total: number };
    requestId?: string;
    model: string;
    provider: string;
  } | null>(null);

  // Code Tab state
  const [codeTab, setCodeTab] = useState<'curl' | 'js' | 'python'>('curl');
  const [copiedCode, setCopiedCode] = useState(false);

  // Abort controller ref
  const abortControllerRef = useRef<AbortController | null>(null);

  // 1. Initial Load of Projects
  useEffect(() => {
    if (!authLoading && authenticated) {
      cpApi
        .listProjects()
        .then((res) => {
          setProjects(res.projects);
          const initialId = searchParams.get('project') || res.projects[0]?.id;
          if (initialId) {
            setSelectedProjectId(initialId);
          }
        })
        .catch(() => undefined);
    }
  }, [authLoading, authenticated, searchParams]);

  // 2. Load Project Models, Groups, Keys, and Credentials on Project Change
  useEffect(() => {
    if (!selectedProjectId) return;

    // Load models
    cpApi
      .getPlaygroundModels(selectedProjectId)
      .then((res) => {
        setModels(res.models);
      })
      .catch(() => undefined);

    // Load groups
    cpApi
      .listGroups(selectedProjectId)
      .then((res) => {
        setGroups(res.groups.filter((g) => g.isEnabled));
      })
      .catch(() => undefined);

    // Load credentials (vault provider keys like Google Gemini, OpenAI, Groq)
    cpApi
      .listCredentials(selectedProjectId)
      .then((res) => {
        const active = res.credentials.filter((c) => c.status === 'active');
        setCredentials(active);
      })
      .catch(() => undefined);

    // Load keys
    cpApi
      .listProjectKeys(selectedProjectId)
      .then((res) => {
        const active = res.keys.filter((k) => k.status === 'active');
        setProjectKeys(active);
        const defaultKeyId = active[0]?.id || 'auto';
        setSelectedKeyId(defaultKeyId);
        cpApi
          .getPlaygroundToken(selectedProjectId, defaultKeyId !== 'auto' ? defaultKeyId : undefined)
          .then((tokRes) => {
            setPlaygroundToken(tokRes.token);
          })
          .catch(() => undefined);
      })
      .catch(() => undefined);
  }, [selectedProjectId]);

  const handleProjectChange = (projectId: string) => {
    setSelectedProjectId(projectId);
    setSearchParams({ project: projectId });
    setIsRewritingKey(false);
  };

  const handleKeySelectionChange = (keyId: string) => {
    setSelectedKeyId(keyId);
    if (keyId === 'manual') {
      setIsRewritingKey(true);
      return;
    }
    setIsRewritingKey(false);

    if (keyId.startsWith('cred_')) {
      const credId = keyId.slice(5);
      const cred = credentials.find((c) => c.id === credId);
      if (cred && cred.discoveredModels && cred.discoveredModels.length > 0) {
        setSelectedModel(cred.discoveredModels[0]?.modelId ?? 'gemini-1.5-pro');
      } else if (cred?.providerSlug === 'gemini') {
        setSelectedModel('gemini-1.5-pro');
      }
      if (selectedProjectId) {
        cpApi
          .getPlaygroundToken(selectedProjectId)
          .then((tokRes) => {
            setPlaygroundToken(tokRes.token);
          })
          .catch(() => undefined);
      }
      return;
    }

    if (selectedProjectId) {
      cpApi
        .getPlaygroundToken(selectedProjectId, keyId !== 'auto' ? keyId : undefined)
        .then((tokRes) => {
          setPlaygroundToken(tokRes.token);
        })
        .catch(() => undefined);
    }
  };

  const activeApiKey =
    selectedKeyId === 'manual' ? manualKey.trim() : (playgroundToken || manualKey.trim());

  let displayKeyMask = 'Auto Project Session';
  if (selectedKeyId === 'manual') {
    displayKeyMask = manualKey
      ? `${manualKey.slice(0, 12)}...${manualKey.slice(-4)}`
      : 'Custom Key (Manual)';
  } else if (selectedKeyId.startsWith('cred_')) {
    const cred = credentials.find((c) => c.id === selectedKeyId.slice(5));
    displayKeyMask = cred ? `${cred.providerDisplayName}: ${cred.keyMask}` : 'Vault Credential';
  } else {
    const pk = projectKeys.find((k) => k.id === selectedKeyId);
    displayKeyMask = pk
      ? `${pk.name} (${pk.maskedKey})`
      : playgroundToken
      ? `${playgroundToken.slice(0, 15)}...`
      : 'Project Session Key';
  }

  const handleCopyActiveKey = async () => {
    const toCopy = activeApiKey || displayKeyMask;
    if (toCopy) {
      await navigator.clipboard.writeText(toCopy);
      setCopiedActiveKey(true);
      setTimeout(() => setCopiedActiveKey(false), 2000);
    }
  };

  const handlePasteKey = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) setManualKey(text.trim());
    } catch {
      // ignore
    }
  };

  const handleClearKey = () => {
    setManualKey('');
    setExecutionError(null);
  };

  const handleSaveRewrittenKey = () => {
    if (!manualKey.trim()) {
      setExecutionError('Please paste or type an API key before saving.');
      return;
    }
    setSelectedKeyId('manual');
    setIsRewritingKey(false);
    setExecutionError(null);
  };

  // Stop active streaming execution
  const handleStopExecution = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsExecuting(false);
  };

  // Create a 1-click test key for playground testing
  const handleCreateTestKey = async () => {
    if (!selectedProjectId || creatingTestKey) return;
    setCreatingTestKey(true);
    setExecutionError(null);
    try {
      const res = await cpApi.createProjectKey(selectedProjectId, {
        name: `Playground Key (${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`,
        environment: 'live',
      });
      setManualKey(res.plaintextKey);
      setPlaygroundToken(res.plaintextKey);
      setSelectedKeyId(res.key.id);
      setProjectKeys((prev) => [res.key, ...prev]);
    } catch (err) {
      setExecutionError(err instanceof Error ? err.message : 'Failed to create test API key.');
    } finally {
      setCreatingTestKey(false);
    }
  };

  // Run Playground API Request
  const handleSendRequest = async () => {
    if (!activeApiKey) {
      setExecutionError(
        'Please select a Project API Key or enter a key to execute requests.',
      );
      return;
    }

    setExecutionError(null);
    setResponseContent('');
    setExecutionMetadata(null);
    setIsExecuting(true);

    // Resolve actual model if "auto" is selected
    let effectiveModel = selectedModel;
    if (selectedModel === 'auto') {
      const bestCandidate =
        models.find((m) => m.hasCredential && m.recommended) ||
        models.find((m) => m.hasCredential) ||
        models[0];
      effectiveModel = bestCandidate?.id || 'gpt-4o';
      setAutoResolvedModel(effectiveModel);
    } else {
      setAutoResolvedModel('');
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    const startTime = Date.now();

    try {
      const messages = [
        ...(systemPrompt.trim() ? [{ role: 'system' as const, content: systemPrompt.trim() }] : []),
        { role: 'user' as const, content: userPrompt.trim() || 'Hello!' },
      ];

      const payload = {
        model: effectiveModel,
        messages,
        temperature,
        max_tokens: maxTokens,
        stream: isStreaming,
        ...(selectedGroup ? { group: selectedGroup } : {}),
      };

      const res = await gwApi.executeChatCompletion(activeApiKey, payload, controller.signal);

      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        throw new Error(
          errJson?.error?.message || `Gateway returned HTTP ${res.status}: ${res.statusText}`,
        );
      }

      const activeModelObj = models.find((m) => m.id === effectiveModel);
      const providerSlug = activeModelObj?.providerSlug ?? 'openai';

      if (!isStreaming) {
        // Non-streaming JSON response
        const data = await res.json();
        const durationMs = Date.now() - startTime;
        const choice = data.choices?.[0];
        setResponseContent(choice?.message?.content || '');

        setExecutionMetadata({
          durationMs,
          tokens: data.usage
            ? {
                prompt: data.usage.prompt_tokens,
                completion: data.usage.completion_tokens,
                total: data.usage.total_tokens,
              }
            : undefined,
          requestId: data.id,
          model: selectedModel,
          provider: providerSlug,
        });
      } else {
        // Live SSE Streaming response
        if (!res.body) throw new Error('Response body stream is null.');

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let accumulatedContent = '';
        let lastTokens: { prompt: number; completion: number; total: number } | undefined = undefined;
        let lastReqId = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line || !line.startsWith('data:')) continue;
            const dataStr = line.slice(5).trim();
            if (dataStr === '[DONE]') break;

            try {
              const chunk = JSON.parse(dataStr);
              if (chunk.id) lastReqId = chunk.id;
              const delta = chunk.choices?.[0]?.delta?.content;
              if (delta) {
                accumulatedContent += delta;
                setResponseContent(accumulatedContent);
              }
              if (chunk.usage) {
                lastTokens = {
                  prompt: chunk.usage.prompt_tokens,
                  completion: chunk.usage.completion_tokens,
                  total: chunk.usage.total_tokens,
                };
              }
            } catch {
              // Ignore unparseable SSE lines
            }
          }
        }

        const durationMs = Date.now() - startTime;
        setExecutionMetadata({
          durationMs,
          tokens: lastTokens,
          requestId: lastReqId,
          model: selectedModel,
          provider: providerSlug,
        });
      }
    } catch (err: unknown) {
      if ((err as Error)?.name === 'AbortError') {
        // Client intentionally aborted stream
      } else {
        setExecutionError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setIsExecuting(false);
      abortControllerRef.current = null;
    }
  };

  // Generate Code Snippets dynamically
  const generateSnippet = (type: 'curl' | 'js' | 'python'): string => {
    const keyPlaceholder = activeApiKey || 'nova_pk_live_your_project_key';
    const origin = window.location.origin;

    if (type === 'curl') {
      return `curl ${origin}/v1/chat/completions \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${keyPlaceholder}" \\
  -d '{
    "model": "${selectedModel}",
    "messages": [
      {"role": "system", "content": ${JSON.stringify(systemPrompt)}},
      {"role": "user", "content": ${JSON.stringify(userPrompt)}}
    ],
    "temperature": ${temperature},
    "max_tokens": ${maxTokens},
    "stream": ${isStreaming}
  }'`;
    }

    if (type === 'js') {
      return `import OpenAI from 'openai';

const client = new OpenAI({
  baseURL: '${origin}/v1',
  apiKey: '${keyPlaceholder}',
});

async function main() {
  const response = await client.chat.completions.create({
    model: '${selectedModel}',
    messages: [
      { role: 'system', content: ${JSON.stringify(systemPrompt)} },
      { role: 'user', content: ${JSON.stringify(userPrompt)} }
    ],
    temperature: ${temperature},
    max_tokens: ${maxTokens},
    stream: ${isStreaming},
  });

  if (${isStreaming}) {
    for await (const chunk of response) {
      process.stdout.write(chunk.choices[0]?.delta?.content || '');
    }
  } else {
    console.log(response.choices[0].message.content);
  }
}

main();`;
    }

    return `from openai import OpenAI

client = OpenAI(
    base_url="${origin}/v1",
    api_key="${keyPlaceholder}",
)

response = client.chat.completions.create(
    model="${selectedModel}",
    messages=[
        {"role": "system", "content": ${JSON.stringify(systemPrompt)}},
        {"role": "user", "content": ${JSON.stringify(userPrompt)}},
    ],
    temperature=${temperature},
    max_tokens=${maxTokens},
    stream=${isStreaming},
)

if ${isStreaming ? 'True' : 'False'}:
    for chunk in response:
        print(chunk.choices[0].delta.content or "", end="")
else:
    print(response.choices[0].message.content)
`;
  };

  const copyCode = (text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-white">AI Gateway Playground</h1>
            <span className="rounded-md bg-cyan-500/10 px-2 py-0.5 text-xs font-semibold text-cyan-400 border border-cyan-500/20">
              Interactive
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-400">
            Send live completions through NOVA Gateway with streaming SSE, parameter tuning, and dynamic SDK export.
          </p>
        </div>

        {/* Project Switcher */}
        {projects.length > 0 && (
          <div className="flex items-center gap-2.5">
            <span className="text-xs font-medium text-slate-400">Project:</span>
            <select
              value={selectedProjectId}
              onChange={(e) => handleProjectChange(e.target.value)}
              className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-sm font-medium text-slate-200 focus:border-cyan-500 focus:outline-none"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Simple Mode Guided Banner */}
      {isSimple && (
        <div className="rounded-2xl border border-cyan-500/20 bg-gradient-to-r from-cyan-950/30 via-slate-900/60 to-indigo-950/20 p-4 text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2.5 text-cyan-200">
            <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400 shrink-0">
              <Sparkles className="h-4 w-4" />
            </span>
            <span>
              <strong className="text-white">Beginner Guide:</strong> Pick a model below, type your question, and click <strong>Send Request</strong>. NOVA automatically routes to your active vault credentials.
            </span>
          </div>
          {selectedProjectId && (
            <Link
              to={`/projects/${selectedProjectId}`}
              className="self-start sm:self-auto inline-flex items-center gap-1 font-semibold text-cyan-400 hover:text-cyan-300 shrink-0"
            >
              Manage Credentials <ArrowRight className="h-3 w-3" />
            </Link>
          )}
        </div>
      )}

      {/* Main Playground Workspace: 2-column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Configuration Controls (5 cols) */}
        <div className="lg:col-span-5 space-y-5 rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
            <h2 className="text-sm font-bold uppercase tracking-wider text-white flex items-center gap-2">
              <Sliders className="h-4 w-4 text-cyan-400" />
              Parameters & Credentials
            </h2>
            <button
              type="button"
              onClick={() => {
                setTemperature(0.7);
                setMaxTokens(1024);
                setIsStreaming(true);
              }}
              title="Reset parameters"
              className="text-xs text-slate-400 hover:text-white flex items-center gap-1 transition"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          </div>

          {/* Active Project Selector */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                <FolderGit2 className="h-3.5 w-3.5 text-cyan-400" />
                Target Project
              </label>
              {selectedProjectId && (
                <Link
                  to={`/projects/${selectedProjectId}`}
                  className="text-[11px] font-medium text-cyan-400 hover:text-cyan-300 flex items-center gap-1 transition"
                  title="Open this project in credentials vault"
                >
                  Manage Keys & Vault &rarr;
                </Link>
              )}
            </div>
            <select
              data-testid="playground-project-select"
              value={selectedProjectId}
              onChange={(e) => handleProjectChange(e.target.value)}
              className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2 text-xs font-medium text-slate-200 focus:border-cyan-500 focus:outline-none"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  📁 {p.name} ({p.slug})
                </option>
              ))}
            </select>
          </div>

          {/* Project API Key & Vault Credentials Selector */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                <Key className="h-3.5 w-3.5 text-cyan-400" />
                API Key & Credentials
              </label>
              {selectedProjectId && (
                <button
                  type="button"
                  onClick={() => void handleCreateTestKey()}
                  disabled={creatingTestKey}
                  className="text-[11px] font-medium text-cyan-400 hover:text-cyan-300 transition flex items-center gap-1 disabled:opacity-50"
                  title="Generate a fresh key and auto-select immediately"
                >
                  <Sparkles className="h-3 w-3" />
                  {creatingTestKey ? 'Generating...' : '+ Generate Key'}
                </button>
              )}
            </div>

            <div className="space-y-2">
              {/* Dropdown containing Project Keys & Vault Provider Keys */}
              <select
                data-testid="playground-key-select"
                value={selectedKeyId}
                onChange={(e) => handleKeySelectionChange(e.target.value)}
                className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2 text-xs font-medium text-slate-200 focus:border-cyan-500 focus:outline-none"
              >
                {projectKeys.length > 0 && (
                  <optgroup label="NOVA Project API Keys">
                    {projectKeys.map((k) => (
                      <option key={k.id} value={k.id}>
                        🔑 {k.name} ({k.maskedKey}) • {k.status.toUpperCase()}
                      </option>
                    ))}
                  </optgroup>
                )}

                {credentials.length > 0 && (
                  <optgroup label="Vault Provider Keys (Google, OpenAI, Groq)">
                    {credentials.map((c) => (
                      <option key={`cred_${c.id}`} value={`cred_${c.id}`}>
                        ⚡ {c.providerDisplayName}: {c.label} ({c.keyMask}) • {(c.healthStatus ?? 'healthy').toUpperCase()}
                      </option>
                    ))}
                  </optgroup>
                )}

                <optgroup label="Custom Key / Rewrite">
                  <option value="auto">✨ Project Session Key (Auto)</option>
                  <option value="manual">✏️ Custom Key (Enter / Paste / Rewrite)</option>
                </optgroup>
              </select>

              {/* Rewrite / Edit Mode */}
              {isRewritingKey || selectedKeyId === 'manual' ? (
                <div className="rounded-xl border border-cyan-500/30 bg-slate-950/90 p-3 space-y-2.5 shadow-lg">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-cyan-300 flex items-center gap-1.5">
                      <Edit3 className="h-3.5 w-3.5 text-cyan-400" />
                      Rewrite / Enter API Key
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handlePasteKey()}
                        className="text-cyan-400 hover:text-cyan-300 flex items-center gap-1 font-medium transition"
                        title="Paste from clipboard"
                      >
                        <Clipboard className="h-3 w-3" /> Paste
                      </button>
                      {manualKey && (
                        <button
                          type="button"
                          onClick={handleClearKey}
                          className="text-rose-400 hover:text-rose-300 flex items-center gap-1 font-medium transition"
                          title="Delete / Clear old key"
                        >
                          <Trash2 className="h-3 w-3" /> Delete Old
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="relative">
                    <input
                      type={showSecretKey ? 'text' : 'password'}
                      value={manualKey}
                      onChange={(e) => setManualKey(e.target.value)}
                      placeholder="Paste key (nova_pk_live_... or provider key)"
                      data-testid="playground-api-key-input"
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 pr-9 font-mono text-xs text-cyan-300 placeholder:text-slate-600 focus:border-cyan-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSecretKey(!showSecretKey)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white"
                      title={showSecretKey ? 'Hide key' : 'Show key'}
                    >
                      {showSecretKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>

                  <div className="flex items-center justify-between pt-1 border-t border-slate-800">
                    <span className="text-[10px] text-slate-500">
                      Delete old key and paste new secret
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setIsRewritingKey(false)}
                        className="rounded-lg border border-slate-800 px-2.5 py-1 text-[11px] text-slate-400 hover:bg-slate-800"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveRewrittenKey}
                        className="flex items-center gap-1 rounded-lg bg-cyan-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-cyan-500 shadow-md shadow-cyan-600/20"
                      >
                        <Check className="h-3 w-3" /> Save & Use
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                /* Authenticated Key Badge with Side Copy & Rewrite Buttons */
                <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 p-2.5 text-xs">
                  <div className="flex items-center gap-2 overflow-hidden pr-2">
                    <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                    <div className="truncate">
                      <span className="text-[10px] uppercase tracking-wider text-slate-500 block leading-tight">
                        Active Key
                      </span>
                      <span className="font-mono text-slate-200 text-[11px] truncate block">
                        {displayKeyMask}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {/* Copy Button */}
                    <button
                      type="button"
                      onClick={() => void handleCopyActiveKey()}
                      title="Copy API Key to clipboard"
                      className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/90 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700 hover:text-white transition shadow-sm"
                    >
                      {copiedActiveKey ? (
                        <Check className="h-3 w-3 text-emerald-400" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      {copiedActiveKey ? 'Copied!' : 'Copy'}
                    </button>

                    {/* Rewrite Button */}
                    <button
                      type="button"
                      onClick={() => {
                        setIsRewritingKey(true);
                        setSelectedKeyId('manual');
                      }}
                      title="Rewrite or replace this API key"
                      className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/90 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-cyan-500/50 hover:bg-cyan-950 hover:text-cyan-300 transition shadow-sm"
                    >
                      <Edit3 className="h-3 w-3" />
                      Rewrite
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Model Selector with Auto-Select Support */}
          <div>
            <div className="flex items-center justify-between">
              <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider">
                Target Model
              </label>
              {selectedModel === 'auto' && (
                <span className="text-[10px] font-mono text-cyan-400 bg-cyan-500/10 px-2 py-0.5 rounded-full border border-cyan-500/20">
                  ✨ Auto-Analyzed Route
                </span>
              )}
            </div>
            <select
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value)}
              data-testid="playground-model-select"
              className="mt-1.5 w-full rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-sm font-medium text-white focus:border-cyan-500 focus:outline-none"
            >
              <option value="auto">
                ✨ Auto (Auto-select healthiest available model & provider)
              </option>
              {models.length > 0 ? (
                models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.providerSlug.toUpperCase()}) {m.hasCredential ? '✓ Ready' : '⚠ No Vault Key'}
                  </option>
                ))
              ) : (
                <>
                  <option value="gpt-4o">GPT-4o (OpenAI)</option>
                  <option value="gpt-4o-mini">GPT-4o Mini (OpenAI)</option>
                  <option value="gemini-1.5-flash">Gemini 1.5 Flash (Google)</option>
                  <option value="gemini-1.5-pro">Gemini 1.5 Pro (Google)</option>
                  <option value="llama-3.3-70b-versatile">Llama 3.3 70B (Groq)</option>
                </>
              )}
            </select>
            {selectedModel === 'auto' && autoResolvedModel && (
              <p className="mt-1 text-[11px] text-slate-400">
                Routed to: <span className="font-mono text-cyan-300">{autoResolvedModel}</span>
              </p>
            )}
          </div>

          {/* Progressive Disclosure: Advanced Tuning in Collapsible Container */}
          <details
            className="group rounded-xl border border-slate-800 bg-slate-950/40 p-3 transition"
            open={isAdvanced}
          >
            <summary className="cursor-pointer text-xs font-semibold text-slate-300 uppercase tracking-wider flex items-center justify-between select-none">
              <span className="flex items-center gap-1.5">
                <Sliders className="h-3.5 w-3.5 text-cyan-400" />
                Advanced Tuning (Prompt, Temperature, Groups)
              </span>
              <span className="text-[10px] text-slate-500 font-normal">
                {isAdvanced ? 'Expanded' : 'Click to customize'}
              </span>
            </summary>

            <div className="mt-4 space-y-4 pt-3 border-t border-slate-800/60">
              {/* API Group Selector (Optional) */}
              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider flex items-center justify-between">
                  <span>Routing API Group</span>
                  <span className="text-[10px] text-slate-500 font-normal">Optional</span>
                </label>
                <select
                  value={selectedGroup}
                  onChange={(e) => setSelectedGroup(e.target.value)}
                  data-testid="playground-group-select"
                  className="mt-1.5 w-full rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2 text-sm text-slate-200 focus:border-cyan-500 focus:outline-none"
                >
                  <option value="">Auto-Route (Highest Priority Active Pool)</option>
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} (Tier {g.priorityTier}, Weight {g.weight})
                    </option>
                  ))}
                </select>
              </div>

              {/* Temperature Slider */}
              <div>
                <div className="flex items-center justify-between text-xs font-semibold text-slate-300 uppercase tracking-wider">
                  <span>Temperature</span>
                  <span className="font-mono text-cyan-400">{temperature.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="2"
                  step="0.05"
                  value={temperature}
                  onChange={(e) => setTemperature(parseFloat(e.target.value))}
                  className="mt-2 w-full accent-cyan-400 cursor-pointer"
                />
                <div className="flex justify-between text-[10px] text-slate-500 mt-1">
                  <span>Precise / Deterministic</span>
                  <span>Creative / Diverse</span>
                </div>
              </div>

              {/* Max Tokens Input */}
              <div>
                <div className="flex items-center justify-between text-xs font-semibold text-slate-300 uppercase tracking-wider">
                  <span>Max Tokens</span>
                  <span className="font-mono text-cyan-400">{maxTokens}</span>
                </div>
                <input
                  type="number"
                  min="1"
                  max="8192"
                  step="64"
                  value={maxTokens}
                  onChange={(e) => setMaxTokens(parseInt(e.target.value, 10) || 256)}
                  className="mt-1.5 w-full rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2 text-sm font-mono text-white focus:border-cyan-500 focus:outline-none"
                />
              </div>

              {/* System Prompt */}
              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider">
                  System Instructions
                </label>
                <textarea
                  rows={2}
                  value={systemPrompt}
                  onChange={(e) => setSystemPrompt(e.target.value)}
                  placeholder="Set assistant instructions..."
                  className="mt-1.5 w-full rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs text-slate-200 placeholder:text-slate-600 focus:border-cyan-500 focus:outline-none"
                />
              </div>
            </div>
          </details>

          {/* Streaming Toggle */}
          <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950 p-3">
            <div>
              <span className="text-sm font-medium text-white block">Server-Sent Events (SSE)</span>
              <span className="text-xs text-slate-500">Real-time token streaming</span>
            </div>
            <button
              type="button"
              onClick={() => setIsStreaming(!isStreaming)}
              className={`relative inline-flex h-6 w-11 items-center rounded-full transition ${
                isStreaming ? 'bg-cyan-500' : 'bg-slate-800'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-slate-950 transition ${
                  isStreaming ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </div>

        {/* Right Column: Prompts, Actions & Live Stream (7 cols) */}
        <div className="lg:col-span-7 space-y-6">
          {/* User Prompt Box */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 mb-2">
              <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider">
                User Message
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-500">Quick tests:</span>
                <button
                  type="button"
                  onClick={() => setUserPrompt('Explain quantum computing in one simple sentence.')}
                  className="rounded-lg border border-slate-800 bg-slate-950 px-2 py-0.5 text-[11px] text-cyan-300 hover:border-slate-700 transition"
                >
                  Quantum computing
                </button>
                <button
                  type="button"
                  onClick={() => setUserPrompt('Write a TypeScript function to debounce an API call.')}
                  className="rounded-lg border border-slate-800 bg-slate-950 px-2 py-0.5 text-[11px] text-cyan-300 hover:border-slate-700 transition"
                >
                  TS debounce
                </button>
                <button
                  type="button"
                  onClick={() => setUserPrompt('Summarize the benefits of an AI Gateway in 3 bullets.')}
                  className="rounded-lg border border-slate-800 bg-slate-950 px-2 py-0.5 text-[11px] text-cyan-300 hover:border-slate-700 transition"
                >
                  Gateway benefits
                </button>
              </div>
            </div>
            <textarea
              rows={3}
              value={userPrompt}
              onChange={(e) => setUserPrompt(e.target.value)}
              placeholder="Ask anything..."
              data-testid="playground-user-prompt"
              className="w-full rounded-xl border border-slate-800 bg-slate-950 p-3.5 text-sm text-white placeholder:text-slate-600 focus:border-cyan-500 focus:outline-none"
            />
            <div className="mt-3 flex items-center justify-between">
              <span className="text-xs text-slate-500 font-mono">
                Model: <span className="text-cyan-300">{selectedModel}</span>
              </span>
              <div className="flex items-center gap-2">
                {isExecuting ? (
                  <button
                    type="button"
                    onClick={handleStopExecution}
                    data-testid="playground-stop-btn"
                    className="inline-flex items-center gap-2 rounded-xl bg-rose-500/20 text-rose-400 border border-rose-500/40 px-4 py-2 text-sm font-semibold hover:bg-rose-500/30 transition"
                  >
                    <Square className="h-4 w-4 fill-rose-400" />
                    Stop Stream
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleSendRequest}
                    disabled={isExecuting}
                    data-testid="playground-send-btn"
                    className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-teal-500 text-slate-950 px-5 py-2 text-sm font-bold shadow-lg shadow-cyan-500/20 hover:from-cyan-400 hover:to-teal-400 transition"
                  >
                    <Play className="h-4 w-4 fill-slate-950" />
                    Run Request
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Error Banner */}
          {executionError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300 flex items-start gap-2.5">
              <AlertCircle className="h-4 w-4 text-rose-400 flex-shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-rose-200">Gateway Execution Error</p>
                <p className="mt-0.5 text-rose-300/90">{executionError}</p>
              </div>
            </div>
          )}

          {/* Response Viewer */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-3">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-2">
                <Terminal className="h-4 w-4 text-cyan-400" />
                Response Content
              </span>
              {executionMetadata && (
                <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400">
                  <span className="text-emerald-400 font-semibold">{executionMetadata.durationMs}ms</span>
                  {executionMetadata.tokens && (
                    <span>• {executionMetadata.tokens.total} tokens</span>
                  )}
                </div>
              )}
            </div>

            <div
              data-testid="playground-response-area"
              className="min-h-[160px] max-h-[360px] overflow-y-auto rounded-xl border border-slate-800/80 bg-slate-950 p-4 font-sans text-sm text-slate-200 leading-relaxed whitespace-pre-wrap selection:bg-cyan-500 selection:text-black"
            >
              {isExecuting && !responseContent ? (
                <div className="flex items-center gap-2 text-slate-500 text-xs py-8 justify-center">
                  <Loader2 className="h-4 w-4 animate-spin text-cyan-400" />
                  Routing request through AI Gateway...
                </div>
              ) : responseContent ? (
                <>
                  {responseContent}
                  {isExecuting && <span className="inline-block w-2 h-4 ml-1 bg-cyan-400 animate-pulse" />}
                </>
              ) : (
                <span className="text-slate-600 italic text-xs">
                  Run a request to see completions streamed in real-time.
                </span>
              )}
            </div>
          </div>

          {/* Dynamic Code Generator */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-3">
              <div className="flex items-center gap-2">
                <Code2 className="h-4 w-4 text-cyan-400" />
                <span className="text-xs font-bold uppercase tracking-wider text-white">SDK & cURL Export</span>
              </div>
              <div className="flex items-center gap-1">
                {(['curl', 'js', 'python'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setCodeTab(tab)}
                    className={`px-2.5 py-1 text-xs rounded-lg font-mono font-medium transition ${
                      codeTab === tab
                        ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {tab.toUpperCase()}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => copyCode(generateSnippet(codeTab))}
                  title="Copy snippet"
                  className="ml-2 p-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white transition"
                >
                  {copiedCode ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>
            <pre className="overflow-x-auto rounded-xl bg-slate-950 p-4 font-mono text-xs text-slate-300 leading-relaxed border border-slate-800">
              <code>{generateSnippet(codeTab)}</code>
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
