import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  CheckCircle2,
  Edit3,
  Heart,
  Loader2,
  LogIn,
  MessageSquare,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Star,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  deleteProductReview,
  formatFirestoreTime,
  submitProductReview,
  subscribeProductReviews,
} from '../services/canteenDataService';
import type { CategoryItem, Product, ProductReview } from '../types/canteen';
import { ProductImage } from './ProductImage';

interface ProductDetailModalProps {
  product: Product | null;
  categories: CategoryItem[];
  quantityInCart: number;
  isWishlisted: boolean;
  onClose: () => void;
  onAddToCart: (product: Product) => void;
  onUpdateQty: (productId: string, delta: number) => void;
  onToggleWishlist: (productId: string) => void;
  onOpen3DShowcase?: (productId: string) => void;
}

const RATING_LABELS: Record<number, string> = {
  1: 'Poor',
  2: 'Fair',
  3: 'Good',
  4: 'Very Good',
  5: 'Excellent',
};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'C';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function StarRow({
  rating,
  size = 'sm',
}: {
  rating: number;
  size?: 'xs' | 'sm' | 'md';
}) {
  const iconClass =
    size === 'xs' ? 'h-3.5 w-3.5' : size === 'md' ? 'h-5 w-5' : 'h-4 w-4';
  return (
    <span
      className="inline-flex items-center gap-0.5"
      aria-label={`${rating.toFixed(1)} out of 5 stars`}
    >
      {[1, 2, 3, 4, 5].map((star) => {
        const filled = star <= Math.round(rating);
        return (
          <Star
            key={star}
            className={`${iconClass} ${
              filled
                ? 'fill-amber-400 text-amber-400'
                : 'fill-slate-100 text-slate-300'
            }`}
          />
        );
      })}
    </span>
  );
}

