import { useRef, useState } from 'react';
import { Loader2, Mic, Square } from 'lucide-react';

interface VoiceMicButtonProps {
  onTranscribed: (text: string) => void;
  onError?: (message: string) => void;
  label?: string;
  compact?: boolean;
}

export function VoiceMicButton({
  onTranscribed,
  onError,
  label = 'Voice input',
  compact = false,
}: VoiceMicButtonProps) {
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);

  const stopStream = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  const handleToggle = async () => {
    if (isTranscribing) return;

    if (isRecording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      onError?.('Microphone recording is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];

      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : 'audio/mp4';

      const recorder = new MediaRecorder(stream, { mimeType: preferredMime });
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = async () => {
        stopStream();
        const blob = new Blob(chunksRef.current, { type: preferredMime.split(';')[0] });
        if (blob.size < 100) {
          onError?.('No audio detected. Please speak clearly and try again.');
          return;
        }
        setIsTranscribing(true);
        try {
          const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => {
              const result = String(reader.result || '');
              const commaIndex = result.indexOf(',');
              resolve(commaIndex >= 0 ? result.slice(commaIndex + 1) : result);
            };
            reader.onerror = () => reject(new Error('Failed to encode audio.'));
            reader.readAsDataURL(blob);
          });

          const res = await fetch('/api/gemini/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              audioBase64: base64,
              mimeType: preferredMime.split(';')[0],
            }),
          });

          const data = (await res.json()) as { text?: string; error?: string };
          if (!res.ok) {
            throw new Error(data.error || 'Audio transcription failed.');
          }
          if (data.text?.trim()) {
            onTranscribed(data.text.trim());
          } else {
            onError?.('Could not recognize speech. Please try speaking again.');
          }
        } catch (err) {
          onError?.(
            err instanceof Error ? err.message : 'Unable to transcribe audio right now.',
          );
        } finally {
          setIsTranscribing(false);
        }
      };

      recorder.start();
      setIsRecording(true);
    } catch (err) {
      stopStream();
      setIsRecording(false);
      onError?.(
        err instanceof Error
          ? err.message
          : 'Microphone permission denied or unavailable.',
      );
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleToggle()}
      disabled={isTranscribing}
      aria-label={isRecording ? 'Stop recording' : label}
      title={isRecording ? 'Tap to stop & transcribe' : 'Speak to transcribe (Hindi / English)'}
      className={`${
        compact ? 'min-h-[38px] min-w-[38px] px-2.5' : 'min-h-[44px] px-3'
      } rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors shrink-0 ${
        isRecording
          ? 'bg-rose-600 border-rose-700 text-white hover:bg-rose-700'
          : isTranscribing
            ? 'bg-slate-100 border-slate-200 text-slate-500 cursor-wait'
            : 'bg-white border-slate-300 text-slate-700 hover:bg-emerald-50 hover:border-emerald-600 hover:text-emerald-800'
      }`}
    >
      {isTranscribing ? (
        <Loader2 className="w-4 h-4 animate-spin" />
      ) : isRecording ? (
        <Square className="w-3.5 h-3.5 fill-current" />
      ) : (
        <Mic className="w-4 h-4" />
      )}
      {!compact && (
        <span className="whitespace-nowrap">
          {isTranscribing ? 'Transcribing...' : isRecording ? 'Stop' : 'Speak'}
        </span>
      )}
    </button>
  );
}
