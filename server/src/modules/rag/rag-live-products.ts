import { listCatalogProducts } from "../catalog/catalog.service.js";
import type { CatalogSpecification } from "../catalog/catalog.types.js";

export interface RagLiveProductFilters {
  brandSlug?: string;
  categorySlug?: string;
  minPrice?: number;
  maxPrice?: number;
  inStock?: boolean;
  sku?: string;
  colorName?: string;
  variantAttributes?: Readonly<Record<string, string>>;
}

export interface RagLiveProduct {
  productId: string;
  slug: string;
  name: string;
  path: string;
  sourceUrl: string;
  liveVariants: { sku: string; effectivePrice: number; stock: number }[];
  specifications?: CatalogSpecification[];
}

export async function loadRagLiveProducts(
  rankedProductIds: readonly string[],
  filters: RagLiveProductFilters = {},
): Promise<RagLiveProduct[]> {
  const productIds = [...new Set(rankedProductIds.map((id) => id.toLowerCase()))];
  const products = await listCatalogProducts({ productIds });
  const productsById = new Map(products.map((product) => [product.id, product]));
  const sku = filters.sku?.trim().toUpperCase();
  const attributes = Object.entries(filters.variantAttributes ?? {});

  return productIds.flatMap((productId) => {
    const product = productsById.get(productId);
    if (!product?.slug || (filters.categorySlug && product.categorySlug !== filters.categorySlug)
        || (filters.brandSlug && product.brandSlug !== filters.brandSlug)) {
      return [];
    }

    const liveVariants = product.variants.flatMap((variant) => {
      const { effectivePrice, stock } = variant;
      if (!variant.sku || effectivePrice === null || effectivePrice < 0 || stock < 0
          || (sku !== undefined && variant.sku !== sku)
          || (filters.colorName !== undefined && variant.colorName !== filters.colorName)
          || (filters.inStock && stock === 0)
          || (filters.minPrice !== undefined && effectivePrice < filters.minPrice)
          || (filters.maxPrice !== undefined && effectivePrice > filters.maxPrice)
          || !attributes.every(([key, value]) => variant.attributes.some((attribute) =>
            attribute.key === key && attribute.value === value))) {
        return [];
      }
      return [{ sku: variant.sku, effectivePrice, stock }];
    });

    if (!liveVariants.length) return [];
    const path = `/products/${product.slug}`;
    const specifications = product.specifications.filter(({ key, label, value }) =>
      key && label && value !== null && (typeof value !== "string" || value.trim()));
    return [{ productId, slug: product.slug, name: product.name, path, sourceUrl: path, liveVariants, specifications }];
  });
}
