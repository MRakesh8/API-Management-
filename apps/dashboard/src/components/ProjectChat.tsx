import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  Check,
  Copy,
  Cpu,
  Loader2,
  Play,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  User,
} from 'lucide-react';
import { cpApi, gwApi, type ProjectApiKeyItem, type ProviderCredentialItem } from '../lib/api';
import { waitForGatewayReady, warmGateway } from '../lib/backendWake';
import { consumeChatSseStream, isChatCapableModelId } from '../lib/chatModels';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: Date;
  durationMs?: number;
  modelUsed?: string;
  error?: boolean;
}

interface ProjectChatProps {
  projectId: string;
  projectName?: string;
  credentials?: ProviderCredentialItem[];
  preselectedKey?: string;
}

export function ProjectChat({ projectId, projectName, credentials = [], preselectedKey }: ProjectChatProps) {
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: 'welcome',
      role: 'assistant',
      content: `Hello! I am connected to **${projectName || 'your project'}** through the NOVA AI Gateway.\n\nSend a prompt to test provider selection, streaming response latency, and intelligent routing.`,
      timestamp: new Date(),
    },
  ]);
  const [inputPrompt, setInputPrompt] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [selectedModel, setSelectedModel] = useState<string>('auto');
  const [activeApiKey, setActiveApiKey] = useState<string>(preselectedKey || '');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const chatBottomRef = useRef<HTMLDivElement>(null);

  // Pre-warm AI Gateway and fetch playground session token
  useEffect(() => {
    warmGateway();
    if (preselectedKey) {
      setActiveApiKey(preselectedKey);
      return;
    }
    if (projectId) {
      cpApi
        .getPlaygroundToken(projectId)
        .then((res) => {
          if (res.token) setActiveApiKey(res.token);
        })
        .catch(() => {
          // Token fetch failed, fallback to listing keys
          cpApi
            .listProjectKeys(projectId)
            .then((res) => {
              const active = res.keys.find((k: ProjectApiKeyItem) => k.status === 'active');
              if (active) {
                cpApi.getPlaygroundToken(projectId, active.id).then((t) => {
                  if (t.token) setActiveApiKey(t.token);
                }).catch(() => undefined);
              }
            })
            .catch(() => undefined);
        });
    }
  }, [projectId, preselectedKey]);

  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isStreaming]);

  const handleStop = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsStreaming(false);
  };

  const handleClear = () => {
    handleStop();
    setMessages([
      {
        id: `welcome-${Date.now()}`,
        role: 'assistant',
        content: `Conversation cleared. Ready for your next query in **${projectName || 'this project'}**.`,
        timestamp: new Date(),
      },
    ]);
    setErrorMessage(null);
  };

  const resolveSessionKey = async (): Promise<string> => {
    if (activeApiKey) return activeApiKey;
    try {
      const tokRes = await cpApi.getPlaygroundToken(projectId);
      if (tokRes.token) {
        setActiveApiKey(tokRes.token);
        return tokRes.token;
      }
    } catch {
      // Fallback to fetching active project keys first
      const listRes = await cpApi.listProjectKeys(projectId).catch(() => null);
      const active = listRes?.keys.find((k: ProjectApiKeyItem) => k.status === 'active');
      if (active) {
        const tokRes = await cpApi.getPlaygroundToken(projectId, active.id);
        if (tokRes.token) {
          setActiveApiKey(tokRes.token);
          return tokRes.token;
        }
      }
    }
    throw new Error('Could not obtain a Project Chat session token. Refresh the page and try again.');
  };

  const handleSendMessage = async (textToSend?: string) => {
    const text = (textToSend || inputPrompt).trim();
    if (!text || isStreaming) return;

    setErrorMessage(null);
    setInputPrompt('');

    const userMsg: ChatMessage = {
      id: `usr-${Date.now()}`,
      role: 'user',
      content: text,
      timestamp: new Date(),
    };

    const assistantMsgId = `ast-${Date.now()}`;
    const assistantPlaceholder: ChatMessage = {
      id: assistantMsgId,
      role: 'assistant',
      content: '',
      timestamp: new Date(),
    };

    setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);
    setIsStreaming(true);

    const controller = new AbortController();
    abortControllerRef.current = controller;
    const startTime = Date.now();

    try {
      const tokenToUse = await resolveSessionKey();

      // Build OpenAI-compatible chat history (skip welcome greeting and failed error bubbles)
      const apiMessages = [
        ...messages
          .filter(
            (m) =>
              m.role !== 'system' &&
              !m.error &&
              m.id !== 'welcome' &&
              !m.id.startsWith('welcome-') &&
              m.content.trim().length > 0,
          )
          .slice(-8)
          .map((m) => ({ role: m.role, content: m.content })),
        { role: 'user' as const, content: text },
      ];

      const executeChatRequest = () =>
        gwApi.executeChatCompletion(
          tokenToUse,
          {
            model: selectedModel,
            messages: apiMessages,
            stream: true,
          },
          controller.signal,
        );

      let res = await executeChatRequest();

      // Handle Render Free-tier cold start (502/503/504 HTML interstitial) automatically once
      const resContentType = res.headers.get('content-type') ?? '';
      if (
        (res.status === 502 || res.status === 503 || res.status === 504) &&
        !resContentType.includes('application/json')
      ) {
        const woke = await waitForGatewayReady();
        if (woke && !controller.signal.aborted) {
          res = await executeChatRequest();
        }
      }

      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        throw new Error(errJson?.error?.message || `Gateway returned HTTP ${res.status}`);
      }

      if (!res.body) {
        throw new Error('Response stream body unavailable.');
      }

      let streamedModel: string | undefined;
      const streamResult = await consumeChatSseStream(res.body, {
        onDelta: (accumulatedText, chunkModel) => {
          if (chunkModel) streamedModel = chunkModel;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId ? { ...m, content: accumulatedText } : m,
            ),
          );
        },
        onMetadata: (meta) => {
          if (meta.model) streamedModel = meta.model;
        },
      });

      if (!streamResult.text.trim()) {
        throw new Error(
          'The upstream model returned an empty response. Try selecting another model or Auto.',
        );
      }

      const durationMs = Date.now() - startTime;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId
            ? { ...m, durationMs, modelUsed: streamedModel || streamResult.model || selectedModel }
            : m,
        ),
      );
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        // user stopped
      } else {
        const errText = err instanceof Error ? err.message : 'Chat execution failed.';
        setErrorMessage(errText);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  content: `⚠️ Request failed: ${errText}`,
                  error: true,
                }
              : m,
          ),
        );
      }
    } finally {
      setIsStreaming(false);
      abortControllerRef.current = null;
    }
  };

  const handleCopy = (content: string) => {
    void navigator.clipboard.writeText(content);
  };

  return (
    <div className="flex flex-col h-[620px] rounded-2xl border border-[#DADCE0] bg-[#FFFFFF] overflow-hidden shadow-sm">
      {/* Header Bar */}
      <div className="flex items-center justify-between border-b border-[#DADCE0] bg-[#FFFFFF] px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#E8F0FE] text-[#1967D2] border border-[#D2E3FC]">
            <Bot className="h-4 w-4" />
          </div>
          <div>
            <div className="text-xs font-semibold text-slate-900 tracking-tight flex items-center gap-1.5">
              <span>{projectName || 'Project Chat'}</span>
              <span className="rounded bg-[#FAF8FE] px-2 py-0.5 text-[10px] font-mono font-medium text-[#1967D2] border border-[#D2E3FC]">
                v1/chat/completions
              </span>
            </div>
            <p className="text-[11px] text-slate-500 font-medium">
              Live Gateway routing across active credentials
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Model Selector */}
          <select
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value)}
            disabled={isStreaming}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-[#1A73E8] focus:ring-1 focus:ring-[#1A73E8] focus:outline-none shadow-2xs cursor-pointer"
          >
            <option value="auto">auto (Gateway Auto-Resolve)</option>
            <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite</option>
            <option value="gemini-3.5-flash">gemini-3.5-flash</option>
            <option value="gemini-flash-latest">gemini-flash-latest</option>
            <option value="gemini-2.5-pro">gemini-2.5-pro</option>
            {credentials
              .filter((c) => c.status === 'active')
              .flatMap((c) =>
                (c.discoveredModels ?? [])
                  .filter((m) => m.supportsGenerateContent !== false && isChatCapableModelId(m.modelId))
                  .map((m) => m.modelId),
              )
              .filter(
                (id, idx, arr) =>
                  arr.indexOf(id) === idx &&
                  ![
                    'gemini-3.5-flash-lite',
                    'gemini-3.5-flash',
                    'gemini-flash-latest',
                    'gemini-2.5-pro',
                    'gpt-4o-mini',
                    'gpt-4o',
                    'llama-3.3-70b-versatile',
                  ].includes(id),
              )
              .slice(0, 12)
              .map((modelId) => (
                <option key={modelId} value={modelId}>
                  {modelId}
                </option>
              ))}
            <option value="gpt-4o-mini">gpt-4o-mini</option>
            <option value="gpt-4o">gpt-4o</option>
            <option value="llama-3.3-70b-versatile">llama-3.3-70b-versatile</option>
          </select>

          <button
            type="button"
            onClick={handleClear}
            disabled={isStreaming}
            title="Clear Chat History"
            className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600 transition"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Messages Scroll Area */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-[#F8F9FA]/40">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex items-start gap-3 ${
              msg.role === 'user' ? 'justify-end' : 'justify-start'
            }`}
          >
            {msg.role === 'assistant' && (
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#1A73E8] text-white shadow-xs">
                <Bot className="h-3.5 w-3.5" />
              </div>
            )}

            <div
              className={`max-w-[82%] rounded-2xl p-3.5 text-xs leading-relaxed ${
                msg.role === 'user'
                  ? 'bg-[#1A73E8] text-white shadow-sm font-medium'
                  : msg.error
                  ? 'bg-rose-50 border border-rose-200 text-rose-900 shadow-2xs'
                  : 'bg-white text-slate-800 border border-[#DADCE0] shadow-xs'
              }`}
            >
              <div className="whitespace-pre-wrap font-sans font-normal">
                {msg.content ||
                  (isStreaming ? (
                    <span className="inline-flex items-center gap-1.5 text-slate-500">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1A73E8]" />
                      Routing via NOVA Gateway...
                    </span>
                  ) : (
                    ''
                  ))}
              </div>

              {msg.role === 'assistant' && msg.content && (
                <div className="mt-2.5 flex items-center justify-between border-t border-[#DADCE0] pt-1.5 text-[11px] text-slate-500">
                  <span className="font-mono">
                    {msg.durationMs ? `${msg.durationMs}ms` : 'Streamed'}
                    {msg.modelUsed ? ` • ${msg.modelUsed}` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy(msg.content)}
                    className="inline-flex items-center gap-1 text-slate-600 hover:text-[#1A73E8] font-medium transition cursor-pointer"
                  >
                    <Copy className="h-3 w-3" />
                    Copy
                  </button>
                </div>
              )}
            </div>

            {msg.role === 'user' && (
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#E8F0FE] text-[#1967D2] border border-[#D2E3FC]">
                <User className="h-3.5 w-3.5" />
              </div>
            )}
          </div>
        ))}

        {errorMessage && (
          <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>{errorMessage}</span>
          </div>
        )}

        <div ref={chatBottomRef} />
      </div>

      {/* Suggested Quick Prompts */}
      <div className="px-4 py-2 border-t border-[#DADCE0] bg-white flex items-center gap-2 overflow-x-auto text-[11px]">
        <span className="text-slate-600 shrink-0 font-semibold">Quick prompts:</span>
        <button
          type="button"
          onClick={() => void handleSendMessage('Describe how this project can be integrated into my application.')}
          disabled={isStreaming}
          className="rounded-full border border-[#D2E3FC] bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:border-[#1A73E8] hover:bg-[#FAF8FE] hover:text-[#1A73E8] transition whitespace-nowrap shadow-2xs"
        >
          Integration guide
        </button>
        <button
          type="button"
          onClick={() => void handleSendMessage('Provide a minimal cURL example to call this project endpoint.')}
          disabled={isStreaming}
          className="rounded-full border border-[#D2E3FC] bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:border-[#1A73E8] hover:bg-[#FAF8FE] hover:text-[#1A73E8] transition whitespace-nowrap shadow-2xs"
        >
          cURL code sample
        </button>
        <button
          type="button"
          onClick={() => void handleSendMessage('Give me 3 best practices for high-availability AI Gateway routing.')}
          disabled={isStreaming}
          className="rounded-full border border-[#D2E3FC] bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:border-[#1A73E8] hover:bg-[#FAF8FE] hover:text-[#1A73E8] transition whitespace-nowrap shadow-2xs"
        >
          Routing best practices
        </button>
      </div>

      {/* Input Form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSendMessage();
        }}
        className="border-t border-[#DADCE0] bg-white p-3 flex items-center gap-2"
      >
        <input
          type="text"
          value={inputPrompt}
          onChange={(e) => setInputPrompt(e.target.value)}
          placeholder={`Message ${projectName || 'AI Gateway'}...`}
          disabled={isStreaming}
          className="flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#1A73E8] focus:ring-1 focus:ring-[#1A73E8] focus:outline-none transition shadow-2xs"
        />

        {isStreaming ? (
          <button
            type="button"
            onClick={handleStop}
            className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-rose-700 transition shadow-sm cursor-pointer"
          >
            <Square className="h-3.5 w-3.5 fill-white" />
            Stop
          </button>
        ) : (
          <button
            type="submit"
            disabled={!inputPrompt.trim()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#1A73E8] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#67529D] shadow-sm disabled:opacity-40 transition cursor-pointer"
          >
            <Send className="h-3.5 w-3.5" />
            Send
          </button>
        )}
      </form>
    </div>
  );
}