export function ProductDetailModal({
  product,
  categories,
  quantityInCart,
  isWishlisted,
  onClose,
  onAddToCart,
  onUpdateQty,
  onToggleWishlist,
  onOpen3DShowcase,
}: ProductDetailModalProps) {
  const { firebaseUser, profile, authBusy, signInWithGoogle } = useAuth();
  const reviewsSectionRef = useRef<HTMLElement | null>(null);

  const [reviews, setReviews] = useState<ProductReview[]>([]);
  const [reviewsLoading, setReviewsLoading] = useState(false);
  const [reviewsError, setReviewsError] = useState<string | null>(null);

  const [selectedRating, setSelectedRating] = useState<number>(5);
  const [hoveredRating, setHoveredRating] = useState<number>(0);
  const [comment, setComment] = useState<string>('');
  const [displayNameInput, setDisplayNameInput] = useState<string>('');
  const [isEditingOwn, setIsEditingOwn] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [starFilter, setStarFilter] = useState<number | 'all'>('all');

  const defaultDisplayName = useMemo(() => {
    const candidate =
      profile?.displayName?.trim() ||
      firebaseUser?.displayName?.trim() ||
      '';
    return candidate || 'Customer';
  }, [profile?.displayName, firebaseUser?.displayName]);

  const productId = product?.id ?? null;

  useEffect(() => {
    if (!productId) {
      setReviews([]);
      return;
    }
    setReviewsLoading(true);
    setReviewsError(null);
    setFeedbackBanner(null);
    setIsEditingOwn(false);
    setConfirmDeleteId(null);
    setStarFilter('all');

    const unsub = subscribeProductReviews(
      productId,
      (list) => {
        setReviews(list);
        setReviewsLoading(false);
      },
      () => {
        setReviewsError('Could not load customer reviews right now.');
        setReviewsLoading(false);
      },
    );
    return () => unsub();
  }, [productId]);

  const ownReview = useMemo(() => {
    if (!firebaseUser) return null;
    return reviews.find((r) => r.userId === firebaseUser.uid) ?? null;
  }, [reviews, firebaseUser]);

  useEffect(() => {
    if (ownReview && isEditingOwn) {
      setSelectedRating(ownReview.rating);
      setComment(ownReview.comment);
      setDisplayNameInput(ownReview.userDisplayName || defaultDisplayName);
    } else if (!ownReview) {
      setSelectedRating(5);
      setComment('');
      setDisplayNameInput(defaultDisplayName);
    }
  }, [ownReview, isEditingOwn, defaultDisplayName, productId]);

  const stats = useMemo(() => {
    const total = reviews.length;
    const counts: Record<number, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    if (total === 0) {
      return { total: 0, average: 0, counts };
    }
    let sum = 0;
    for (const r of reviews) {
      const clamped = Math.min(5, Math.max(1, Math.round(r.rating)));
      counts[clamped] = (counts[clamped] || 0) + 1;
      sum += clamped;
    }
    return {
      total,
      average: sum / total,
      counts,
    };
  }, [reviews]);

  const filteredReviews = useMemo(() => {
    if (starFilter === 'all') return reviews;
    return reviews.filter((r) => Math.round(r.rating) === starFilter);
  }, [reviews, starFilter]);

  if (!product) return null;

  const discountPct =
    product.mrp > product.price
      ? Math.round(((product.mrp - product.price) / product.mrp) * 100)
      : 0;
  const savings = Math.max(0, product.mrp - product.price);
  const categoryLabel =
    categories.find((c) => c.id === product.category)?.label || product.category;
  const supports3D =
    product.id === 'elec-mixer' || product.id === 'elec-kettle';

  const activeStarDisplay = hoveredRating || selectedRating;
  const showComposer = Boolean(firebaseUser) && (!ownReview || isEditingOwn);

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    const trimmedName = displayNameInput.trim() || defaultDisplayName;
    if (trimmedName.length < 1) {
      setFeedbackBanner({
        type: 'error',
        text: 'Please enter your display name.',
      });
      return;
    }
    setSubmitting(true);
    setFeedbackBanner(null);
    try {
      await submitProductReview({
        productId: product.id,
        userId: firebaseUser.uid,
        userDisplayName: trimmedName,
        rating: selectedRating,
        comment,
      });
      setIsEditingOwn(false);
      setFeedbackBanner({
        type: 'success',
        text: ownReview
          ? 'Your review has been updated.'
          : 'Thank you! Your review is now visible to other shoppers.',
      });
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Unable to submit your review. Please try again.';
      setFeedbackBanner({ type: 'error', text: msg });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteReview = async (reviewId: string) => {
    setDeletingId(reviewId);
    setFeedbackBanner(null);
    try {
      await deleteProductReview(reviewId);
      setConfirmDeleteId(null);
      setIsEditingOwn(false);
      setSelectedRating(5);
      setComment('');
      setDisplayNameInput(defaultDisplayName);
      setFeedbackBanner({
        type: 'success',
        text: 'Your review has been removed.',
      });
    } catch {
      setFeedbackBanner({
        type: 'error',
        text: 'Could not delete your review. Please try again.',
      });
    } finally {
      setDeletingId(null);
    }
  };

  const scrollToReviews = () => {
    reviewsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={product.name}
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-white shadow-2xl border border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-200 bg-white/95 backdrop-blur-sm px-4 sm:px-5 py-3.5">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700 truncate">
              {categoryLabel}
            </p>
            <h2 className="text-base font-bold text-slate-900 truncate">
              {product.name}
            </h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onToggleWishlist(product.id)}
              aria-label={isWishlisted ? 'Remove from wishlist' : 'Add to wishlist'}
              className={`min-h-10 min-w-10 rounded-lg border flex items-center justify-center transition-colors ${
                isWishlisted
                  ? 'border-rose-200 bg-rose-50 text-rose-600'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Heart className={`h-4 w-4 ${isWishlisted ? 'fill-current' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close product details"
              className="min-h-10 min-w-10 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 flex items-center justify-center"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-5 p-4 sm:p-6">
          <div className="space-y-3">
            <div className="relative aspect-square rounded-xl overflow-hidden border border-slate-200 bg-slate-50">
              <ProductImage product={product} className="w-full h-full object-cover" />
              {discountPct > 0 && (
                <span className="absolute top-3 left-3 rounded-md bg-emerald-700 px-2 py-1 text-xs font-bold text-white tabular-nums shadow-sm">
                  {discountPct}% OFF
                </span>
              )}
              {!product.inStock && (
                <div className="absolute inset-0 bg-slate-900/55 flex items-center justify-center">
                  <span className="rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-slate-900">
                    Currently Out of Stock
                  </span>
                </div>
              )}
            </div>

            {supports3D && onOpen3DShowcase && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpen3DShowcase(product.id);
                }}
                className="w-full min-h-11 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100 flex items-center justify-center gap-2"
              >
                <Box className="h-4 w-4" />
                Inspect in Interactive 3D View
              </button>
            )}
          </div>

          <div className="flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div>
                {product.brand && (
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    {product.brand}
                  </p>
                )}
                <h3 className="text-xl font-extrabold text-slate-900 leading-tight mt-0.5">
                  {product.name}
                </h3>
                {product.hindiName && (
                  <p className="text-sm text-slate-500 mt-0.5">{product.hindiName}</p>
                )}

                <button
                  type="button"
                  onClick={scrollToReviews}
                  className="mt-2 inline-flex items-center gap-1.5 text-xs text-slate-600 hover:text-emerald-700 transition-colors"
                >
                  <StarRow rating={stats.total > 0 ? stats.average : 0} size="xs" />
                  {stats.total > 0 ? (
                    <span className="tabular-nums font-semibold text-slate-800">
                      {stats.average.toFixed(1)}{' '}
                      <span className="font-normal text-slate-500">
                        · {stats.total} {stats.total === 1 ? 'review' : 'reviews'}
                      </span>
                    </span>
                  ) : (
                    <span className="font-medium text-emerald-700">
                      Be the first to review
                    </span>
                  )}
                </button>
              </div>

              <div className="flex items-baseline gap-2.5 flex-wrap pt-1">
                <span className="text-2xl font-extrabold text-slate-950 tabular-nums">
                  ₹{product.price}
                </span>
                {product.mrp > product.price && (
                  <span className="text-sm text-slate-400 line-through tabular-nums">
                    MRP ₹{product.mrp}
                  </span>
                )}
                {savings > 0 && (
                  <span className="text-xs font-bold text-emerald-700 tabular-nums">
                    You save ₹{savings}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                  <p className="text-slate-500">Pack Size</p>
                  <p className="font-bold text-slate-900 mt-0.5">{product.unit}</p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                  <p className="text-slate-500">Availability</p>
                  <p
                    className={`font-bold mt-0.5 ${
                      product.inStock ? 'text-emerald-700' : 'text-rose-600'
                    }`}
                  >
                    {product.inStock
                      ? typeof product.stockQty === 'number' && product.stockQty > 0
                        ? `In Stock (${product.stockQty})`
                        : 'In Stock'
                      : 'Out of Stock'}
                  </p>
                </div>
              </div>

              {product.description && (
                <div className="pt-1">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">
                    Product Details
                  </p>
                  <p className="text-sm text-slate-700 leading-relaxed">
                    {product.description}
                  </p>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1.5 text-xs text-slate-600">
                <p className="flex items-center gap-2 font-medium text-slate-800">
                  <Truck className="h-4 w-4 text-emerald-700 shrink-0" />
                  Fast local doorstep delivery in Barharia, Siwan
                </p>
                <p className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0" />
                  Cash on Delivery (COD) &amp; quality checked at Sainik Canteen
                </p>
                <p className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                  Genuine branded &amp; local grocery packs
                </p>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-200 flex items-center gap-3">
              {!product.inStock ? (
                <button
                  type="button"
                  disabled
                  className="w-full min-h-12 rounded-xl bg-slate-200 text-slate-500 font-bold text-sm cursor-not-allowed"
                >
                  Out of Stock
                </button>
              ) : quantityInCart > 0 ? (
                <div className="w-full flex items-center justify-between rounded-xl border-2 border-emerald-700 bg-emerald-50 p-1">
                  <button
                    type="button"
                    onClick={() => onUpdateQty(product.id, -1)}
                    aria-label="Decrease quantity"
                    className="min-h-10 min-w-11 rounded-lg bg-white text-emerald-800 hover:bg-emerald-100 flex items-center justify-center font-bold"
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <span className="text-sm font-extrabold text-emerald-900 tabular-nums">
                    {quantityInCart} in Cart · ₹{product.price * quantityInCart}
                  </span>
                  <button
                    type="button"
                    onClick={() => onUpdateQty(product.id, 1)}
                    aria-label="Increase quantity"
                    className="min-h-10 min-w-11 rounded-lg bg-emerald-700 text-white hover:bg-emerald-800 flex items-center justify-center font-bold"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => onAddToCart(product)}
                  className="w-full min-h-12 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors shadow-sm"
                >
                  <ShoppingBag className="h-4 w-4" />
                  Add to Cart · ₹{product.price}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Customer Ratings & Reviews Section */}
        <section
          ref={reviewsSectionRef}
          aria-label="Customer ratings and reviews"
          className="border-t border-slate-200 px-4 sm:px-6 py-5 space-y-5"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h4 className="text-base font-extrabold text-slate-900">
                Customer Ratings &amp; Reviews
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                Verified customer ratings shared with all Sainik Canteen shoppers
              </p>
            </div>
            {stats.total > 0 && (
              <p className="text-xs font-semibold text-slate-600 tabular-nums">
                {stats.total} {stats.total === 1 ? 'rating' : 'ratings'}
              </p>
            )}
          </div>

          {/* Aggregate Rating Summary & Distribution */}
          {stats.total > 0 && (
            <div className="grid sm:grid-cols-[150px_1fr] gap-4 items-center pb-4 border-b border-slate-100">
              <div className="flex sm:flex-col items-baseline sm:items-start gap-2.5 sm:gap-1">
                <div className="flex items-baseline gap-1">
                  <span className="text-3xl font-extrabold text-slate-950 tabular-nums leading-none">
                    {stats.average.toFixed(1)}
                  </span>
                  <span className="text-sm font-semibold text-slate-400 tabular-nums">
                    / 5
                  </span>
                </div>
                <StarRow rating={stats.average} size="sm" />
                <p className="text-xs text-slate-500 tabular-nums">
                  Based on {stats.total} {stats.total === 1 ? 'review' : 'reviews'}
                </p>
              </div>

              <div className="space-y-1.5">
                {[5, 4, 3, 2, 1].map((star) => {
                  const count = stats.counts[star] || 0;
                  const pct = stats.total > 0 ? Math.round((count / stats.total) * 100) : 0;
                  return (
                    <div key={star} className="flex items-center gap-2.5 text-xs">
                      <span className="w-7 font-semibold text-slate-600 tabular-nums shrink-0">
                        {star} ★
                      </span>
                      <div className="flex-1 h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-amber-400 transition-all duration-300"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="w-8 text-right text-slate-500 tabular-nums shrink-0">
                        {count}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Feedback Banner */}
          {feedbackBanner && (
            <div
              role="status"
              className={`rounded-xl px-3.5 py-2.5 text-xs font-medium flex items-center justify-between gap-2 ${
                feedbackBanner.type === 'success'
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'bg-rose-50 text-rose-700 border border-rose-200'
              }`}
            >
              <span>{feedbackBanner.text}</span>
              <button
                type="button"
                onClick={() => setFeedbackBanner(null)}
                aria-label="Dismiss message"
                className="p-1 rounded hover:bg-black/5 shrink-0"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Review Composer / Sign-in Prompt / Own Review Bar */}
          {!firebaseUser ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-sm font-bold text-slate-900">
                  Have you tried this product?
                </p>
                <p className="text-xs text-slate-600 mt-0.5">
                  Sign in to share your star rating and review under your display name.
                </p>
              </div>
              <button
                type="button"
                disabled={authBusy}
                onClick={() => void signInWithGoogle()}
                className="min-h-10 px-4 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center justify-center gap-2 shrink-0 transition-colors disabled:opacity-60"
              >
                {authBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <LogIn className="h-3.5 w-3.5" />
                )}
                Sign In to Review
              </button>
            </div>
          ) : ownReview && !isEditingOwn ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-bold text-emerald-900">
                  Your review is published as{' '}
                  <span className="underline decoration-emerald-400 underline-offset-2">
                    {ownReview.userDisplayName}
                  </span>
                </p>
                <div className="flex items-center gap-2 mt-1">
                  <StarRow rating={ownReview.rating} size="xs" />
                  <span className="text-xs text-emerald-800 font-semibold tabular-nums">
                    {ownReview.rating}/5 · {RATING_LABELS[ownReview.rating] || ''}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setIsEditingOwn(true);
                    setFeedbackBanner(null);
                  }}
                  className="min-h-9 px-3 rounded-lg border border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-50 text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  Edit
                </button>
                {confirmDeleteId === ownReview.id ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={deletingId === ownReview.id}
                      onClick={() => void handleDeleteReview(ownReview.id)}
                      className="min-h-9 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1 disabled:opacity-60"
                    >
                      {deletingId === ownReview.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        'Confirm'
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="min-h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-slate-600 text-xs font-semibold"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(ownReview.id)}
                    className="min-h-9 px-3 rounded-lg border border-slate-200 bg-white text-rose-600 hover:bg-rose-50 text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete
                  </button>
                )}
              </div>
            </div>
          ) : showComposer ? (
            <form
              onSubmit={handleSubmitReview}
              className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-bold text-slate-900">
                  {ownReview ? 'Edit Your Review' : 'Write a Customer Review'}
                </p>
                <span className="text-xs text-slate-500">
                  Visible to all shoppers
                </span>
              </div>

              {/* Interactive 5-Star Selector */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Your Rating
                </label>
                <div className="flex items-center gap-1 flex-wrap">
                  {[1, 2, 3, 4, 5].map((star) => {
                    const active = star <= activeStarDisplay;
                    return (
                      <button
                        key={star}
                        type="button"
                        onClick={() => setSelectedRating(star)}
                        onMouseEnter={() => setHoveredRating(star)}
                        onMouseLeave={() => setHoveredRating(0)}
                        aria-label={`Rate ${star} out of 5 stars`}
                        aria-pressed={selectedRating === star}
                        className="min-h-10 min-w-10 rounded-lg flex items-center justify-center hover:bg-amber-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 transition-colors"
                      >
                        <Star
                          className={`h-6 w-6 transition-transform ${
                            active
                              ? 'fill-amber-400 text-amber-400 scale-105'
                              : 'fill-white text-slate-300'
                          }`}
                        />
                      </button>
                    );
                  })}
                  <span className="ml-1.5 text-xs font-bold text-slate-700 tabular-nums">
                    {activeStarDisplay}/5 · {RATING_LABELS[activeStarDisplay]}
                  </span>
                </div>
              </div>

              {/* Display Name */}
              <div>
                <label
                  htmlFor="product-review-display-name"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Display Name
                </label>
                <input
                  id="product-review-display-name"
                  type="text"
                  required
                  maxLength={80}
                  value={displayNameInput}
                  onChange={(e) => setDisplayNameInput(e.target.value)}
                  placeholder="Your display name"
                  className="w-full min-h-10 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                />
              </div>

              {/* Written Review */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label
                    htmlFor="product-review-comment"
                    className="text-xs font-semibold text-slate-700"
                  >
                    Your Review <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    {comment.length}/600
                  </span>
                </div>
                <textarea
                  id="product-review-comment"
                  rows={3}
                  maxLength={600}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Share product quality, freshness, packaging, or value for money..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 resize-y"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                {isEditingOwn && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setIsEditingOwn(false);
                      setFeedbackBanner(null);
                    }}
                    className="min-h-10 px-4 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-xs font-bold"
                  >
                    Cancel
                  </button>
                )}
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-10 px-4 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                >
                  {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {ownReview ? 'Update Review' : 'Submit Review'}
                </button>
              </div>
            </form>
          ) : null}

          {/* Star Filter Strip (when multiple reviews exist) */}
          {reviews.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setStarFilter('all')}
                className={`min-h-8 px-2.5 rounded-md text-xs font-semibold shrink-0 border transition-colors ${
                  starFilter === 'all'
                    ? 'border-emerald-700 bg-emerald-700 text-white'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                All ({reviews.length})
              </button>
              {[5, 4, 3, 2, 1].map((star) => {
                const count = stats.counts[star] || 0;
                if (count === 0) return null;
                return (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setStarFilter(star)}
                    className={`min-h-8 px-2.5 rounded-md text-xs font-semibold shrink-0 border tabular-nums transition-colors ${
                      starFilter === star
                        ? 'border-emerald-700 bg-emerald-700 text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {star} ★ ({count})
                  </button>
                );
              })}
            </div>
          )}

          {/* Reviews List */}
          {reviewsLoading ? (
            <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin text-emerald-700" />
              Loading customer reviews…
            </div>
          ) : reviewsError ? (
            <p className="py-4 text-xs text-rose-600">{reviewsError}</p>
          ) : filteredReviews.length === 0 ? (
            <div className="py-6 text-center space-y-1.5">
              <MessageSquare className="h-6 w-6 text-slate-300 mx-auto" />
              <p className="text-sm font-semibold text-slate-700">
                {reviews.length === 0
                  ? 'No reviews yet for this product'
                  : `No ${starFilter}-star reviews yet`}
              </p>
              <p className="text-xs text-slate-500">
                {reviews.length === 0
                  ? 'Be the first Barharia shopper to rate and review this item.'
                  : 'Try another rating filter to view all customer reviews.'}
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {filteredReviews.map((review) => {
                const isMine = firebaseUser?.uid === review.userId;
                const displayTime = formatFirestoreTime(
                  review.updatedAt || review.createdAt,
                );
                return (
                  <li key={review.id} className="py-3.5 first:pt-1 last:pb-0">
                    <div className="flex items-start gap-3">
                      <div
                        aria-hidden="true"
                        className="h-8 w-8 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5"
                      >
                        {getInitials(review.userDisplayName)}
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-sm font-bold text-slate-900 truncate">
                              {review.userDisplayName}
                            </span>
                            {isMine && (
                              <span className="text-xs font-semibold text-emerald-700 shrink-0">
                                · You
                              </span>
                            )}
                          </div>
                          {displayTime && (
                            <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                              {displayTime}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <StarRow rating={review.rating} size="xs" />
                          <span className="text-xs font-semibold text-slate-700 tabular-nums">
                            {review.rating}/5
                          </span>
                          <span className="text-xs text-slate-400">
                            · {RATING_LABELS[Math.round(review.rating)] || ''}
                          </span>
                        </div>

                        {review.comment ? (
                          <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap pt-0.5">
                            {review.comment}
                          </p>
                        ) : (
                          <p className="text-xs text-slate-400 italic pt-0.5">
                            Rated without written comment
                          </p>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

