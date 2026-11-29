import { ChevronRight, Grid2x2, Package, Sparkles } from 'lucide-react';
import type { CategoryItem, Product } from '../types/canteen';
import { ProductImage } from './ProductImage';

interface CategoriesViewProps {
  categories: CategoryItem[];
  products: Product[];
  onSelectCategory: (categoryId: string) => void;
  onSelectProduct: (product: Product) => void;
}

export function CategoriesView({
  categories,
  products,
  onSelectCategory,
  onSelectProduct,
}: CategoriesViewProps) {
  const activeCategories = categories.filter((c) => c.isActive !== false);

  return (
    <section className="space-y-6 pb-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
            <Grid2x2 className="h-3.5 w-3.5" />
            Shop by Department
          </p>
          <h1 className="text-2xl font-extrabold text-slate-900 mt-1">
            All Categories
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Browse Grocery, Personal Care, Home Essentials, Electronics and more from Sainik Canteen Barharia.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onSelectCategory('all')}
          className="self-start sm:self-auto min-h-10 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
        >
          View All {products.length} Products
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {activeCategories.map((cat) => {
          const catProducts = products.filter((p) => p.category === cat.id);
          const inStockCount = catProducts.filter((p) => p.inStock).length;
          const previewItems = catProducts.slice(0, 3);

          return (
            <div
              key={cat.id}
              className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs hover:border-emerald-300 transition-colors flex flex-col justify-between gap-4"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-extrabold text-slate-900">{cat.label}</h2>
                    {cat.description && (
                      <p className="text-xs text-slate-500 mt-0.5 line-clamp-2">
                        {cat.description}
                      </p>
                    )}
                  </div>
                  <span className="shrink-0 rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-xs font-bold text-emerald-800 tabular-nums">
                    {inStockCount} items
                  </span>
                </div>

                {previewItems.length > 0 ? (
                  <div className="grid grid-cols-3 gap-2 mt-4">
                    {previewItems.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onSelectProduct(item)}
                        className="group text-left rounded-xl border border-slate-100 bg-slate-50 p-1.5 hover:border-emerald-300 transition-colors"
                      >
                        <div className="aspect-square rounded-lg overflow-hidden bg-white">
                          <ProductImage
                            product={item}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                          />
                        </div>
                        <p className="text-[11px] font-semibold text-slate-800 truncate mt-1.5">
                          {item.name}
                        </p>
                        <p className="text-[11px] font-bold text-emerald-700 tabular-nums">
                          ₹{item.price}
                        </p>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-500 flex flex-col items-center gap-1.5">
                    <Package className="h-5 w-5 text-slate-400" />
                    New products coming soon in {cat.shortLabel}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => onSelectCategory(cat.id)}
                className="w-full min-h-11 rounded-xl bg-slate-900 hover:bg-emerald-700 text-white text-xs font-bold px-4 py-2.5 flex items-center justify-between transition-colors"
              >
                <span>Explore {cat.label}</span>
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          );
        })}
      </div>

      {products.some((p) => p.mrp > p.price) && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="h-10 w-10 rounded-xl bg-emerald-700 text-white flex items-center justify-center shrink-0">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-emerald-950">
                Daily Value Deals in Barharia
              </h3>
              <p className="text-xs text-emerald-800 mt-0.5">
                Save up to 25% below MRP across groceries, personal care, and home appliances.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onSelectCategory('offers')}
            className="min-h-10 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white px-4 py-2 text-xs font-bold whitespace-nowrap"
          >
            Shop Special Offers
          </button>
        </div>
      )}
    </section>
  );
}
