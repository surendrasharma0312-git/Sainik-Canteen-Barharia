import {
  Box,
  CheckCircle2,
  Heart,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Truck,
  X,
} from 'lucide-react';
import type { CategoryItem, Product } from '../types/canteen';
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
      </div>
    </div>
  );
}
