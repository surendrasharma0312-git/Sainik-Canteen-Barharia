import { useState } from 'react';
import { Package, ShoppingBag, Sparkles, Zap } from 'lucide-react';
import type { Product } from '../types/canteen';

interface ProductImageProps {
  product: Product;
  className?: string;
}

const TONE_CLASSES: Record<Product['fallbackTone'], string> = {
  amber: 'bg-gradient-to-br from-amber-50 via-stone-50 to-amber-100/70 text-amber-800',
  emerald: 'bg-gradient-to-br from-emerald-50 via-white to-emerald-100/70 text-emerald-800',
  sky: 'bg-gradient-to-br from-sky-50 via-white to-slate-100 text-sky-900',
  slate: 'bg-gradient-to-br from-slate-100 via-white to-slate-200/70 text-slate-800',
};

export function ProductImage({ product, className = '' }: ProductImageProps) {
  const [hasError, setHasError] = useState(false);

  const CategoryIcon =
    product.category === 'electronics'
      ? Zap
      : product.category === 'personal_care'
        ? Sparkles
        : product.category === 'home_essentials'
          ? Package
          : ShoppingBag;

  if (!product.image || hasError) {
    return (
      <div
        className={`flex flex-col items-center justify-center p-4 text-center select-none ${TONE_CLASSES[product.fallbackTone]} ${className}`}
        role="img"
        aria-label={product.name}
      >
        <div className="w-12 h-12 rounded-xl bg-white/90 border border-slate-200/80 flex items-center justify-center shadow-xs mb-2">
          <CategoryIcon className="w-6 h-6 text-emerald-700" strokeWidth={1.75} />
        </div>
        <span className="text-xs font-semibold text-slate-800 line-clamp-2 max-w-[14ch]">
          {product.name}
        </span>
        <span className="text-[11px] text-slate-500 mt-1">{product.unit}</span>
      </div>
    );
  }

  return (
    <img
      src={product.image}
      alt={product.name}
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setHasError(true)}
      className={`w-full h-full object-cover ${className}`}
    />
  );
}
