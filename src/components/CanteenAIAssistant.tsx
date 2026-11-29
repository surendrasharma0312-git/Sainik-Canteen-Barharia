import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  Camera,
  Check,
  ExternalLink,
  Globe,
  Loader2,
  MapPin,
  MessageSquare,
  Minus,
  PhoneCall,
  PhoneOff,
  Plus,
  Send,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import type { Product, StoreSettings } from '../types/canteen';
import { ProductImage } from './ProductImage';
import { VoiceMicButton } from './VoiceMicButton';

export type AssistantTab = 'chat' | 'scan' | 'basket' | 'live';

interface GroundingWebSource {
  title: string;
  uri: string;
}

interface GroundingMapSource {
  title: string;
  uri: string;
  reviewSnippets?: Array<{ uri?: string; text?: string }>;
}

interface SuggestedCatalogItem {
  productId: string;
  quantity: number;
  reason: string;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  mode?: 'general' | 'search' | 'maps';
  webSources?: GroundingWebSource[];
  mapSources?: GroundingMapSource[];
  suggestedItems?: SuggestedCatalogItem[];
}

interface ScannedMatchItem {
  productId: string;
  requestedText: string;
  quantity: number;
  note: string;
  selected: boolean;
}

interface ScanListResult {
  detectedSummary: string;
  matchedItems: ScannedMatchItem[];
  unmatchedItems: Array<{ requestedText: string; reason: string }>;
}

interface SmartBasketResult {
  title: string;
  summary: string;
  items: Array<{ productId: string; quantity: number; note: string }>;
  estimatedTotal: number;
  tips: string[];
}

interface CanteenAIAssistantProps {
  isOpen: boolean;
  initialTab?: AssistantTab;
  products: Product[];
  settings: StoreSettings;
  onAddToCart: (product: Product, quantity?: number) => void;
  onAddBundleToCart: (items: Array<{ product: Product; quantity: number }>) => void;
  onOpenCart?: () => void;
  onClose: () => void;
}

function float32ToPcm16Base64(float32: Float32Array): string {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64Pcm24kToFloat32(base64: string): Float32Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer);
  const float32 = new Float32Array(new ArrayBuffer(int16.length * 4));
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 32768;
  }
  return float32;
}

async function fileToCompressedBase64(
  file: File,
  maxDimension = 1280,
): Promise<{ base64: string; mimeType: string; previewUrl: string }> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.readAsDataURL(file);
  });

  // Resize large mobile camera photos to keep uploads fast and crisp
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Unsupported image format.'));
    el.src = dataUrl;
  });

  const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
  const width = Math.max(1, Math.round(img.width * scale));
  const height = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    const commaIdx = dataUrl.indexOf(',');
    return {
      base64: commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl,
      mimeType: file.type || 'image/jpeg',
      previewUrl: dataUrl,
    };
  }
  ctx.drawImage(img, 0, 0, width, height);
  const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.82);
  return {
    base64: jpegDataUrl.slice(jpegDataUrl.indexOf(',') + 1),
    mimeType: 'image/jpeg',
    previewUrl: jpegDataUrl,
  };
}

