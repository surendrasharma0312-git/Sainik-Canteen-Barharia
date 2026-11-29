import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  Loader2,
  MessageSquareHeart,
  Send,
  Star,
  Store,
  X,
} from 'lucide-react';
import { formatFirestoreTime } from '../services/canteenDataService';
import type { OrderFeedback, OrderSummary } from '../types/canteen';

interface PostDeliveryRatingCardProps {
  order: OrderSummary;
  detailedFeedback?: OrderFeedback;
  saving: boolean;
  savedNotice: boolean;
  isNewlyDelivered?: boolean;
  compact?: boolean;
  onRate: (order: OrderSummary, stars: number, review?: string) => Promise<void>;
  onOpenDetailedFeedback: (order: OrderSummary) => void;
  onDismissNewlyDelivered?: () => void;
}

const STAR_LABELS: Record<number, string> = {
  1: 'Poor',
  2: 'Fair',
  3: 'Good',
  4: 'Very Good',
  5: 'Excellent',
};

export function PostDeliveryRatingCard({
  order,
  detailedFeedback,
  saving,
  savedNotice,
  isNewlyDelivered = false,
  compact = false,
  onRate,
  onOpenDetailedFeedback,
  onDismissNewlyDelivered,
}: PostDeliveryRatingCardProps) {
  const savedStars = order.customerRating ?? detailedFeedback?.overallRating ?? 0;
  const savedReview = order.customerReview || detailedFeedback?.comment || '';

  const [hoverStar, setHoverStar] = useState<number | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState(savedReview);

  useEffect(() => {
    setNoteDraft(savedReview);
  }, [savedReview, order.id]);

  const displayStars = hoverStar ?? savedStars;
  const activeLabel = displayStars > 0 ? STAR_LABELS[displayStars] : null;

  const handleStarSelect = async (star: number) => {
    await onRate(order, star);
  };

  const handleSaveNote = async () => {
    const ratingToSave = savedStars > 0 ? savedStars : 5;
    await onRate(order, ratingToSave, noteDraft);
    setNoteOpen(false);
  };

  return (
    <div
      className={`rounded-xl border p-3.5 space-y-3 text-xs transition-colors ${
        isNewlyDelivered
          ? 'border-emerald-500 bg-emerald-50/80 ring-2 ring-emerald-200/70'
          : 'border-emerald-200 bg-emerald-50/40'
      }`}
    >
      {/* Top Row: Heading + Interactive 1–5 Star Selector */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="space-y-0.5 min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            {isNewlyDelivered ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            ) : (
              <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400 shrink-0" />
            )}
            <p className="font-bold text-slate-900">
              {isNewlyDelivered
                ? `Order ${order.id} Delivered — Rate Your Experience`
                : savedStars > 0
                  ? 'Your Delivery Rating'
                  : 'Rate This Delivered Order'}
            </p>
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-700" />}
            {savedNotice && !saving && (
              <span className="text-[11px] font-bold text-emerald-700">· Rating Saved!</span>
            )}
          </div>

          <p className="text-[11px] text-slate-600">
            {hoverStar ? (
              <span className="font-semibold text-amber-800">
                Select {hoverStar}/5 ({STAR_LABELS[hoverStar]})
              </span>
            ) : savedStars > 0 ? (
              <>
                Rated <strong>{savedStars}/5</strong> ({activeLabel})
                {order.ratedAt ? ` · ${formatFirestoreTime(order.ratedAt)}` : ''}. Tap a star to
                update.
              </>
            ) : (
              'Tap 1 to 5 stars to rate your Sainik Canteen Barharia delivery.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div
            className="inline-flex items-center gap-0.5 bg-white rounded-xl border border-emerald-200 px-1.5 py-1 shadow-2xs"
            role="radiogroup"
            aria-label={`Rate order ${order.id} from 1 to 5 stars`}
            onMouseLeave={() => setHoverStar(null)}
          >
            {[1, 2, 3, 4, 5].map((star) => {
              const filled = star <= displayStars;
              return (
                <button
                  key={star}
                  type="button"
                  role="radio"
                  aria-checked={savedStars === star}
                  aria-label={`Rate ${star} out of 5 stars (${STAR_LABELS[star]})`}
                  disabled={saving}
                  onMouseEnter={() => setHoverStar(star)}
                  onFocus={() => setHoverStar(star)}
                  onBlur={() => setHoverStar(null)}
                  onClick={() => void handleStarSelect(star)}
                  className="h-8 w-8 rounded-lg flex items-center justify-center hover:bg-amber-50 focus:outline-none focus:ring-2 focus:ring-amber-400/50 transition-colors disabled:opacity-50"
                >
                  <Star
                    className={`w-4 h-4 transition-transform ${
                      filled
                        ? 'fill-amber-400 text-amber-500 scale-105'
                        : 'text-slate-300 hover:text-amber-400'
                    }`}
                  />
                </button>
              );
            })}
          </div>

          {!compact && savedStars > 0 && !noteOpen && (
            <button
              type="button"
              onClick={() => setNoteOpen(true)}
              className="min-h-9 px-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700"
            >
              {savedReview ? 'Edit Note' : 'Add Note'}
            </button>
          )}

          {(!detailedFeedback || !detailedFeedback.adminResponse) && (
            <button
              type="button"
              onClick={() => onOpenDetailedFeedback(order)}
              className="min-h-9 px-3 rounded-xl border border-emerald-200 bg-white hover:bg-emerald-50 text-[11px] font-bold text-emerald-800 inline-flex items-center gap-1"
            >
              <Edit3 className="w-3 h-3" />
              <span>{detailedFeedback ? 'Edit Review' : 'Full Review'}</span>
            </button>
          )}

          {isNewlyDelivered && onDismissNewlyDelivered && (
            <button
              type="button"
              onClick={onDismissNewlyDelivered}
              className="h-8 w-8 rounded-lg text-slate-400 hover:bg-white hover:text-slate-700 flex items-center justify-center"
              aria-label="Dismiss delivery rating prompt"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Optional Inline Quick Note Editor (saved directly to Firestore `orders` document) */}
      {!compact && noteOpen && (
        <div className="pt-2 border-t border-emerald-200/70 space-y-2">
          <div className="flex items-center justify-between text-[11px] text-slate-600">
            <label htmlFor={`rating-note-${order.id}`} className="font-semibold">
              Quick delivery note (optional)
            </label>
            <span className="tabular-nums text-slate-400">{noteDraft.length}/500</span>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              id={`rating-note-${order.id}`}
              type="text"
              maxLength={500}
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value.slice(0, 500))}
              placeholder="e.g., Fresh groceries and polite on-time delivery!"
              className="flex-1 min-h-9 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-emerald-700"
            />
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveNote()}
                className="min-h-9 px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white text-xs font-bold inline-flex items-center gap-1"
              >
                {saving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3 h-3" />
                )}
                <span>Save Note</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setNoteDraft(savedReview);
                  setNoteOpen(false);
                }}
                className="min-h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-600"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Standalone Quick Review saved directly on `orders/{orderId}` (when no detailed feedback doc exists) */}
      {!compact && !detailedFeedback && order.customerReview && !noteOpen && (
        <p className="text-slate-700 leading-relaxed bg-white/80 rounded-lg border border-emerald-100 p-2.5">
          “{order.customerReview}”
        </p>
      )}

      {/* Detailed Feedback Breakdown (when submitted via Full Review modal) */}
      {!compact && detailedFeedback && (
        <div className="pt-2.5 border-t border-emerald-200/70 space-y-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 tabular-nums">
            <span className="font-semibold text-emerald-950 inline-flex items-center gap-1">
              <MessageSquareHeart className="w-3.5 h-3.5 text-emerald-700" />
              <span>Detailed Feedback:</span>
            </span>
            <span>
              Delivery:{' '}
              <strong className="text-slate-900">{detailedFeedback.deliveryRating}/5</strong>
            </span>
            <span>
              Product Quality:{' '}
              <strong className="text-slate-900">
                {detailedFeedback.productQualityRating}/5
              </strong>
            </span>
          </div>

          {detailedFeedback.tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {detailedFeedback.tags.map((tag) => (
                <span
                  key={tag}
                  className="px-2 py-0.5 rounded-md bg-white border border-emerald-200 text-[11px] font-semibold text-emerald-900"
                >
                  {tag}
                </span>
              ))}
            </div>
          )}

          {(detailedFeedback.comment || order.customerReview) && (
            <p className="text-slate-700 leading-relaxed bg-white/80 rounded-lg border border-emerald-100 p-2.5">
              “{detailedFeedback.comment || order.customerReview}”
            </p>
          )}

          {detailedFeedback.adminResponse && (
            <div className="rounded-lg bg-white border border-emerald-200 p-2.5 space-y-1">
              <p className="text-[11px] font-extrabold text-emerald-800 inline-flex items-center gap-1">
                <Store className="w-3.5 h-3.5" />
                <span>Response from Sainik Canteen Barharia</span>
              </p>
              <p className="text-slate-700 leading-relaxed">{detailedFeedback.adminResponse}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
