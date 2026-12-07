import type { Estimate } from '../types/estimateBilling';
import type { ValuationCondition } from '../types/savedListing';
import type { Product } from '../types/product';
import { evaluatePrice } from './evaluator';
import { CONDITION_FACTORS } from './savedListings';

export function buildValuation(
  product: Product,
  askingPrice: number,
  condition: ValuationCondition,
): Estimate {
  const factor = CONDITION_FACTORS[condition];
  const adjusted = (value: number) => Math.round(value * factor * 100) / 100;
  const min = adjusted(product.marketPriceMin);
  const fair = adjusted(product.fairPrice);
  const max = adjusted(product.marketPriceMax);
  return { askingPrice, min, fair, max, assessment: evaluatePrice(askingPrice, fair, min, max) };
}
