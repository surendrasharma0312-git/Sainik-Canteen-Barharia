import { useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, Loader2, MessageSquareHeart, Star, X } from 'lucide-react';
import {
  ORDER_FEEDBACK_TAGS,
  type OrderFeedback,
  type OrderFeedbackTag,
  type OrderSummary,
} from '../types/canteen';
import { submitOrderFeedback } from '../services/canteenDataService';

interface OrderFeedbackModalProps {
  order: OrderSummary | null;
  customerId: string | null;
  existingFeedback?: OrderFeedback | null;
  onClose: () => void;
  onSubmitted?: (orderId: string) => void;
}

const RATING_LABELS: Record<number, string> = {
  1: 'Needs Improvement',
  2: 'Below Average',
  3: 'Good',
  4: 'Very Good',
  5: 'Excellent!',
};

const ISSUE_TAGS = new Set<OrderFeedbackTag>([
  'Late Delivery',
  'Damaged Item',
  'Missing Item',
]);

function StarRatingRow({
  label,
  helper,
  value,
  onChange,
  large = false,
}: {
  label: string;
  helper?: string;
  value: number;
  onChange: (next: number) => void;
  large?: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-xs font-bold text-slate-900">{label}</p>
          {helper && <p className="text-[11px] text-slate-500">{helper}</p>}
        </div>
        <span className="text-xs font-bold text-emerald-800">
          {value}/5 · {RATING_LABELS[value]}
        </span>
      </div>
      <div className="flex items-center gap-1.5" role="radiogroup" aria-label={label}>
        {[1, 2, 3, 4, 5].map((star) => {
          const active = star <= value;
          return (
            <button
              key={star}
              type="button"
              role="radio"
              aria-checked={value === star}
              aria-label={`Rate ${star} out of 5 stars for ${label}`}
              onClick={() => onChange(star)}
              className={`${
                large ? 'h-11 w-11' : 'h-9 w-9'
              } rounded-xl border flex items-center justify-center transition-colors ${
                active
                  ? 'bg-amber-50 border-amber-300 text-amber-500'
                  : 'bg-white border-slate-200 text-slate-300 hover:border-amber-200 hover:text-amber-400'
              }`}
            >
              <Star
                className={`${large ? 'w-6 h-6' : 'w-4 h-4'} ${active ? 'fill-amber-400' : ''}`}
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function OrderFeedbackModal({
  order,
  customerId,
  existingFeedback = null,
  onClose,
  onSubmitted,
}: OrderFeedbackModalProps) {
  const [overallRating, setOverallRating] = useState(5);
  const [deliveryRating, setDeliveryRating] = useState(5);
  const [productQualityRating, setProductQualityRating] = useState(5);
  const [selectedTags, setSelectedTags] = useState<OrderFeedbackTag[]>([]);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (!order) return;
    setOverallRating(existingFeedback?.overallRating ?? order.customerRating ?? 5);
    setDeliveryRating(existingFeedback?.deliveryRating ?? order.customerRating ?? 5);
    setProductQualityRating(existingFeedback?.productQualityRating ?? order.customerRating ?? 5);
    setSelectedTags(existingFeedback?.tags ?? []);
    setComment(existingFeedback?.comment ?? order.customerReview ?? '');
    setError(null);
    setSubmitted(false);
  }, [order, existingFeedback]);

  if (!order) return null;

  const isEdit = Boolean(existingFeedback);

  const toggleTag = (tag: OrderFeedbackTag) => {
    setSelectedTags((prev) => {
      if (prev.includes(tag)) {
        return prev.filter((t) => t !== tag);
      }
      if (prev.length >= 6) return prev;
      return [...prev, tag];
    });
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!customerId) {
      setError('Please sign in to submit feedback for your delivered order.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await submitOrderFeedback({
        order,
        customerId,
        overallRating,
        deliveryRating,
        productQualityRating,
        tags: selectedTags,
        comment,
        isEdit,
      });
      setSubmitted(true);
      onSubmitted?.(order.id);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not save your order feedback. Please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="order-feedback-title"
    >
      <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl max-h-[92vh] overflow-y-auto">
        {/* Header */}
        <div className="sticky top-0 bg-white border-b border-slate-100 px-5 py-4 flex items-center justify-between gap-3 z-10">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="h-9 w-9 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
              <MessageSquareHeart className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2 id="order-feedback-title" className="text-base font-extrabold text-slate-900 truncate">
                {isEdit ? 'Update Order Feedback' : 'Rate Your Delivery'}
              </h2>
              <p className="text-xs text-slate-500 truncate">
                Order <span className="font-mono font-semibold text-slate-700">{order.id}</span> · ₹{order.total}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close feedback modal"
            className="h-9 w-9 rounded-xl border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-50 flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {submitted ? (
          <div className="p-6 text-center space-y-4">
            <div className="h-14 w-14 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700 mx-auto flex items-center justify-center">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-extrabold text-slate-900">
                Thank you for your feedback!
              </h3>
              <p className="text-xs text-slate-600 max-w-sm mx-auto leading-relaxed">
                Your {overallRating}-star review helps Sainik Canteen Barharia keep grocery freshness and local delivery service sharp.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-6 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-5">
            {error && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                {error}
              </div>
            )}

            {/* Primary Overall Rating */}
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4">
              <StarRatingRow
                label="Overall Experience"
                helper="How was your Sainik Canteen Barharia order overall?"
                value={overallRating}
                onChange={setOverallRating}
                large
              />
            </div>

            {/* Sub-Ratings */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <StarRatingRow
                  label="Delivery Service"
                  helper={
                    order.assignedDeliveryBoyName
                      ? `Partner: ${order.assignedDeliveryBoyName}`
                      : 'Timeliness & handover'
                  }
                  value={deliveryRating}
                  onChange={setDeliveryRating}
                />
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <StarRatingRow
                  label="Product Quality"
                  helper="Freshness, expiry & packing"
                  value={productQualityRating}
                  onChange={setProductQualityRating}
                />
              </div>
            </div>

            {/* Quick Experience Tags */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-slate-900">
                  What stood out? <span className="font-normal text-slate-500">(optional, up to 6)</span>
                </p>
                <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                  {selectedTags.length}/6
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ORDER_FEEDBACK_TAGS.map((tag) => {
                  const active = selectedTags.includes(tag);
                  const isIssue = ISSUE_TAGS.has(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => toggleTag(tag)}
                      className={`min-h-9 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors ${
                        active
                          ? isIssue
                            ? 'bg-rose-600 border-rose-600 text-white'
                            : 'bg-emerald-700 border-emerald-700 text-white'
                          : isIssue
                            ? 'bg-white border-rose-200 text-rose-800 hover:bg-rose-50'
                            : 'bg-white border-slate-200 text-slate-700 hover:border-emerald-400 hover:bg-emerald-50/50'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Written Review */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="order-feedback-comment" className="text-xs font-bold text-slate-900">
                  Additional Comments <span className="font-normal text-slate-500">(optional)</span>
                </label>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {comment.length}/500
                </span>
              </div>
              <textarea
                id="order-feedback-comment"
                rows={3}
                maxLength={500}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Share what you liked or anything we should improve in Barharia delivery..."
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15 resize-none"
              />
            </div>

            {/* Submit Actions */}
            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white text-xs font-bold inline-flex items-center gap-2"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{isEdit ? 'Save Updated Feedback' : 'Submit Feedback'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