export function CanteenAIAssistant({
  isOpen,
  initialTab = 'chat',
  products,
  settings,
  onAddToCart,
  onAddBundleToCart,
  onOpenCart,
  onClose,
}: CanteenAIAssistantProps) {
  const [activeTab, setActiveTab] = useState<AssistantTab>(initialTab);
  const [chatMode, setChatMode] = useState<'general' | 'search' | 'maps'>('general');
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'model',
      text: 'Namaste! I am your Sainik Canteen Barharia AI Assistant. Ask for products or meal combos to add directly to cart, scan a handwritten grocery parchi, build a budget basket, or start a Live Voice call.',
      mode: 'general',
    },
  ]);

  // TTS audio playback state (gemini-3.8-flash-lite-tts)
  const [ttsState, setTtsState] = useState<{
    messageId: string | null;
    status: 'idle' | 'loading' | 'playing';
  }>({ messageId: null, status: 'idle' });
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);

  // Parchi / Shopping List Scanner state
  const [scanImage, setScanImage] = useState<{
    base64: string;
    mimeType: string;
    previewUrl: string;
  } | null>(null);
  const [scanText, setScanText] = useState('');
  const [scanningList, setScanningList] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<ScanListResult | null>(null);

  // Smart Basket Builder state
  const [basketPrompt, setBasketPrompt] = useState('');
  const [basketBudget, setBasketBudget] = useState('');
  const [buildingBasket, setBuildingBasket] = useState(false);
  const [basketError, setBasketError] = useState<string | null>(null);
  const [basketResult, setBasketResult] = useState<SmartBasketResult | null>(null);

  const threadEndRef = useRef<HTMLDivElement | null>(null);

  // Live API (gemini-3.8-live) voice call state
  const [liveStatus, setLiveStatus] = useState<'idle' | 'connecting' | 'connected'>('idle');
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveTranscripts, setLiveTranscripts] = useState<
    Array<{ id: string; speaker: 'You' | 'Assistant'; text: string }>
  >([]);

  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const liveConnectedRef = useRef<boolean>(false);

  const productById = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products],
  );

  const compactCatalogPayload = useMemo(
    () =>
      products.map((p) => ({
        id: p.id,
        name: p.name,
        hindiName: p.hindiName,
        brand: p.brand || '',
        category: p.category,
        unit: p.unit,
        price: p.price,
        mrp: p.mrp,
        inStock: p.inStock,
      })),
    [products],
  );

  const catalogSummary = useMemo(
    () =>
      `Store Open: ${settings.isStoreOpen ? 'Yes' : 'No'} | Delivery Fee: ₹${settings.deliveryFee} | Free Delivery Above: ₹${settings.freeDeliveryThreshold} | Delivery Radius: ${settings.maxDeliveryRadiusKm ?? 5} km from Sainik Canteen Barharia`,
    [settings],
  );

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const stopTtsPlayback = () => {
    if (ttsAudioRef.current) {
      try {
        ttsAudioRef.current.pause();
        ttsAudioRef.current.currentTime = 0;
      } catch {
        // ignore
      }
      ttsAudioRef.current = null;
    }
    setTtsState({ messageId: null, status: 'idle' });
  };

  const stopLiveCall = () => {
    liveConnectedRef.current = false;
    try {
      wsRef.current?.close();
    } catch {
      // ignore
    }
    wsRef.current = null;

    processorRef.current?.disconnect();
    processorRef.current = null;

    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;

    activeSourcesRef.current.forEach((src) => {
      try {
        src.stop();
      } catch {
        // ignore
      }
    });
    activeSourcesRef.current = [];
    nextStartTimeRef.current = 0;

    if (inputCtxRef.current && inputCtxRef.current.state !== 'closed') {
      void inputCtxRef.current.close();
    }
    inputCtxRef.current = null;

    if (outputCtxRef.current && outputCtxRef.current.state !== 'closed') {
      void outputCtxRef.current.close();
    }
    outputCtxRef.current = null;

    setLiveStatus('idle');
  };

  useEffect(() => {
    if (!isOpen) {
      stopLiveCall();
      stopTtsPlayback();
    }
    return () => {
      stopLiveCall();
      stopTtsPlayback();
    };
  }, [isOpen]);

  const handlePlayTts = async (messageId: string, text: string) => {
    if (ttsState.messageId === messageId && ttsState.status !== 'idle') {
      stopTtsPlayback();
      return;
    }
    stopTtsPlayback();
    setErrorMsg(null);
    setTtsState({ messageId, status: 'loading' });

    try {
      const res = await fetch('/api/gemini/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, voiceName: 'Kore' }),
      });
      const data = (await res.json()) as {
        audioBase64?: string;
        mimeType?: string;
        error?: string;
      };
      if (!res.ok || !data.audioBase64) {
        throw new Error(data.error || 'Could not generate speech audio.');
      }

      const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
      ttsAudioRef.current = audio;
      audio.onended = () => {
        ttsAudioRef.current = null;
        setTtsState({ messageId: null, status: 'idle' });
      };
      audio.onerror = () => {
        ttsAudioRef.current = null;
        setTtsState({ messageId: null, status: 'idle' });
        setErrorMsg('Audio playback failed on this browser.');
      };
      setTtsState({ messageId, status: 'playing' });
      await audio.play();
    } catch (err) {
      setTtsState({ messageId: null, status: 'idle' });
      setErrorMsg(err instanceof Error ? err.message : 'Unable to play voice readout.');
    }
  };

  const sendMessage = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || sending) return;
    setErrorMsg(null);
    setInput('');

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text,
      mode: chatMode,
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setSending(true);

    try {
      let coords: { latitude: number; longitude: number } | undefined;
      if (chatMode === 'maps' && typeof navigator !== 'undefined' && navigator.geolocation) {
        coords = await new Promise((resolve) => {
          navigator.geolocation.getCurrentPosition(
            (pos) =>
              resolve({
                latitude: pos.coords.latitude,
                longitude: pos.coords.longitude,
              }),
            () => resolve({ latitude: 26.2784, longitude: 84.4267 }),
            { timeout: 3000 },
          );
        });
      }

      const res = await fetch('/api/gemini/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: chatMode,
          catalogSummary,
          catalog: compactCatalogPayload,
          location: coords,
          messages: nextHistory.map((m) => ({ role: m.role, text: m.text })),
        }),
      });

      const data = (await res.json()) as {
        text?: string;
        webSources?: GroundingWebSource[];
        mapSources?: GroundingMapSource[];
        suggestedItems?: SuggestedCatalogItem[];
        error?: string;
      };

      if (!res.ok) {
        throw new Error(data.error || 'Assistant request failed.');
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `m_${Date.now()}`,
          role: 'model',
          text: data.text || 'I could not generate an answer right now.',
          mode: chatMode,
          webSources: data.webSources,
          mapSources: data.mapSources,
          suggestedItems: data.suggestedItems,
        },
      ]);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to connect to store assistant.',
      );
    } finally {
      setSending(false);
    }
  };

  const handleScanImageSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setScanError(null);
    try {
      const processed = await fileToCompressedBase64(file);
      setScanImage(processed);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Failed to load photo.');
    }
  };

  const handleScanListSubmit = async () => {
    if (!scanImage && !scanText.trim()) {
      setScanError('Upload a shopping list photo or type items to match.');
      return;
    }
    setScanError(null);
    setScanningList(true);
    try {
      const res = await fetch('/api/gemini/scan-list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: scanImage?.base64,
          mimeType: scanImage?.mimeType,
          listText: scanText.trim(),
          catalog: compactCatalogPayload,
        }),
      });
      const data = (await res.json()) as {
        detectedSummary?: string;
        matchedItems?: Array<{
          productId: string;
          requestedText: string;
          quantity: number;
          note: string;
        }>;
        unmatchedItems?: Array<{ requestedText: string; reason: string }>;
        error?: string;
      };

      if (!res.ok) {
        throw new Error(data.error || 'Failed to scan shopping list.');
      }

      setScanResult({
        detectedSummary: data.detectedSummary || 'Shopping list analyzed.',
        matchedItems: (data.matchedItems || [])
          .filter((item) => productById.has(item.productId))
          .map((item) => ({ ...item, selected: true })),
        unmatchedItems: data.unmatchedItems || [],
      });
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Unable to scan list right now.');
    } finally {
      setScanningList(false);
    }
  };

  const handleBuildSmartBasket = async (overridePrompt?: string, overrideBudget?: string) => {
    const promptToSend = (overridePrompt ?? basketPrompt).trim();
    const budgetRaw = overrideBudget ?? basketBudget;
    if (!promptToSend) {
      setBasketError('Describe the meal, household need, or budget basket.');
      return;
    }
    if (overridePrompt !== undefined) setBasketPrompt(overridePrompt);
    if (overrideBudget !== undefined) setBasketBudget(overrideBudget);

    setBasketError(null);
    setBuildingBasket(true);
    try {
      const budgetNum = Number(budgetRaw);
      const res = await fetch('/api/gemini/smart-basket', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: promptToSend,
          budgetInr: Number.isFinite(budgetNum) && budgetNum > 0 ? budgetNum : undefined,
          catalog: compactCatalogPayload,
        }),
      });
      const data = (await res.json()) as SmartBasketResult & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Could not build smart basket.');
      }
      setBasketResult({
        title: data.title,
        summary: data.summary,
        items: (data.items || []).filter((item) => productById.has(item.productId)),
        estimatedTotal: data.estimatedTotal || 0,
        tips: data.tips || [],
      });
    } catch (err) {
      setBasketError(err instanceof Error ? err.message : 'Unable to generate smart basket.');
    } finally {
      setBuildingBasket(false);
    }
  };

  const startLiveCall = async () => {
    if (liveStatus !== 'idle') return;
    setLiveError(null);
    setLiveStatus('connecting');
    setLiveTranscripts([]);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;

      const inputCtx = new AudioContext({ sampleRate: 16000 });
      const outputCtx = new AudioContext({ sampleRate: 24000 });
      inputCtxRef.current = inputCtx;
      outputCtxRef.current = outputCtx;
      nextStartTimeRef.current = outputCtx.currentTime;

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/api/live`);
      wsRef.current = ws;

      ws.onopen = () => {
        liveConnectedRef.current = true;
        setLiveStatus('connected');

        const source = inputCtx.createMediaStreamSource(stream);
        const processor = inputCtx.createScriptProcessor(4096, 1, 1);
        processorRef.current = processor;

        processor.onaudioprocess = (event) => {
          if (!liveConnectedRef.current || ws.readyState !== WebSocket.OPEN) return;
          const channel = event.inputBuffer.getChannelData(0);
          const base64 = float32ToPcm16Base64(channel);
          ws.send(JSON.stringify({ audio: base64 }));
        };

        source.connect(processor);
        processor.connect(inputCtx.destination);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as {
            type?: string;
            audio?: string;
            text?: string;
            error?: string;
          };

          if (msg.type === 'audio' && msg.audio && outputCtxRef.current) {
            const ctx = outputCtxRef.current;
            const samples = base64Pcm24kToFloat32(msg.audio);
            const buffer = ctx.createBuffer(1, samples.length, 24000);
            buffer.copyToChannel(samples, 0);

            const src = ctx.createBufferSource();
            src.buffer = buffer;
            src.connect(ctx.destination);

            const startAt = Math.max(ctx.currentTime, nextStartTimeRef.current);
            src.start(startAt);
            nextStartTimeRef.current = startAt + buffer.duration;
            activeSourcesRef.current.push(src);
            src.onended = () => {
              activeSourcesRef.current = activeSourcesRef.current.filter((s) => s !== src);
            };
          } else if (msg.type === 'interrupted') {
            activeSourcesRef.current.forEach((s) => {
              try {
                s.stop();
              } catch {
                // ignore
              }
            });
            activeSourcesRef.current = [];
            if (outputCtxRef.current) {
              nextStartTimeRef.current = outputCtxRef.current.currentTime;
            }
          } else if (msg.type === 'inputTranscript' && msg.text) {
            setLiveTranscripts((prev) => [
              ...prev.slice(-18),
              { id: `in_${Date.now()}_${Math.random()}`, speaker: 'You', text: msg.text! },
            ]);
          } else if (msg.type === 'outputTranscript' && msg.text) {
            setLiveTranscripts((prev) => [
              ...prev.slice(-18),
              { id: `out_${Date.now()}_${Math.random()}`, speaker: 'Assistant', text: msg.text! },
            ]);
          } else if (msg.type === 'error') {
            setLiveError(msg.error || 'Voice connection error.');
            stopLiveCall();
          } else if (msg.type === 'closed') {
            stopLiveCall();
          }
        } catch {
          // ignore parse error
        }
      };

      ws.onerror = () => {
        setLiveError('Unable to reach live voice server.');
        stopLiveCall();
      };

      ws.onclose = () => {
        if (liveConnectedRef.current) {
          stopLiveCall();
        }
      };
    } catch (err) {
      setLiveError(
        err instanceof Error ? err.message : 'Microphone permission is required for live voice.',
      );
      stopLiveCall();
    }
  };

  if (!isOpen) return null;

  const selectedScanItems = (scanResult?.matchedItems || []).filter((item) => item.selected);
  const selectedScanTotal = selectedScanItems.reduce((sum, item) => {
    const prod = productById.get(item.productId);
    return sum + (prod ? prod.price * item.quantity : 0);
  }, 0);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Sainik Canteen AI Shopping Hub"
    >
      <div className="w-full max-w-md bg-white h-full flex flex-col border-l border-slate-200 shadow-2xl">
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-emerald-700" />
              <span>Canteen AI Assistant</span>
            </h2>
            <p className="text-xs text-slate-500">
              Smart Chat, Parchi Scanner, Basket Builder &amp; Live Voice
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
            aria-label="Close assistant"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 4-Tab AI Feature Switcher */}
        <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 grid grid-cols-4 gap-1">
          {(
            [
              { id: 'chat', label: 'Chat', icon: MessageSquare },
              { id: 'scan', label: 'Parchi', icon: Camera },
              { id: 'basket', label: 'Basket', icon: ShoppingBag },
              { id: 'live', label: 'Voice', icon: Volume2 },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  if (t.id !== 'live') stopLiveCall();
                  if (t.id !== 'chat') stopTtsPlayback();
                  setActiveTab(t.id);
                }}
                className={`min-h-[38px] px-1.5 rounded-xl text-[11px] font-bold inline-flex items-center justify-center gap-1 transition-colors ${
                  active
                    ? 'bg-emerald-700 text-white shadow-2xs'
                    : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* TAB 1: SMART CHAT + ACTIONABLE CART CARDS + TTS + GROUNDING */}
        {activeTab === 'chat' && (
          <>
            <div className="px-4 py-2 border-b border-slate-100 flex items-center gap-1.5">
              {(
                [
                  { id: 'general', label: 'Store Chat', icon: MessageSquare },
                  { id: 'search', label: 'Google Search', icon: Globe },
                  { id: 'maps', label: 'Google Maps', icon: MapPin },
                ] as const
              ).map((m) => {
                const Icon = m.icon;
                const active = chatMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setChatMode(m.id)}
                    className={`flex-1 min-h-[34px] px-2 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center justify-center gap-1 border transition-colors ${
                      active
                        ? 'bg-emerald-50 border-emerald-600 text-emerald-900'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Icon className="w-3 h-3 shrink-0" />
                    <span className="truncate">{m.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {messages.map((msg) => {
                const resolvedSuggestions = (msg.suggestedItems || [])
                  .map((s) => {
                    const product = productById.get(s.productId);
                    return product && product.inStock ? { ...s, product } : null;
                  })
                  .filter(
                    (
                      item,
                    ): item is SuggestedCatalogItem & { product: Product } =>
                      item !== null,
                  );

                const isSpeakingThis =
                  ttsState.messageId === msg.id && ttsState.status === 'playing';
                const isLoadingTtsThis =
                  ttsState.messageId === msg.id && ttsState.status === 'loading';

                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${
                      msg.role === 'user' ? 'items-end' : 'items-start'
                    }`}
                  >
                    <div
                      className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed whitespace-pre-wrap ${
                        msg.role === 'user'
                          ? 'bg-emerald-700 text-white'
                          : 'bg-slate-100 text-slate-900 border border-slate-200/80'
                      }`}
                    >
                      {msg.text}

                      {/* Actionable Suggested Product Cards */}
                      {resolvedSuggestions.length > 0 && (
                        <div className="mt-3 pt-2.5 border-t border-slate-200 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-[11px] font-bold text-emerald-900">
                              Recommended In-Stock Items
                            </p>
                            {resolvedSuggestions.length > 1 && (
                              <button
                                type="button"
                                onClick={() => {
                                  onAddBundleToCart(
                                    resolvedSuggestions.map((s) => ({
                                      product: s.product,
                                      quantity: s.quantity,
                                    })),
                                  );
                                }}
                                className="px-2 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[10px] font-bold inline-flex items-center gap-1"
                              >
                                <ShoppingCart className="w-3 h-3" />
                                <span>Add All</span>
                              </button>
                            )}
                          </div>
                          {resolvedSuggestions.map((s) => (
                            <div
                              key={s.productId}
                              className="rounded-xl bg-white border border-slate-200 p-2 flex items-center gap-2.5"
                            >
                              <div className="w-10 h-10 rounded-lg overflow-hidden bg-slate-100 shrink-0">
                                <ProductImage product={s.product} />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-bold text-slate-900 truncate">
                                  {s.product.name}
                                </p>
                                <p className="text-[11px] text-slate-500 truncate">
                                  ₹{s.product.price} × {s.quantity} · {s.reason}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => onAddToCart(s.product, s.quantity)}
                                className="min-h-[32px] px-2.5 rounded-lg border border-emerald-700 bg-emerald-50 hover:bg-emerald-700 text-emerald-800 hover:text-white text-[11px] font-bold shrink-0 transition-colors"
                              >
                                + Add
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      {msg.webSources && msg.webSources.length > 0 && (
                        <div className="mt-2.5 pt-2 border-t border-slate-200 space-y-1">
                          <p className="text-[11px] font-semibold text-slate-600">
                            Web Sources
                          </p>
                          {msg.webSources.map((src, i) => (
                            <a
                              key={`${src.uri}_${i}`}
                              href={src.uri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center gap-1 text-[11px] text-emerald-800 hover:underline truncate"
                            >
                              <ExternalLink className="w-3 h-3 shrink-0" />
                              <span className="truncate">{src.title}</span>
                            </a>
                          ))}
                        </div>
                      )}

                      {msg.mapSources && msg.mapSources.length > 0 && (
                        <div className="mt-2.5 pt-2 border-t border-slate-200 space-y-1.5">
                          <p className="text-[11px] font-semibold text-slate-600">
                            Google Maps Places
                          </p>
                          {msg.mapSources.map((place, i) => (
                            <div key={`${place.uri}_${i}`} className="space-y-0.5">
                              <a
                                href={place.uri}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center gap-1 text-[11px] font-medium text-emerald-800 hover:underline"
                              >
                                <MapPin className="w-3 h-3 shrink-0" />
                                <span>{place.title}</span>
                              </a>
                              {place.reviewSnippets?.map((rev, ri) =>
                                rev.uri ? (
                                  <a
                                    key={`${rev.uri}_${ri}`}
                                    href={rev.uri}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="block pl-4 text-[10px] text-slate-600 hover:underline truncate"
                                  >
                                    Review: {rev.text || 'Read on Google Maps'}
                                  </a>
                                ) : null,
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Gemini TTS Read-Aloud button on assistant replies */}
                      {msg.role === 'model' && (
                        <div className="mt-2 pt-1.5 border-t border-slate-200/70 flex items-center justify-end">
                          <button
                            type="button"
                            onClick={() => void handlePlayTts(msg.id, msg.text)}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-emerald-800 transition-colors"
                            aria-label={isSpeakingThis ? 'Stop voice playback' : 'Listen to reply'}
                          >
                            {isLoadingTtsThis ? (
                              <>
                                <Loader2 className="w-3 h-3 animate-spin text-emerald-700" />
                                <span>Generating voice...</span>
                              </>
                            ) : isSpeakingThis ? (
                              <>
                                <Square className="w-3 h-3 fill-current text-rose-600" />
                                <span className="text-rose-700">Stop</span>
                              </>
                            ) : (
                              <>
                                <Volume2 className="w-3.5 h-3.5 text-emerald-700" />
                                <span>Listen</span>
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {sending && (
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-700" />
                  <span>Checking Sainik Canteen stock...</span>
                </div>
              )}

              {errorMsg && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                  {errorMsg}
                </div>
              )}
              <div ref={threadEndRef} />
            </div>

            <div className="p-3 border-t border-slate-200 bg-white space-y-2">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {[
                  'Suggest daily groceries under ₹500',
                  'Items for Dal Chawal & Roti',
                  'Best Barharia landmarks near Main Bazar',
                ].map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => void sendMessage(q)}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-emerald-50 text-[11px] font-medium text-slate-700 hover:text-emerald-900 whitespace-nowrap shrink-0 transition-colors"
                  >
                    {q}
                  </button>
                ))}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendMessage();
                }}
                className="flex items-center gap-2"
              >
                <VoiceMicButton
                  compact
                  label="Dictate message"
                  onTranscribed={(text) =>
                    setInput((prev) => (prev ? `${prev} ${text}` : text))
                  }
                  onError={(msg) => setErrorMsg(msg)}
                />
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={
                    chatMode === 'maps'
                      ? 'Ask about places near Barharia...'
                      : chatMode === 'search'
                        ? 'Search web for prices or tips...'
                        : 'Ask for groceries, recipes, or budget picks...'
                  }
                  className="flex-1 min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-300 focus:outline-none focus:border-emerald-700"
                />
                <button
                  type="submit"
                  disabled={sending || !input.trim()}
                  className="min-h-[44px] min-w-[44px] rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-400 text-white flex items-center justify-center transition-colors shrink-0"
                  aria-label="Send message"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </div>
          </>
        )}

        {/* TAB 2: PARCHI / SHOPPING LIST PHOTO-TO-CART SCANNER */}
        {activeTab === 'scan' && (
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            <div className="rounded-2xl bg-emerald-50/70 border border-emerald-200 p-3.5 space-y-1">
              <h3 className="text-sm font-bold text-emerald-950">
                AI Parchi &amp; Grocery List Scanner
              </h3>
              <p className="text-xs text-emerald-900/80 leading-relaxed">
                Upload a photo of your handwritten Hindi/English shopping list (parchi) or type your items below. Gemini matches them to in-stock Sainik Canteen Barharia products automatically.
              </p>
            </div>

            {/* Photo Upload Area */}
            <div className="space-y-2">
              {scanImage ? (
                <div className="relative rounded-2xl overflow-hidden border border-slate-200 bg-slate-50">
                  <img
                    src={scanImage.previewUrl}
                    alt="Uploaded shopping list"
                    className="w-full max-h-48 object-contain bg-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => setScanImage(null)}
                    className="absolute top-2 right-2 h-8 w-8 rounded-lg bg-slate-900/80 text-white flex items-center justify-center hover:bg-slate-900"
                    aria-label="Remove uploaded list photo"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <label className="block rounded-2xl border-2 border-dashed border-slate-300 hover:border-emerald-600 bg-slate-50 hover:bg-emerald-50/40 p-5 text-center cursor-pointer transition-colors">
                  <Camera className="w-7 h-7 text-emerald-700 mx-auto mb-1.5" />
                  <p className="text-xs font-bold text-slate-800">
                    Take Photo or Upload Parchi Image
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Supports handwritten Hindi, Hinglish, or printed bills
                  </p>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={(e) => void handleScanImageSelect(e)}
                    className="hidden"
                  />
                </label>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700">
                    Or type / dictate your list
                  </label>
                  <VoiceMicButton
                    compact
                    label="Dictate shopping list"
                    onTranscribed={(text) =>
                      setScanText((prev) => (prev ? `${prev}, ${text}` : text))
                    }
                    onError={(msg) => setScanError(msg)}
                  />
                </div>
                <textarea
                  rows={3}
                  value={scanText}
                  onChange={(e) => setScanText(e.target.value)}
                  placeholder="Example: 5 kg atta, 2 kg arhar dal, 1 L oil, 2 soap, LED bulb..."
                  className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl border border-slate-300 focus:outline-none focus:border-emerald-700"
                />
              </div>

              <button
                type="button"
                disabled={scanningList || (!scanImage && !scanText.trim())}
                onClick={() => void handleScanListSubmit()}
                className="w-full min-h-[44px] rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors"
              >
                {scanningList ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Reading list &amp; matching stock...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    <span>Match Items to Store Catalog</span>
                  </>
                )}
              </button>
            </div>

            {scanError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                {scanError}
              </div>
            )}

            {scanResult && (
              <div className="space-y-3 pt-1">
                <p className="text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-xl p-3">
                  {scanResult.detectedSummary}
                </p>

                {scanResult.matchedItems.length > 0 ? (
                  <div className="space-y-2">
                    <p className="text-xs font-bold text-slate-900">
                      Matched In-Stock Items ({selectedScanItems.length}/{scanResult.matchedItems.length})
                    </p>
                    {scanResult.matchedItems.map((item) => {
                      const product = productById.get(item.productId);
                      if (!product) return null;
                      return (
                        <div
                          key={item.productId}
                          className={`rounded-xl border p-2.5 flex items-center gap-2.5 ${
                            item.selected
                              ? 'border-emerald-300 bg-emerald-50/40'
                              : 'border-slate-200 bg-white opacity-70'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setScanResult((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      matchedItems: prev.matchedItems.map((m) =>
                                        m.productId === item.productId
                                          ? { ...m, selected: !m.selected }
                                          : m,
                                      ),
                                    }
                                  : prev,
                              )
                            }
                            className={`h-6 w-6 rounded-md border flex items-center justify-center shrink-0 ${
                              item.selected
                                ? 'bg-emerald-700 border-emerald-700 text-white'
                                : 'bg-white border-slate-300'
                            }`}
                            aria-label={`Toggle ${product.name}`}
                          >
                            {item.selected && <Check className="w-3.5 h-3.5" />}
                          </button>

                          <div className="w-10 h-10 rounded-lg overflow-hidden bg-slate-100 shrink-0">
                            <ProductImage product={product} />
                          </div>

                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-slate-900 truncate">
                              {product.name}
                            </p>
                            <p className="text-[11px] text-slate-500 truncate">
                              From &ldquo;{item.requestedText}&rdquo; · ₹{product.price}/{product.unit}
                            </p>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setScanResult((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        matchedItems: prev.matchedItems.map((m) =>
                                          m.productId === item.productId
                                            ? { ...m, quantity: Math.max(1, m.quantity - 1) }
                                            : m,
                                        ),
                                      }
                                    : prev,
                                )
                              }
                              className="h-7 w-7 rounded-lg border border-slate-200 bg-white flex items-center justify-center text-slate-700"
                              aria-label="Decrease quantity"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="w-6 text-center text-xs font-bold tabular-nums">
                              {item.quantity}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setScanResult((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        matchedItems: prev.matchedItems.map((m) =>
                                          m.productId === item.productId
                                            ? { ...m, quantity: Math.min(20, m.quantity + 1) }
                                            : m,
                                        ),
                                      }
                                    : prev,
                                )
                              }
                              className="h-7 w-7 rounded-lg border border-slate-200 bg-white flex items-center justify-center text-slate-700"
                              aria-label="Increase quantity"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })}

                    <button
                      type="button"
                      disabled={selectedScanItems.length === 0}
                      onClick={() => {
                        const bundle = selectedScanItems
                          .map((m) => {
                            const product = productById.get(m.productId);
                            return product ? { product, quantity: m.quantity } : null;
                          })
                          .filter(
                            (b): b is { product: Product; quantity: number } => b !== null,
                          );
                        if (bundle.length > 0) {
                          onAddBundleToCart(bundle);
                          onOpenCart?.();
                        }
                      }}
                      className="w-full min-h-[46px] rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 tabular-nums"
                    >
                      <ShoppingCart className="w-4 h-4" />
                      <span>
                        Add {selectedScanItems.length} Item(s) to Cart · ₹{selectedScanTotal}
                      </span>
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-slate-600">
                    No matching in-stock items were found in the current catalog.
                  </p>
                )}

                {scanResult.unmatchedItems.length > 0 && (
                  <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 space-y-1">
                    <p className="text-xs font-bold text-amber-900">
                      Not Currently in Stock ({scanResult.unmatchedItems.length})
                    </p>
                    {scanResult.unmatchedItems.map((u, idx) => (
                      <p key={`${u.requestedText}_${idx}`} className="text-[11px] text-amber-900/90">
                        • <strong>{u.requestedText}</strong> — {u.reason}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: AI SMART RECIPE, FESTIVAL & BUDGET BASKET BUILDER */}
        {activeTab === 'basket' && (
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            <div className="rounded-2xl bg-emerald-50/70 border border-emerald-200 p-3.5 space-y-1">
              <h3 className="text-sm font-bold text-emerald-950">
                AI Smart Basket Builder
              </h3>
              <p className="text-xs text-emerald-900/80 leading-relaxed">
                Tell Gemini your household need, meal idea, or monthly budget and get an instant in-stock Sainik Canteen Barharia basket.
              </p>
            </div>

            {/* Quick Barharia Presets */}
            <div className="grid grid-cols-2 gap-2">
              {[
                { label: 'Monthly Ration ₹800', prompt: 'Essential monthly kitchen ration for a Barharia family', budget: '800' },
                { label: 'Dal-Chawal-Roti', prompt: 'Daily dal, atta, and cooking oil essentials for home meals', budget: '600' },
                { label: 'Home & Hygiene', prompt: 'Bathing soap, toothpaste, and dishwash cleaning essentials', budget: '500' },
                { label: 'Home Upgrade', prompt: 'Useful home electrical and kitchen appliance combo', budget: '2500' },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => void handleBuildSmartBasket(preset.prompt, preset.budget)}
                  className="p-2.5 rounded-xl border border-slate-200 bg-white hover:border-emerald-600 hover:bg-emerald-50/40 text-left transition-colors"
                >
                  <p className="text-xs font-bold text-slate-900">{preset.label}</p>
                  <p className="text-[11px] text-slate-500 truncate mt-0.5">{preset.prompt}</p>
                </button>
              ))}
            </div>

            <div className="space-y-2">
              <input
                type="text"
                value={basketPrompt}
                onChange={(e) => setBasketPrompt(e.target.value)}
                placeholder="e.g., Festival family ration, hostel room basics, healthy kitchen..."
                className="w-full min-h-[42px] px-3 py-2 text-xs sm:text-sm rounded-xl border border-slate-300 focus:outline-none focus:border-emerald-700"
              />
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={50}
                  value={basketBudget}
                  onChange={(e) => setBasketBudget(e.target.value)}
                  placeholder="Optional budget cap (₹)"
                  className="flex-1 min-h-[42px] px-3 py-2 text-xs sm:text-sm rounded-xl border border-slate-300 focus:outline-none focus:border-emerald-700"
                />
                <button
                  type="button"
                  disabled={buildingBasket || !basketPrompt.trim()}
                  onClick={() => void handleBuildSmartBasket()}
                  className="min-h-[42px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
                >
                  {buildingBasket ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Sparkles className="w-4 h-4" />
                  )}
                  <span>Build Basket</span>
                </button>
              </div>
            </div>

            {basketError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                {basketError}
              </div>
            )}

            {basketResult && (
              <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3 shadow-2xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-extrabold text-slate-900">{basketResult.title}</h4>
                    <p className="text-xs text-slate-600 mt-0.5">{basketResult.summary}</p>
                  </div>
                  <span className="rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-xs font-extrabold text-emerald-800 tabular-nums shrink-0">
                    ₹{basketResult.estimatedTotal}
                  </span>
                </div>

                <div className="space-y-2">
                  {basketResult.items.map((item) => {
                    const product = productById.get(item.productId);
                    if (!product) return null;
                    return (
                      <div
                        key={item.productId}
                        className="rounded-xl bg-slate-50 border border-slate-200/80 p-2.5 flex items-center gap-2.5"
                      >
                        <div className="w-10 h-10 rounded-lg overflow-hidden bg-white shrink-0">
                          <ProductImage product={product} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-slate-900 truncate">
                            {product.name} × {item.quantity}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate">{item.note}</p>
                        </div>
                        <span className="text-xs font-bold text-slate-900 tabular-nums shrink-0">
                          ₹{product.price * item.quantity}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {basketResult.tips.length > 0 && (
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1">
                    <p className="text-[11px] font-bold text-slate-700">Practical Tips</p>
                    {basketResult.tips.map((tip, i) => (
                      <p key={i} className="text-[11px] text-slate-600">
                        • {tip}
                      </p>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  disabled={basketResult.items.length === 0}
                  onClick={() => {
                    const bundle = basketResult.items
                      .map((it) => {
                        const product = productById.get(it.productId);
                        return product ? { product, quantity: it.quantity } : null;
                      })
                      .filter(
                        (b): b is { product: Product; quantity: number } => b !== null,
                      );
                    if (bundle.length > 0) {
                      onAddBundleToCart(bundle);
                      onOpenCart?.();
                    }
                  }}
                  className="w-full min-h-[44px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 tabular-nums"
                >
                  <ShoppingCart className="w-4 h-4" />
                  <span>Add Entire Basket to Cart · ₹{basketResult.estimatedTotal}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* TAB 4: REAL-TIME VOICE CONVERSATION (gemini-3.8-live) */}
        {activeTab === 'live' && (
          <div className="flex-1 flex flex-col justify-between p-5">
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-center">
                <div
                  className={`w-16 h-16 rounded-2xl mx-auto flex items-center justify-center mb-3 ${
                    liveStatus === 'connected'
                      ? 'bg-emerald-700 text-white'
                      : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  }`}
                >
                  <Volume2 className="w-8 h-8" />
                </div>
                <h3 className="text-base font-bold text-slate-900">
                  {liveStatus === 'connected'
                    ? 'Connected · Speak Naturally'
                    : liveStatus === 'connecting'
                      ? 'Connecting Voice Session...'
                      : 'Live Voice Store Assistant'}
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Speak in Hindi, English, or Hinglish to ask about Sainik Canteen Barharia items, stock, or delivery timings in real time.
                </p>

                <div className="mt-4">
                  {liveStatus === 'idle' ? (
                    <button
                      type="button"
                      onClick={() => void startLiveCall()}
                      className="min-h-[48px] px-6 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors"
                    >
                      <PhoneCall className="w-4 h-4" />
                      <span>Start Live Voice Call</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={stopLiveCall}
                      className="min-h-[48px] px-6 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors"
                    >
                      <PhoneOff className="w-4 h-4" />
                      <span>End Call</span>
                    </button>
                  )}
                </div>
              </div>

              {liveError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                  {liveError}
                </div>
              )}

              <div className="space-y-2 max-h-[45vh] overflow-y-auto">
                <p className="text-xs font-semibold text-slate-500">Live Transcript</p>
                {liveTranscripts.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    Transcripts will appear here once you start speaking.
                  </p>
                ) : (
                  liveTranscripts.map((t) => (
                    <div
                      key={t.id}
                      className={`p-2.5 rounded-xl text-xs ${
                        t.speaker === 'You'
                          ? 'bg-emerald-50 text-emerald-950 border border-emerald-200'
                          : 'bg-slate-100 text-slate-800 border border-slate-200'
                      }`}
                    >
                      <span className="font-bold mr-1.5">{t.speaker}:</span>
                      <span>{t.text}</span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <p className="text-[11px] text-slate-500 text-center">
              Audio streams securely via server WebSocket (16kHz mic input · 24kHz voice playback).
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
